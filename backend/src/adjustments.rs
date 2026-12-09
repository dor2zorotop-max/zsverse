use crate::{commerce::lock_account, db::Db, error::BackendError};
use serde_json::{json, Value};
use uuid::Uuid;
impl Db {
    /// Append-only grant. No payment success or revenue is implied by an adjustment.
    pub async fn admin_grant(
        &self,
        actor: Uuid,
        user: Uuid,
        key: &str,
        amount: i64,
        days: i64,
        reason: &str,
    ) -> Result<Value, BackendError> {
        crate::commerce::valid_key(key)?;
        if !(1..=1000000).contains(&amount)
            || !(1..=365).contains(&days)
            || !(5..=500).contains(&reason.len())
        {
            return Err(BackendError::Invalid(
                "bounded amount, validity and reason required".into(),
            ));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        if tx
            .query_opt(
                "SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' FOR SHARE",
                &[&actor],
            )
            .await?
            .is_none()
        {
            return Err(BackendError::Forbidden);
        }
        lock_account(&tx, user).await?;
        let event_key = format!("admin-grant:{user}:{key}");
        let details = json!({"user":user,"amount":amount,"days":days,"reason":reason});
        if let Some(r) = tx
            .query_opt(
                "SELECT after_json FROM operation_audit WHERE action='credits_grant' AND entity=$1",
                &[&event_key],
            )
            .await?
        {
            if r.get::<_, Option<Value>>(0).as_ref() != Some(&details) {
                return Err(BackendError::Conflict(
                    "adjustment key reused with different content".into(),
                ));
            }
            return Ok(json!({"posted":true,"duplicate":true}));
        }
        let lot = Uuid::new_v4();
        tx.execute("INSERT INTO credit_lots(id,user_id,source,amount,available,expires_at,rule_version,business_ref) VALUES($1,$2,'manual_adjustment',$3,$3,now()+$4::bigint*interval '1 day','admin-grant-v1',$5)",&[&lot,&user,&amount,&days,&event_key]).await?;
        tx.execute(
            "UPDATE credit_accounts SET available=available+$2,updated_at=now() WHERE user_id=$1",
            &[&user, &amount],
        )
        .await?;
        tx.execute("INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,rule_version,business_ref,source,reason) VALUES($1,$2,$3,'manual_adjustment',$4,0,0,'admin-grant-v1',$3,'manual_adjustment',$5)",&[&Uuid::new_v4(),&user,&event_key,&amount,&reason]).await?;
        tx.execute("INSERT INTO operation_audit(id,actor,action,entity,after_json,reason) VALUES($1,$2,'credits_grant',$3,$4,$5)",&[&Uuid::new_v4(),&actor,&event_key,&details,&reason]).await?;
        tx.commit().await?;
        Ok(json!({"posted":true,"duplicate":false}))
    }
}
