//! Operator-side comparison of an approved internal offer and an Alipay charging option.
use crate::{db::Db, error::BackendError, gateway::cny_minor};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OfferKind {
    CreditPack,
    MonthlyMembership,
    AnnualMembership,
}

impl OfferKind {
    fn catalog_kind(self) -> &'static str {
        match self {
            Self::CreditPack => "credit_pack",
            Self::MonthlyMembership | Self::AnnualMembership => "subscription",
        }
    }

    fn alipay_period(self) -> Option<&'static str> {
        match self {
            Self::CreditPack => None,
            Self::MonthlyMembership => Some("MONTH"),
            Self::AnnualMembership => Some("YEAR"),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AlipayCatalogApproval {
    pub merchant_id: String,
    pub app_id: String,
    pub approval_reference: String,
    pub offers: Vec<ApprovedOffer>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApprovedOffer {
    sku_version: String,
    kind: OfferKind,
    amount_minor: i64,
    currency: String,
    credits: i64,
    bonus_credits: i64,
    validity_days: Option<i32>,
    alipay: ChargingOption,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ChargingOption {
    out_product_id: String,
    sku_id: String,
    capability_status: String,
    price: String,
    billing_mode: String,
    quota_unit: Option<String>,
    quota_amount: Option<i64>,
    duration_period: Option<String>,
}

fn valid_identifier(value: &str, max: usize) -> bool {
    !value.is_empty()
        && value.len() <= max
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

impl AlipayCatalogApproval {
    fn validate(&self) -> Result<(), BackendError> {
        if !valid_identifier(&self.merchant_id, 64)
            || !valid_identifier(&self.app_id, 64)
            || !valid_identifier(&self.approval_reference, 128)
            || self.offers.is_empty()
            || self.offers.len() > 100
        {
            return Err(BackendError::Invalid(
                "invalid merchant catalog approval".into(),
            ));
        }
        let mut internal = HashSet::new();
        let mut external = HashSet::new();
        for offer in &self.offers {
            offer.validate()?;
            if !internal.insert(offer.sku_version.as_str())
                || !external.insert((&offer.alipay.out_product_id, &offer.alipay.sku_id))
            {
                return Err(BackendError::Conflict(
                    "duplicate approved SKU mapping".into(),
                ));
            }
        }
        Ok(())
    }
}

impl ApprovedOffer {
    fn validate(&self) -> Result<(), BackendError> {
        let option = &self.alipay;
        if !valid_identifier(&self.sku_version, 96)
            || self.sku_version.to_ascii_lowercase().starts_with("test-")
            || !valid_identifier(&option.out_product_id, 128)
            || !valid_identifier(&option.sku_id, 64)
            || option.capability_status != "ENABLED"
            || self.amount_minor <= 0
            || cny_minor(&option.price)? != self.amount_minor
            || self.currency != "CNY"
            || self.credits < 0
            || self.bonus_credits < 0
            || self.validity_days.is_some_and(|days| !(1..=3650).contains(&days))
        {
            return Err(BackendError::Invalid(
                "invalid approved pricing or entitlement".into(),
            ));
        }
        if let Some(period) = self.kind.alipay_period() {
            if option.billing_mode != "ONE_TIME_DURATION"
                || option.duration_period.as_deref() != Some(period)
                || option.quota_amount.is_some()
                || option.quota_unit.is_some()
            {
                return Err(BackendError::Invalid(
                    "Alipay membership period mismatch".into(),
                ));
            }
        } else if option.billing_mode != "QUANTITY"
            || option.quota_unit.as_deref() != Some("POINT")
            || self.credits <= 0
            || option.quota_amount != self.credits.checked_add(self.bonus_credits)
            || option.quota_amount.is_none()
            || option.duration_period.is_some()
        {
            return Err(BackendError::Invalid(
                "Alipay Credits quantity mismatch".into(),
            ));
        }
        Ok(())
    }

    fn reviewed_terms(&self, product: &Value) -> Result<Value, BackendError> {
        let period = self.kind.alipay_period();
        let launch = product["metadata_json"]["catalogVersion"] == "zhishuverse-credits-v1";
        if product["kind"] != self.kind.catalog_kind()
            || product["amount_minor"] != self.amount_minor
            || product["currency"] != self.currency
            || product["credits"] != self.credits
            || product["bonus_credits"] != self.bonus_credits
            || product["validity_days"] != json!(self.validity_days)
            || (!launch && self.validity_days.is_none())
            || product["metadata_json"]["membershipCycle"].as_str() != period
            || product["metadata_json"].get("mockPaymentOutcome").is_some()
        {
            return Err(BackendError::Conflict(
                "approved terms differ from the billing catalog".into(),
            ));
        }
        Ok(
            json!({"kind":self.kind,"credits":self.credits,"bonusCredits":self.bonus_credits,
                  "validityDays":self.validity_days,"alipay":self.alipay}),
        )
    }
}

impl Db {
    /// Check the whole approval batch first in one transaction. Committing stores review
    /// records only. Existing product/price/activation fields remain server-owned.
    pub async fn review_alipay_catalog(
        &self,
        approval: &AlipayCatalogApproval,
        apply: bool,
    ) -> Result<usize, BackendError> {
        approval.validate()?;
        let mut conn = self.connection().await?;
        let tx = conn.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(75266109)", &[])
            .await?;
        for offer in &approval.offers {
            let product: Value = tx
                .query_opt(
                    "SELECT to_jsonb(p) FROM billing_products p WHERE sku_version=$1 FOR SHARE",
                    &[&offer.sku_version],
                )
                .await?
                .ok_or(BackendError::NotFound)?
                .get(0);
            let terms = offer.reviewed_terms(&product)?;
            let option = &offer.alipay;
            let mapped = tx.query(
                "SELECT sku_version,merchant_id,app_id,out_product_id,alipay_sku_id,amount_minor,currency,approval_reference,reviewed_terms
                 FROM alipay_sku_mappings WHERE sku_version=$1 OR (merchant_id=$2 AND app_id=$3 AND out_product_id=$4 AND alipay_sku_id=$5)",
                &[&offer.sku_version,&approval.merchant_id,&approval.app_id,&option.out_product_id,&option.sku_id],
            ).await?;
            if mapped.len() > 1 {
                return Err(BackendError::Conflict(
                    "approved SKU identities already mapped".into(),
                ));
            }
            if let Some(row) = mapped.first() {
                if row.get::<_, String>(0) != offer.sku_version
                    || row.get::<_, String>(1) != approval.merchant_id
                    || row.get::<_, String>(2) != approval.app_id
                    || row.get::<_, String>(3) != option.out_product_id
                    || row.get::<_, String>(4) != option.sku_id
                    || row.get::<_, i64>(5) != offer.amount_minor
                    || row.get::<_, String>(6) != offer.currency
                    || row.get::<_, String>(7) != approval.approval_reference
                    || row.get::<_, Value>(8) != terms
                {
                    return Err(BackendError::Conflict(
                        "approved mapping already exists with different terms".into(),
                    ));
                }
            } else if apply {
                tx.execute(
                    "INSERT INTO alipay_sku_mappings(sku_version,merchant_id,app_id,out_product_id,alipay_sku_id,amount_minor,currency,approval_reference,reviewed_terms) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)",
                    &[&offer.sku_version,&approval.merchant_id,&approval.app_id,&option.out_product_id,&option.sku_id,&offer.amount_minor,&offer.currency,&approval.approval_reference,&terms],
                ).await?;
            }
        }
        tx.commit().await?;
        Ok(approval.offers.len())
    }
}
