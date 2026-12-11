//! Test commerce only. All grants and task allocations share the existing account/ledger tables.
use crate::payments::{PaymentAdapter, PaymentEvent};
use crate::{db::Db, error::BackendError};
use chrono::{Duration, Utc};
use rand::Rng;
use serde_json::{json, Value};
use tokio_postgres::Transaction;
use uuid::Uuid;

pub fn valid_key(key: &str) -> Result<(), BackendError> {
    if key.is_empty()
        || key.len() > 128
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_:".contains(&b))
    {
        return Err(BackendError::Invalid("invalid idempotency key".into()));
    }
    Ok(())
}
pub async fn lock_account(tx: &Transaction<'_>, user: Uuid) -> Result<(), BackendError> {
    tx.query_opt(
        "SELECT user_id FROM credit_accounts WHERE user_id=$1 FOR UPDATE",
        &[&user],
    )
    .await?
    .ok_or(BackendError::NotFound)?;
    Ok(())
}
pub async fn expire_lots(tx: &Transaction<'_>, user: Uuid) -> Result<(), BackendError> {
    for r in tx.query("SELECT id,available,rule_version FROM credit_lots WHERE user_id=$1 AND available>0 AND expires_at<=now() FOR UPDATE",&[&user]).await? {
  let id:Uuid=r.get(0); let amount:i64=r.get(1); let version:Option<String>=r.get(2);
  tx.execute("UPDATE credit_lots SET available=0 WHERE id=$1",&[&id]).await?;
  tx.execute("UPDATE credit_accounts SET available=available-$2 WHERE user_id=$1",&[&user,&amount]).await?;
  tx.execute("INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,rule_version,business_ref,reason) VALUES($1,$2,$3,'expiry',$4,0,0,$5,$6,'unused credits expired')",&[&Uuid::new_v4(),&user,&format!("expiry:{}",Uuid::new_v4()),&(-amount),&version,&id.to_string()]).await?;
 }
    Ok(())
}
pub async fn reserve_lots(
    tx: &Transaction<'_>,
    user: Uuid,
    task: Uuid,
    amount: i64,
    welcome_only: bool,
) -> Result<(), BackendError> {
    let mut remaining = amount;
    for r in tx.query("SELECT id,available FROM credit_lots WHERE user_id=$1 AND available>0
      AND (expires_at IS NULL OR expires_at>now()) AND (NOT $2 OR rule_version=$3)
      ORDER BY (rule_version IS NOT DISTINCT FROM $3) DESC,expires_at NULLS LAST,created_at,id FOR UPDATE",
      &[&user,&welcome_only,&crate::welcome::CAMPAIGN]).await? {
  let id:Uuid=r.get(0); let take=remaining.min(r.get(1)); if take==0 {break;}
  tx.execute("UPDATE credit_lots SET available=available-$2 WHERE id=$1",&[&id,&take]).await?;
  tx.execute("INSERT INTO task_lot_holds(task_id,lot_id,amount) VALUES($1,$2,$3)",&[&task,&id,&take]).await?;
  remaining-=take;
 }
    if remaining != 0 {
        return Err(BackendError::Conflict(
            "account and credit lots require reconciliation".into(),
        ));
    }
    Ok(())
}
pub async fn finish_lots(
    tx: &Transaction<'_>,
    task: Uuid,
    charge: i64,
) -> Result<(), BackendError> {
    let mut remaining = charge;
    for r in tx.query("SELECT h.lot_id,h.amount FROM task_lot_holds h JOIN credit_lots l ON l.id=h.lot_id
       WHERE h.task_id=$1 ORDER BY (l.rule_version IS NOT DISTINCT FROM $2) DESC,l.expires_at NULLS LAST,l.created_at,l.id",
       &[&task,&crate::welcome::CAMPAIGN]).await?{
  let id:Uuid=r.get(0); let amount:i64=r.get(1); let used=remaining.min(amount);remaining-=used;
  tx.execute("UPDATE credit_lots SET available=available+$2 WHERE id=$1",&[&id,&(amount-used)]).await?;
 }
    if remaining != 0 {
        return Err(BackendError::InvalidTransition(
            "charge exceeds allocated lots".into(),
        ));
    }
    Ok(())
}
#[allow(clippy::too_many_arguments)]
async fn grant(
    tx: &Transaction<'_>,
    user: Uuid,
    amount: i64,
    source: &str,
    kind: &str,
    version: &str,
    business: &str,
    days: i32,
) -> Result<(), BackendError> {
    if amount <= 0 {
        return Ok(());
    }
    let expires = Utc::now() + Duration::days(days.into());
    tx.execute("INSERT INTO credit_lots(id,user_id,source,amount,available,expires_at,rule_version,business_ref) VALUES($1,$2,$3,$4,$4,$5,$6,$7)",&[&Uuid::new_v4(),&user,&source,&amount,&expires,&version,&business]).await?;
    tx.execute(
        "UPDATE credit_accounts SET available=available+$2 WHERE user_id=$1",
        &[&user, &amount],
    )
    .await?;
    tx.execute("INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,source,rule_version,reason,business_ref) VALUES($1,$2,$3,$4,$5,0,0,$6,$7,'TEST ONLY - not real money',$8)",&[&Uuid::new_v4(),&user,&format!("{business}:{kind}"),&kind,&amount,&source,&version,&business]).await?;
    Ok(())
}
pub fn weighted_index(weights: &[i32], ticket: i64) -> Result<usize, BackendError> {
    let total: i64 = weights.iter().map(|x| i64::from(*x)).sum();
    if weights.iter().any(|w| *w <= 0) || total == 0 || ticket < 0 || ticket >= total {
        return Err(BackendError::Invalid("invalid prize distribution".into()));
    }
    let mut cursor = ticket;
    for (i, w) in weights.iter().enumerate() {
        if cursor < i64::from(*w) {
            return Ok(i);
        }
        cursor -= i64::from(*w);
    }
    Err(BackendError::Internal)
}
async fn grant_tickets(
    tx: &Transaction<'_>,
    user: Uuid,
    order: Uuid,
    amount: i64,
) -> Result<(), BackendError> {
    let campaigns=tx.query("SELECT id,code,rules_json FROM lottery_campaigns WHERE status='active' AND starts_at<=now() AND ends_at>now()",&[]).await?;
    for r in campaigns {
        let id: Uuid = r.get(0);
        let version: String = r.get(1);
        let rules: Value = r.get(2);
        let Some(threshold) = rules["rechargeThresholdMinor"].as_i64() else {
            continue;
        };
        let cap = rules["maxTicketsPerOrder"].as_i64().unwrap_or(100);
        if threshold <= 0 || !(1..=1000).contains(&cap) {
            return Err(BackendError::Invalid("ticket rule invalid".into()));
        }
        let tickets = (amount / threshold).min(cap) as i32;
        if tickets == 0 {
            continue;
        }
        let inserted=tx.execute("INSERT INTO lottery_ticket_grants(order_id,campaign_id,user_id,tickets,rule_version) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",&[&order,&id,&user,&tickets,&version]).await?;
        if inserted == 1 {
            tx.execute("INSERT INTO lottery_accounts(user_id,campaign_id,draws_remaining) VALUES($1,$2,$3) ON CONFLICT(user_id,campaign_id) DO UPDATE SET draws_remaining=lottery_accounts.draws_remaining+EXCLUDED.draws_remaining",&[&user,&id,&tickets]).await?;
        }
    }
    Ok(())
}
impl Db {
    /// Sandbox-only full-unused refund. Used/held/expired benefits require reconciliation.
    /// It never creates a negative balance or takes credits from another purchase.
    pub async fn sandbox_refund(&self, user: Uuid, id: Uuid) -> Result<Value, BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        let order: Value = tx
            .query_opt(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 AND id=$2 FOR UPDATE",
                &[&user, &id],
            )
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        if let Some(row) = tx
            .query_opt(
                "SELECT to_jsonb(r) FROM sandbox_refunds r WHERE order_id=$1",
                &[&id],
            )
            .await?
        {
            return Ok(row.get(0));
        }
        if order["state"] != "paid" {
            return Err(BackendError::Conflict(
                "only paid sandbox orders can be refunded".into(),
            ));
        }
        let lots=tx.query("SELECT id,amount,available,COALESCE(expires_at<=now(),false) FROM credit_lots WHERE user_id=$1 AND business_ref=$2 FOR UPDATE",&[&user,&id.to_string()]).await?;
        let total: i64 = lots.iter().map(|r| r.get::<_, i64>(1)).sum();
        let available: i64 = lots.iter().map(|r| r.get::<_, i64>(2)).sum();
        let expected = order["credits"].as_i64().ok_or(BackendError::Internal)?
            + order["bonus_credits"]
                .as_i64()
                .ok_or(BackendError::Internal)?;
        let tickets=tx.query("SELECT campaign_id,tickets,used FROM lottery_ticket_grants WHERE order_id=$1 FOR UPDATE",&[&id]).await?;
        let unused = total == expected
            && lots.iter().all(|r| !r.get::<_, bool>(3))
            && available == expected
            && tickets.iter().all(|r| r.get::<_, i32>(2) == 0);
        let state = if unused {
            "refunded"
        } else {
            "pending_reconciliation"
        };
        let reason = if unused {
            "sandbox full unused benefits reversed; no money moved"
        } else {
            "benefits used, held or expired; manual reconciliation required"
        };
        if unused {
            for lot in &lots {
                tx.execute(
                    "UPDATE credit_lots SET available=0 WHERE id=$1",
                    &[&lot.get::<_, Uuid>(0)],
                )
                .await?;
            }
            for ticket in &tickets {
                let campaign: Uuid = ticket.get(0);
                let count: i32 = ticket.get(1);
                tx.execute("UPDATE lottery_accounts SET draws_remaining=draws_remaining-$3 WHERE user_id=$1 AND campaign_id=$2",&[&user,&campaign,&count]).await?;
                tx.execute("UPDATE lottery_ticket_grants SET used=tickets WHERE order_id=$1 AND campaign_id=$2",&[&id,&campaign]).await?;
            }
            tx.execute(
                "UPDATE credit_accounts SET available=available-$2 WHERE user_id=$1",
                &[&user, &total],
            )
            .await?;
            tx.execute("INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,source,rule_version,business_ref,reason) VALUES($1,$2,$3,'manual_adjustment',$4,0,0,'sandbox_refund','sandbox-unused-full-v1',$5,$6)",&[&Uuid::new_v4(),&user,&format!("refund:{id}"),&(-total),&id.to_string(),&reason]).await?;
            tx.execute(
                "UPDATE subscriptions SET status='revoked' WHERE user_id=$1 AND order_id=$2",
                &[&user, &id],
            )
            .await?;
        }
        tx.execute(
            "UPDATE recharge_orders SET state=$2 WHERE id=$1",
            &[&id, &if unused { "refunded" } else { "refund_pending" }],
        )
        .await?;
        let result:Value=tx.query_one("INSERT INTO sandbox_refunds(id,order_id,user_id,state,amount_minor,credits_reversed,reason,completed_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $4='refunded' THEN now() ELSE NULL END) RETURNING to_jsonb(sandbox_refunds)",&[&Uuid::new_v4(),&id,&user,&state,&order["amount_minor"].as_i64().ok_or(BackendError::Internal)?,&if unused{total}else{0},&reason]).await?.get(0);
        tx.commit().await?;
        Ok(result)
    }

    pub async fn cancel_order(&self, user: Uuid, id: Uuid) -> Result<Value, BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        let state: String = tx
            .query_opt(
                "SELECT state FROM recharge_orders WHERE user_id=$1 AND id=$2 FOR UPDATE",
                &[&user, &id],
            )
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        if state == "awaiting_payment" {
            tx.execute(
                "UPDATE recharge_orders SET state='cancelled' WHERE id=$1",
                &[&id],
            )
            .await?;
        } else if state != "cancelled" {
            return Err(BackendError::Conflict("order cannot be cancelled".into()));
        }
        tx.commit().await?;
        drop(c);
        self.get_order(user, id).await
    }
    pub async fn subscriptions(&self, user: Uuid) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let rows=c.query("SELECT id,plan_version,CASE WHEN status='active' AND ends_at<=now() THEN 'expired' WHEN status='active' AND starts_at>now() THEN 'scheduled' ELSE status END,starts_at,ends_at,order_id FROM subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100",&[&user]).await?;
        let entries:Vec<Value>=rows.iter().map(|r|json!({"id":r.get::<_,Uuid>(0),"planVersion":r.get::<_,String>(1),"status":r.get::<_,String>(2),"startsAt":r.get::<_,chrono::DateTime<Utc>>(3),"endsAt":r.get::<_,chrono::DateTime<Utc>>(4),"orderId":r.get::<_,Option<Uuid>>(5)})).collect();
        Ok(json!({"entries":entries}))
    }
    pub async fn authorize_tester(&self, email: &str) -> Result<(), BackendError> {
        if self
            .connection()
            .await?
            .execute(
                "UPDATE users SET role='tester' WHERE email=$1 AND role='user'",
                &[&email],
            )
            .await?
            != 1
        {
            return Err(BackendError::NotFound);
        }
        Ok(())
    }
    pub async fn catalog(&self) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let rows = c
            .query(
                "SELECT to_jsonb(p) FROM billing_products p WHERE active AND NOT (metadata_json ? 'catalogVersion') ORDER BY amount_minor,sku_version",
                &[],
            )
            .await?;
        let products: Vec<Value> = rows.iter().map(|r| product_view(r.get(0))).collect();
        drop(c);
        Ok(json!({"testMode":true,"products":products,"pricing":self.pricing().await?}))
    }
    pub async fn launch_catalog(&self) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let rows = c.query(
            "SELECT sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,metadata_json->>'sku'
             FROM billing_products WHERE kind='credit_pack' AND metadata_json->>'catalogVersion'='zhishuverse-credits-v1'
               AND NOT (metadata_json ? 'channelCatalogVersion')
             ORDER BY amount_minor,sku_version",
            &[],
        ).await?;
        let products: Vec<_> = rows.iter().map(|row| json!({
            "skuVersion":row.get::<_,String>(0),"kind":"credit_pack","name":row.get::<_,String>(1),
            "amountMinor":row.get::<_,i64>(2),"currency":row.get::<_,String>(3),
            "credits":row.get::<_,i64>(4),"bonusCredits":row.get::<_,i64>(5),
            "validityDays":row.get::<_,Option<i32>>(6),"sku":row.get::<_,String>(7),
        })).collect();
        drop(c);
        Ok(json!({"version":"zhishuverse-credits-v1","products":products,"pricing":self.pricing().await?}))
    }
    pub async fn create_order(
        &self,
        user: Uuid,
        sku: &str,
        key: &str,
    ) -> Result<Value, BackendError> {
        self.create_order_with_method(user, sku, key, "mock").await
    }
    pub async fn create_order_with_method(
        &self,
        user: Uuid,
        sku: &str,
        key: &str,
        method: &str,
    ) -> Result<Value, BackendError> {
        if !matches!(method, "mock" | "mock_wechat" | "mock_alipay") {
            return Err(BackendError::Invalid(
                "unsupported test payment method".into(),
            ));
        }
        valid_key(key)?;
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        if let Some(r) = tx
            .query_opt(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 AND idempotency_key=$2",
                &[&user, &key],
            )
            .await?
        {
            let raw: Value = r.get(0);
            if raw["sku_version"] != sku || raw["payment_method"] != method {
                return Err(BackendError::Conflict("order key product mismatch".into()));
            }
            return Ok(order_view(raw));
        }
        let raw: Value = tx
            .query_opt(
                "SELECT to_jsonb(p) FROM billing_products p WHERE sku_version=$1 AND active AND NOT (metadata_json ? 'catalogVersion')",
                &[&sku],
            )
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        let id = Uuid::new_v4();
        let amount = raw["amount_minor"].as_i64().ok_or(BackendError::Internal)?;
        let credits = raw["credits"].as_i64().ok_or(BackendError::Internal)?;
        let bonus = raw["bonus_credits"]
            .as_i64()
            .ok_or(BackendError::Internal)?;
        tx.execute("INSERT INTO recharge_orders(id,user_id,sku_version,state,amount_minor,currency,idempotency_key,credits,bonus_credits,product_snapshot,payment_method) VALUES($1,$2,$3,'awaiting_payment',$4,'CNY',$5,$6,$7,$8,$9)",&[&id,&user,&sku,&amount,&key,&credits,&bonus,&raw,&method]).await?;
        tx.commit().await?;
        drop(c);
        self.get_order(user, id).await
    }
    pub async fn get_order(&self, user: Uuid, id: Uuid) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        c.execute("UPDATE recharge_orders SET state='expired' WHERE user_id=$1 AND id=$2 AND state='awaiting_payment' AND expires_at<=now()",&[&user,&id]).await?;
        let row = c
            .query_opt(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 AND id=$2",
                &[&user, &id],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        Ok(order_view(row.get(0)))
    }
    pub async fn orders(&self, user: Uuid, offset: i64) -> Result<Vec<Value>, BackendError> {
        Ok(self.connection().await?.query("SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET $2",&[&user,&offset.clamp(0,100000)]).await?.iter().map(|r|order_view(r.get(0))).collect())
    }
    pub async fn mock_pay_order(&self, user: Uuid, id: Uuid) -> Result<Value, BackendError> {
        let raw: Value = self
            .connection()
            .await?
            .query_opt(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 AND id=$2",
                &[&user, &id],
            )
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        let event = PaymentEvent {
            event_id: format!("mock:{id}"),
            order_id: id,
            user_id: user,
            amount_minor: raw["amount_minor"].as_i64().ok_or(BackendError::Internal)?,
            currency: raw["currency"]
                .as_str()
                .ok_or(BackendError::Internal)?
                .into(),
            success: raw["product_snapshot"]["metadata_json"]["mockPaymentOutcome"] != "failure",
            expires_at: Utc::now().timestamp() + 300,
        };
        let signature = crate::payments::sandbox().sign(&event)?;
        self.apply_sandbox_payment(user, event, &signature).await
    }
    pub async fn apply_sandbox_payment(
        &self,
        user: Uuid,
        event: PaymentEvent,
        signature: &str,
    ) -> Result<Value, BackendError> {
        crate::payments::sandbox().verify(&event, signature, Utc::now().timestamp())?;
        self.apply_verified_payment(user, event, "mock").await
    }
    // Internal verified-receipt entry point; never exposed as an unsigned HTTP route.
    pub(crate) async fn apply_verified_payment(
        &self,
        user: Uuid,
        event: PaymentEvent,
        gateway: &str,
    ) -> Result<Value, BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        let result = Self::apply_verified_payment_tx(&tx, user, event, gateway).await?;
        tx.commit().await?;
        Ok(result)
    }

    /// Ensure the account is locked before applying a receipt inside the caller's transaction.
    pub(crate) async fn apply_verified_payment_tx(
        tx: &Transaction<'_>,
        user: Uuid,
        event: PaymentEvent,
        gateway: &str,
    ) -> Result<Value, BackendError> {
        if event.user_id != user {
            return Err(BackendError::Forbidden);
        }
        let id = event.order_id;
        let raw: Value = tx
            .query_opt(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE user_id=$1 AND id=$2 FOR UPDATE",
                &[&user, &id],
            )
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        if raw["amount_minor"].as_i64() != Some(event.amount_minor)
            || raw["currency"] != event.currency
        {
            return Err(BackendError::Conflict(
                "payment amount/currency mismatch".into(),
            ));
        }
        let event_digest = crate::db::json_digest(
            &serde_json::json!({"order":id,"amount":event.amount_minor,"currency":event.currency,"success":event.success}),
        );
        if let Some(previous) = tx
            .query_opt(
                "SELECT order_id,payload_sha256 FROM payment_events WHERE gateway_event_id=$1",
                &[&event.event_id],
            )
            .await?
        {
            if previous.get::<_, Uuid>(0) != id || previous.get::<_, String>(1) != event_digest {
                return Err(BackendError::Conflict(
                    "payment event replay mismatch".into(),
                ));
            }
            return Ok(order_view(raw));
        }
        if raw["state"] == "paid" || raw["state"] == "closed" {
            return Ok(order_view(raw));
        }
        if raw["state"] != "awaiting_payment" {
            return Err(BackendError::Conflict("order is not payable".into()));
        }
        let expired: bool = tx
            .query_one(
                "SELECT expires_at<=now() FROM recharge_orders WHERE id=$1",
                &[&id],
            )
            .await?
            .get(0);
        if expired {
            tx.execute(
                "UPDATE recharge_orders SET state='expired' WHERE id=$1",
                &[&id],
            )
            .await?;
            let mut expired_order = raw;
            expired_order["state"] = json!("expired");
            return Ok(order_view(expired_order));
        }
        let p = &raw["product_snapshot"];
        let success = event.success;
        let next = if success { "paid" } else { "closed" };
        let event = event.event_id;
        tx.execute("INSERT INTO payment_events(id,order_id,gateway,gateway_event_id,payload_sha256,verified_at) VALUES($1,$2,$5,$3,$4,now())",&[&Uuid::new_v4(),&id,&event,&event_digest,&gateway]).await?;
        tx.execute(
            "UPDATE recharge_orders SET state=$2,paid_at=CASE WHEN $2='paid' THEN now() ELSE NULL END WHERE id=$1",
            &[&id, &next],
        )
        .await?;
        if success {
            let days = p["validity_days"]
                .as_i64()
                .filter(|x| *x > 0 && *x <= 3650)
                .ok_or(BackendError::Internal)? as i32;
            let sku = raw["sku_version"].as_str().ok_or(BackendError::Internal)?;
            let business = id.to_string();
            let subscription = p["kind"] == "subscription";
            if !subscription {
                grant_tickets(
                    tx,
                    user,
                    id,
                    raw["amount_minor"].as_i64().ok_or(BackendError::Internal)?,
                )
                .await?;
            }
            grant(
                tx,
                user,
                raw["credits"].as_i64().ok_or(BackendError::Internal)?,
                if subscription {
                    "subscription_grant"
                } else {
                    "purchase"
                },
                if subscription {
                    "subscription_grant"
                } else {
                    "purchase_credit"
                },
                sku,
                &business,
                days,
            )
            .await?;
            grant(
                tx,
                user,
                raw["bonus_credits"]
                    .as_i64()
                    .ok_or(BackendError::Internal)?,
                "promotion",
                "purchase_bonus",
                sku,
                &business,
                days,
            )
            .await?;
            if subscription {
                let start:chrono::DateTime<Utc>=tx.query_one("SELECT GREATEST(now(),COALESCE(MAX(ends_at),now())) FROM subscriptions WHERE user_id=$1 AND status='active'",&[&user]).await?.get(0);
                let end = start + Duration::days(days.into());
                tx.execute("INSERT INTO subscriptions(id,user_id,plan_version,status,starts_at,ends_at,order_id) VALUES($1,$2,$3,'active',$4,$5,$6)",&[&Uuid::new_v4(),&user,&sku,&start,&end,&id]).await?;
            }
        }
        let updated = tx
            .query_one(
                "SELECT to_jsonb(o) FROM recharge_orders o WHERE id=$1",
                &[&id],
            )
            .await?;
        Ok(order_view(updated.get(0)))
    }
    pub async fn lottery(&self, user: Uuid) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let Some(r)=c.query_opt("SELECT to_jsonb(c) FROM lottery_campaigns c WHERE status='active' AND starts_at<=now() AND ends_at>now() ORDER BY starts_at DESC LIMIT 1",&[]).await? else{return Ok(json!({"available":false}));};
        let raw: Value = r.get(0);
        let id: Uuid =
            serde_json::from_value(raw["id"].clone()).map_err(|_| BackendError::Internal)?;
        let allowance = draw_allowance(&raw)?;
        let remaining = c
            .query_opt(
                "SELECT draws_remaining FROM lottery_accounts WHERE user_id=$1 AND campaign_id=$2",
                &[&user, &id],
            )
            .await?
            .map(|r| r.get::<_, i32>(0))
            .unwrap_or(allowance);
        let expired:i64=c.query_one("SELECT COALESCE(SUM(tickets-used),0)::bigint FROM lottery_ticket_grants g JOIN lottery_campaigns c ON c.id=g.campaign_id WHERE g.user_id=$1 AND (c.status='ended' OR c.ends_at<=now())", &[&user]).await?.get(0);
        let used: i64 = c
            .query_one(
                "SELECT COUNT(*)::bigint FROM lottery_draws WHERE user_id=$1 AND campaign_id=$2",
                &[&user, &id],
            )
            .await?
            .get(0);
        let prizes:Vec<Value>=c.query("SELECT to_jsonb(p) FROM lottery_prizes p WHERE campaign_id=$1 AND active ORDER BY code",&[&id]).await?.iter().map(|r|{let p:Value=r.get(0);json!({"code":p["code"],"name":p["name"],"credits":p["credits"],"weight":p["weight"],"remaining":p["remaining"]})}).collect();
        Ok(
            json!({"available":!prizes.iter().any(|p|p["remaining"]==0),"campaign":{"id":id,"code":raw["code"],"startsAt":raw["starts_at"],"endsAt":raw["ends_at"],"rules":raw["rules_json"]},"drawsRemaining":remaining,"drawsUsed":used,"drawsExpired":expired,"prizes":prizes}),
        )
    }
    pub async fn draw_lottery(&self, user: Uuid, key: &str) -> Result<Value, BackendError> {
        valid_key(key)?;
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        lock_account(&tx, user).await?;
        if let Some(r) = tx
            .query_opt(
                "SELECT result_json FROM lottery_draws WHERE user_id=$1 AND idempotency_key=$2",
                &[&user, &key],
            )
            .await?
        {
            return Ok(r.get(0));
        }
        let raw:Value=tx.query_opt("SELECT to_jsonb(c) FROM lottery_campaigns c WHERE status='active' AND starts_at<=now() AND ends_at>now() ORDER BY starts_at DESC LIMIT 1",&[]).await?.ok_or(BackendError::NotFound)?.get(0);
        let id: Uuid =
            serde_json::from_value(raw["id"].clone()).map_err(|_| BackendError::Internal)?;
        let allowance = draw_allowance(&raw)?;
        tx.execute("INSERT INTO lottery_accounts(user_id,campaign_id,draws_remaining) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",&[&user,&id,&allowance]).await?;
        if tx.execute("UPDATE lottery_accounts SET draws_remaining=draws_remaining-1 WHERE user_id=$1 AND campaign_id=$2 AND draws_remaining>0",&[&user,&id]).await?!=1{return Err(BackendError::Conflict("no lottery draws remaining".into()));}
        let ticket = if raw["rules_json"]["rechargeThresholdMinor"].is_number() {
            let order:Uuid=tx.query_opt("SELECT order_id FROM lottery_ticket_grants WHERE user_id=$1 AND campaign_id=$2 AND used<tickets ORDER BY created_at,order_id FOR UPDATE LIMIT 1",&[&user,&id]).await?.ok_or(BackendError::Conflict("no eligible recharge ticket".into()))?.get(0);
            tx.execute(
                "UPDATE lottery_ticket_grants SET used=used+1 WHERE order_id=$1 AND campaign_id=$2",
                &[&order, &id],
            )
            .await?;
            Some(order)
        } else {
            None
        };
        let days = raw["rules_json"]["rewardValidityDays"]
            .as_i64()
            .unwrap_or(30);
        if !(1..=3650).contains(&days) {
            return Err(BackendError::Invalid("reward validity".into()));
        }
        let rows=tx.query("SELECT id,name,credits,weight,code,remaining FROM lottery_prizes WHERE campaign_id=$1 AND active AND reward_kind='credits' ORDER BY code FOR UPDATE",&[&id]).await?;
        if rows.iter().any(|r| r.get::<_, Option<i32>>(5) == Some(0)) {
            return Err(BackendError::Conflict(
                "prize stock exhausted; campaign paused".into(),
            ));
        }
        let weights: Vec<i32> = rows.iter().map(|r| r.get(3)).collect();
        let total: i64 = weights.iter().map(|w| i64::from(*w)).sum();
        if total <= 0
            || raw["rules_json"]["weightTotal"]
                .as_i64()
                .is_some_and(|v| v != total)
        {
            return Err(BackendError::Invalid("empty prize distribution".into()));
        }
        let index = weighted_index(&weights, rand::rngs::OsRng.gen_range(0..total))?;
        let prize = &rows[index];
        let prize_id: Uuid = prize.get(0);
        let credits: i64 = prize.get(2);
        tx.execute("UPDATE lottery_prizes SET remaining=remaining-1 WHERE id=$1 AND remaining IS NOT NULL AND remaining>0", &[&prize_id]).await?;
        let draw = Uuid::new_v4();
        let result = json!({"id":draw,"prizeCode":prize.get::<_,String>(4),"ticketOrderId":ticket,"prizeName":prize.get::<_,String>(1),"credits":credits,"status":if credits>0 {"awarded"} else {"no_reward"},"rewardStatus":if credits>0 {"posted"} else {"no_reward"},"ruleVersion":format!("{}:r{}",raw["code"].as_str().unwrap_or("unknown"),raw["rules_json"]["revision"].as_i64().unwrap_or(1)),"rulesSnapshot":raw["rules_json"],"createdAt":Utc::now(),"expiresAt":Utc::now()+Duration::days(days)});
        tx.execute("INSERT INTO lottery_draws(id,user_id,campaign_id,idempotency_key,prize_id,status,result_json,ticket_order_id) VALUES($1,$2,$3,$4,$5,$8,$6,$7)",&[&draw,&user,&id,&key,&prize_id,&result,&ticket,&if credits>0 {"awarded"} else {"no_reward"}]).await?;
        grant(
            &tx,
            user,
            credits,
            "promotion",
            "lottery_reward",
            raw["code"].as_str().ok_or(BackendError::Internal)?,
            &draw.to_string(),
            days as i32,
        )
        .await?;
        tx.commit().await?;
        Ok(result)
    }
    pub async fn lottery_history(&self, user: Uuid) -> Result<Vec<Value>, BackendError> {
        Ok(self.connection().await?.query("SELECT result_json FROM lottery_draws WHERE user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100",&[&user]).await?.iter().map(|r|r.get(0)).collect())
    }
}
fn draw_allowance(raw: &Value) -> Result<i32, BackendError> {
    raw["rules_json"]["drawsPerAccount"]
        .as_i64()
        .filter(|n| *n >= 0 && *n <= 100)
        .map(|n| n as i32)
        .ok_or(BackendError::Internal)
}
fn product_view(p: Value) -> Value {
    json!({"skuVersion":p["sku_version"],"kind":p["kind"],"name":p["name"],"amountMinor":p["amount_minor"],"currency":p["currency"],"credits":p["credits"],"bonusCredits":p["bonus_credits"],"metadata":p["metadata_json"],"validityDays":p["validity_days"],"rules":p["metadata_json"]["description"].as_str().unwrap_or("测试额度，不可提现；到期失效，不代表正式售价。")})
}
fn order_view(o: Value) -> Value {
    let product = &o["product_snapshot"];
    json!({"id":o["id"],"skuVersion":o["sku_version"],"status":o["state"],"amountMinor":o["amount_minor"],"currency":o["currency"],"credits":o["credits"],"bonusCredits":o["bonus_credits"],"createdAt":o["created_at"],"expiresAt":o["expires_at"],"paidAt":o["paid_at"],"grantStatus":if o["state"]=="paid" {"posted"} else {"not_posted"},"paymentMethod":o["payment_method"],"testMode":o["payment_method"].as_str().is_none_or(|method| !matches!(method,"alipay_page" | "alipay_nowpay")),
        "productName":product["name"],"catalogVersion":product["metadata_json"]["catalogVersion"],"sku":product["metadata_json"]["sku"]})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn probability_boundaries_match_published_weights() {
        let mut counts = [0; 3];
        for t in 0..100 {
            counts[weighted_index(&[70, 25, 5], t).unwrap()] += 1;
        }
        assert_eq!(counts, [70, 25, 5]);
        assert!(weighted_index(&[], 0).is_err());
        assert!(weighted_index(&[0], 0).is_err());
        assert!(weighted_index(&[1], 1).is_err());
    }
    #[test]
    fn keys_and_allowances_reject_unbounded_input() {
        assert!(valid_key("").is_err());
        assert!(valid_key("test-key_1").is_ok());
        assert!(draw_allowance(&json!({"rules_json":{"drawsPerAccount":101}})).is_err());
    }
}
