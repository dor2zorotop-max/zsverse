use crate::error::AppError;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageQuality {
    Auto,
    Low,
    Medium,
    High,
}

impl ImageQuality {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageOutputFormat {
    Auto,
    Png,
    Jpeg,
    Webp,
}

impl ImageOutputFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Png => "png",
            Self::Jpeg => "jpeg",
            Self::Webp => "webp",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageFitMode {
    None,
    Contain,
    CoverCenterCrop,
}

impl ImageFitMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Contain => "contain",
            Self::CoverCenterCrop => "cover_center_crop",
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageRoutePolicy {
    #[default]
    DirectOnly,
    DirectThenHosted,
    HostedOnly,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReferenceRole {
    Subject,
    Style,
    Clothing,
    Scene,
    Composition,
    Product,
    Other,
}

impl ReferenceRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Subject => "subject",
            Self::Style => "style",
            Self::Clothing => "clothing",
            Self::Scene => "scene",
            Self::Composition => "composition",
            Self::Product => "product",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceImageInput {
    pub asset_id: String,
    pub role: ReferenceRole,
    pub sort_order: u8,
    pub note: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceImage {
    pub asset_id: String,
    pub managed_path: String,
    pub display_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub role: ReferenceRole,
    pub sort_order: u8,
    pub note: String,
    pub created_at: String,
}

#[derive(Debug, Clone)]
pub struct ImageProviderReference {
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImagePostProcessOptions {
    pub enforce_target_size: bool,
    pub fit_mode: ImageFitMode,
    pub upscale_if_smaller: bool,
    pub output_format: ImageOutputFormat,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageGenerationInput {
    pub provider_channel_id: Option<String>,
    pub source_product_id: Option<String>,
    pub source_generation_id: Option<String>,
    pub prompt: String,
    pub avoid_elements: String,
    pub size: String,
    pub quality: ImageQuality,
    pub output_format: ImageOutputFormat,
    pub count: u8,
    #[serde(default)]
    pub route_policy: ImageRoutePolicy,
    #[serde(default)]
    pub references: Vec<ReferenceImageInput>,
    pub post_process: ImagePostProcessOptions,
}

impl ImageGenerationInput {
    pub fn validate(&self) -> Result<(u32, u32), AppError> {
        validate_text(&self.prompt, "prompt", 3, 8_000)?;
        validate_optional_text(&self.avoid_elements, "avoidElements", 2_000)?;
        if !(1..=4).contains(&self.count) {
            return Err(validation_error("count must be between 1 and 4"));
        }
        if self.references.len() > 8 {
            return Err(validation_error("at most 8 reference images are allowed"));
        }
        let mut asset_ids = std::collections::HashSet::new();
        for reference in &self.references {
            validate_text(&reference.asset_id, "reference.assetId", 1, 128)?;
            validate_optional_text(&reference.note, "reference.note", 500)?;
            if !asset_ids.insert(reference.asset_id.as_str()) {
                return Err(validation_error("reference assets must be unique"));
            }
        }
        if self.post_process.enforce_target_size && self.post_process.fit_mode == ImageFitMode::None
        {
            return Err(validation_error(
                "fitMode is required when target-size enforcement is enabled",
            ));
        }
        parse_size(&self.size)
    }

    pub fn provider_prompt(&self) -> String {
        let prompt = if self.avoid_elements.trim().is_empty() {
            self.prompt.trim().to_owned()
        } else {
            format!(
                "{}\n\nAvoid or exclude: {}",
                self.prompt.trim(),
                self.avoid_elements.trim()
            )
        };
        if self.references.is_empty() {
            return prompt;
        }
        let reference_context = self
            .references
            .iter()
            .enumerate()
            .map(|(index, reference)| {
                let note = reference.note.trim();
                if note.is_empty() {
                    format!("Reference {} role: {}.", index + 1, reference.role.as_str())
                } else {
                    format!(
                        "Reference {} role: {}. Guidance: {}",
                        index + 1,
                        reference.role.as_str(),
                        note
                    )
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        format!("{prompt}\n\nReference image roles (keep each role distinct):\n{reference_context}")
    }
}

#[derive(Debug, Clone)]
pub struct ImageProviderRequest {
    pub model: String,
    pub prompt: String,
    pub size: String,
    pub quality: ImageQuality,
    pub output_format: ImageOutputFormat,
    pub count: u8,
    pub send_output_format: bool,
    pub route_policy: ImageRoutePolicy,
    pub references: Vec<ImageProviderReference>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageDelivery {
    Base64,
    Url,
}

impl ImageDelivery {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Base64 => "b64_json",
            Self::Url => "url",
        }
    }
}

#[derive(Debug, Clone)]
pub struct ImageProviderOutput {
    pub bytes: Vec<u8>,
    pub delivery: ImageDelivery,
}

#[derive(Debug, Clone)]
pub struct ImageProviderResult {
    pub images: Vec<ImageProviderOutput>,
    pub response_json_sanitized: String,
}

#[derive(Debug, Clone)]
pub struct ProcessedImage {
    pub bytes: Vec<u8>,
    pub extension: String,
    pub mime_type: String,
    pub actual_size: String,
    pub output_size: String,
    pub postprocessed: bool,
    pub delivery: ImageDelivery,
}

#[derive(Debug, Clone)]
pub struct GeneratedImageFile {
    pub raw_path: String,
    pub local_path: String,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub actual_size: String,
    pub output_size: String,
    pub postprocessed: bool,
    pub requested_size: String,
    pub fit_mode: ImageFitMode,
    pub delivery: ImageDelivery,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageGenerationAsset {
    pub id: String,
    pub local_path: String,
    pub original_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub actual_size: String,
    pub output_size: String,
    pub postprocessed: bool,
    pub raw_path: String,
    pub final_path: String,
    pub requested_size: String,
    pub fit_mode: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageGenerationRecord {
    pub id: String,
    pub provider_channel_id: Option<String>,
    pub provider_name: String,
    pub source_product_id: Option<String>,
    pub source_generation_id: Option<String>,
    pub prompt: String,
    pub request_data: ImageGenerationInput,
    pub model: String,
    pub requested_size: String,
    pub actual_size: Option<String>,
    pub output_size: Option<String>,
    pub quality: String,
    pub output_format: String,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub created_at: String,
    pub completed_at: Option<String>,
    pub assets: Vec<ImageGenerationAsset>,
    pub references: Vec<ReferenceImage>,
}

pub fn parse_size(value: &str) -> Result<(u32, u32), AppError> {
    let normalized = value.trim().to_ascii_lowercase();
    let (width, height) = normalized
        .split_once('x')
        .ok_or_else(|| validation_error("size must use WIDTHxHEIGHT"))?;
    let width = width
        .parse::<u32>()
        .map_err(|_| validation_error("image width is invalid"))?;
    let height = height
        .parse::<u32>()
        .map_err(|_| validation_error("image height is invalid"))?;
    if !(64..=8_192).contains(&width) || !(64..=8_192).contains(&height) {
        return Err(validation_error(
            "image dimensions must be between 64 and 8192 pixels",
        ));
    }
    Ok((width, height))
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

fn validation_error(detail: impl Into<String>) -> AppError {
    AppError::new(
        "VALIDATION_ERROR",
        "m3.errors.imageValidationFailed",
        Some(detail.into()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_validation_accepts_dasein_portrait_size() {
        assert_eq!(parse_size("1152x2048").unwrap(), (1152, 2048));
        assert!(parse_size("auto").is_err());
        assert!(parse_size("10x10").is_err());
    }
}
