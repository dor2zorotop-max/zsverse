use crate::{
    ai::domain::{ServiceType, StructuredTextRequest},
    daily_operations::{
        domain::{CandidateSource, ProductionReadiness},
        hygiene::{candidate_invalid_reason, ThemePreferenceContext},
        repository::CandidateDraft,
        service::concept_hash,
    },
    error::AppError,
    providers::TextProvider,
};
use serde::Deserialize;
use serde_json::{json, Map, Value};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CandidateConcept {
    service_type: ServiceType,
    concept: String,
    search_intent: String,
    target_customer: String,
    differentiation_angle: String,
    suggested_readiness: ProductionReadiness,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct CandidateConceptList {
    candidates: Vec<CandidateConcept>,
}

pub async fn request_candidates(
    provider: &dyn TextProvider,
    model: &str,
    count: usize,
    requested_services: &[ServiceType],
    theme: &str,
    recent: &[String],
) -> Result<Vec<CandidateDraft>, AppError> {
    if count == 0 {
        return Ok(Vec::new());
    }
    let requested = (count + 2).min(12);
    let input = serde_json::to_string_pretty(&candidate_request_input(
        requested,
        requested_services,
        theme,
        recent,
    ))
    .map_err(|error| AppError::invalid_input(error.to_string()))?;
    let response = provider
        .generate_structured(&StructuredTextRequest {
            model: model.to_owned(),
            instructions: INSTRUCTIONS.to_owned(),
            input: format!("<candidate_request_json>\n{input}\n</candidate_request_json>"),
            schema_name: "daily_candidate_concepts".to_owned(),
            schema: schema(requested),
            max_output_tokens: 1_800,
        })
        .await?;
    let values: CandidateConceptList =
        serde_json::from_value(response.output).map_err(|error| {
            AppError::new(
                "INVALID_CANDIDATE_EXPANSION",
                "m4.errors.poolExhausted",
                Some(error.to_string()),
            )
        })?;
    Ok(values
        .candidates
        .into_iter()
        .filter(|value| {
            requested_services.contains(&value.service_type)
                && candidate_invalid_reason(
                    &value.concept,
                    &value.search_intent,
                    &value.target_customer,
                    &value.differentiation_angle,
                    false,
                )
                .is_none()
        })
        .take(count)
        .map(|value| CandidateDraft {
            service_type: value.service_type,
            concept_hash: concept_hash(value.service_type, &value.search_intent),
            title_seed: value.concept,
            search_intent: value.search_intent,
            target_customer: value.target_customer,
            differentiation_angle: value.differentiation_angle,
            requires_reference_images: value.suggested_readiness
                == ProductionReadiness::NeedsReference,
            production_readiness: value.suggested_readiness,
            source_strategy: CandidateSource::AiSuggested,
            template_key: None,
            similarity_warning: false,
            similarity_warning_message: None,
        })
        .collect())
}

fn candidate_request_input(
    requested: usize,
    requested_services: &[ServiceType],
    theme: &str,
    recent: &[String],
) -> Value {
    let theme_context = ThemePreferenceContext::parse(theme);
    let service_contexts = requested_services
        .iter()
        .filter(|value| **value != ServiceType::Custom)
        .map(|service_type| {
            json!({
                "serviceType": service_type.as_str(),
                "relevantPreferences": theme_context.relevant_preferences(*service_type),
                "globalPreferences": theme_context.global_preferences(),
            })
        })
        .collect::<Vec<_>>();
    json!({
        "requestedCount": requested,
        "serviceContexts": service_contexts,
        "recentConcepts": recent
            .iter()
            .filter(|value| candidate_invalid_reason(value, "", "", "", false).is_none())
            .take(20)
            .collect::<Vec<_>>(),
    })
}

const INSTRUCTIONS: &str = r#"Create distinct candidate concepts for legitimate Xianyu service listings in Simplified Chinese.
Return only the requested structured JSON. Use only the relevantPreferences for that serviceType plus globalPreferences as generation guidance. Do not repeat, quote, concatenate, or expose the raw preference configuration in generated fields. Each candidate must differ materially in search intent and customer scenario from recent concepts. Do not invent business capabilities, orders, cases, guarantees, or illegal services. PDF candidates must be normal layout, design, OCR re-layout, menu, brochure, or content-revision work. Portrait candidates must be ordinary lifestyle or portrait services. This only plans candidate concepts; do not generate full product content or images."#;

fn schema(maximum: usize) -> Value {
    let item = object(vec![
        (
            "serviceType",
            enum_string(&["store_poster", "pdf_image_editing", "ai_portrait"]),
        ),
        ("concept", string()),
        ("searchIntent", string()),
        ("targetCustomer", string()),
        ("differentiationAngle", string()),
        (
            "suggestedReadiness",
            enum_string(&["ready", "content_only", "needs_reference"]),
        ),
    ]);
    object(vec![(
        "candidates",
        json!({ "type": "array", "items": item, "minItems": 1, "maxItems": maximum }),
    )])
}

fn object(properties: Vec<(&str, Value)>) -> Value {
    let required = properties
        .iter()
        .map(|(name, _)| Value::String((*name).to_owned()))
        .collect::<Vec<_>>();
    let mut map = Map::new();
    for (name, value) in properties {
        map.insert(name.to_owned(), value);
    }
    json!({ "type": "object", "properties": map, "required": required, "additionalProperties": false })
}

fn string() -> Value {
    json!({ "type": "string" })
}
fn enum_string(values: &[&str]) -> Value {
    json!({ "type": "string", "enum": values })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::domain::{StructuredTextResult, TokenUsage};
    use async_trait::async_trait;

    struct MockTextProvider {
        output: Value,
    }

    #[async_trait]
    impl TextProvider for MockTextProvider {
        async fn test_connection(&self) -> Result<crate::models::ProviderTestResult, AppError> {
            unreachable!()
        }

        async fn test_text(
            &self,
            _prompt: &str,
        ) -> Result<crate::models::ProviderTestResult, AppError> {
            unreachable!()
        }

        async fn generate_structured(
            &self,
            request: &StructuredTextRequest,
        ) -> Result<StructuredTextResult, AppError> {
            assert_eq!(request.schema_name, "daily_candidate_concepts");
            assert!(!request.schema.to_string().contains("imageBrief"));
            assert!(request.input.contains("serviceContexts"));
            assert!(!request.input.contains("themePreferences"));
            Ok(StructuredTextResult {
                output: self.output.clone(),
                usage: TokenUsage::default(),
                request_id: Some("mock-candidate-request".to_owned()),
            })
        }
    }

    #[test]
    fn schema_requests_only_the_short_candidate_contract() {
        let value = schema(4);
        assert_eq!(value["properties"]["candidates"]["maxItems"], 4);
        assert!(value.to_string().contains("suggestedReadiness"));
        assert!(!value.to_string().contains("imageBrief"));
    }

    #[test]
    fn request_input_separates_preferences_for_all_three_services() {
        let value = candidate_request_input(
            3,
            &[
                ServiceType::StorePoster,
                ServiceType::PdfImageEditing,
                ServiceType::AiPortrait,
            ],
            "通用：克制\n门店海报：火锅开业、海鲜促销\nPDF：菜单排版、宣传册修改\nAI写真：高级感生活照、职业写真",
            &["门店海报：火锅 PDF：菜单 AI写真：职业照".to_owned()],
        );
        let contexts = value["serviceContexts"].as_array().unwrap();
        assert_eq!(
            contexts[0]["relevantPreferences"],
            json!(["火锅开业", "海鲜促销"])
        );
        assert_eq!(
            contexts[1]["relevantPreferences"],
            json!(["菜单排版", "宣传册修改"])
        );
        assert_eq!(
            contexts[2]["relevantPreferences"],
            json!(["高级感生活照", "职业写真"])
        );
        assert!(value.get("themePreferences").is_none());
        assert_eq!(value["recentConcepts"], json!([]));
    }

    #[test]
    fn mock_provider_expands_only_candidate_concepts() {
        let provider = MockTextProvider {
            output: json!({
                "candidates": [{
                    "serviceType": "store_poster",
                    "concept": "成都火锅开业海报",
                    "searchIntent": "成都火锅门店开业视觉设计",
                    "targetCustomer": "新开火锅门店",
                    "differentiationAngle": "突出本地餐饮场景",
                    "suggestedReadiness": "ready"
                }]
            }),
        };
        let candidates = tauri::async_runtime::block_on(request_candidates(
            &provider,
            "mock-model",
            1,
            &[ServiceType::StorePoster],
            "成都火锅",
            &[],
        ))
        .unwrap();
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].source_strategy, CandidateSource::AiSuggested);
        assert_eq!(candidates[0].service_type, ServiceType::StorePoster);
    }

    #[test]
    fn structured_input_isolated_by_service_and_polluted_output_is_skipped() {
        let provider = MockTextProvider {
            output: json!({
                "candidates": [{
                    "serviceType": "store_poster",
                    "concept": "门店海报：火锅 PDF：菜单 AI写真：职业照",
                    "searchIntent": "组合服务",
                    "targetCustomer": "本地商家",
                    "differentiationAngle": "组合方向",
                    "suggestedReadiness": "ready"
                }, {
                    "serviceType": "store_poster",
                    "concept": "成都火锅开业海报",
                    "searchIntent": "成都火锅门店开业视觉",
                    "targetCustomer": "火锅门店",
                    "differentiationAngle": "突出开业信息",
                    "suggestedReadiness": "ready"
                }]
            }),
        };
        let candidates = tauri::async_runtime::block_on(request_candidates(
            &provider,
            "mock-model",
            1,
            &[ServiceType::StorePoster],
            "门店海报：火锅开业\nPDF：菜单排版\nAI写真：职业照",
            &[],
        ))
        .unwrap();
        assert_eq!(candidates.len(), 1);
        assert_eq!(candidates[0].title_seed, "成都火锅开业海报");
    }
}
