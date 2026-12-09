use super::ControlState;
use crate::error::BackendError;
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

const PAGE_SIZE: i64 = 40;

#[derive(Deserialize)]
pub(super) struct Filter {
    #[serde(default)]
    offset: i64,
    user: Option<Uuid>,
}

pub(super) async fn report(
    State(state): State<ControlState>,
    Path(section): Path<String>,
    Query(filter): Query<Filter>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    state.require_owner(&headers).await?;
    if !(0..=100_000).contains(&filter.offset) {
        return Err(BackendError::Invalid("report offset out of range".into()));
    }
    let conn = state.db.connection().await?;
    let mut response = match section.as_str() {
        "overview" => {
            let value: Value = conn.query_one(REVENUE, &[&state.production]).await?.get(0);
            value
        }
        "orders" => paged(&conn, ORDERS, &filter).await?,
        "users" => paged(&conn, USERS, &filter).await?,
        "ledger" => paged(&conn, LEDGER, &filter).await?,
        "usage" => paged(&conn, USAGE, &filter).await?,
        "models" => conn.query_one(MODELS, &[]).await?.get(0),
        "trends" => conn.query_one(TRENDS, &[]).await?.get(0),
        "payments" => paged(&conn, PAYMENTS, &filter).await?,
        "audit" => paged(&conn, AUDIT, &filter).await?,
        "system" => {
            let row = conn.query_one("SELECT now(), pg_is_in_recovery(), (SELECT max(version) FROM backend_migrations)", &[]).await?;
            json!({
                "database":"ready",
                "databaseTime":row.get::<_, chrono::DateTime<chrono::Utc>>(0),
                "replica":row.get::<_, bool>(1),
                "migrationVersion":row.get::<_, Option<i32>>(2),
                "controlUptimeSeconds":state.started.elapsed().as_secs(),
                "pool":state.db.pool_status(),
                "environment":if state.production { "production" } else { "test" },
                "officialProviderBalance":null,
                "callbackIngressCoverage":"verified exchange and reconciliation records only"
            })
        }
        _ => return Err(BackendError::NotFound),
    };
    if let Some(object) = response.as_object_mut() {
        object.insert("asOf".into(), json!(chrono::Utc::now()));
        object.insert(
            "environment".into(),
            json!(if state.production {
                "production"
            } else {
                "test"
            }),
        );
    }
    if !state.production && section == "orders" {
        if let Some(entries) = response["entries"].as_array_mut() {
            for order in entries {
                if let Some(transactions) = order["gatewayTransactions"].as_array_mut() {
                    for transaction in transactions {
                        transaction["provenance"] = json!("test");
                    }
                }
            }
        }
    }
    Ok(Json(response))
}

async fn paged(
    conn: &tokio_postgres::Client,
    sql: &str,
    filter: &Filter,
) -> Result<Value, BackendError> {
    let limit = PAGE_SIZE + 1;
    let rows = conn
        .query(sql, &[&filter.user, &limit, &filter.offset])
        .await?;
    let has_more = rows.len() as i64 > PAGE_SIZE;
    let entries: Vec<Value> = rows
        .into_iter()
        .take(PAGE_SIZE as usize)
        .map(|row| row.get(0))
        .collect();
    Ok(json!({"entries":entries,"nextOffset":has_more.then_some(filter.offset+PAGE_SIZE)}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ModelToggle {
    enabled: bool,
    revision: i64,
    reason: String,
}

pub(super) async fn set_provider_enabled(
    State(state): State<ControlState>,
    Path(operation): Path<String>,
    headers: HeaderMap,
    Json(change): Json<ModelToggle>,
) -> Result<StatusCode, BackendError> {
    let owner = state.require_owner(&headers).await?;
    let reason = change.reason.trim();
    if !(5..=500).contains(&reason.chars().count()) || change.revision < 1 {
        return Err(BackendError::Invalid(
            "provide a 5–500 character reason and a revision".into(),
        ));
    }
    let mut conn = state.db.connection().await?;
    let tx = conn.transaction().await?;
    if tx.query_opt("SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' AND NOT must_change_password FOR SHARE", &[&owner]).await?.is_none() {
        return Err(BackendError::Forbidden);
    }
    let row = tx
        .query_opt(
            "SELECT enabled, revision, profile FROM provider_models WHERE operation=$1 FOR UPDATE",
            &[&operation],
        )
        .await?
        .ok_or(BackendError::NotFound)?;
    let enabled: bool = row.get(0);
    let revision: i64 = row.get(1);
    let profile: String = row.get(2);
    if revision != change.revision {
        return Err(BackendError::Conflict(
            "model was updated; reload its configuration".into(),
        ));
    }
    // The existing deployment approval controls authorization and quotas. This switch can pause a live model.
    if change.enabled && (state.production || profile == "hosted") {
        return Err(BackendError::Forbidden);
    }
    if enabled != change.enabled {
        tx.execute(
            "UPDATE provider_models SET enabled=$2,revision=revision+1 WHERE operation=$1",
            &[&operation, &change.enabled],
        )
        .await?;
        crate::admin::audit(
            &tx,
            Some(owner),
            "control_provider_enabled",
            &operation,
            Some(json!({"enabled":enabled,"revision":revision})),
            Some(json!({"enabled":change.enabled,"revision":revision+1})),
            reason,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

// Cash flow groups only separately identified production captures and completed refunds.
// `paid_verified` also exists in fixture databases and has no value as production provenance.
const REVENUE: &str = r#"
WITH dates AS (
 SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date AS today
), captured AS (
 SELECT g.id AS transaction_id, g.order_id, g.amount, o.credits, o.bonus_credits,
        (event.at AT TIME ZONE 'Asia/Shanghai')::date AS day,
        o.product_snapshot->>'kind' AS kind,
        o.product_snapshot->>'validity_days' AS days
 FROM gateway_transactions g JOIN recharge_orders o ON o.id=g.order_id
 JOIN LATERAL (SELECT min(created_at) AS at FROM gateway_events e WHERE e.transaction_id=g.id AND e.kind='production_paid_verified') event ON event.at IS NOT NULL
 WHERE $1::bool AND g.currency='CNY' AND g.remote_id IS NOT NULL
), flow AS (
 SELECT day, amount, kind, days, credits+bonus_credits AS credits FROM captured
 UNION ALL
 SELECT (event.created_at AT TIME ZONE 'Asia/Shanghai')::date,-refund.amount,c.kind,c.days,0
 FROM captured c JOIN gateway_refunds refund ON refund.transaction_id=c.transaction_id AND refund.state='succeeded'
 JOIN gateway_events event ON event.transaction_id=c.transaction_id AND event.id='refund:'||refund.id::text||':succeeded' AND event.kind='refund_succeeded'
)
SELECT jsonb_build_object(
 'currency','CNY', 'timezone','Asia/Shanghai', 'revenueAvailable', EXISTS(SELECT 1 FROM captured),
 'todayMinor', CASE WHEN EXISTS(SELECT 1 FROM captured) THEN coalesce(sum(amount) FILTER (WHERE day=dates.today),0) END,
 'yesterdayMinor', CASE WHEN EXISTS(SELECT 1 FROM captured) THEN coalesce(sum(amount) FILTER (WHERE day=dates.today-1),0) END,
 'monthMinor', CASE WHEN EXISTS(SELECT 1 FROM captured) THEN coalesce(sum(amount) FILTER (WHERE day>=date_trunc('month', dates.today)::date),0) END,
 'allMinor',sum(amount),
 'creditsSold',coalesce(sum(credits) FILTER (WHERE kind='recharge'),0),
 'monthlyMembershipMinor', coalesce(sum(amount) FILTER (WHERE kind='subscription' AND days IN ('28','29','30','31')),0),
 'annualMembershipMinor', coalesce(sum(amount) FILTER (WHERE kind='subscription' AND days IN ('365','366')),0),
 'otherMembershipMinor', coalesce(sum(amount) FILTER (WHERE kind='subscription' AND NOT coalesce(days IN ('28','29','30','31','365','366'),false)),0),
 'orders',(SELECT count(*) FROM recharge_orders),
 'users',(SELECT count(*) FROM users),
 'pendingPayments',(SELECT count(*) FROM gateway_transactions WHERE state='pending_reconciliation'),
 'pendingAi',(SELECT count(*) FROM ai_tasks WHERE status='pending_reconciliation')
) FROM dates LEFT JOIN flow ON true
"#;

const ORDERS: &str = r#"
SELECT jsonb_build_object('id',o.id,'userId',o.user_id,'sku',o.sku_version,'state',o.state,
 'amountMinor',o.amount_minor,'currency',o.currency,'credits',o.credits,'bonus',o.bonus_credits,
 'createdAt',o.created_at,'paidAt',o.paid_at,'expiresAt',o.expires_at,'paymentMethod',o.payment_method,
 'gatewayTransactions',coalesce((SELECT jsonb_agg(jsonb_build_object('channel',g.channel,'state',g.state,'tradeId',g.remote_id,
 'refundMinor',g.refunded_amount,'provenance',CASE WHEN EXISTS(SELECT 1 FROM gateway_events e WHERE e.transaction_id=g.id AND e.kind='production_paid_verified') THEN 'production' ELSE 'unverified_or_test' END))
 FROM gateway_transactions g WHERE g.order_id=o.id),'[]'::jsonb))
FROM recharge_orders o WHERE ($1::uuid IS NULL OR o.user_id=$1)
ORDER BY o.created_at DESC,o.id DESC LIMIT $2 OFFSET $3
"#;

// `lastActivityAt` describes recorded order/ledger/task/platform activity, not session expiry.
const USERS: &str = r#"
SELECT jsonb_build_object('userId',u.id,'status',u.status,'registeredAt',u.created_at,
 'lastActivityAt',greatest((SELECT max(created_at) FROM ledger_entries WHERE user_id=u.id),
 (SELECT max(created_at) FROM ai_tasks WHERE user_id=u.id),(SELECT max(created_at) FROM recharge_orders WHERE user_id=u.id),
 (SELECT max(created_at) FROM research_jobs WHERE user_id=u.id),(SELECT max(created_at) FROM platform_publish_records WHERE user_id=u.id)),
 'available',c.available,'frozen',c.frozen,'consumed',c.consumed,
 'operations',coalesce((SELECT jsonb_object_agg(t.operation,t.quantity) FROM (SELECT operation,count(*) AS quantity FROM ai_tasks WHERE user_id=u.id GROUP BY operation)t),'{}'::jsonb),
 'researchCount',(SELECT count(*) FROM research_jobs WHERE user_id=u.id),
 'publishCount',(SELECT count(*) FROM platform_publish_records WHERE user_id=u.id))
FROM users u LEFT JOIN credit_accounts c ON c.user_id=u.id WHERE ($1::uuid IS NULL OR u.id=$1)
ORDER BY u.created_at DESC,u.id DESC LIMIT $2 OFFSET $3
"#;

const LEDGER: &str = r#"
SELECT jsonb_build_object('id',id,'userId',user_id,'kind',kind,'taskId',task_id,'businessRef',business_ref,
 'availableDelta',delta_available,'frozenDelta',delta_frozen,'consumedDelta',delta_consumed,
 'source',source,'ruleVersion',rule_version,'createdAt',created_at)
FROM ledger_entries WHERE ($1::uuid IS NULL OR user_id=$1) ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
"#;

const MODELS: &str = r#"
SELECT jsonb_build_object('entries',coalesce(jsonb_agg(jsonb_build_object('operation',operation,'provider',provider,
 'model',model,'enabled',enabled,'profile',profile,'priceVersion',price_version,'revision',revision,
 'estimateMicros',estimate_micros,'maximumMicros',task_max_micros,'capabilities',capabilities) ORDER BY operation),'[]'::jsonb),
 'officialBalance',null) FROM provider_models
"#;

const USAGE: &str = r#"
SELECT jsonb_build_object('taskId',t.id,'userId',t.user_id,'operation',t.operation,'state',t.status,
 'provider',p.provider,'model',coalesce(l.model,p.model),'simulated',coalesce(l.simulated,p.simulated),
 'inputTokens',coalesce(l.usage_json->'input_tokens',l.usage_json->'prompt_tokens',p.usage_json->'input_tokens',p.usage_json->'prompt_tokens'),
 'outputTokens',coalesce(l.usage_json->'output_tokens',l.usage_json->'completion_tokens',p.usage_json->'output_tokens',p.usage_json->'completion_tokens'),
 'cost',CASE WHEN l.actual_cost IS NOT NULL THEN l.actual_cost WHEN p.simulated IS FALSE THEN p.actual END,
 'costUnit',CASE WHEN l.actual_cost IS NOT NULL THEN l.cost_currency || ' micros' WHEN p.simulated IS FALSE AND p.actual IS NOT NULL THEN 'USD micros' END,
 'costSource',CASE WHEN l.actual_cost IS NOT NULL OR p.state='reconciled' THEN '供应商账单'
                   WHEN p.simulated IS FALSE AND p.actual IS NOT NULL THEN '按费率计算' END,
 'providerMs',CASE WHEN l.ended_at IS NOT NULL THEN round(extract(epoch from (l.ended_at-l.created_at))*1000) END,
 'taskMs',CASE WHEN t.ended_at IS NOT NULL THEN round(extract(epoch from (t.ended_at-t.created_at))*1000) END,
 'errorCode',coalesce(l.safe_error_code,t.safe_error_code),'creditsSettled',t.settled,'createdAt',t.created_at)
FROM ai_tasks t LEFT JOIN provider_costs p ON p.task_id=t.id LEFT JOIN live_provider_calls l ON l.task_id=t.id
WHERE ($1::uuid IS NULL OR t.user_id=$1) ORDER BY t.created_at DESC,t.id DESC LIMIT $2 OFFSET $3
"#;

const TRENDS: &str = r#"
WITH observations AS (
 SELECT (t.created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
  coalesce(p.provider, 'UNKNOWN') AS provider, coalesce(l.model,p.model,'UNKNOWN') AS model,
  coalesce(l.simulated,p.simulated) AS simulated, t.status,
  coalesce(l.usage_json->'input_tokens',l.usage_json->'prompt_tokens',p.usage_json->'input_tokens',p.usage_json->'prompt_tokens') AS token_in,
  coalesce(l.usage_json->'output_tokens',l.usage_json->'completion_tokens',p.usage_json->'output_tokens',p.usage_json->'completion_tokens') AS token_out,
  CASE WHEN l.cost_currency='USD' THEN l.actual_cost WHEN p.simulated IS FALSE THEN p.actual END AS usd_micros,
  CASE WHEN l.cost_currency='CNY' THEN l.actual_cost END AS cny_micros
 FROM ai_tasks t LEFT JOIN provider_costs p ON p.task_id=t.id LEFT JOIN live_provider_calls l ON l.task_id=t.id
 WHERE t.created_at > now()-interval '30 days'
), stats AS (
 SELECT day,provider,model,simulated,count(*) AS tasks,count(*) FILTER (WHERE status='failed') AS failures,
  sum(CASE WHEN jsonb_typeof(token_in)='number' THEN (token_in #>> '{}')::numeric END) AS input_tokens,
  sum(CASE WHEN jsonb_typeof(token_out)='number' THEN (token_out #>> '{}')::numeric END) AS output_tokens,
  sum(usd_micros) AS cost_usd_micros,sum(cny_micros) AS cost_cny_micros,
  count(*) FILTER (WHERE usd_micros IS NOT NULL OR cny_micros IS NOT NULL) AS known_costs
 FROM observations GROUP BY day,provider,model,simulated ORDER BY day DESC,provider,model LIMIT 500
)
SELECT jsonb_build_object('entries',coalesce(jsonb_agg(to_jsonb(stats) ORDER BY day DESC,provider,model),'[]'::jsonb),
 'windowDays',30,'timezone','Asia/Shanghai','costUnit','USD micros') FROM stats
"#;

const PAYMENTS: &str = r#"
SELECT jsonb_build_object('orderId',o.id,'userId',o.user_id,'channel',g.channel,'state',g.state,'tradeId',g.remote_id,
 'amountMinor',g.amount,'currency',g.currency,'refundedMinor',g.refunded_amount,'createdAt',g.created_at,
 'latestEvent',(SELECT jsonb_build_object('type',e.kind,'createdAt',e.created_at) FROM gateway_events e WHERE e.transaction_id=g.id ORDER BY e.created_at DESC,e.id DESC LIMIT 1),
 'refunds',coalesce((SELECT jsonb_agg(jsonb_build_object('id',r.id,'amountMinor',r.amount,'state',r.state,'createdAt',r.created_at) ORDER BY r.created_at DESC) FROM gateway_refunds r WHERE r.transaction_id=g.id),'[]'::jsonb))
FROM gateway_transactions g JOIN recharge_orders o ON o.id=g.order_id WHERE ($1::uuid IS NULL OR o.user_id=$1)
ORDER BY g.created_at DESC,g.id DESC LIMIT $2 OFFSET $3
"#;

const AUDIT: &str = r#"
SELECT jsonb_build_object('id',id,'actorId',actor,'action',action,'createdAt',created_at)
FROM operation_audit WHERE ($1::uuid IS NULL OR actor=$1)
ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3
"#;
