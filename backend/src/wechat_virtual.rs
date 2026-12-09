//! Offline contract for WeChat Mini Program virtual goods. Server-side callers
//! must resolve the account binding and product snapshot before preparing a request.
use crate::error::BackendError;
use hmac::{Hmac, Mac};
use serde::Serialize;
use sha2::Sha256;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Environment {
    Production,
    Sandbox,
}

impl Environment {
    fn code(self) -> u8 {
        match self {
            Self::Production => 0,
            Self::Sandbox => 1,
        }
    }
}

pub struct Order<'a> {
    pub app_id: &'a str,
    pub environment: Environment,
    pub user_id: Uuid,
    pub order_id: Uuid,
    pub open_id: &'a str,
    pub offer_id: &'a str,
    pub product_id: &'a str,
    pub price_minor: u32,
}

pub struct SigningContext<'a> {
    pub app_id: &'a str,
    pub environment: Environment,
    pub app_key: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MiniProgramParams {
    mode: &'static str,
    sign_data: String,
    pay_sig: String,
    signature: String,
}

pub struct QueryRequest {
    pub body: String,
    pub pay_sig: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum OrderObservation {
    AwaitingPayment,
    PaidAwaitingDelivery,
    Delivered { wechat_order_id: String },
    Closed,
    NeedsReconciliation,
}

const QUERY_PATH: &str = "/xpay/query_order";

impl Order<'_> {
    fn validate(&self, context: &SigningContext<'_>) -> Result<(), BackendError> {
        let same_app = self.app_id == context.app_id && self.environment == context.environment;
        let app_format = self
            .app_id
            .strip_prefix("wx")
            .is_some_and(|id| id.len() == 16 && id.bytes().all(|byte| byte.is_ascii_hexdigit()));
        if !same_app
            || !app_format
            || context.app_key.is_empty()
            || self.user_id.is_nil()
            || self.order_id.is_nil()
            || self.price_minor == 0
            || [self.open_id, self.offer_id, self.product_id]
                .iter()
                .any(|field| {
                    field.is_empty() || field.len() > 128 || field.chars().any(char::is_control)
                })
        {
            return Err(BackendError::Invalid(
                "invalid WeChat virtual order context".into(),
            ));
        }
        Ok(())
    }

    pub fn prepare_goods(
        &self,
        context: &SigningContext<'_>,
        session_key: &str,
    ) -> Result<MiniProgramParams, BackendError> {
        self.validate(context)?;
        if session_key.is_empty() {
            return Err(BackendError::Unauthorized);
        }
        let sign_data = serde_json::json!({
            "offerId": self.offer_id,
            "buyQuantity": 1,
            "env": self.environment.code(),
            "currencyType": "CNY",
            "productId": self.product_id,
            "goodsPrice": self.price_minor,
            "outTradeNo": self.order_id.simple().to_string(),
        })
        .to_string();
        Ok(MiniProgramParams {
            mode: "short_series_goods",
            pay_sig: sign(
                context.app_key,
                &format!("requestVirtualPayment&{sign_data}"),
            ),
            signature: sign(session_key, &sign_data),
            sign_data,
        })
    }

    pub fn prepare_query(
        &self,
        context: &SigningContext<'_>,
    ) -> Result<QueryRequest, BackendError> {
        self.validate(context)?;
        let body = serde_json::json!({
            "openid": self.open_id,
            "env": self.environment.code(),
            "order_id": self.order_id.simple().to_string(),
        })
        .to_string();
        Ok(QueryRequest {
            pay_sig: sign(context.app_key, &format!("{QUERY_PATH}&{body}")),
            body,
        })
    }

    /// Classify a response obtained from the official HTTPS API with this app's
    /// access token. The observation carries no ledger authority.
    pub fn observe_query(
        &self,
        response: &serde_json::Value,
    ) -> Result<OrderObservation, BackendError> {
        if response["errcode"].as_i64() != Some(0) {
            return Err(BackendError::Unavailable);
        }
        let order = &response["order"];
        if order["order_id"] != self.order_id.simple().to_string()
            || order["env_type"].as_u64() != Some(u64::from(self.environment.code()) + 1)
            || order["order_type"].as_i64() != Some(0)
        {
            return Err(BackendError::Conflict(
                "WeChat virtual order identity mismatch".into(),
            ));
        }
        Ok(match order["status"].as_i64() {
            Some(0 | 1) => OrderObservation::AwaitingPayment,
            Some(2 | 3 | 4) => {
                if order["paid_fee"].as_u64() != Some(u64::from(self.price_minor)) {
                    return Err(BackendError::Conflict(
                        "WeChat virtual payment amount mismatch".into(),
                    ));
                }
                if order["status"] == 4 {
                    let id = order["wx_order_id"]
                        .as_str()
                        .filter(|id| {
                            !id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control)
                        })
                        .ok_or(BackendError::Unavailable)?;
                    OrderObservation::Delivered {
                        wechat_order_id: id.to_owned(),
                    }
                } else {
                    OrderObservation::PaidAwaitingDelivery
                }
            }
            Some(6) => OrderObservation::Closed,
            _ => OrderObservation::NeedsReconciliation,
        })
    }
}

fn sign(key: &str, body: &str) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(key.as_bytes()).expect("HMAC accepts any key length");
    mac.update(body.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn goods_and_query_are_signed_with_their_own_uri_and_original_body() {
        let context = SigningContext {
            app_id: "wx0011223344556677",
            environment: Environment::Sandbox,
            app_key: "fixture-app-key",
        };
        let order = Order {
            app_id: context.app_id,
            environment: Environment::Sandbox,
            user_id: Uuid::new_v4(),
            order_id: Uuid::from_u128(1),
            open_id: "fixture-openid",
            offer_id: "fixture-offer",
            product_id: "fixture-product",
            price_minor: 990,
        };
        let query = order.prepare_query(&context).unwrap();
        assert_eq!(
            query.body,
            r#"{"env":1,"openid":"fixture-openid","order_id":"00000000000000000000000000000001"}"#
        );
        assert_eq!(
            query.pay_sig,
            sign(
                "fixture-app-key",
                &format!("/xpay/query_order&{}", query.body)
            )
        );
        let params = order.prepare_goods(&context, "fixture-session").unwrap();
        let body: serde_json::Value = serde_json::from_str(&params.sign_data).unwrap();
        assert_eq!(body["outTradeNo"], order.order_id.simple().to_string());
        assert_eq!(body["env"], 1);
        assert_eq!(body["goodsPrice"], 990);
        assert_eq!(
            params.pay_sig,
            sign(
                "fixture-app-key",
                &format!("requestVirtualPayment&{}", params.sign_data)
            )
        );
        assert_eq!(params.signature, sign("fixture-session", &params.sign_data));
        let prod = SigningContext {
            environment: Environment::Production,
            ..context
        };
        assert!(order.prepare_query(&prod).is_err());
        assert!(order.prepare_goods(&prod, "fixture-session").is_err());
        let mut response = serde_json::json!({"errcode":0,"order":{
            "order_id":order.order_id.simple().to_string(),"env_type":2,"order_type":0,
            "status":2,"paid_fee":990,"wx_order_id":"fixture-wechat-order"
        }});
        assert_eq!(
            order.observe_query(&response).unwrap(),
            OrderObservation::PaidAwaitingDelivery
        );
        response["order"]["status"] = serde_json::json!(4);
        assert_eq!(
            order.observe_query(&response).unwrap(),
            OrderObservation::Delivered {
                wechat_order_id: "fixture-wechat-order".into()
            }
        );
        response["order"]["paid_fee"] = serde_json::json!(989);
        assert!(order.observe_query(&response).is_err());
        response["order"]["env_type"] = serde_json::json!(1);
        assert!(order.observe_query(&response).is_err());
    }
}
