use crate::{error::AppError, models::Product};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ServiceType {
    StorePoster,
    PdfImageEditing,
    AiPortrait,
    Custom,
}

impl ServiceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::StorePoster => "store_poster",
            Self::PdfImageEditing => "pdf_image_editing",
            Self::AiPortrait => "ai_portrait",
            Self::Custom => "custom",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GenerationMode {
    Create,
    Optimize,
}

impl GenerationMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Optimize => "optimize",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelMode {
    Standard,
    Advanced,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RiskLevel {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductGenerationInput {
    pub mode: GenerationMode,
    pub service_type: ServiceType,
    pub brief: String,
    pub target_customer: String,
    pub selling_points: Vec<String>,
    pub tone: String,
    pub seed_keywords: Vec<String>,
    pub expected_price_min: Option<f64>,
    pub expected_price_max: Option<f64>,
    pub notes: String,
    pub model_mode: ModelMode,
    pub source_product_id: Option<String>,
}

impl ProductGenerationInput {
    pub fn validate(&self) -> Result<(), AppError> {
        validate_text(&self.brief, "brief", 5, 4_000)?;
        validate_optional_text(&self.target_customer, "targetCustomer", 500)?;
        validate_optional_text(&self.notes, "notes", 2_000)?;
        validate_text(&self.tone, "tone", 1, 120)?;
        validate_input_list(&self.selling_points, "sellingPoints", 20, 240)?;
        validate_input_list(&self.seed_keywords, "seedKeywords", 20, 120)?;
        validate_price_option(self.expected_price_min, "expectedPriceMin")?;
        validate_price_option(self.expected_price_max, "expectedPriceMax")?;
        if let (Some(minimum), Some(maximum)) = (self.expected_price_min, self.expected_price_max) {
            if minimum > maximum {
                return Err(validation_error(
                    "expectedPriceMin must not exceed expectedPriceMax",
                ));
            }
        }
        match self.mode {
            GenerationMode::Create if self.source_product_id.is_some() => Err(validation_error(
                "sourceProductId is only valid when optimizing an existing product",
            )),
            GenerationMode::Optimize
                if self
                    .source_product_id
                    .as_deref()
                    .map(|value| value.trim().is_empty())
                    .unwrap_or(true) =>
            {
                Err(validation_error(
                    "sourceProductId is required when optimizing a product",
                ))
            }
            _ => Ok(()),
        }
    }

    pub fn requires_compliance_review(&self) -> bool {
        self.service_type == ServiceType::PdfImageEditing && sensitive_pdf_request(self)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductContentPackage {
    pub concept: ProductConcept,
    pub keywords: ProductKeywords,
    pub titles: Vec<TitleVariant>,
    pub description: ProductDescription,
    pub pricing: PricingSuggestion,
    pub image_brief: ImageBrief,
    pub compliance: ComplianceReview,
}

impl ProductContentPackage {
    pub fn validate(&self) -> Result<(), AppError> {
        validate_text(&self.concept.name, "concept.name", 1, 160)?;
        validate_text(&self.concept.category, "concept.category", 1, 120)?;
        validate_text(&self.concept.positioning, "concept.positioning", 1, 600)?;
        validate_text(
            &self.concept.target_customer,
            "concept.targetCustomer",
            1,
            400,
        )?;
        validate_output_list(&self.keywords.core, "keywords.core", 3, 8, 80)?;
        validate_output_list(&self.keywords.long_tail, "keywords.longTail", 3, 10, 120)?;
        validate_output_list(&self.keywords.scene, "keywords.scene", 2, 8, 120)?;

        if self.titles.len() != 3 {
            return Err(validation_error("titles must contain exactly 3 items"));
        }
        for (index, title) in self.titles.iter().enumerate() {
            validate_text(&title.text, &format!("titles[{index}].text"), 1, 240)?;
            validate_text(&title.angle, &format!("titles[{index}].angle"), 1, 120)?;
            validate_output_list(
                &title.primary_keywords,
                &format!("titles[{index}].primaryKeywords"),
                1,
                5,
                80,
            )?;
        }
        for left in 0..self.titles.len() {
            for right in (left + 1)..self.titles.len() {
                if self.titles[left]
                    .text
                    .trim()
                    .eq_ignore_ascii_case(self.titles[right].text.trim())
                {
                    return Err(validation_error("title variants must be distinct"));
                }
            }
        }

        validate_text(&self.description.summary, "description.summary", 1, 500)?;
        validate_output_list(
            &self.description.service_scope,
            "description.serviceScope",
            1,
            12,
            300,
        )?;
        validate_output_list(
            &self.description.deliverables,
            "description.deliverables",
            1,
            12,
            300,
        )?;
        validate_output_list(
            &self.description.workflow,
            "description.workflow",
            1,
            10,
            300,
        )?;
        validate_text(
            &self.description.revision_notes,
            "description.revisionNotes",
            1,
            500,
        )?;
        validate_output_list(
            &self.description.buyer_notes,
            "description.buyerNotes",
            1,
            10,
            300,
        )?;
        validate_text(&self.description.body, "description.body", 1, 8_000)?;

        for (name, value) in [
            ("suggestedEntryPrice", self.pricing.suggested_entry_price),
            ("suggestedMin", self.pricing.suggested_min),
            ("suggestedMax", self.pricing.suggested_max),
        ] {
            if !value.is_finite() || value < 0.0 {
                return Err(validation_error(format!(
                    "pricing.{name} must be a non-negative finite number"
                )));
            }
        }
        if self.pricing.suggested_min > self.pricing.suggested_max {
            return Err(validation_error(
                "pricing.suggestedMin must not exceed suggestedMax",
            ));
        }
        if self.pricing.suggested_entry_price < self.pricing.suggested_min
            || self.pricing.suggested_entry_price > self.pricing.suggested_max
        {
            return Err(validation_error(
                "pricing.suggestedEntryPrice must be within the suggested range",
            ));
        }
        validate_text(&self.pricing.note, "pricing.note", 1, 500)?;

        validate_text(&self.image_brief.purpose, "imageBrief.purpose", 1, 500)?;
        validate_text(
            &self.image_brief.recommended_aspect_ratio,
            "imageBrief.recommendedAspectRatio",
            1,
            40,
        )?;
        validate_text(
            &self.image_brief.visual_direction,
            "imageBrief.visualDirection",
            1,
            800,
        )?;
        validate_text(
            &self.image_brief.main_subject,
            "imageBrief.mainSubject",
            1,
            500,
        )?;
        validate_text(
            &self.image_brief.composition,
            "imageBrief.composition",
            1,
            500,
        )?;
        validate_text(
            &self.image_brief.environment,
            "imageBrief.environment",
            1,
            500,
        )?;
        validate_text(&self.image_brief.lighting, "imageBrief.lighting", 1, 300)?;
        validate_output_list(
            &self.image_brief.text_overlay_suggestions,
            "imageBrief.textOverlaySuggestions",
            0,
            8,
            160,
        )?;
        validate_output_list(
            &self.image_brief.required_assets,
            "imageBrief.requiredAssets",
            0,
            8,
            200,
        )?;
        validate_output_list(
            &self.image_brief.avoid_elements,
            "imageBrief.avoidElements",
            1,
            8,
            200,
        )?;
        validate_output_list(&self.compliance.notes, "compliance.notes", 0, 10, 400)?;
        Ok(())
    }

    pub fn enforce_local_compliance(&mut self, input: &ProductGenerationInput) {
        if input.requires_compliance_review() {
            self.compliance.needs_review = true;
            self.compliance.risk_level = RiskLevel::High;
            let note =
                "该需求可能涉及不适合提供的文书修改用途，请调整为正常排版、设计或内容修订服务。";
            if !self.compliance.notes.iter().any(|value| value == note) {
                self.compliance.notes.push(note.to_owned());
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductConcept {
    pub name: String,
    pub category: String,
    pub service_type: ServiceType,
    pub positioning: String,
    pub target_customer: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductKeywords {
    pub core: Vec<String>,
    pub long_tail: Vec<String>,
    pub scene: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TitleVariant {
    pub text: String,
    pub angle: String,
    pub primary_keywords: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductDescription {
    pub summary: String,
    pub service_scope: Vec<String>,
    pub deliverables: Vec<String>,
    pub workflow: Vec<String>,
    pub revision_notes: String,
    pub buyer_notes: Vec<String>,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PricingSuggestion {
    pub currency: Currency,
    pub suggested_entry_price: f64,
    pub suggested_min: f64,
    pub suggested_max: f64,
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Currency {
    #[serde(rename = "CNY")]
    Cny,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageBrief {
    pub purpose: String,
    pub recommended_aspect_ratio: String,
    pub visual_direction: String,
    pub main_subject: String,
    pub composition: String,
    pub environment: String,
    pub lighting: String,
    pub text_overlay_suggestions: Vec<String>,
    pub required_assets: Vec<String>,
    pub avoid_elements: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComplianceReview {
    pub needs_review: bool,
    pub risk_level: RiskLevel,
    pub notes: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct StructuredTextRequest {
    pub model: String,
    pub instructions: String,
    pub input: String,
    pub schema_name: String,
    pub schema: Value,
    pub max_output_tokens: u32,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsage {
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub total_tokens: Option<i64>,
}

#[derive(Debug, Clone)]
pub struct StructuredTextResult {
    pub output: Value,
    pub usage: TokenUsage,
    pub request_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct GeneratedPackage {
    pub package: ProductContentPackage,
    pub usage: TokenUsage,
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationSummary {
    pub id: String,
    pub product_id: Option<String>,
    pub source_product_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub mode: GenerationMode,
    pub service_type: ServiceType,
    pub prompt_version: String,
    pub status: String,
    pub concept_name: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationDetail {
    pub id: String,
    pub product_id: Option<String>,
    pub source_product_id: Option<String>,
    pub provider: String,
    pub model: String,
    pub mode: GenerationMode,
    pub service_type: ServiceType,
    pub prompt_version: String,
    pub status: String,
    pub request_data: ProductGenerationInput,
    pub package: Option<ProductContentPackage>,
    pub usage: TokenUsage,
    pub openai_request_id: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveGenerationProductInput {
    pub candidate_id: Option<String>,
    pub generation_id: String,
    pub selected_title_index: usize,
    pub final_package: ProductContentPackage,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductVariantRecord {
    pub id: String,
    pub label: String,
    pub content: String,
    pub is_selected: bool,
    pub sort_order: i64,
    pub source_generation_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductKeywordRecord {
    pub id: String,
    pub keyword: String,
    pub keyword_type: String,
    pub sort_order: i64,
    pub source_generation_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductAiContent {
    pub source_generation_id: String,
    pub prompt_version: String,
    pub image_brief: ImageBrief,
    pub user_edited: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductDetail {
    pub product: Product,
    pub variants: Vec<ProductVariantRecord>,
    pub keywords: Vec<ProductKeywordRecord>,
    pub ai_content: Option<ProductAiContent>,
}

fn validate_text(value: &str, field: &str, minimum: usize, maximum: usize) -> Result<(), AppError> {
    let length = value.trim().chars().count();
    if length < minimum || length > maximum {
        return Err(validation_error(format!(
            "{field} must contain {minimum}-{maximum} characters"
        )));
    }
    Ok(())
}

fn validate_optional_text(value: &str, field: &str, maximum: usize) -> Result<(), AppError> {
    if value.chars().count() > maximum {
        return Err(validation_error(format!(
            "{field} must contain at most {maximum} characters"
        )));
    }
    Ok(())
}

fn validate_input_list(
    values: &[String],
    field: &str,
    maximum_items: usize,
    maximum_length: usize,
) -> Result<(), AppError> {
    if values.len() > maximum_items {
        return Err(validation_error(format!(
            "{field} must contain at most {maximum_items} items"
        )));
    }
    for value in values {
        validate_text(value, field, 1, maximum_length)?;
    }
    Ok(())
}

fn validate_output_list(
    values: &[String],
    field: &str,
    minimum_items: usize,
    maximum_items: usize,
    maximum_length: usize,
) -> Result<(), AppError> {
    if values.len() < minimum_items || values.len() > maximum_items {
        return Err(validation_error(format!(
            "{field} must contain {minimum_items}-{maximum_items} items"
        )));
    }
    for value in values {
        validate_text(value, field, 1, maximum_length)?;
    }
    Ok(())
}

fn validate_price_option(value: Option<f64>, field: &str) -> Result<(), AppError> {
    if value.is_some_and(|price| !price.is_finite() || price < 0.0) {
        return Err(validation_error(format!(
            "{field} must be a non-negative finite number"
        )));
    }
    Ok(())
}

fn validation_error(detail: impl Into<String>) -> AppError {
    AppError::new(
        "VALIDATION_ERROR",
        "m2.errors.aiValidationFailed",
        Some(detail.into()),
    )
}

fn sensitive_pdf_request(input: &ProductGenerationInput) -> bool {
    let combined = format!(
        "{}\n{}\n{}\n{}",
        input.brief,
        input.notes,
        input.selling_points.join("\n"),
        input.seed_keywords.join("\n")
    )
    .to_lowercase();
    [
        "伪造证件",
        "伪造发票",
        "伪造银行流水",
        "伪造学历",
        "伪造印章",
        "虚假证明",
        "篡改合同",
        "fake invoice",
        "fake bank statement",
        "forge certificate",
        "forged document",
    ]
    .iter()
    .any(|term| combined.contains(term))
}

#[cfg(test)]
pub(crate) fn valid_test_package() -> ProductContentPackage {
    ProductContentPackage {
        concept: ProductConcept {
            name: "门店活动海报设计".to_owned(),
            category: "设计服务".to_owned(),
            service_type: ServiceType::StorePoster,
            positioning: "面向线下门店的清晰促销视觉".to_owned(),
            target_customer: "餐饮和零售门店经营者".to_owned(),
        },
        keywords: ProductKeywords {
            core: vec![
                "门店海报".to_owned(),
                "活动设计".to_owned(),
                "宣传物料".to_owned(),
            ],
            long_tail: vec![
                "餐饮促销海报".to_owned(),
                "开业活动设计".to_owned(),
                "门店价目表排版".to_owned(),
            ],
            scene: vec!["开业宣传".to_owned(), "节日促销".to_owned()],
        },
        titles: vec![
            TitleVariant {
                text: "门店活动海报设计｜餐饮零售宣传物料".to_owned(),
                angle: "search".to_owned(),
                primary_keywords: vec!["门店海报".to_owned()],
            },
            TitleVariant {
                text: "开业促销海报定制｜菜单价目表可配套".to_owned(),
                angle: "scene".to_owned(),
                primary_keywords: vec!["开业促销".to_owned()],
            },
            TitleVariant {
                text: "线下门店视觉设计｜信息清楚支持修改".to_owned(),
                angle: "benefit".to_owned(),
                primary_keywords: vec!["门店视觉".to_owned()],
            },
        ],
        description: ProductDescription {
            summary: "根据门店活动内容制作清晰、可落地的宣传海报。".to_owned(),
            service_scope: vec!["活动海报".to_owned(), "菜单与价目表".to_owned()],
            deliverables: vec!["高清图片文件".to_owned(), "确认版式文件".to_owned()],
            workflow: vec![
                "提交需求".to_owned(),
                "确认方向".to_owned(),
                "交付修改".to_owned(),
            ],
            revision_notes: "包含约定范围内的合理修改。".to_owned(),
            buyer_notes: vec!["请提供准确活动信息".to_owned()],
            body: "请先说明门店类型、活动主题、尺寸和需要展示的文字。确认需求后开始设计。"
                .to_owned(),
        },
        pricing: PricingSuggestion {
            currency: Currency::Cny,
            suggested_entry_price: 99.0,
            suggested_min: 69.0,
            suggested_max: 299.0,
            note: "实际价格按页面数量和复杂度确认。".to_owned(),
        },
        image_brief: ImageBrief {
            purpose: "闲鱼商品封面".to_owned(),
            recommended_aspect_ratio: "1:1".to_owned(),
            visual_direction: "克制、清晰、突出门店设计案例感".to_owned(),
            main_subject: "一张完成度高的餐饮促销海报".to_owned(),
            composition: "主体居中，周围保留少量服务信息空间".to_owned(),
            environment: "干净的设计工作台或门店展示场景".to_owned(),
            lighting: "明亮均匀".to_owned(),
            text_overlay_suggestions: vec!["门店海报设计".to_owned()],
            required_assets: vec!["品牌名称".to_owned()],
            avoid_elements: vec!["虚假订单数据".to_owned()],
        },
        compliance: ComplianceReview {
            needs_review: false,
            risk_level: RiskLevel::Low,
            notes: vec![],
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structured_package_deserializes_and_validates() {
        let value = serde_json::to_value(valid_test_package()).unwrap();
        let package: ProductContentPackage = serde_json::from_value(value).unwrap();
        package.validate().unwrap();
    }

    #[test]
    fn missing_title_fails_deserialization() {
        let mut value = serde_json::to_value(valid_test_package()).unwrap();
        value["titles"][0].as_object_mut().unwrap().remove("text");
        assert!(serde_json::from_value::<ProductContentPackage>(value).is_err());
    }

    #[test]
    fn title_count_is_validated() {
        let mut package = valid_test_package();
        package.titles.pop();
        assert_eq!(package.validate().unwrap_err().code, "VALIDATION_ERROR");
    }

    #[test]
    fn negative_price_is_validated() {
        let mut package = valid_test_package();
        package.pricing.suggested_entry_price = -1.0;
        assert_eq!(package.validate().unwrap_err().code, "VALIDATION_ERROR");
    }

    #[test]
    fn invalid_enum_fails_deserialization() {
        let mut value = serde_json::to_value(valid_test_package()).unwrap();
        value["concept"]["serviceType"] = Value::String("unknown".to_owned());
        assert!(serde_json::from_value::<ProductContentPackage>(value).is_err());
    }
}
