use std::{future::Future, pin::Pin};

use serde_json::{json, Value};

use crate::{config::Config, domain::Operation, error::BackendError};

#[derive(Debug, Clone)]
pub enum ProviderOutcome {
    Success { result: Value },
    Failure { code: String },
    Unknown { code: String },
}

pub trait AiProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn readiness(&self) -> Pin<Box<dyn Future<Output = Result<Value, BackendError>> + Send + '_>> {
        Box::pin(async {
            Ok(
                json!({"configured":true,"probe":"configuration_only","upstreamAvailability":"UNKNOWN"}),
            )
        })
    }
    fn execute<'a>(
        &'a self,
        operation: Operation,
        payload: Value,
    ) -> Pin<Box<dyn Future<Output = Result<ProviderOutcome, BackendError>> + Send + 'a>>;
}

#[derive(Debug, Clone)]
pub struct MockProvider {
    enabled: bool,
}

impl MockProvider {
    pub fn from_config(config: &Config) -> Result<Self, BackendError> {
        if !matches!(config.environment.as_str(), "development" | "test")
            && config.mock_provider_enabled
        {
            return Err(BackendError::Config(
                "mock provider cannot run in production".into(),
            ));
        }
        Ok(Self {
            enabled: config.mock_provider_enabled,
        })
    }
}

impl AiProvider for MockProvider {
    fn name(&self) -> &'static str {
        "mock"
    }

    fn execute<'a>(
        &'a self,
        operation: Operation,
        payload: Value,
    ) -> Pin<Box<dyn Future<Output = Result<ProviderOutcome, BackendError>> + Send + 'a>> {
        Box::pin(async move {
            if !self.enabled {
                return Err(BackendError::ProviderUnavailable(
                    "no provider is enabled".into(),
                ));
            }
            let outcome = payload
                .get("mockOutcome")
                .and_then(Value::as_str)
                .unwrap_or("success");
            match outcome {
                "success" if payload.get("platformContext").is_some() => {
                    Ok(ProviderOutcome::Success {
                        result: json!({"provider":"mock","simulated":true,"model":"mock-no-model","usage":null,"supplierCost":null,"text":if payload["platformContext"]["kind"]=="demand" { json!({"category":"需求未明确","score":10,"evidence":"仅为离线模拟示例，未作真实意向判断","suggestion":"请人工核对原评论；未经许可不联系"}).to_string() }else{"【模拟建议】请保留真实商品信息并由人工审核标题、标签及运营建议。".into()} }),
                    })
                }
                "success" if payload["origin"] == "workbench" => Ok(ProviderOutcome::Success {
                    result: workbench_fixture(operation, &payload)?,
                }),
                "success" => Ok(ProviderOutcome::Success {
                    result: json!({
                        "provider": "mock",
                        "operation": operation.as_str(),
                        "simulated": true,
                        "text": format!("【模拟结果，非真实 AI】{}\n{}", payload.get("prompt").and_then(Value::as_str).unwrap_or("测试任务"), if matches!(operation, Operation::ImageGeneration | Operation::ImageEdit) {"已返回静态验收图，用于验证结果展示与 Credits 结算，不代表真实生成质量。"} else {"测试回复：建议说明商品成色、尺寸、使用情况和发货方式。本内容来自固定测试模板，不调用模型。"}),
                        "imageSvg": if matches!(operation, Operation::ImageGeneration | Operation::ImageEdit) {Some(r##"<svg xmlns="http://www.w3.org/2000/svg" width="768" height="1024" viewBox="0 0 768 1024"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#e4f3ee"/><stop offset="1" stop-color="#bad0ee"/></linearGradient></defs><rect width="768" height="1024" fill="url(#g)"/><circle cx="384" cy="400" r="210" fill="#fff"/><path d="M260 350h248v300H260z" fill="#e78b4d"/><path d="M310 350v-60a74 74 0 0 1 148 0v60" fill="none" stroke="#24505a" stroke-width="20"/><text x="384" y="800" text-anchor="middle" font-size="34" fill="#24505a">MOCK TEST IMAGE</text><text x="384" y="855" text-anchor="middle" font-size="22" fill="#24505a">768 x 1024 / NOT AI GENERATED</text></svg>"##)} else {None},
                        "usage": null,
                        "supplierCost": null,
                        "usageSource": "UNKNOWN — Mock has no real usage"
                    }),
                }),
                "failure" => Ok(ProviderOutcome::Failure {
                    code: "mock_failure".into(),
                }),
                "unknown" | "timeout" => Ok(ProviderOutcome::Unknown {
                    code: "mock_result_unknown".into(),
                }),
                "cancelled" => Ok(ProviderOutcome::Failure {
                    code: "cancelled".into(),
                }),
                _ => Err(BackendError::Invalid("unsupported mockOutcome".into())),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mock_outcomes_are_explicit_and_have_no_real_cost() {
        let provider = MockProvider { enabled: true };
        let success = provider
            .execute(Operation::ImageGeneration, json!({}))
            .await
            .unwrap();
        assert!(matches!(success, ProviderOutcome::Success { .. }));
        let unknown = provider
            .execute(Operation::ImageGeneration, json!({"mockOutcome":"timeout"}))
            .await
            .unwrap();
        assert!(matches!(unknown, ProviderOutcome::Unknown { .. }));
        let failure = provider
            .execute(Operation::ImageGeneration, json!({"mockOutcome":"failure"}))
            .await
            .unwrap();
        assert!(matches!(failure, ProviderOutcome::Failure { .. }));
    }

    #[tokio::test]
    async fn disabled_provider_fails_closed() {
        let provider = MockProvider { enabled: false };
        assert!(provider
            .execute(Operation::TextChat, json!({}))
            .await
            .is_err());
    }
}

fn workbench_fixture(operation: Operation, payload: &Value) -> Result<Value, BackendError> {
    let mut result = json!({"provider":"mock","simulated":true,"supplierCost":null,"usage":null,"qualityExecution":"UNVERIFIED","text":"【模拟结果，非真实 AI】请补充商品成色、尺寸和发货说明。"});
    if operation == Operation::ImageGeneration {
        let size = payload["size"].as_str().unwrap_or("1024x1024");
        let (w, h) = size
            .split_once('x')
            .ok_or_else(|| BackendError::Invalid("invalid dimensions".into()))?;
        let (w, h): (u32, u32) = (
            w.parse()
                .map_err(|_| BackendError::Invalid("invalid width".into()))?,
            h.parse()
                .map_err(|_| BackendError::Invalid("invalid height".into()))?,
        );
        let n = payload["n"].as_u64().unwrap_or(1);
        if w > 2048 || h > 2048 || w == 0 || h == 0 || !(1..=4).contains(&n) {
            return Err(BackendError::Invalid(
                "fixture dimensions/count out of bounds".into(),
            ));
        }
        let image = image::RgbImage::from_fn(w, h, |x, y| {
            if x > w / 3 && x < w * 2 / 3 && y > h / 3 && y < h * 2 / 3 {
                image::Rgb([230, 137, 67])
            } else {
                image::Rgb([213, 232, 242])
            }
        });
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgb8(image)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .map_err(|_| BackendError::Internal)?;
        let file = crate::hosted_provider::validate_image(bytes.get_ref(), size)?;
        result["images"] = json!((0..n).map(|_| file.clone()).collect::<Vec<_>>());
        result["requestedParameters"] =
            json!({"model":"gpt-image-2","quality":"high","size":size,"n":n});
    } else if operation == Operation::Copywriting {
        let n = payload["count"].as_u64().unwrap_or(1);
        if !(1..=5).contains(&n) {
            return Err(BackendError::Invalid("invalid post count".into()));
        }
        result["posts"]=json!((0..n).map(|i|json!({"title":format!("【模拟文案】商品介绍 {}",i+1),"titleOptions":[format!("【模拟文案】商品介绍 {}",i+1),format!("【模拟文案】使用说明 {}",i+1)],"body":format!("模拟内容 {}，非真实 AI 输出。请如实填写商品成色、尺寸、使用情况与配送方式。本结果用于验证保存草稿与 Credits 账本。",i+1),"tags":"商品说明 测试","sellingPoints":"请填写真实卖点","imageSuggestion":"商品正面展示"})).collect::<Vec<_>>());
    }
    Ok(result)
}

/// Validate before reserving funds; unsupported reference modes never become text-to-image.
pub fn validate_workbench(operation: Operation, payload: &Value) -> Result<(), BackendError> {
    let prompt = payload["prompt"]
        .as_str()
        .ok_or_else(|| BackendError::Invalid("prompt required".into()))?;
    if prompt.trim().is_empty() || prompt.len() > 32000 {
        return Err(BackendError::Invalid("prompt length invalid".into()));
    }
    match operation {
        Operation::ImageGeneration | Operation::ImageEdit => {
            if payload["quality"] != "high"
                || !matches!(
                    payload["size"].as_str(),
                    Some("1152x1536" | "1536x1152" | "864x1536" | "1536x864" | "1024x1024")
                )
                || !payload["n"].as_u64().is_some_and(|n| (1..=4).contains(&n))
            {
                return Err(BackendError::Invalid("invalid image parameters".into()));
            }
        }
        Operation::Copywriting => {
            if !payload["count"]
                .as_u64()
                .is_some_and(|n| (1..=3).contains(&n))
            {
                return Err(BackendError::Invalid("invalid content count".into()));
            }
        }
        Operation::TextChat | Operation::Vision => {}
    }
    Ok(())
}
