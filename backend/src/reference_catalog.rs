//! Screenshot-derived TEST configuration. Not a supplier price or commercial offer.
use crate::{db::Db, error::BackendError};
use serde_json::json;
use uuid::Uuid;
impl Db {
    pub async fn seed_reference_catalog(&self) -> Result<(), BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        for (credits, amount, discount) in [
            (500_i64, 1900_i64, "9.5折"),
            (1000, 3600, "9折"),
            (2000, 7200, "9折"),
            (3000, 10800, "9折"),
            (5000, 17000, "8.5折"),
            (7500, 25500, "8.5折"),
            (15000, 48000, "8折"),
            (30000, 96000, "8折"),
        ] {
            tx.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,'credit_pack',$2,$3,$4,'CNY',$5,0,90,true,$6) ON CONFLICT(sku_version) DO NOTHING", &[&Uuid::new_v4(),&format!("reference-v111-{credits}"),&format!("{credits} Credits 测试包"),&amount,&credits,&json!({"source":"JuAPI screenshot layout fixture; NOT commercial pricing","discountLabel":discount,"validitySource":"existing test fixture 90 days; production UNKNOWN"})]).await?;
        }
        // A new version, never rewrite old orders, grants or campaign results.
        tx.execute(
            "UPDATE lottery_campaigns SET status='ended'
             WHERE code IN ('test-campaign','reference-v111-test','local-v112-test')
               AND rules_json->>'testOnly'='true'",
            &[],
        )
        .await?;
        let id = Uuid::parse_str("00000000-0000-4000-8000-000000000113").unwrap();
        tx.execute(
            "INSERT INTO lottery_campaigns(id,code,status,starts_at,ends_at,rules_json)
             VALUES($1,'zsverse-v1-wheel-test','active',now(),now()+interval '30 days',$2)
             ON CONFLICT(code) DO NOTHING",
            &[&id,&json!({
                "drawsPerAccount":0,"rechargeThresholdMinor":3000,"maxTicketsPerOrder":100,
                "rewardValidityDays":30,"weightTotal":100,"testOnly":true,
                "description":"隔离活动 · 测试充值每满 ¥30 获得 1 张券。最高 2,000 Credits。"
            })],
        ).await?;
        for (code, name, credits, weight, remaining) in [
            ("award-0000", "谢谢参与", 0_i64, 35_i32, 1000_i32),
            ("award-0010", "10 Credits", 10, 22, 1000),
            ("award-0020", "20 Credits", 20, 15, 500),
            ("award-0050", "50 Credits", 50, 10, 300),
            ("award-0100", "100 Credits", 100, 7, 100),
            ("award-0200", "200 Credits", 200, 5, 80),
            ("award-0500", "500 Credits", 500, 3, 50),
            ("award-1000", "1,000 Credits", 1000, 2, 20),
            ("award-2000", "2,000 Credits", 2000, 1, 10),
        ] {
            tx.execute("INSERT INTO lottery_prizes(id,campaign_id,code,name,reward_kind,credits,weight,remaining) VALUES($1,$2,$3,$4,'credits',$5,$6,$7) ON CONFLICT(campaign_id,code) DO NOTHING",&[&Uuid::new_v4(),&id,&code,&name,&credits,&weight,&remaining]).await?;
        }
        tx.commit().await?;
        Ok(())
    }
}
