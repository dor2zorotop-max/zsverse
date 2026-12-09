//! Refund outbox: unused benefits held before dispatch; ambiguous outcome never releases holds.
use crate::{
    commerce::{lock_account, valid_key},
    db::Db,
    error::BackendError,
};
use serde_json::{json, Value};
use uuid::Uuid;
impl Db {
    pub async fn gateway_refund_create(
        &self,
        user: Uuid,
        id: Uuid,
        key: &str,
        reason: &str,
    ) -> Result<Value, BackendError> {
        valid_key(key)?;
        if reason.len() < 5 || reason.len() > 500 {
            return Err(BackendError::Invalid("refund reason required".into()));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        let r=tx.query_opt("SELECT g.order_id,g.amount,g.state,o.credits+o.bonus_credits,o.sku_version FROM gateway_transactions g JOIN recharge_orders o ON o.id=g.order_id WHERE g.id=$1 AND o.user_id=$2 FOR UPDATE OF g,o",&[&id,&user]).await?.ok_or(BackendError::NotFound)?;
        if let Some(old) = tx
            .query_opt(
                "SELECT to_jsonb(r) FROM gateway_refunds r WHERE transaction_id=$1",
                &[&id],
            )
            .await?
        {
            return Ok(old.get(0));
        }
        if r.get::<_, String>(2) != "paid" {
            return Err(BackendError::Conflict(
                "only confirmed paid orders refundable".into(),
            ));
        }
        let order: Uuid = r.get(0);
        let amount: i64 = r.get(1);
        let credits: i64 = r.get(3);
        let refund = Uuid::new_v4();
        let lots=tx.query("SELECT id,amount,available,COALESCE(expires_at<=now(),false) FROM credit_lots WHERE user_id=$1 AND business_ref=$2 FOR UPDATE",&[&user,&order.to_string()]).await?;
        let tickets=tx.query("SELECT campaign_id,tickets,used FROM lottery_ticket_grants WHERE order_id=$1 FOR UPDATE",&[&order]).await?;
        let unused = lots.iter().map(|r| r.get::<_, i64>(1)).sum::<i64>() == credits
            && lots
                .iter()
                .all(|r| r.get::<_, i64>(1) == r.get::<_, i64>(2) && !r.get::<_, bool>(3))
            && tickets.iter().all(|r| r.get::<_, i32>(2) == 0);
        let subscriptions:Value=tx.query_one("SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'status',status)),'[]') FROM subscriptions WHERE order_id=$1",&[&order]).await?.get(0);
        let ticket_snapshot: Vec<_> = tickets
            .iter()
            .map(|r| json!({"campaign":r.get::<_,Uuid>(0),"tickets":r.get::<_,i32>(1)}))
            .collect();
        let benefits = json!({"credits":if unused{credits}else{0},"tickets":ticket_snapshot,"subscriptions":subscriptions,"held":unused,
            "orderId":order,"skuVersion":r.get::<_,String>(4)});
        let status = if unused {
            "created"
        } else {
            "pending_reconciliation"
        };
        tx.execute("INSERT INTO gateway_refunds(id,transaction_id,amount,state,idempotency_key,reason,benefits) VALUES($1,$2,$3,$4,$5,$6,$7)",&[&refund,&id,&amount,&status,&key,&reason,&benefits]).await?;
        if unused {
            for l in lots {
                let lot: Uuid = l.get(0);
                let n: i64 = l.get(1);
                tx.execute(
                    "INSERT INTO gateway_refund_lots VALUES($1,$2,$3)",
                    &[&refund, &lot, &n],
                )
                .await?;
                tx.execute("UPDATE credit_lots SET available=0 WHERE id=$1", &[&lot])
                    .await?;
            }
            for t in tickets {
                let campaign: Uuid = t.get(0);
                let n: i32 = t.get(1);
                tx.execute("UPDATE lottery_accounts SET draws_remaining=draws_remaining-$3 WHERE user_id=$1 AND campaign_id=$2",&[&user,&campaign,&n]).await?;
                tx.execute("UPDATE lottery_ticket_grants SET used=tickets WHERE order_id=$1 AND campaign_id=$2",&[&order,&campaign]).await?;
            }
            tx.execute(
                "UPDATE subscriptions SET status='revoked' WHERE order_id=$1",
                &[&order],
            )
            .await?;
            tx.execute("UPDATE credit_accounts SET available=available-$2,frozen=frozen+$2 WHERE user_id=$1",&[&user,&credits]).await?;
            refund_ledger(&tx, user, refund, "hold", -credits, credits, reason).await?;
        }
        tx.execute(
            "UPDATE gateway_transactions SET state='refund_pending' WHERE id=$1",
            &[&id],
        )
        .await?;
        tx.execute(
            "UPDATE recharge_orders SET state='refund_pending' WHERE id=$1",
            &[&order],
        )
        .await?;
        let result = tx
            .query_one(
                "SELECT to_jsonb(r) FROM gateway_refunds r WHERE id=$1",
                &[&refund],
            )
            .await?
            .get(0);
        tx.commit().await?;
        Ok(result)
    }
    pub async fn gateway_refund_submitted(&self, id: Uuid) -> Result<bool, BackendError> {
        let c = self.connection().await?;
        Ok(c.execute(
            "UPDATE gateway_refunds SET state='submitted' WHERE id=$1 AND state='created'",
            &[&id],
        )
        .await?
            == 1)
    }
    /// Invoke only after verifying channel signature and original refund ID / amount / currency.
    pub async fn gateway_refund_result(&self, id: Uuid, outcome: &str) -> Result<(), BackendError> {
        if !matches!(outcome, "succeeded" | "failed" | "pending_reconciliation") {
            return Err(BackendError::Invalid("invalid refund outcome".into()));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        let user:Uuid=tx.query_opt("SELECT o.user_id FROM gateway_refunds r JOIN gateway_transactions g ON g.id=r.transaction_id JOIN recharge_orders o ON o.id=g.order_id WHERE r.id=$1",&[&id]).await?.ok_or(BackendError::NotFound)?.get(0);
        lock_account(&tx, user).await?;
        let r=tx.query_one("SELECT r.state,r.benefits,r.transaction_id,g.order_id,r.amount FROM gateway_refunds r JOIN gateway_transactions g ON g.id=r.transaction_id WHERE r.id=$1 FOR UPDATE OF r,g",&[&id]).await?;
        let state: String = r.get(0);
        if state == outcome {
            return Ok(());
        }
        if matches!(state.as_str(), "succeeded" | "failed") {
            return Err(BackendError::Conflict(
                "refund terminal outcome conflict".into(),
            ));
        }
        let b: Value = r.get(1);
        let gateway: Uuid = r.get(2);
        let order: Uuid = r.get(3);
        let amount: i64 = r.get(4);
        if b["held"] != true {
            return Err(BackendError::Conflict(
                "used benefits require operator reconciliation; no refund dispatch".into(),
            ));
        }
        let credits = b["credits"].as_i64().ok_or(BackendError::Internal)?;
        if outcome != "pending_reconciliation" {
            let released = if outcome == "failed" { credits } else { 0 };
            if outcome == "failed" {
                for l in tx
                    .query(
                        "SELECT lot_id,amount FROM gateway_refund_lots WHERE refund_id=$1",
                        &[&id],
                    )
                    .await?
                {
                    tx.execute(
                        "UPDATE credit_lots SET available=available+$2 WHERE id=$1",
                        &[&l.get::<_, Uuid>(0), &l.get::<_, i64>(1)],
                    )
                    .await?;
                }
                for t in b["tickets"].as_array().ok_or(BackendError::Internal)? {
                    let campaign: Uuid = serde_json::from_value(t["campaign"].clone())
                        .map_err(|_| BackendError::Internal)?;
                    let n = t["tickets"].as_i64().ok_or(BackendError::Internal)? as i32;
                    tx.execute("UPDATE lottery_accounts SET draws_remaining=draws_remaining+$3 WHERE user_id=$1 AND campaign_id=$2",&[&user,&campaign,&n]).await?;
                    tx.execute("UPDATE lottery_ticket_grants SET used=0 WHERE order_id=$1 AND campaign_id=$2",&[&order,&campaign]).await?;
                }
                for sub in b["subscriptions"]
                    .as_array()
                    .ok_or(BackendError::Internal)?
                {
                    let sid: Uuid = serde_json::from_value(sub["id"].clone())
                        .map_err(|_| BackendError::Internal)?;
                    tx.execute(
                        "UPDATE subscriptions SET status=$2 WHERE id=$1",
                        &[&sid, &sub["status"].as_str().ok_or(BackendError::Internal)?],
                    )
                    .await?;
                }
            }
            tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$3 WHERE user_id=$1",&[&user,&released,&credits]).await?;
            refund_ledger(
                &tx,
                user,
                id,
                outcome,
                released,
                -credits,
                "verified gateway refund result",
            )
            .await?;
        }
        tx.execute(
            "UPDATE gateway_refunds SET state=$2 WHERE id=$1",
            &[&id, &outcome],
        )
        .await?;
        let gstate = match outcome {
            "succeeded" => "refunded",
            "failed" => "paid",
            _ => "pending_reconciliation",
        };
        tx.execute("UPDATE gateway_transactions SET state=$2,refunded_amount=CASE WHEN $2='refunded' THEN $3 ELSE refunded_amount END WHERE id=$1",&[&gateway,&gstate,&amount]).await?;
        tx.execute(
            "UPDATE recharge_orders SET state=$2 WHERE id=$1",
            &[
                &order,
                &match outcome {
                    "succeeded" => "refunded",
                    "failed" => "paid",
                    _ => "refund_pending",
                },
            ],
        )
        .await?;
        tx.execute("INSERT INTO gateway_events(id,transaction_id,payload_hash,kind) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", &[&format!("refund:{id}:{outcome}"),&gateway,&crate::db::digest(&format!("{id}:{amount}:{outcome}")),&format!("refund_{outcome}")]).await?;
        tx.commit().await?;
        Ok(())
    }
}
async fn refund_ledger(
    tx: &tokio_postgres::Transaction<'_>,
    u: Uuid,
    id: Uuid,
    kind: &str,
    a: i64,
    f: i64,
    reason: &str,
) -> Result<(), BackendError> {
    tx.execute("INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,source,rule_version,business_ref,reason) VALUES($1,$2,$3,'manual_adjustment',$4,$5,0,'gateway_refund','unused-full-v1',$6,$7)",&[&Uuid::new_v4(),&u,&format!("gateway-refund:{id}:{kind}"),&a,&f,&id.to_string(),&reason]).await?;
    Ok(())
}
