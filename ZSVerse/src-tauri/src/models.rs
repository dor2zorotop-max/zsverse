use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: String,
    pub sku: String,
    pub category: String,
    pub title: String,
    pub description: String,
    pub price: f64,
    pub status: String,
    pub service_type: Option<String>,
    pub publish_status: String,
    pub published_at: Option<String>,
    pub published_url: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductInput {
    pub id: Option<String>,
    pub sku: String,
    pub category: String,
    pub title: String,
    pub description: String,
    pub price: f64,
    pub status: String,
}

impl ProductInput {
    pub fn validate(&self) -> Result<(), crate::error::AppError> {
        if self.sku.trim().is_empty() {
            return Err(crate::error::AppError::invalid_input("SKU is required"));
        }
        if self.title.trim().is_empty() {
            return Err(crate::error::AppError::invalid_input("Title is required"));
        }
        if !self.price.is_finite() || self.price < 0.0 {
            return Err(crate::error::AppError::invalid_input(
                "Price must be a non-negative number",
            ));
        }
        if !matches!(self.status.as_str(), "draft" | "active" | "archived") {
            return Err(crate::error::AppError::invalid_input(
                "Unsupported product status",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub id: String,
    pub product_id: Option<String>,
    pub product_sku: Option<String>,
    pub product_title: Option<String>,
    pub local_path: String,
    pub original_name: String,
    pub asset_type: String,
    pub mime_type: String,
    pub origin: String,
    pub size_bytes: i64,
    pub created_at: String,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub product_image_role: Option<String>,
    pub actual_size: Option<String>,
    pub final_size: Option<String>,
    pub raw_path: Option<String>,
    pub final_path: Option<String>,
    pub post_processed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSummary {
    pub planned: i64,
    pub plan_target: i64,
    pub pending: i64,
    pub published: i64,
    pub ai_assets: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSettings {
    pub operations_model: String,
    pub advanced_model: String,
    pub image_model: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSettingsInput {
    pub operations_model: String,
    pub advanced_model: String,
    pub image_model: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub language: String,
    pub data_root: String,
    pub database_path: String,
    pub asset_path: String,
    pub generated_path: String,
    pub browser_profile_path: String,
    pub browser_binaries_path: String,
    pub log_path: String,
    pub backup_path: String,
    pub data_size_bytes: u64,
    pub free_space_bytes: u64,
    pub schema_version: i64,
    pub app_version: String,
    pub models: ModelSettings,
    pub launch_minimized: bool,
    pub default_research_channel_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStatus {
    pub configured: bool,
    pub masked_preview: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestResult {
    pub success: bool,
    pub message: String,
    pub output: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationResult {
    pub data_root: String,
    pub old_root_retained: String,
    pub copied_files: usize,
    pub copied_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateStoragePreview {
    pub current_path: String,
    pub destination: String,
    pub available_bytes: u64,
    pub required_bytes: u64,
    pub file_count: usize,
    pub verified: bool,
}
