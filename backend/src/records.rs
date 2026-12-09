//! Tenant-scoped read model. Filtering and aggregation happen before pagination.
use crate::{db::Db, error::BackendError};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;
#[derive(Deserialize, Default)]
pub struct RecordQuery {
    pub section: Option<String>,
    pub offset: Option<i64>,
    pub from: Option<String>,
    pub to: Option<String>,
    pub kind: Option<String>,
    pub q: Option<String>,
}
impl Db {
    pub async fn records(&self, user: Uuid, q: RecordQuery) -> Result<Value, BackendError> {
        let section = q.section.unwrap_or("ledger".into());
        if !matches!(section.as_str(), "ledger" | "consumption" | "tasks") {
            return Err(BackendError::Invalid("invalid records section".into()));
        }
        let date = |v: Option<String>| -> Result<Option<chrono::NaiveDate>, BackendError> {
            v.filter(|s| !s.is_empty())
                .map(|s| {
                    chrono::NaiveDate::parse_from_str(&s, "%Y-%m-%d")
                        .map_err(|_| BackendError::Invalid("invalid date".into()))
                })
                .transpose()
        };
        let from = date(q.from)?;
        let to = date(q.to)?;
        if from.zip(to).is_some_and(|(a, b)| a > b) {
            return Err(BackendError::Invalid("invalid date range".into()));
        }
        let kind = q.kind.unwrap_or_default();
        let search = q.q.unwrap_or_default();
        if kind.len() > 64 || search.len() > 128 {
            return Err(BackendError::Invalid("filter too long".into()));
        }
        let offset = q.offset.unwrap_or(0).clamp(0, 100000);
        let c = self.connection().await?;
        let row=c.query_one(r#"
WITH records AS (
 SELECT e.id,e.created_at,e.kind,COALESCE(t.operation,'') operation,e.delta_consumed consumed,
 jsonb_build_object('id',e.id,'taskId',e.task_id,'businessRef',e.business_ref,'operation',t.operation,'kind',e.kind,'status',COALESCE(t.status,'posted'),'deltaAvailable',e.delta_available,'deltaFrozen',e.delta_frozen,'deltaConsumed',e.delta_consumed,'source',e.source,'ruleVersion',e.rule_version,'reason',e.reason,'createdAt',e.created_at) entry,
 COALESCE(e.task_id::text,'')||' '||COALESCE(e.business_ref,'') search
 FROM ledger_entries e LEFT JOIN ai_tasks t ON t.id=e.task_id AND t.user_id=e.user_id
 WHERE e.user_id=$1 AND $2!='tasks' AND ($2!='consumption' OR e.delta_consumed!=0 OR e.kind LIKE '%refund%')
 UNION ALL
 SELECT t.id,t.created_at,t.operation,t.operation,t.settled,
 jsonb_build_object('id',t.id,'operation',t.operation,'status',t.status,'ruleVersion',t.rule_version,'reserved',t.reserved,'settled',t.settled,'createdAt',t.created_at,'endedAt',t.ended_at,'attempts',t.attempts,'errorCode',t.safe_error_code),t.id::text
 FROM ai_tasks t WHERE t.user_id=$1 AND $2='tasks'
), filtered AS (
 SELECT * FROM records WHERE ($3::date IS NULL OR (created_at AT TIME ZONE 'Asia/Shanghai')::date >= $3)
 AND ($4::date IS NULL OR (created_at AT TIME ZONE 'Asia/Shanghai')::date <= $4)
 AND ($5='' OR kind=$5 OR operation=$5) AND ($6='' OR strpos(id::text||' '||search,$6)>0)
), page AS (SELECT * FROM filtered ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET $7)
SELECT jsonb_build_object('entries',COALESCE((SELECT jsonb_agg(entry ORDER BY created_at DESC,id DESC) FROM page),'[]'::jsonb),'total',(SELECT count(*) FROM filtered),'consumed',(SELECT COALESCE(sum(consumed),0) FROM filtered),'todayConsumed',(SELECT COALESCE(sum(consumed),0) FROM filtered WHERE (created_at AT TIME ZONE 'Asia/Shanghai')::date=(now() AT TIME ZONE 'Asia/Shanghai')::date),'offset',$7::bigint)
"#,&[&user,&section,&from,&to,&kind,&search,&offset]).await?;
        Ok(row.get(0))
    }
}
