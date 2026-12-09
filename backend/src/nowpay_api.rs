use crate::{
    alipay_nowpay::{self, Attempt, Beneficiary, APP, PRODUCT},
    alipay_oauth::keys_from_files,
    api::current_user,
    db::Db,
    error::BackendError,
    gateway::GatewayKeys,
    AppState,
};
use axum::{extract::State, http::HeaderMap, Json};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

async fn access(state: &AppState, headers: &HeaderMap) -> Result<Option<Uuid>, BackendError> {
    let user = current_user(state, headers).await?;
    if state.config.environment != "production"
        || user.role != "user"
        || std::env::var("ALIPAY_NOWPAY_DISPATCH_ENABLED").as_deref() != Ok("true")
    {
        return Ok(None);
    }
    let pilot = std::env::var("ALIPAY_NOWPAY_PILOT_USER_ID")
        .ok()
        .and_then(|id| Uuid::parse_str(&id).ok());
    Ok((pilot == Some(user.id)).then_some(user.id))
}

pub(crate) fn keys() -> Result<GatewayKeys, BackendError> {
    let private =
        std::env::var_os("ALIPAY_NOWPAY_PRIVATE_KEY_FILE").ok_or(BackendError::Unavailable)?;
    let platform =
        std::env::var_os("ALIPAY_NOWPAY_PLATFORM_KEY_FILE").ok_or(BackendError::Unavailable)?;
    keys_from_files(APP, Path::new(&private), Path::new(&platform))
}

pub(crate) fn pilot_account(user: Uuid) -> bool {
    std::env::var("ALIPAY_NOWPAY_PILOT_USER_ID")
        .ok()
        .and_then(|id| Uuid::parse_str(&id).ok())
        == Some(user)
}

async fn hosted_balance(user: Uuid) -> Option<i64> {
    let keys = keys().ok()?;
    tokio::time::timeout(
        Duration::from_secs(5),
        alipay_nowpay::quota_query(
            &keys,
            Beneficiary {
                product: PRODUCT,
                user,
            },
        ),
    )
    .await
    .ok()?
    .ok()
}

pub async fn hosted_wallet(db: &Db, user: Uuid) -> Result<Value, BackendError> {
    if !pilot_account(user) {
        return Err(BackendError::Forbidden);
    }
    let (balance, totals) = tokio::join!(hosted_balance(user), async {
        db.connection().await?.query_one(
            "SELECT
               COALESCE(SUM((offer_snapshot->>'credits')::bigint) FILTER
                 (WHERE purpose='purchase' AND status='payment_observed' AND trade_no IS NOT NULL),0)::bigint,
               COALESCE(SUM(amount) FILTER (WHERE purpose='consume' AND status='consumed'),0)::bigint
             FROM alipay_nowpay_attempts WHERE user_id=$1 AND app_id=$2 AND product_id=$3",
            &[&user, &APP, &PRODUCT],
        ).await.map_err(BackendError::from)
    });
    let totals = totals?;
    Ok(json!({
        "source":"alipay_ai_pay",
        "available":balance,
        "quotaUnit":"POINT",
        "frozen":0,
        "consumed":totals.get::<_,i64>(1),
        "recharged":totals.get::<_,i64>(0),
        "aiConsumptionEnabled":ai_enabled()
    }))
}

pub(crate) fn ai_enabled() -> bool {
    std::env::var("ALIPAY_NOWPAY_DISPATCH_ENABLED").as_deref() == Ok("true")
        && std::env::var("ALIPAY_NOWPAY_AI_PILOT_ENABLED").as_deref() == Ok("true")
}

fn purchase_approved() -> bool {
    std::env::var("ALIPAY_NOWPAY_PURCHASE_APPROVED").as_deref() == Ok("true")
}

fn repeat_purchases_approved() -> bool {
    purchase_approved()
        && std::env::var("ALIPAY_NOWPAY_REPEAT_PURCHASES_ENABLED").as_deref() == Ok("true")
}

pub async fn overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let Some(user) = access(&state, &headers).await? else {
        return Ok(Json(json!({"enabled":false})));
    };
    state
        .db
        .rate_limit(&format!("nowpay-read:{user}"), 12, 60)
        .await?;
    let conn = state.db.connection().await?;
    let catalog: Value = conn.query_opt(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('sku', p.metadata_json->>'sku',
            'skuVersion',p.sku_version,'amountMinor',p.amount_minor,'credits',p.credits)
            ORDER BY p.amount_minor), '[]'::jsonb)
         FROM billing_products p JOIN alipay_sku_mappings m USING(sku_version)
         JOIN billing_products approved ON approved.metadata_json->>'sku'=p.metadata_json->>'sku'
           AND approved.metadata_json->>'catalogVersion'='zhishuverse-credits-v1'
           AND NOT (approved.metadata_json ? 'channelCatalogVersion')
         WHERE m.app_id=$1 AND m.out_product_id=$2 AND p.metadata_json->>'channelCatalogVersion'='zsverse-nowpay-v1'
           AND m.amount_minor=p.amount_minor AND p.amount_minor=approved.amount_minor
           AND p.credits=approved.credits AND p.bonus_credits=0
           AND p.currency='CNY' AND m.currency=p.currency
         HAVING count(DISTINCT p.metadata_json->>'sku')=5
           AND count(DISTINCT m.alipay_sku_id)=5 AND count(DISTINCT m.merchant_id)=1",
        &[&APP,&PRODUCT],
    ).await?.map(|row| row.get(0)).unwrap_or(Value::Null);
    if catalog.as_array().is_none_or(|offers| offers.len() != 5) {
        return Ok(Json(json!({"enabled":false})));
    }
    let orders: Value = conn.query_one(
        "SELECT coalesce(jsonb_agg(to_jsonb(recent) ORDER BY recent.\"createdAt\" DESC), '[]'::jsonb)
         FROM (SELECT business_id AS id, status, offer_snapshot AS offer, created_at AS \"createdAt\"
         FROM alipay_nowpay_attempts WHERE user_id=$1 AND app_id=$2 AND product_id=$3 AND purpose='purchase'
         ORDER BY created_at DESC LIMIT 20) recent", &[&user,&APP,&PRODUCT],
    ).await?.get(0);
    drop(conn);
    let balance = hosted_balance(user).await;
    let repeat = repeat_purchases_approved();
    Ok(Json(
        json!({"enabled":true,"catalog":catalog,"orders":orders,"balance":balance,
                   "purchaseApproved":purchase_approved(),"repeatPurchases":repeat,
                   "purchaseSkuVersion":(!repeat).then_some("ZV-C100-nowpay-v1")}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PurchaseInput {
    sku_version: String,
    order_id: Option<Uuid>,
}

pub async fn create(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<PurchaseInput>,
) -> Result<Json<Value>, BackendError> {
    let user = access(&state, &headers)
        .await?
        .ok_or(BackendError::Forbidden)?;
    if let Some(order_id) = input.order_id {
        if !repeat_purchases_approved() || order_id.is_nil() || order_id == user {
            return Err(BackendError::Forbidden);
        }
        return Ok(Json(
            create_mapped_purchase(&state.db, user, order_id, &input.sku_version).await?,
        ));
    }
    if !purchase_approved() || input.sku_version != "ZV-C100-nowpay-v1" {
        return Err(BackendError::Forbidden);
    }
    Ok(Json(create_pilot_purchase(&state.db, user).await?))
}

async fn create_mapped_purchase(
    db: &Db,
    user: Uuid,
    order_id: Uuid,
    sku_version: &str,
) -> Result<Value, BackendError> {
    db.rate_limit(&format!("nowpay-purchase:{user}"), 5, 60)
        .await?;
    let keys = keys()?;
    let entry = prepare_mapped_purchase(db, user, order_id, sku_version).await?;
    dispatch_purchase(db, &keys, &entry, order_id).await
}

async fn prepare_mapped_purchase(
    db: &Db,
    user: Uuid,
    order_id: Uuid,
    sku_version: &str,
) -> Result<alipay_nowpay::JournalEntry, BackendError> {
    let mut connection = db.connection().await?;
    let tx = connection.transaction().await?;
    crate::commerce::lock_account(&tx, user).await?;
    let row = tx.query_opt(
        "SELECT m.alipay_sku_id, jsonb_build_object('skuVersion',p.sku_version,'amountMinor',p.amount_minor,
           'currency',p.currency,'credits',p.credits,'bonusCredits',p.bonus_credits,'catalogVersion','zsverse-nowpay-v1')
         FROM billing_products p JOIN alipay_sku_mappings m USING(sku_version)
         JOIN billing_products approved ON approved.metadata_json->>'sku'=p.metadata_json->>'sku'
           AND approved.metadata_json->>'catalogVersion'='zhishuverse-credits-v1'
           AND NOT (approved.metadata_json ? 'channelCatalogVersion')
         WHERE m.app_id=$1 AND m.out_product_id=$2 AND p.sku_version=$3
           AND p.kind='credit_pack' AND p.metadata_json->>'channelCatalogVersion'='zsverse-nowpay-v1'
           AND p.amount_minor=approved.amount_minor AND p.credits=approved.credits
           AND m.amount_minor=p.amount_minor AND m.currency='CNY' AND p.currency='CNY' AND p.bonus_credits=0",
        &[&APP, &PRODUCT, &sku_version],
    ).await?.ok_or(BackendError::NotFound)?;
    let sku: String = row.get(0);
    let snapshot: Value = row.get(1);
    if tx.query_opt(
        "SELECT 1 FROM alipay_nowpay_attempts WHERE user_id=$1 AND purpose='purchase'
         AND app_id=$2 AND product_id=$3 AND business_id<>$4 AND status IN ('prepared','unknown','waiting') LIMIT 1",
        &[&user, &APP, &PRODUCT, &order_id],
    ).await?.is_some() {
        return Err(BackendError::Conflict("resolve the pending purchase first".into()));
    }
    if tx.query_opt(
        "INSERT INTO alipay_nowpay_attempts AS a(request_id,app_id,product_id,user_id,purpose,business_id,sku_id,offer_snapshot)
         VALUES ($1,$2,$3,$4,'purchase',$5,$6,$7)
         ON CONFLICT(purpose,business_id) DO UPDATE SET request_id=a.request_id
         WHERE a.app_id=$2 AND a.product_id=$3 AND a.user_id=$4 AND a.sku_id=$6 AND a.offer_snapshot=$7
         RETURNING request_id",
        &[&Uuid::new_v4(), &APP, &PRODUCT, &user, &order_id, &sku, &snapshot],
    ).await?.is_none() {
        return Err(BackendError::Conflict("purchase request does not match original parameters".into()));
    }
    tx.commit().await?;
    drop(connection);
    db.prepare_nowpay(Attempt {
        app_id: APP.into(),
        product: PRODUCT.into(),
        user,
        purpose: "purchase",
        business_id: order_id,
        sku: Some(sku),
        amount: None,
    })
    .await
}

pub async fn create_pilot_purchase(db: &Db, user: Uuid) -> Result<Value, BackendError> {
    if !pilot_account(user) || !purchase_approved() || repeat_purchases_approved() {
        return Err(BackendError::Forbidden);
    }
    db.rate_limit(&format!("nowpay-purchase:{user}"), 5, 60)
        .await?;
    let keys = keys()?;
    let conn = db.connection().await?;
    let row = conn.query_opt(
        "SELECT m.alipay_sku_id, jsonb_build_object('skuVersion',p.sku_version,'amountMinor',p.amount_minor,
          'currency',p.currency,'credits',p.credits,'bonusCredits',p.bonus_credits,'catalogVersion','zsverse-nowpay-v1')
         FROM alipay_sku_mappings m JOIN billing_products p USING(sku_version)
         WHERE m.app_id=$1 AND m.out_product_id=$2 AND p.sku_version=$3
         AND p.amount_minor=990 AND p.credits=100 AND p.currency='CNY' AND p.bonus_credits=0",
        &[&APP,&PRODUCT,&"ZV-C100-nowpay-v1"],
    ).await?.ok_or(BackendError::Unavailable)?;
    drop(conn);
    let entry = db
        .prepare_nowpay(Attempt {
            app_id: APP.into(),
            product: PRODUCT.into(),
            user,
            purpose: "purchase",
            // The controlled pilot authorizes one purchase entry per account.
            business_id: user,
            sku: Some(row.get(0)),
            amount: None,
        })
        .await?;
    let snapshot: Value = row.get(1);
    db.connection().await?.execute(
        "UPDATE alipay_nowpay_attempts SET offer_snapshot=$2 WHERE request_id=$1 AND offer_snapshot IS NULL",
        &[&entry.request_id(),&snapshot],
    ).await?;
    dispatch_purchase(db, &keys, &entry, user).await
}

async fn dispatch_purchase(
    db: &Db,
    keys: &GatewayKeys,
    entry: &alipay_nowpay::JournalEntry,
    id: Uuid,
) -> Result<Value, BackendError> {
    if entry.purchase_entry(db).await?.is_none() {
        match entry.dispatch(db, keys).await {
            Ok(()) | Err(BackendError::Conflict(_)) => {}
            Err(error) => return Err(error),
        }
    }
    let status = entry.purchase_status(db).await?;
    let purchase_entry = if status == "payment_observed" {
        None
    } else {
        entry.purchase_entry(db).await?
    };
    Ok(json!({"id":id,"status":status,"entry":purchase_entry}))
}

pub async fn refresh(
    State(state): State<AppState>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = access(&state, &headers)
        .await?
        .ok_or(BackendError::Forbidden)?;
    Ok(Json(refresh_pilot_purchase(&state.db, user, id).await?))
}

pub async fn refresh_pilot_purchase(db: &Db, user: Uuid, id: Uuid) -> Result<Value, BackendError> {
    if !pilot_account(user) {
        return Err(BackendError::Forbidden);
    }
    db.rate_limit(&format!("nowpay-refresh:{user}"), 10, 60)
        .await?;
    let sku: String = db
        .connection()
        .await?
        .query_opt(
            "SELECT sku_id FROM alipay_nowpay_attempts WHERE purpose='purchase' AND business_id=$1
         AND user_id=$2 AND app_id=$3 AND product_id=$4",
            &[&id, &user, &APP, &PRODUCT],
        )
        .await?
        .ok_or(BackendError::NotFound)?
        .get(0);
    let entry = db
        .prepare_nowpay(Attempt {
            app_id: APP.into(),
            product: PRODUCT.into(),
            user,
            purpose: "purchase",
            business_id: id,
            sku: Some(sku),
            amount: None,
        })
        .await?;
    let keys = keys()?;
    entry.reconcile(db, &keys).await?;
    let balance = hosted_balance(user).await;
    Ok(json!({"id":id,"status":entry.purchase_status(db).await?,"balance":balance}))
}

/// Production operator command for the original authorized one-off purchase.
pub async fn operate_pilot_purchase(
    db: &Db,
    fingerprint: &str,
    create: bool,
) -> Result<Value, BackendError> {
    let user = std::env::var("ALIPAY_NOWPAY_PILOT_USER_ID")
        .ok()
        .and_then(|id| Uuid::parse_str(&id).ok())
        .ok_or(BackendError::Forbidden)?;
    if crate::db::digest(&user.to_string()) != fingerprint
        || std::env::var("APP_ENV").as_deref() != Ok("production")
        || std::env::var("ALIPAY_NOWPAY_DISPATCH_ENABLED").as_deref() != Ok("true")
    {
        return Err(BackendError::Forbidden);
    }
    let conn = db.connection().await?;
    let valid = conn.query_opt(
        "SELECT u.id FROM users u CROSS JOIN alipay_sku_mappings m JOIN billing_products p USING(sku_version)
        WHERE u.id=$1 AND u.role='user' AND u.status='active' AND u.email NOT LIKE '%@example.test'
        AND NOT u.must_change_password AND m.app_id=$2 AND m.out_product_id=$3
        AND m.merchant_id='2088000000000000' AND m.alipay_sku_id='S0806000000000000'
        AND p.sku_version='ZV-C100-nowpay-v1' AND m.amount_minor=990 AND p.amount_minor=990
        AND m.currency='CNY' AND p.currency='CNY' AND p.credits=100 AND p.bonus_credits=0
        AND p.metadata_json->>'channelCatalogVersion'='zsverse-nowpay-v1'
        AND NOT EXISTS (SELECT 1 FROM alipay_nowpay_attempts a WHERE a.user_id=u.id
          AND a.purpose='purchase' AND (a.business_id<>u.id OR a.app_id<>$2 OR a.product_id<>$3
          OR a.sku_id IS DISTINCT FROM m.alipay_sku_id))",
        &[&user,&APP,&PRODUCT],
    ).await?.is_some();
    drop(conn);
    if !valid {
        return Err(BackendError::Forbidden);
    }
    let mut result = if create {
        create_pilot_purchase(db, user).await?
    } else {
        refresh_pilot_purchase(db, user, user).await?
    };
    if let Some(value) = result.as_object_mut() {
        value.remove("id");
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requires marked local PostgreSQL test database"]
    async fn repeat_purchase_reuses_request_and_blocks_concurrent_orders() {
        let db = Db::connect(&std::env::var("TEST_DATABASE_URL").unwrap())
            .await
            .unwrap();
        db.migrate().await.unwrap();
        db.connection()
            .await
            .unwrap()
            .execute(
                "INSERT INTO alipay_sku_mappings(sku_version,merchant_id,app_id,out_product_id,
                alipay_sku_id,amount_minor,currency,approval_reference,reviewed_terms)
             SELECT sku_version,'test-merchant',$1,$2,'fixture-' || sku_version,
                amount_minor,'CNY','isolated-repeat-purchase-test','{}'::jsonb
             FROM billing_products WHERE sku_version IN ('ZV-C100-nowpay-v1','ZV-C500-nowpay-v1')
             ON CONFLICT(sku_version) DO NOTHING",
                &[&APP, &PRODUCT],
            )
            .await
            .unwrap();
        let user = db
            .register(
                &format!("repeat-{}@example.test", Uuid::new_v4().simple()),
                "isolated-repeat-test-password",
            )
            .await
            .unwrap();
        let first = Uuid::new_v4();
        let second = Uuid::new_v4();
        let (a, b) = tokio::join!(
            prepare_mapped_purchase(&db, user.id, first, "ZV-C100-nowpay-v1"),
            prepare_mapped_purchase(&db, user.id, second, "ZV-C100-nowpay-v1"),
        );
        let (id, original) = match (a, b) {
            (Ok(entry), Err(BackendError::Conflict(_))) => (first, entry),
            (Err(BackendError::Conflict(_)), Ok(entry)) => (second, entry),
            _ => panic!("only one pending order should be prepared"),
        };
        let replay = prepare_mapped_purchase(&db, user.id, id, "ZV-C100-nowpay-v1")
            .await
            .unwrap();
        assert_eq!(replay.request_id(), original.request_id());
        assert!(matches!(
            prepare_mapped_purchase(&db, user.id, id, "ZV-C500-nowpay-v1").await,
            Err(BackendError::Conflict(_))
        ));
        assert_eq!(db.balance(user.id).await.unwrap().available, 0);
    }
}
