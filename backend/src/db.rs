use argon2::password_hash::{rand_core::OsRng, SaltString};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use chrono::{Duration, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio_postgres::{NoTls, Row, Transaction};
use uuid::Uuid;

use crate::{
    config::Config,
    domain::{
        BalanceView, CreateTaskRequest, Operation, PricingView, SessionView, TaskView, UserView,
    },
    error::BackendError,
};

#[derive(Clone)]
pub struct Db {
    pool: bb8::Pool<bb8_postgres::PostgresConnectionManager<NoTls>>,
    expected_marker: &'static str,
}
#[derive(Clone, Copy)]
pub struct PoolSettings {
    pub max_size: u32,
    pub acquire_seconds: u64,
    pub idle_seconds: u64,
    pub lifetime_seconds: u64,
}
impl Default for PoolSettings {
    fn default() -> Self {
        Self {
            max_size: 8,
            acquire_seconds: 3,
            idle_seconds: 60,
            lifetime_seconds: 600,
        }
    }
}
impl Db {
    pub async fn connect(url: &str) -> Result<Self, BackendError> {
        Self::connect_pool(url, PoolSettings::default(), false).await
    }
    pub async fn connect_pool(
        url: &str,
        settings: PoolSettings,
        production: bool,
    ) -> Result<Self, BackendError> {
        if settings.max_size == 0
            || settings.max_size > 32
            || settings.acquire_seconds == 0
            || settings.acquire_seconds > 30
            || settings.idle_seconds == 0
            || settings.lifetime_seconds < settings.idle_seconds
        {
            return Err(BackendError::Config("invalid bounded pool settings".into()));
        }
        if production {
            crate::config::validate_production_database(url)?;
        } else {
            crate::config::validate_test_database(url)?;
        }
        let mut cfg = url
            .parse::<tokio_postgres::Config>()
            .map_err(|_| BackendError::Config("invalid database configuration".into()))?;
        cfg.connect_timeout(std::time::Duration::from_secs(settings.acquire_seconds));
        let staging = cfg.get_dbname() == Some("xianyu_credits_staging");
        let manager = bb8_postgres::PostgresConnectionManager::new(cfg, NoTls);
        let pool = bb8::Pool::builder()
            .max_size(settings.max_size)
            .min_idle(Some(1))
            .connection_timeout(std::time::Duration::from_secs(settings.acquire_seconds))
            .idle_timeout(Some(std::time::Duration::from_secs(settings.idle_seconds)))
            .max_lifetime(Some(std::time::Duration::from_secs(
                settings.lifetime_seconds,
            )))
            .test_on_check_out(true)
            .build(manager)
            .await
            .map_err(|_| BackendError::Config("database pool unavailable".into()))?;
        let db = Self {
            pool,
            expected_marker: if production {
                "XIANYU_PRODUCTION"
            } else if staging {
                "XIANYU_ISOLATED_STAGING_ONLY"
            } else {
                "XIANYU_ISOLATED_TEST_ONLY"
            },
        };
        db.connection().await?;
        Ok(db)
    }
    pub(crate) async fn connection(
        &self,
    ) -> Result<
        bb8::PooledConnection<'_, bb8_postgres::PostgresConnectionManager<NoTls>>,
        BackendError,
    > {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| BackendError::Unavailable)?;
        let marker:Option<String>=client.query_one("SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()",&[]).await?.get(0);
        if marker.as_deref() != Some(self.expected_marker) {
            return Err(BackendError::Config(
                "database isolation marker mismatch".into(),
            ));
        }
        Ok(client)
    }
    pub fn pool_status(&self) -> serde_json::Value {
        let s = self.pool.state();
        serde_json::json!({"connections":s.connections,"idle":s.idle_connections})
    }
    pub async fn migrate(&self) -> Result<(), BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(192192)", &[])
            .await?;
        tx.batch_execute(
            "CREATE TABLE IF NOT EXISTS backend_migrations(version INTEGER PRIMARY KEY)",
        )
        .await?;
        for (version, sql) in [
            (1_i32, include_str!("../migrations/001_initial.up.sql")),
            (2, include_str!("../migrations/002_commerce_lottery.up.sql")),
            (3, include_str!("../migrations/003_wallet_integrity.up.sql")),
            (4, include_str!("../migrations/004_worker_recovery.up.sql")),
            (
                5,
                include_str!("../migrations/005_commercial_center.up.sql"),
            ),
            (
                6,
                include_str!("../migrations/006_commercial_catalog_inventory.up.sql"),
            ),
            (7, include_str!("../migrations/007_payment_refunds.up.sql")),
            (8, include_str!("../migrations/008_precloud_p0.up.sql")),
            (9, include_str!("../migrations/009_gateway_holds.up.sql")),
            (
                10,
                include_str!("../migrations/010_controlled_live_calls.up.sql"),
            ),
            (11, include_str!("../migrations/011_unknown_prices.up.sql")),
            (
                12,
                include_str!("../migrations/012_call_category_limits.up.sql"),
            ),
            (
                13,
                include_str!("../migrations/013_account_profiles.up.sql"),
            ),
            (14, include_str!("../migrations/014_usage_pricing.up.sql")),
            (15, include_str!("../migrations/015_platform_v2.up.sql")),
            (16, include_str!("../migrations/016_workspace.up.sql")),
            (
                18,
                include_str!("../migrations/018_gateway_transaction_identity.up.sql"),
            ),
            (
                19,
                include_str!("../migrations/019_alipay_sku_mapping.up.sql"),
            ),
            (20, include_str!("../migrations/020_workspace_sync.up.sql")),
            (
                21,
                include_str!("../migrations/021_launch_credits_catalog.up.sql"),
            ),
            (22, include_str!("../migrations/022_alipay_oauth.up.sql")),
            (
                23,
                include_str!("../migrations/023_alipay_nowpay_attempts.up.sql"),
            ),
            (
                24,
                include_str!("../migrations/024_nowpay_purchase_snapshot.up.sql"),
            ),
            (25, include_str!("../migrations/025_account_avatars.up.sql")),
            (26, include_str!("../migrations/026_phone_verification.up.sql")),
            (27, include_str!("../migrations/027_welcome_credits.up.sql")),
            (28, include_str!("../migrations/028_account_language.up.sql")),
            (29, include_str!("../migrations/029_nowpay_checkout_batches.up.sql")),
            (30, include_str!("../migrations/030_email_codes.up.sql")),
            (31, include_str!("../migrations/031_captcha_registration_receipts.up.sql")),
            (32, include_str!("../migrations/032_security_mail_outbox.up.sql")),
        ] {
            if tx
                .query_opt(
                    "SELECT version FROM backend_migrations WHERE version=$1",
                    &[&version],
                )
                .await?
                .is_none()
            {
                tx.batch_execute(sql).await?;
                tx.execute(
                    "INSERT INTO backend_migrations(version) VALUES($1)",
                    &[&version],
                )
                .await?;
            }
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn seed_test_rules(&self) -> Result<(), BackendError> {
        let client = self.connection().await?;
        for (operation, version) in [
            ("copywriting", "test-copywriting-v1"),
            ("text_chat", "test-text-v1"),
            ("image_generation", "test-image-v1"),
            ("image_edit", "test-edit-v1"),
            ("vision", "test-vision-v1"),
        ] {
            client.execute("INSERT INTO pricing_rules(id,operation,version,reserve,success_charge,active) VALUES($1,$2,$3,10,10,true) ON CONFLICT(version) DO NOTHING", &[&Uuid::new_v4(), &operation, &version]).await?;
        }
        Ok(())
    }

    pub async fn seed_test_commerce(&self) -> Result<(), BackendError> {
        let client = self.connection().await?;
        client.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'credit_pack','test-pack-100','测试额度包',990,'CNY',100,20,90,true,'{}') ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4()]).await?;
        for (sku, name, amount, credits, validity, description) in [
            (
                "test-sub-monthly-basic",
                "个人卖家基础版",
                1990_i64,
                300_i64,
                30_i32,
                "基础文案与图片测试权益",
            ),
            (
                "test-sub-monthly-creator",
                "个人卖家进阶版",
                3990_i64,
                800_i64,
                30_i32,
                "更高测试额度与进阶记录",
            ),
            (
                "test-sub-monthly-studio",
                "工作室测试版",
                7990_i64,
                2000_i64,
                30_i32,
                "工作室联调权益，仅隔离测试",
            ),
        ] {
            client.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'subscription',$2,$3,$4,'CNY',$5,0,$6,true,$7) ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4(),&sku,&name,&amount,&credits,&validity,&serde_json::json!({"description":description})]).await?;
        }
        client.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'subscription','test-sub-monthly','旧测试订阅',1990,'CNY',300,0,30,true,'{}') ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4()]).await?;
        client.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'credit_pack','test-trial-20','余额耗尽体验包',1,'CNY',20,0,30,true,$2) ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4(),&serde_json::json!({"description":"仅测试：20额度，可执行两次10额度任务；用于耗尽与充值恢复验收"})]).await?;
        client.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'credit_pack','test-payment-failure','测试支付失败包',100,'CNY',100,0,30,true,$2) ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4(),&serde_json::json!({"mockPaymentOutcome":"failure"})]).await?;
        let campaign_id = Uuid::parse_str("00000000-0000-4000-8000-000000000001")
            .expect("static test campaign id");
        client.execute("INSERT INTO lottery_campaigns(id,code,status,starts_at,ends_at,rules_json) VALUES($1,'test-campaign','active',now()-interval '1 day',now()+interval '30 days',$2) ON CONFLICT(code) DO NOTHING", &[&campaign_id, &serde_json::json!({"drawsPerAccount":3,"testOnly":true,"description":"测试账户免费获得3次机会；不与付费挂钩；奖励有效期30天，不可提现。"})]).await?;
        for (code, name, kind, credits, weight) in [
            ("credits-10", "10 Credits", "credits", 10_i64, 70_i32),
            ("credits-50", "50 Credits", "credits", 50_i64, 25_i32),
            ("credits-100", "100 Credits", "credits", 100_i64, 5_i32),
        ] {
            client.execute("INSERT INTO lottery_prizes(id,campaign_id,code,name,reward_kind,credits,weight,active) VALUES($1,$2,$3,$4,$5,$6,$7,true) ON CONFLICT(campaign_id,code) DO NOTHING", &[&Uuid::new_v4(), &campaign_id, &code, &name, &kind, &credits, &weight]).await?;
        }
        drop(client);
        self.seed_reference_catalog().await?;
        Ok(())
    }

    pub async fn register(&self, email: &str, password: &str) -> Result<UserView, BackendError> {
        let email = email.trim().to_ascii_lowercase();
        validate_credentials(&email, password)?;
        let hash = hash_password(password)?;
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        let user = Self::insert_account(&tx,&email,&hash).await?;
        tx.commit().await?;
        Ok(user)
    }

    pub(crate) async fn insert_account(
        tx: &tokio_postgres::Transaction<'_>, email: &str, hash: &str,
    ) -> Result<UserView,BackendError> {
        let id = Uuid::new_v4();
        if tx.query_opt(
            "INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id",
            &[&id,&email,&hash],
        ).await?.is_none() {
            return Err(BackendError::Conflict("email already exists".into()));
        }
        tx.execute(
            "INSERT INTO credit_accounts(user_id,available,frozen,consumed) VALUES($1,0,0,0)",
            &[&id],
        )
        .await?;
        Ok(UserView {
            id,
            email: email.into(),
            role: "user".into(),
            display_name: String::new(),
            must_change_password: false,
        })
    }

    pub async fn login(
        &self,
        email: &str,
        password: &str,
        config: &Config,
    ) -> Result<SessionView, BackendError> {
        self.login_with_preference(email, password, config, false)
            .await
            .map(|(session, _)| session)
    }

    pub async fn login_with_preference(
        &self,
        email: &str,
        password: &str,
        config: &Config,
        remember_me: bool,
    ) -> Result<(SessionView, bool), BackendError> {
        let email = email.trim().to_ascii_lowercase();
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        let row = tx
            .query_opt(
                "SELECT id,email,password_hash,role,status,display_name,must_change_password FROM users WHERE lower(email)=$1 FOR UPDATE",
                &[&email],
            )
            .await?
            .ok_or(BackendError::Unauthorized)?;
        if row.get::<_, String>(4) != "active" || !verify_password(password, row.get(2))? {
            return Err(BackendError::Unauthorized);
        }
        let token = Uuid::new_v4().to_string();
        let token_hash = digest(&token);
        let remembered =
            remember_me && row.get::<_, &str>(3) == "user" && !row.get::<_, bool>(6);
        let hours = if remembered {
            crate::domain::REMEMBERED_SESSION_HOURS
        } else {
            config.session_ttl_hours
        };
        let expires = Utc::now() + Duration::hours(hours);
        crate::welcome::grant_after_verification(&tx, row.get(0)).await?;
        tx.execute(
            "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
            &[&token_hash, &row.get::<_, Uuid>(0), &expires],
        )
        .await?;
        tx.commit().await?;
        Ok((SessionView {
            token,
            user: UserView {
                id: row.get(0),
                email: row.get(1),
                role: row.get(3),
                display_name: row.get(5),
                must_change_password: row.get(6),
            },
        }, remembered))
    }

    pub async fn revoke_session(&self, token: &str) -> Result<(), BackendError> {
        let client = self.connection().await?;
        client
            .execute(
                "UPDATE sessions SET revoked_at=now() WHERE token_hash=$1",
                &[&digest(token)],
            )
            .await?;
        Ok(())
    }

    pub async fn authenticate(&self, token: &str) -> Result<UserView, BackendError> {
        let client = self.connection().await?;
        let row = client.query_opt("SELECT u.id,u.email,u.role,u.display_name,u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active'", &[&digest(token)]).await?.ok_or(BackendError::Unauthorized)?;
        Ok(UserView {
            id: row.get(0),
            email: row.get(1),
            role: row.get(2),
            display_name: row.get(3),
            must_change_password: row.get(4),
        })
    }

    pub async fn balance(&self, user_id: Uuid) -> Result<BalanceView, BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        crate::commerce::lock_account(&tx, user_id).await?;
        crate::commerce::expire_lots(&tx, user_id).await?;
        let row = tx
            .query_opt(
                "SELECT available,frozen,consumed FROM credit_accounts WHERE user_id=$1",
                &[&user_id],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        let expiring = tx.query_one("SELECT COALESCE(SUM(available) FILTER (WHERE expires_at IS NOT NULL AND expires_at <= now()+interval '30 days'),0)::bigint, MIN(expires_at) FILTER (WHERE expires_at IS NOT NULL AND expires_at <= now()+interval '30 days') FROM credit_lots WHERE user_id=$1 AND available>0", &[&user_id]).await?;
        let recharged:i64 = tx.query_one("SELECT COALESCE(SUM(delta_available),0)::bigint FROM ledger_entries WHERE user_id=$1 AND kind IN ('purchase_credit','purchase_bonus')", &[&user_id]).await?.get(0);
        tx.commit().await?;
        Ok(BalanceView {
            total: row.get::<_, i64>(0) + row.get::<_, i64>(1),
            recharged,
            available: row.get(0),
            frozen: row.get(1),
            consumed: row.get(2),
            expiring_soon: expiring.get(0),
            expiring_at: expiring.get(1),
        })
    }

    pub async fn subscription(&self, user_id: Uuid) -> Result<Option<Value>, BackendError> {
        let client = self.connection().await?;
        let row = client.query_opt("SELECT plan_version,CASE WHEN status='active' AND ends_at<=now() THEN 'expired' WHEN status='active' AND starts_at>now() THEN 'scheduled' ELSE status END,starts_at,ends_at FROM subscriptions WHERE user_id=$1 ORDER BY (status='active' AND starts_at<=now() AND ends_at>now()) DESC,ends_at DESC LIMIT 1", &[&user_id]).await?;
        Ok(row.map(|r| serde_json::json!({"planVersion": r.get::<_,String>(0), "status": r.get::<_,String>(1), "startsAt": r.get::<_,chrono::DateTime<Utc>>(2), "endsAt": r.get::<_,chrono::DateTime<Utc>>(3)})))
    }

    pub async fn pricing(&self) -> Result<Vec<PricingView>, BackendError> {
        let client = self.connection().await?;
        let rows = client.query("SELECT operation,version,reserve,success_charge,usage_pricing FROM pricing_rules WHERE active ORDER BY operation", &[]).await?;
        Ok(rows
            .into_iter()
            .map(|r| PricingView {
                operation: r.get(0),
                version: r.get(1),
                reserve: r.get(2),
                success_charge: r.get(3),
                usage_pricing: r.get(4),
            })
            .collect())
    }

    pub async fn ledger(&self, user_id: Uuid, limit: i64) -> Result<Vec<Value>, BackendError> {
        self.ledger_page(user_id, limit, 0).await
    }
    pub async fn ledger_page(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Value>, BackendError> {
        let client = self.connection().await?;
        let rows = client.query("SELECT e.id,e.task_id,e.kind,e.delta_available,e.delta_frozen,e.delta_consumed,e.source,e.rule_version,e.reason,e.created_at,e.business_ref,t.operation,t.status FROM ledger_entries e LEFT JOIN ai_tasks t ON t.id=e.task_id AND t.user_id=e.user_id WHERE e.user_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT $2 OFFSET $3", &[&user_id,&limit.clamp(1,100),&offset.clamp(0,100000)]).await?;
        Ok(rows.into_iter().map(|r| serde_json::json!({"id":r.get::<_,Uuid>(0),"taskId":r.get::<_,Option<Uuid>>(1),"kind":r.get::<_,String>(2),"deltaAvailable":r.get::<_,i64>(3),"deltaFrozen":r.get::<_,i64>(4),"deltaConsumed":r.get::<_,i64>(5),"source":r.get::<_,Option<String>>(6),"ruleVersion":r.get::<_,Option<String>>(7),"reason":r.get::<_,Option<String>>(8),"createdAt":r.get::<_,chrono::DateTime<Utc>>(9),"businessRef":r.get::<_,Option<String>>(10),"operation":r.get::<_,Option<String>>(11),"status":r.get::<_,Option<String>>(12).unwrap_or("posted".into())})).collect())
    }

    pub async fn create_task(
        &self,
        user_id: Uuid,
        input: &CreateTaskRequest,
    ) -> Result<TaskView, BackendError> {
        self.create_task_with_nowpay(user_id, input, false, None).await
    }

    pub(crate) async fn create_task_with_nowpay(
        &self,
        user_id: Uuid,
        input: &CreateTaskRequest,
        welcome_only: bool,
        nowpay_balance: Option<i64>,
    ) -> Result<TaskView, BackendError> {
        if input.idempotency_key.is_empty()
            || input.idempotency_key.len() > 128
            || input.payload_sha256.len() != 64
        {
            return Err(BackendError::Invalid(
                "invalid idempotency key or payload digest".into(),
            ));
        }
        if input.payload["origin"] == "workbench" {
            crate::provider::validate_workbench(input.operation, &input.payload)?;
        }
        if json_digest(&input.payload) != input.payload_sha256 {
            return Err(BackendError::Invalid(
                "payload digest does not match payload".into(),
            ));
        }
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        crate::commerce::lock_account(&tx, user_id).await?;
        if let Some(existing) = tx.query_opt("SELECT id,payload_sha256,operation,status,rule_version,reserved,settled,attempts,
            CASE WHEN nowpay_reserve IS NOT NULL AND status<>'succeeded' THEN NULL ELSE result_json END,
            safe_error_code,created_at,ended_at FROM ai_tasks WHERE user_id=$1 AND idempotency_key=$2", &[&user_id, &input.idempotency_key]).await? {
            if existing.get::<_,String>(1) != input.payload_sha256 || existing.get::<_,String>(2) != input.operation.as_str() { return Err(BackendError::Conflict("idempotency key payload mismatch".into())); }
            return Ok(task_from_row(&existing));
        }
        let active:i64=tx.query_one("SELECT count(*) FROM ai_tasks WHERE user_id=$1 AND status IN ('reserved','submitted','cancel_requested')",&[&user_id]).await?.get(0);
        if active >= 16 {
            return Err(BackendError::RateLimited);
        }
        if crate::live_calls::acceptance_account(user_id) {
            let operation = input.operation.as_str();
            let version = crate::live_calls::acceptance_rule(operation);
            let permit = tx
                .query_opt(
                    "SELECT a.allowed_calls-a.used_calls FROM provider_models m
                 JOIN live_call_authorizations a ON a.id=m.call_authorization
                 WHERE m.operation=$1 AND m.enabled AND m.profile='hosted' AND m.provider='daseinai'
                 AND a.enabled AND a.expires_at>now() AND a.category=$2",
                    &[&operation, &crate::live_calls::category(input.operation)],
                )
                .await?
                .ok_or(BackendError::Unavailable)?;
            let remaining: i32 = permit.get(0);
            let pending: i64 = tx
                .query_one(
                    "SELECT count(*) FROM ai_tasks t WHERE t.user_id=$1 AND t.rule_version=$2
                 AND (t.status='reserved' OR (t.status='submitted' AND NOT EXISTS
                   (SELECT 1 FROM live_provider_calls c WHERE c.task_id=t.id)))",
                    &[&user_id, &version],
                )
                .await?
                .get(0);
            if i64::from(remaining) <= pending {
                return Err(BackendError::BudgetExceeded);
            }
            if input.operation == Operation::ImageGeneration
                && input.payload["n"].as_u64().unwrap_or(1) != 1
            {
                return Err(BackendError::Invalid(
                    "manual acceptance supports one image per request".into(),
                ));
            }
            let id = Uuid::new_v4();
            tx.execute(
                "INSERT INTO pricing_rules(id,operation,version,reserve,success_charge,active)
                VALUES($1,$2,$3,0,0,false) ON CONFLICT(version) DO NOTHING",
                &[&Uuid::new_v4(), &operation, &version],
            )
            .await?;
            tx.execute("INSERT INTO ai_tasks(id,user_id,operation,idempotency_key,payload_sha256,payload_json,rule_version,reserved,status)
                VALUES($1,$2,$3,$4,$5,$6,$7,0,'reserved')", &[&id,&user_id,&operation,&input.idempotency_key,&input.payload_sha256,&input.payload,&version]).await?;
            tx.commit().await?;
            drop(client);
            return self.get_task(user_id, id).await;
        }
        crate::commerce::expire_lots(&tx, user_id).await?;
        let operation = input.operation.as_str();
        let rule = tx.query_opt("SELECT version,reserve,success_charge FROM pricing_rules WHERE operation=$1 AND active=true", &[&operation]).await?.ok_or_else(|| BackendError::ProviderUnavailable("pricing rule is not configured".into()))?;
        let version: String = rule.get(0);
        let quote: i64 = rule.get(1);
        let reserve = if welcome_only {
            quote.min(crate::welcome::available(&tx, user_id).await?)
        } else {
            quote
        };
        let hosted_reserve = quote - reserve;
        if hosted_reserve > 0 {
            let balance = nowpay_balance.ok_or(BackendError::InsufficientCredits)?;
            let configured = tx.query_opt(
                "SELECT 1 FROM provider_models WHERE operation=$1 AND profile='hosted' AND enabled
                 AND estimate_micros > 0 AND task_max_micros >= estimate_micros
                 AND call_authorization IS NULL AND price_version IS NOT NULL", &[&operation],
            ).await?.is_some();
            if !configured {
                return Err(BackendError::Unavailable);
            }
            if balance < hosted_reserve {
                return Err(BackendError::InsufficientCredits);
            }
            if tx.query_opt("SELECT 1 FROM ai_tasks WHERE user_id=$1 AND nowpay_reserve IS NOT NULL
                AND status IN ('reserved','submitted','cancel_requested','pending_reconciliation','succeeded')", &[&user_id]).await?.is_some() {
                return Err(BackendError::Conflict("the single Alipay pilot task is already recorded".into()));
            }
        }
        let account = tx
            .query_opt(
                "SELECT available FROM credit_accounts WHERE user_id=$1 FOR UPDATE",
                &[&user_id],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        let available: i64 = account.get(0);
        if available < reserve {
            return Err(BackendError::InsufficientCredits);
        }
        let id = Uuid::new_v4();
        tx.execute("UPDATE credit_accounts SET available=available-$2,frozen=frozen+$2,updated_at=now() WHERE user_id=$1", &[&user_id, &reserve]).await?;
        let hosted_reserve = (hosted_reserve > 0).then_some(hosted_reserve);
        tx.execute("INSERT INTO ai_tasks(id,user_id,operation,idempotency_key,payload_sha256,payload_json,rule_version,reserved,nowpay_reserve,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserved')", &[&id, &user_id, &operation, &input.idempotency_key, &input.payload_sha256, &input.payload, &version, &reserve, &hosted_reserve]).await?;
        if reserve > 0 || hosted_reserve.is_none() {
        crate::commerce::reserve_lots(&tx, user_id, id, reserve, welcome_only).await?;
        insert_ledger(
            &tx,
            user_id,
            Some(id),
            &format!("reserve:{id}"),
            "reserve",
            -reserve,
            reserve,
            0,
            Some(&version),
            None,
        )
        .await?;
        }
        tx.commit().await?;
        drop(client);
        self.get_task(user_id, id).await
    }

    pub async fn tasks(&self, user: Uuid) -> Result<Vec<TaskView>, BackendError> {
        let c = self.connection().await?;
        // Wallet/task lists need metering metadata, not megabytes of inline image bytes.
        // The owner-scoped single-task endpoint retains the complete durable result.
        Ok(c.query("SELECT id,payload_sha256,operation,status,rule_version,reserved,settled,attempts,
            CASE WHEN nowpay_reserve IS NOT NULL AND status<>'succeeded' THEN NULL ELSE result_json - 'images' END,
            safe_error_code,created_at,ended_at FROM ai_tasks WHERE user_id=$1 ORDER BY created_at DESC LIMIT 30",&[&user]).await?.iter().map(task_from_row).collect())
    }
    pub async fn get_task(&self, user_id: Uuid, id: Uuid) -> Result<TaskView, BackendError> {
        let client = self.connection().await?;
        let row = client.query_opt("SELECT id,payload_sha256,operation,status,rule_version,reserved,settled,attempts,
            CASE WHEN nowpay_reserve IS NOT NULL AND status<>'succeeded' THEN NULL ELSE result_json END,
            safe_error_code,created_at,ended_at FROM ai_tasks WHERE id=$1 AND user_id=$2", &[&id, &user_id]).await?.ok_or(BackendError::NotFound)?;
        Ok(task_from_row(&row))
    }

    pub async fn cancel_task(&self, user_id: Uuid, id: Uuid) -> Result<TaskView, BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        crate::commerce::lock_account(&tx, user_id).await?;
        let row = tx
            .query_opt(
                "SELECT status,reserved,nowpay_reserve,rule_version FROM ai_tasks WHERE id=$1 AND user_id=$2 FOR UPDATE",
                &[&id, &user_id],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        let status: String = row.get(0);
        let reserved: i64 = row.get(1);
        if matches!(
            status.as_str(),
            "succeeded" | "settled" | "failed" | "refunded" | "pending_reconciliation"
        ) {
            tx.commit().await?;
            drop(client);
            return self.get_task(user_id, id).await;
        }
        if matches!(status.as_str(), "submitted" | "cancel_requested") {
            tx.execute(
                "UPDATE ai_tasks SET status='cancel_requested' WHERE id=$1",
                &[&id],
            )
            .await?;
        } else if (row.get::<_, Option<i64>>(2).is_some() && reserved == 0)
            || crate::live_calls::is_acceptance_rule(row.get(3))
        {
            tx.execute("UPDATE ai_tasks SET status='failed',ended_at=now(),safe_error_code='cancelled_before_dispatch' WHERE id=$1", &[&id]).await?;
        } else {
            tx.execute(
                "UPDATE ai_tasks SET status='refunded',ended_at=now() WHERE id=$1",
                &[&id],
            )
            .await?;
            tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$2,updated_at=now() WHERE user_id=$1", &[&user_id, &reserved]).await?;
            crate::commerce::finish_lots(&tx, id, 0).await?;
            insert_ledger(
                &tx,
                user_id,
                Some(id),
                &format!("refund:{id}"),
                "cancel_refund",
                reserved,
                -reserved,
                0,
                None,
                Some("cancelled before provider submission"),
            )
            .await?;
        }
        tx.commit().await?;
        drop(client);
        self.get_task(user_id, id).await
    }

    /// Expired dispatches are never returned to the runnable queue or refunded automatically.
    /// Lock only tasks here: no account/lot mutation, avoiding account/task lock inversion.
    pub async fn recover_expired_tasks(&self) -> Result<u64, BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        let rows = tx.query("SELECT id FROM ai_tasks WHERE status IN ('submitted','cancel_requested') AND (lease_expires_at IS NULL OR lease_expires_at<=now()) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 100", &[]).await?;
        for row in &rows {
            let id: Uuid = row.get(0);
            tx.execute("UPDATE ai_tasks SET status='pending_reconciliation',safe_error_code='worker_lease_expired' WHERE id=$1", &[&id]).await?;
            tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code) SELECT $1,id,attempts,'unknown','unknown','worker_lease_expired' FROM ai_tasks WHERE id=$2 ON CONFLICT(task_id,attempt_no) DO NOTHING", &[&Uuid::new_v4(),&id]).await?;
        }
        tx.execute("UPDATE provider_costs SET state='pending_reconciliation',updated_at=now() WHERE state IN ('reserved','submitted') AND task_id IN (SELECT id FROM ai_tasks WHERE status='pending_reconciliation')",&[]).await?;
        tx.commit().await?;
        Ok(rows.len() as u64)
    }

    pub async fn claim_next_task(
        &self,
    ) -> Result<Option<(Uuid, Uuid, Operation, Value, i64, i64, String)>, BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        let pilot_enabled = crate::nowpay_api::ai_enabled();
        let row = tx.query_opt("SELECT id,user_id,operation,payload_json,reserved,attempts,rule_version FROM ai_tasks WHERE status='reserved'
            AND (nowpay_reserve IS NULL OR $1) ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1", &[&pilot_enabled]).await?;
        let Some(row) = row else {
            tx.commit().await?;
            return Ok(None);
        };
        let id: Uuid = row.get(0);
        let user_id: Uuid = row.get(1);
        let operation = parse_operation(row.get::<_, String>(2).as_str())?;
        let attempts: i32 = row.get(5);
        tx.execute(
            "UPDATE ai_tasks SET status='submitted',attempts=attempts+1,lease_expires_at=now()+CASE WHEN operation IN ('image_generation','image_edit') THEN interval '660 seconds' ELSE interval '210 seconds' END WHERE id=$1",
            &[&id],
        )
        .await?;
        tx.commit().await?;
        Ok(Some((
            id,
            user_id,
            operation,
            row.get(3),
            row.get(4),
            attempts as i64,
            row.get(6),
        )))
    }

    pub async fn complete_task(
        &self,
        task_id: Uuid,
        provider_name: &str,
        outcome: &str,
        result: Option<Value>,
        error_code: Option<&str>,
    ) -> Result<(), BackendError> {
        let mut client = self.connection().await?;
        let tx = client.transaction().await?;
        let owner: Uuid = tx
            .query_opt("SELECT user_id FROM ai_tasks WHERE id=$1", &[&task_id])
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        crate::commerce::lock_account(&tx, owner).await?;
        let row = tx.query_opt("SELECT user_id,status,reserved,rule_version,operation,nowpay_reserve FROM ai_tasks WHERE id=$1 FOR UPDATE", &[&task_id]).await?.ok_or(BackendError::NotFound)?;
        let user_id: Uuid = row.get(0);
        let status: String = row.get(1);
        let reserved: i64 = row.get(2);
        let version: String = row.get(3);
        let operation: String = row.get(4);
        // Completion after expiry must not settle even when the scanner has not run yet.
        if matches!(status.as_str(), "submitted" | "cancel_requested") {
            let expired: bool = tx.query_one("SELECT lease_expires_at IS NULL OR lease_expires_at<=now() FROM ai_tasks WHERE id=$1", &[&task_id]).await?.get(0);
            if expired {
                tx.execute("UPDATE ai_tasks SET status='pending_reconciliation',safe_error_code='worker_lease_expired' WHERE id=$1", &[&task_id]).await?;
                tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code) SELECT $1,id,attempts,$2,'unknown','worker_lease_expired' FROM ai_tasks WHERE id=$3 ON CONFLICT(task_id,attempt_no) DO NOTHING", &[&Uuid::new_v4(),&provider_name,&task_id]).await?;
                tx.commit().await?;
                return Ok(());
            }
        }
        if matches!(
            status.as_str(),
            "succeeded" | "settled" | "failed" | "refunded" | "pending_reconciliation"
        ) {
            tx.commit().await?;
            return Ok(());
        }
        if status == "cancel_requested" && outcome == "success" {
            // The upstream may have accepted the request before cancellation. Keep the
            // reservation pending reconciliation instead of silently charging or refunding.
            tx.execute("UPDATE ai_tasks SET status='pending_reconciliation',safe_error_code=$2 WHERE id=$1", &[&task_id, &Some("cancelled_after_submission")]).await?;
            tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code) SELECT $1,id,attempts,$2,$3,$4 FROM ai_tasks WHERE id=$5", &[&Uuid::new_v4(), &provider_name, &outcome, &Some("cancelled_after_submission"), &task_id]).await?;
            tx.commit().await?;
            return Ok(());
        }
        if !matches!(status.as_str(), "submitted" | "cancel_requested") {
            return Err(BackendError::InvalidTransition(
                "task has not been submitted".into(),
            ));
        }
        if let Some(reserve) = row.get::<_, Option<i64>>(5) {
            crate::alipay_nowpay::stage_ai_result(
                &tx,
                task_id,
                &version,
                reserved,
                reserve,
                provider_name,
                outcome,
                result,
                error_code,
            )
            .await?;
            tx.commit().await?;
            return Ok(());
        }
        if crate::live_calls::is_acceptance_rule(&version) {
            let final_status = match outcome {
                "success" => "succeeded",
                "failure" | "cancelled" => "failed",
                "unknown" => "pending_reconciliation",
                _ => return Err(BackendError::Invalid("unknown provider outcome".into())),
            };
            tx.execute(
                "UPDATE ai_tasks SET status=$2,result_json=$3,safe_error_code=$4,
                 ended_at=CASE WHEN $2='pending_reconciliation' THEN NULL ELSE now() END WHERE id=$1",
                &[&task_id,&final_status,&result,&error_code],
            ).await?;
            tx.execute(
                "INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code)
                 SELECT $1,id,attempts,$2,$3,$4 FROM ai_tasks WHERE id=$5",
                &[&Uuid::new_v4(),&provider_name,&outcome,&error_code,&task_id],
            ).await?;
            tx.commit().await?;
            return Ok(());
        }
        match outcome {
            "success" => {
                let price = tx
                    .query_one(
                        "SELECT success_charge,usage_pricing FROM pricing_rules WHERE version=$1",
                        &[&version],
                    )
                    .await?;
                let usage_pricing: Option<Value> = price.get(1);
                let Some(charge) = crate::usage_pricing::charge(
                    usage_pricing.as_ref(),
                    result.as_ref(),
                    price.get(0),
                    reserved,
                ) else {
                    tx.execute("UPDATE ai_tasks SET status='pending_reconciliation',result_json=$2,safe_error_code='usage_settlement_unconfirmed' WHERE id=$1", &[&task_id,&result]).await?;
                    tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code) SELECT $1,id,attempts,$2,'unknown','usage_settlement_unconfirmed' FROM ai_tasks WHERE id=$3", &[&Uuid::new_v4(),&provider_name,&task_id]).await?;
                    tx.commit().await?;
                    return Ok(());
                };
                crate::commerce::finish_lots(&tx, task_id, charge).await?;
                let release = reserved - charge;
                tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$3,consumed=consumed+$4,updated_at=now() WHERE user_id=$1", &[&user_id,&release,&reserved,&charge]).await?;
                tx.execute("UPDATE ai_tasks SET status='succeeded',settled=$2,result_json=$3,ended_at=now() WHERE id=$1", &[&task_id,&charge,&result]).await?;
                insert_ledger(
                    &tx,
                    user_id,
                    Some(task_id),
                    &format!("settle:{task_id}"),
                    "settle",
                    release,
                    -reserved,
                    charge,
                    Some(&version),
                    None,
                )
                .await?;
            }
            "failure" | "cancelled" => {
                crate::commerce::finish_lots(&tx, task_id, 0).await?;
                tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$2,updated_at=now() WHERE user_id=$1", &[&user_id,&reserved]).await?;
                tx.execute("UPDATE ai_tasks SET status='refunded',safe_error_code=$2,ended_at=now() WHERE id=$1", &[&task_id,&error_code]).await?;
                insert_ledger(
                    &tx,
                    user_id,
                    Some(task_id),
                    &format!("refund:{task_id}"),
                    "failure_refund",
                    reserved,
                    -reserved,
                    0,
                    Some(&version),
                    error_code,
                )
                .await?;
            }
            "unknown" => {
                tx.execute("UPDATE ai_tasks SET status='pending_reconciliation',safe_error_code=$2 WHERE id=$1", &[&task_id,&error_code]).await?;
            }
            _ => return Err(BackendError::Invalid("unknown provider outcome".into())),
        }
        tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code) SELECT $1,id,attempts,$2,$3,$4 FROM ai_tasks WHERE id=$5", &[&Uuid::new_v4(), &provider_name, &outcome, &error_code, &task_id]).await?;
        let _ = operation;
        tx.commit().await?;
        Ok(())
    }

    pub async fn create_publish_task(
        &self,
        user_id: Uuid,
        platform: &str,
        idempotency_key: &str,
        payload: Value,
    ) -> Result<Value, BackendError> {
        if !matches!(platform, "xianyu" | "xiaohongshu") {
            return Err(BackendError::Invalid(
                "unsupported publishing platform".into(),
            ));
        }
        let client = self.connection().await?;
        let id = Uuid::new_v4();
        let row = client.query_opt("SELECT id,status,payload_json FROM publish_tasks WHERE user_id=$1 AND idempotency_key=$2", &[&user_id,&idempotency_key]).await?;
        if let Some(row) = row {
            if row.get::<_, Value>(2) != payload {
                return Err(BackendError::Conflict(
                    "publishing idempotency key payload mismatch".into(),
                ));
            }
            return Ok(
                serde_json::json!({"id":row.get::<_,Uuid>(0),"status":row.get::<_,String>(1),"payload":row.get::<_,Value>(2)}),
            );
        }
        client.execute("INSERT INTO publish_tasks(id,user_id,platform,status,payload_json,idempotency_key) VALUES($1,$2,$3,'draft',$4,$5)", &[&id,&user_id,&platform,&payload,&idempotency_key]).await?;
        Ok(serde_json::json!({"id":id,"status":"draft","platform":platform,"payload":payload}))
    }

    pub async fn get_publish_task(&self, user_id: Uuid, id: Uuid) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let r=c.query_opt("SELECT id,platform,status,payload_json FROM publish_tasks WHERE id=$1 AND user_id=$2",&[&id,&user_id]).await?.ok_or(BackendError::NotFound)?;
        Ok(
            serde_json::json!({"id":r.get::<_,Uuid>(0),"platform":r.get::<_,String>(1),"status":r.get::<_,String>(2),"payload":r.get::<_,Value>(3)}),
        )
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn insert_ledger(
    tx: &Transaction<'_>,
    user_id: Uuid,
    task_id: Option<Uuid>,
    key: &str,
    kind: &str,
    da: i64,
    df: i64,
    dc: i64,
    version: Option<&str>,
    reason: Option<&str>,
) -> Result<(), BackendError> {
    tx.execute("INSERT INTO ledger_entries(id,user_id,task_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,rule_version,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(idempotency_key) DO NOTHING", &[&Uuid::new_v4(),&user_id,&task_id,&key,&kind,&da,&df,&dc,&version,&reason]).await?;
    Ok(())
}

fn task_from_row(row: &Row) -> TaskView {
    TaskView {
        id: row.get(0),
        operation: row.get(2),
        status: row.get(3),
        rule_version: row.get(4),
        reserved: row.get(5),
        settled: row.get(6),
        attempts: row.get(7),
        result: row.get(8),
        error_code: row.get(9),
        created_at: row.get(10),
        ended_at: row.get(11),
    }
}
fn parse_operation(value: &str) -> Result<Operation, BackendError> {
    match value {
        "copywriting" => Ok(Operation::Copywriting),
        "text_chat" => Ok(Operation::TextChat),
        "image_generation" => Ok(Operation::ImageGeneration),
        "image_edit" => Ok(Operation::ImageEdit),
        "vision" => Ok(Operation::Vision),
        _ => Err(BackendError::Invalid("unknown operation".into())),
    }
}
pub(crate) fn validate_credentials(email: &str, password: &str) -> Result<(), BackendError> {
    if !email.contains('@') || email.len() > 320 || password.len() < 12 || password.len() > 200 {
        return Err(BackendError::Invalid(
            "email or password does not meet policy".into(),
        ));
    }
    Ok(())
}
pub(crate) fn hash_password(password: &str) -> Result<String, BackendError> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| BackendError::Internal)
}
pub(crate) fn verify_password(password: &str, hash: &str) -> Result<bool, BackendError> {
    let parsed = PasswordHash::new(hash).map_err(|_| BackendError::Internal)?;
    Ok(Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok())
}
pub fn digest(value: &str) -> String {
    hex::encode(Sha256::digest(value.as_bytes()))
}

pub fn json_digest(value: &Value) -> String {
    digest(&value.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_is_hashed_and_never_equal_to_plaintext() {
        let plain = "a-strong-password-123";
        let hash = hash_password(plain).unwrap();
        assert_ne!(hash, plain);
        assert!(verify_password(plain, &hash).unwrap());
        assert!(!verify_password("wrong-password-123", &hash).unwrap());
    }

    #[test]
    fn payload_digest_is_stable_and_not_a_secret() {
        assert_eq!(digest("same"), digest("same"));
        assert_ne!(digest("same"), digest("different"));
        assert_eq!(digest("same").len(), 64);
        assert_eq!(json_digest(&serde_json::json!({"x": 1})).len(), 64);
    }
}

pub fn digest_bytes(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}
