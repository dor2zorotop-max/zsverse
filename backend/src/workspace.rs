//! Account-scoped records shared by the browser and desktop.
use crate::{api::current_user, error::BackendError, AppState};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use tokio_postgres::Row;
use uuid::Uuid;

const RECORD_LIMIT: i64 = 500;
const ASSET_QUOTA: i64 = 64 * 1024 * 1024;
const RECORD_LIMIT_BYTES: usize = 128 * 1024;

fn record(row: &Row) -> Value {
    json!({"kind":row.get::<_,String>(0),"id":row.get::<_,String>(1),
        "revision":row.get::<_,i64>(2),"value":row.get::<_,Option<Value>>(3),
        "updatedAt":row.get::<_,chrono::DateTime<chrono::Utc>>(4)})
}

pub async fn list(
    State(s): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    let conn = s.db.connection().await?;
    let rows = conn.query("SELECT kind,id,revision,value,updated_at FROM workspace_records WHERE user_id=$1 ORDER BY updated_at DESC,kind,id", &[&user.id]).await?;
    Ok(Json(
        json!({"entries":rows.iter().map(record).collect::<Vec<_>>()}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WriteRecord {
    base_revision: i64,
    value: Value,
}

#[derive(Deserialize)]
pub struct ChangesQuery {
    #[serde(default)]
    after: i64,
}

pub async fn changes(
    State(s): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<ChangesQuery>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    if query.after < 0 {
        return Err(BackendError::Invalid("invalid workspace cursor".into()));
    }
    let conn = s.db.connection().await?;
    let mut rows = conn
        .query(
            "SELECT kind,id,revision,value,updated_at,change_version FROM workspace_records
         WHERE user_id=$1 AND change_version>$2 ORDER BY change_version LIMIT 21",
            &[&user.id, &query.after],
        )
        .await?;
    let has_more = rows.len() > 20;
    rows.truncate(20);
    let cursor = rows.last().map_or(query.after, |row| row.get::<_, i64>(5));
    Ok(Json(json!({
        "entries": rows.iter().map(record).collect::<Vec<_>>(),
        "cursor": cursor.to_string(),
        "hasMore": has_more
    })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Batch {
    entries: Vec<BatchRecord>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BatchRecord {
    kind: String,
    id: String,
    base_revision: i64,
    value: Value,
}

pub async fn batch(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(batch): Json<Batch>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    let mut keys = HashSet::new();
    if !(1..=20).contains(&batch.entries.len())
        || batch
            .entries
            .iter()
            .any(|entry| !keys.insert((&entry.kind, &entry.id)))
    {
        return Err(BackendError::Invalid(
            "workspace batch requires 1 to 20 unique records".into(),
        ));
    }
    let mut conn = s.db.connection().await?;
    let tx = conn.transaction().await?;
    lock_workspace(&tx, user.id).await?;
    let mut entries = Vec::with_capacity(batch.entries.len());
    for entry in batch.entries {
        entries.push(
            write_record(
                &tx,
                user.id,
                &entry.kind,
                &entry.id,
                WriteRecord {
                    base_revision: entry.base_revision,
                    value: entry.value,
                },
            )
            .await?,
        );
    }
    tx.commit().await?;
    Ok(Json(json!({"entries": entries})))
}

pub async fn write(
    State(s): State<AppState>,
    headers: HeaderMap,
    Path((kind, id)): Path<(String, String)>,
    Json(input): Json<WriteRecord>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    let mut conn = s.db.connection().await?;
    let tx = conn.transaction().await?;
    lock_workspace(&tx, user.id).await?;
    let record = write_record(&tx, user.id, &kind, &id, input).await?;
    tx.commit().await?;
    Ok(Json(record))
}

async fn lock_workspace(
    tx: &tokio_postgres::Transaction<'_>,
    user_id: Uuid,
) -> Result<(), BackendError> {
    // Assign cursor positions in commit order for a single account.
    tx.query_one(
        "SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE",
        &[&user_id],
    )
    .await?;
    Ok(())
}

async fn write_record(
    tx: &tokio_postgres::Transaction<'_>,
    user_id: Uuid,
    kind: &str,
    id: &str,
    input: WriteRecord,
) -> Result<Value, BackendError> {
    if !matches!(kind, "draft" | "template" | "image" | "chat" | "analytics")
        || id.is_empty()
        || id.len() > 96
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        || input.base_revision < 0
        || (!input.value.is_null() && !input.value.is_object())
        || serde_json::to_vec(&input.value)
            .map_err(|_| BackendError::Internal)?
            .len()
            > RECORD_LIMIT_BYTES
    {
        return Err(BackendError::Invalid("invalid workspace record".into()));
    }
    let old = tx.query_opt("SELECT kind,id,revision,value,updated_at FROM workspace_records WHERE user_id=$1 AND kind=$2 AND id=$3", &[&user_id,&kind,&id]).await?;
    let value = (!input.value.is_null()).then_some(input.value);
    if let Some(references) = value.as_ref().and_then(|value| value.get("cloudAssetIds")) {
        let references = references
            .as_array()
            .filter(|items| items.len() <= 40)
            .ok_or_else(|| BackendError::Invalid("invalid cloud asset relations".into()))?;
        let mut ids = HashSet::new();
        for value in references {
            let id = value
                .as_str()
                .and_then(|value| Uuid::parse_str(value).ok())
                .filter(|id| value.as_str() == Some(id.to_string().as_str()))
                .ok_or_else(|| BackendError::Invalid("invalid cloud asset ID".into()))?;
            if !ids.insert(id) {
                return Err(BackendError::Invalid("duplicate cloud asset ID".into()));
            }
        }
        let ids: Vec<_> = ids.into_iter().collect();
        let count: i64 = tx
            .query_one(
                "SELECT count(*) FROM workspace_assets WHERE user_id=$1 AND id=ANY($2)",
                &[&user_id, &ids],
            )
            .await?
            .get(0);
        if count != ids.len() as i64 {
            return Err(BackendError::NotFound);
        }
    }
    if let Some(old) = &old {
        let revision: i64 = old.get(2);
        let previous: Option<Value> = old.get(3);
        if revision == input.base_revision.saturating_add(1) && previous == value {
            return Ok(record(old));
        }
        if revision != input.base_revision {
            return Err(BackendError::Conflict(
                "workspace revision changed; refresh and resolve the conflict".into(),
            ));
        }
    } else {
        if input.base_revision != 0 || value.is_none() {
            return Err(BackendError::Conflict(
                "workspace record does not exist".into(),
            ));
        }
        let count: i64 = tx
            .query_one(
                "SELECT count(*) FROM workspace_records WHERE user_id=$1",
                &[&user_id],
            )
            .await?
            .get(0);
        if count >= RECORD_LIMIT {
            return Err(BackendError::Conflict(
                "workspace record limit reached".into(),
            ));
        }
    }
    let revision = input
        .base_revision
        .checked_add(1)
        .ok_or(BackendError::Invalid("invalid revision".into()))?;
    let row = tx.query_one("INSERT INTO workspace_records(user_id,kind,id,revision,value) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,kind,id) DO UPDATE SET revision=EXCLUDED.revision,value=EXCLUDED.value,updated_at=now() RETURNING kind,id,revision,value,updated_at", &[&user_id,&kind,&id,&revision,&value]).await?;
    Ok(record(&row))
}

fn asset(row: &Row) -> Value {
    json!({"id":row.get::<_,Uuid>(0),"name":row.get::<_,String>(1),
        "contentType":row.get::<_,String>(2),"sizeBytes":row.get::<_,i32>(3),
        "createdAt":row.get::<_,chrono::DateTime<chrono::Utc>>(4)})
}

pub async fn assets(
    State(s): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    let conn = s.db.connection().await?;
    let rows = conn.query("SELECT id,name,content_type,octet_length(bytes),created_at FROM workspace_assets WHERE user_id=$1 ORDER BY created_at DESC,id", &[&user.id]).await?;
    Ok(Json(
        json!({"entries":rows.iter().map(asset).collect::<Vec<_>>()}),
    ))
}

pub async fn upload(
    State(s): State<AppState>,
    headers: HeaderMap,
    data: Bytes,
) -> Result<(StatusCode, Json<Value>), BackendError> {
    let user = current_user(&s, &headers).await?;
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let format = match content_type {
        "image/png" => image::ImageFormat::Png,
        "image/jpeg" => image::ImageFormat::Jpeg,
        "image/webp" => image::ImageFormat::WebP,
        _ => return Err(BackendError::Invalid("expected PNG, JPEG or WebP".into())),
    };
    let name = headers
        .get("x-asset-name")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("image");
    if name.len() > 240
        || name
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\')
    {
        return Err(BackendError::Invalid("invalid image name".into()));
    }
    let dimensions = image::ImageReader::with_format(std::io::Cursor::new(data.as_ref()), format)
        .into_dimensions()
        .map_err(|_| BackendError::Invalid("invalid image".into()))?;
    if u64::from(dimensions.0) * u64::from(dimensions.1) > 16_000_000 {
        return Err(BackendError::Invalid("image exceeds 16 megapixels".into()));
    }
    let mut conn = s.db.connection().await?;
    let tx = conn.transaction().await?;
    tx.query_one(
        "SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE",
        &[&user.id],
    )
    .await?;
    let usage = tx.query_one("SELECT count(*),COALESCE(sum(octet_length(bytes)),0) FROM workspace_assets WHERE user_id=$1", &[&user.id]).await?;
    if usage.get::<_, i64>(0) >= RECORD_LIMIT
        || usage.get::<_, i64>(1) + data.len() as i64 > ASSET_QUOTA
    {
        return Err(BackendError::Conflict(
            "workspace asset quota reached".into(),
        ));
    }
    let row = tx.query_one("INSERT INTO workspace_assets(user_id,id,name,content_type,bytes) VALUES($1,$2,$3,$4,$5) RETURNING id,name,content_type,octet_length(bytes),created_at", &[&user.id,&Uuid::new_v4(),&name,&content_type,&data.as_ref()]).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(asset(&row))))
}

pub async fn download(
    State(s): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<([(header::HeaderName, String); 2], Vec<u8>), BackendError> {
    let user = current_user(&s, &headers).await?;
    let conn = s.db.connection().await?;
    let row = conn
        .query_opt(
            "SELECT content_type,bytes FROM workspace_assets WHERE user_id=$1 AND id=$2",
            &[&user.id, &id],
        )
        .await?
        .ok_or(BackendError::NotFound)?;
    Ok((
        [
            (header::CONTENT_TYPE, row.get(0)),
            (header::CONTENT_DISPOSITION, "attachment".into()),
        ],
        row.get(1),
    ))
}

pub async fn delete_asset(
    State(s): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, BackendError> {
    let user = current_user(&s, &headers).await?;
    let mut conn = s.db.connection().await?;
    let tx = conn.transaction().await?;
    lock_workspace(&tx, user.id).await?;
    if tx.query_opt("SELECT 1 FROM workspace_records WHERE user_id=$1 AND (value->'cloudAssetIds') ? $2 LIMIT 1",
        &[&user.id,&id.to_string()]).await?.is_some() {
        return Err(BackendError::Conflict("cloud asset is still linked to a workspace record".into()));
    }
    tx.execute(
        "DELETE FROM workspace_assets WHERE user_id=$1 AND id=$2",
        &[&user.id, &id],
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
