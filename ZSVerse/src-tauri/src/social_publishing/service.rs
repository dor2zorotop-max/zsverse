use super::domain::*;
use crate::{
    acquisition::{
        domain::{validate_text, AcquisitionContentItem, SocialPostStatus},
        library,
        service::SocialPostService,
    },
    error::AppError,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub(super) fn invalid(key: &str) -> AppError {
    AppError::new("SOCIAL_PUBLISH_INVALID", &format!("c2.errors.{key}"), None)
}
pub(super) fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn status(connection: &Connection, id: &str) -> Result<SocialPublishStatus, AppError> {
    let post = SocialPostService::get(connection, id)?.post;
    let queued:bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM social_publish_state WHERE social_post_id=?1 AND queued_at IS NOT NULL)",[id],|r|r.get(0))?;
    Ok(match post.status {
        SocialPostStatus::Published => SocialPublishStatus::Published,
        SocialPostStatus::Archived => SocialPublishStatus::Archived,
        SocialPostStatus::Ready if queued => SocialPublishStatus::Queued,
        SocialPostStatus::Ready => SocialPublishStatus::Ready,
        SocialPostStatus::Draft | SocialPostStatus::Reviewed => SocialPublishStatus::Draft,
    })
}

pub fn get(connection: &Connection, id: &str) -> Result<SocialPublishDetail, AppError> {
    let content = library::social_detail(connection, id)?;
    let state=connection.query_row("SELECT queued_at,published_url,last_exported_at,last_exported_revision FROM social_publish_state WHERE social_post_id=?1",[id],|r|Ok((r.get::<_,Option<String>>(0)?,r.get::<_,Option<String>>(1)?,r.get::<_,Option<String>>(2)?,r.get::<_,Option<String>>(3)?))).optional()?.unwrap_or_default();
    let mut stmt=connection.prepare("SELECT asset_id,role FROM social_post_assets p JOIN assets a ON a.id=p.asset_id WHERE social_post_id=?1 AND a.asset_type='image' ORDER BY asset_id")?;
    let assets = stmt
        .query_map([id], |r| {
            Ok(SocialPublishAsset {
                asset_id: r.get(0)?,
                role: if r.get::<_, String>(1)? == "xhs_cover" {
                    SocialAssetRole::XhsCover
                } else {
                    SocialAssetRole::XhsCarousel
                },
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut stmt=connection.prepare("SELECT id,event_type,event_at,published_url,metadata_json FROM social_publish_events WHERE social_post_id=?1 ORDER BY rowid DESC")?;
    let events = stmt
        .query_map([id], |r| {
            let metadata: Option<String> = r.get(4)?;
            Ok(SocialPublishEvent {
                id: r.get(0)?,
                event_type: r.get(1)?,
                event_at: r.get(2)?,
                published_url: r.get(3)?,
                metadata: metadata
                    .map(|s| serde_json::from_str(&s))
                    .transpose()
                    .map_err(|e| {
                        rusqlite::Error::FromSqlConversionFailure(
                            4,
                            rusqlite::types::Type::Text,
                            Box::new(e),
                        )
                    })?
                    .unwrap_or(Value::Null),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let publish_status = status(connection, id)?;
    let mut item = AcquisitionContentItem::from(content.detail.post.clone());
    item.status = publish_status.as_str().into();
    let hashtags = content
        .record
        .draft
        .tags
        .iter()
        .map(|tag| format!("#{}", tag.trim().trim_start_matches('#')))
        .collect::<Vec<_>>()
        .join(" ");
    let mut result = SocialPublishDetail {
        item,
        status: publish_status,
        body: content.detail.post.body,
        hashtags,
        published_at: content.detail.post.published_at,
        published_url: state.1,
        queued_at: state.0,
        last_exported_at: state.2,
        export_outdated: false,
        assets,
        sources: content.sources,
        events,
    };
    result.export_outdated = state.3.is_some_and(|r| r != revision(&result));
    Ok(result)
}

pub fn list(connection: &Connection) -> Result<Vec<SocialPublishDetail>, AppError> {
    SocialPostService::list(connection)?
        .iter()
        .map(|post| get(connection, &post.id))
        .collect()
}

pub(super) fn revision(detail: &SocialPublishDetail) -> String {
    let value = json!({"title":detail.item.title,"body":detail.body,"hashtags":detail.hashtags,"status":detail.status,"assets":detail.assets,"sources":detail.sources});
    Sha256::digest(value.to_string().as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn validate_ready(connection: &Connection, id: &str) -> Result<(), AppError> {
    let content = library::social_detail(connection, id)?;
    let post = &content.detail.post;
    validate_text(&post.title, "title", true, 240).map_err(|_| invalid("notReady"))?;
    validate_text(&post.body, "body", true, 20000).map_err(|_| invalid("notReady"))?;
    let selected: Vec<_> = content
        .detail
        .variants
        .iter()
        .filter(|v| v.is_selected)
        .collect();
    if selected.len() != 1 || selected[0].content.trim() != post.title.trim() {
        return Err(invalid("titleSelection"));
    }
    if content.record.draft.tags.len() > 30 {
        return Err(invalid("notReady"));
    }
    for tag in &content.record.draft.tags {
        validate_text(tag.trim().trim_start_matches('#'), "hashtag", true, 120)
            .map_err(|_| invalid("notReady"))?;
    }
    // Images and ImageBrief intentionally do not participate in readiness.
    Ok(())
}

pub(super) fn event(
    connection: &Connection,
    id: &str,
    kind: &str,
    url: Option<&str>,
    metadata: Value,
) -> Result<(), AppError> {
    connection.execute("INSERT INTO social_publish_events(id,social_post_id,event_type,event_at,published_url,metadata_json,created_at) VALUES (?1,?2,?3,?4,?5,?6,?4)",params![uuid::Uuid::new_v4().to_string(),id,kind,now(),url,metadata.to_string()])?;
    Ok(())
}

pub fn transition(
    connection: &Connection,
    id: &str,
    action: SocialPublishAction,
    confirmed: bool,
) -> Result<SocialPublishDetail, AppError> {
    if !confirmed {
        return Err(invalid("confirmation"));
    }
    let current = get(connection, id)?;
    let tx = connection.unchecked_transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO social_publish_state(social_post_id) VALUES (?1)",
        [id],
    )?;
    match action {
        SocialPublishAction::Prepare => {
            if current.status == SocialPublishStatus::Ready {
                return get(connection, id);
            }
            if current.status != SocialPublishStatus::Draft {
                return Err(invalid("state"));
            }
            validate_ready(&tx, id)?;
            tx.execute(
                "UPDATE social_posts SET status='ready',updated_at=?2 WHERE id=?1",
                params![id, now()],
            )?;
            event(&tx, id, "prepared", None, json!({}))?;
        }
        SocialPublishAction::Queue => {
            if current.status == SocialPublishStatus::Queued {
                return get(connection, id);
            }
            if current.status != SocialPublishStatus::Ready {
                return Err(invalid("state"));
            }
            validate_ready(&tx, id)?;
            tx.execute(
                "UPDATE social_publish_state SET queued_at=?2 WHERE social_post_id=?1",
                params![id, now()],
            )?;
            event(&tx, id, "queued", None, json!({}))?;
        }
        SocialPublishAction::ReopenDraft => {
            if !matches!(
                current.status,
                SocialPublishStatus::Ready | SocialPublishStatus::Queued
            ) {
                return Err(invalid("state"));
            }
            tx.execute(
                "UPDATE social_posts SET status='draft',updated_at=?2 WHERE id=?1",
                params![id, now()],
            )?;
            tx.execute(
                "UPDATE social_publish_state SET queued_at=NULL WHERE social_post_id=?1",
                [id],
            )?;
            event(
                &tx,
                id,
                "draft_reopened",
                None,
                json!({"previousStatus":current.status}),
            )?;
        }
        SocialPublishAction::RevertPublication => {
            if current.status != SocialPublishStatus::Published {
                return Err(invalid("state"));
            }
            tx.execute("UPDATE social_posts SET status='ready',published_at=NULL,updated_at=?2 WHERE id=?1",params![id,now()])?;
            tx.execute(
                "UPDATE social_publish_state SET published_url=NULL WHERE social_post_id=?1",
                [id],
            )?;
            event(
                &tx,
                id,
                "publication_reverted",
                current.published_url.as_deref(),
                json!({"previousPublishedAt":current.published_at,"restoredStatus":if current.queued_at.is_some(){"queued"}else{"ready"}}),
            )?;
        }
    }
    tx.commit()?;
    get(connection, id)
}

pub fn publication(
    connection: &Connection,
    input: PublicationInput,
) -> Result<SocialPublishDetail, AppError> {
    if !input.confirmed {
        return Err(invalid("confirmation"));
    }
    let current = get(connection, &input.id)?;
    if !matches!(
        current.status,
        SocialPublishStatus::Ready | SocialPublishStatus::Queued | SocialPublishStatus::Published
    ) {
        return Err(invalid("state"));
    }
    let time = chrono::DateTime::parse_from_rfc3339(&input.published_at)
        .map_err(|_| invalid("date"))?
        .with_timezone(&chrono::Utc)
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let url = input
        .published_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty());
    if let Some(url) = url {
        let parsed = reqwest::Url::parse(url).map_err(|_| invalid("url"))?;
        if url.len() > 2000
            || !matches!(parsed.scheme(), "http" | "https")
            || parsed.host_str().is_none()
            || !parsed.username().is_empty()
            || parsed.password().is_some()
        {
            return Err(invalid("url"));
        }
    }
    let kind = if current.status == SocialPublishStatus::Published {
        "publication_corrected"
    } else {
        "marked_published"
    };
    let tx = connection.unchecked_transaction()?;
    tx.execute(
        "INSERT OR IGNORE INTO social_publish_state(social_post_id) VALUES (?1)",
        [&input.id],
    )?;
    tx.execute(
        "UPDATE social_publish_state SET published_url=?2 WHERE social_post_id=?1",
        params![input.id, url],
    )?;
    tx.execute(
        "UPDATE social_posts SET status='published',published_at=?2,updated_at=?3 WHERE id=?1",
        params![input.id, time, now()],
    )?;
    event(
        &tx,
        &input.id,
        kind,
        url,
        json!({"publishedAt":time,"previousPublishedAt":current.published_at,"previousPublishedUrl":current.published_url}),
    )?;
    tx.commit()?;
    get(connection, &input.id)
}

pub fn set_asset_role(
    connection: &Connection,
    id: &str,
    asset_id: &str,
    role: Option<SocialAssetRole>,
) -> Result<SocialPublishDetail, AppError> {
    if matches!(
        status(connection, id)?,
        SocialPublishStatus::Published | SocialPublishStatus::Archived
    ) {
        return Err(invalid("state"));
    }
    let tx = connection.unchecked_transaction()?;
    if let Some(role) = role {
        let image:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM assets WHERE id=?1 AND asset_type='image' AND mime_type IN ('image/png','image/jpeg','image/webp'))",[asset_id],|r|r.get(0))?;
        if !image {
            return Err(invalid("asset"));
        }
        if role == SocialAssetRole::XhsCover {
            tx.execute("UPDATE social_post_assets SET role='xhs_carousel' WHERE social_post_id=?1 AND role='xhs_cover'",[id])?;
        }
        tx.execute("INSERT INTO social_post_assets(social_post_id,asset_id,role) VALUES (?1,?2,?3) ON CONFLICT(social_post_id,asset_id) DO UPDATE SET role=excluded.role",params![id,asset_id,role.as_str()])?;
    } else {
        tx.execute(
            "DELETE FROM social_post_assets WHERE social_post_id=?1 AND asset_id=?2",
            params![id, asset_id],
        )?;
    }
    tx.execute(
        "UPDATE social_posts SET updated_at=?2 WHERE id=?1",
        params![id, now()],
    )?;
    tx.commit()?;
    get(connection, id)
}
