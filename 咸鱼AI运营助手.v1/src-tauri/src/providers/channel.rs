use crate::error::AppError;
use reqwest::Url;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use uuid::Uuid;

pub const OPENAI_TEXT_CHANNEL_ID: &str = "openai-official-text";
pub const OPENAI_IMAGE_CHANNEL_ID: &str = "openai-official-image";
pub const DASEIN_BASE_URL: &str = "https://api.daseinai.xyz";
pub const DASEIN_TEXT_PATH: &str = "/v1/responses";
pub const DASEIN_IMAGE_PATH: &str = "/images/generations";
pub const DASEIN_IMAGE_MODEL: &str = "gpt-image-2";
pub const DASEIN_HOSTED_IMAGE_PATH: &str = "/responses";
pub const DASEIN_HOSTED_MODEL: &str = "gpt-5.6-terra";
pub const DASEIN_IMAGE_TOOL_MODEL: &str = "gpt-image-2";
pub const DASEIN_IMAGE_RESPONSE_MODE: &str = "direct_then_responses";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChannelRole {
    Text,
    Image,
    Research,
}

impl ChannelRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Text => "text",
            Self::Image => "image",
            Self::Research => "research",
        }
    }

    fn storage_str(self) -> &'static str {
        match self {
            Self::Research => "text",
            Self::Text => "text",
            Self::Image => "image",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderFamily {
    OpenaiOfficial,
    GeminiOfficial,
    OpenaiCompatibleCustom,
    DaseinAi,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChannelKind {
    Preset,
    Custom,
}

impl ChannelKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Preset => "preset",
            Self::Custom => "custom",
        }
    }
}

impl ProviderFamily {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenaiOfficial => "openai_official",
            Self::GeminiOfficial => "gemini_official",
            Self::OpenaiCompatibleCustom => "openai_compatible_custom",
            Self::DaseinAi => "dasein_ai",
        }
    }

    fn storage_str(self) -> &'static str {
        match self {
            Self::DaseinAi => "openai_compatible_custom",
            other => other.as_str(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthType {
    Bearer,
    ApiKeyHeader,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResearchProtocol {
    #[serde(
        rename = "responses_web_search",
        alias = "openai_responses_web_search",
        alias = "responses_web_search_compatible"
    )]
    OpenaiResponsesWebSearch,
    #[serde(rename = "generic_search_endpoint", alias = "generic_search")]
    GenericSearch,
    ManualSources,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ResearchCapabilityStatus {
    #[default]
    Unsupported,
    Configured,
    Verified,
    Failed,
}

impl AuthType {
    fn as_str(self) -> &'static str {
        match self {
            Self::Bearer => "bearer",
            Self::ApiKeyHeader => "api_key_header",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChannelCapabilities {
    pub supports_structured_text: bool,
    pub supports_image_generation: bool,
    #[serde(rename = "supportsImageEditing", alias = "supportsImageEdits")]
    pub supports_image_edits: bool,
    pub supports_reference_images: bool,
    #[serde(default)]
    pub max_reference_images: u8,
    #[serde(default)]
    pub supported_reference_mime_types: Vec<String>,
    pub supports_strict_json_schema: bool,
    pub supports_custom_base_url: bool,
    pub accepts_b64_json: bool,
    pub accepts_url: bool,
    pub verification: String,
    #[serde(default)]
    pub supports_web_search: bool,
    #[serde(default)]
    pub research_protocol: Option<ResearchProtocol>,
    #[serde(default)]
    pub research_capability_status: ResearchCapabilityStatus,
    #[serde(default)]
    pub last_verified_at: Option<String>,
    #[serde(default)]
    pub last_test_status: Option<String>,
    #[serde(default)]
    pub last_http_status: Option<u16>,
    #[serde(default)]
    pub last_error_code: Option<String>,
    #[serde(default)]
    pub request_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[serde(default)]
pub struct ChannelConfig {
    pub mvp_image: Option<UnifiedImageConfig>,
    pub channel_role: Option<ChannelRole>,
    pub research_send_store: Option<bool>,
    pub api_protocol: Option<String>,
    pub auth_header_name: Option<String>,
    pub timeout_ms: Option<u64>,
    pub advanced_model: Option<String>,
    pub image_tool_model: Option<String>,
    pub hosted_host_model: Option<String>,
    pub hosted_image_path: Option<String>,
    pub connection_test_path: Option<String>,
    pub response_mode: Option<String>,
    pub output_format: Option<String>,
    pub size_enforcement: Option<String>,
    pub quality_mapping: Option<String>,
    #[serde(default, deserialize_with = "deserialize_boolish")]
    pub send_output_format: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnifiedImageConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preferences: Option<ImagePreferences>,
    pub endpoint: String,
    pub model: String,
    pub protocol: String,
    #[serde(default)]
    pub host_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImagePreferences {
    pub count: u8,
    pub aspect: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderChannel {
    pub id: String,
    pub role: ChannelRole,
    pub provider_family: ProviderFamily,
    pub channel_kind: ChannelKind,
    pub preset_id: Option<String>,
    pub display_name: String,
    pub is_default: bool,
    pub is_enabled: bool,
    pub base_url: String,
    pub text_endpoint_path: Option<String>,
    pub image_generation_path: Option<String>,
    pub image_edit_path: Option<String>,
    pub auth_type: AuthType,
    pub default_model: String,
    pub capabilities: ChannelCapabilities,
    pub config: ChannelConfig,
    pub created_at: String,
    pub updated_at: String,
    pub runtime_status: Vec<ChannelRuntimeStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelRuntimeStatus {
    pub route: String,
    pub last_success_at: Option<String>,
    pub last_failure_at: Option<String>,
    pub last_http_status: Option<u16>,
    pub last_error_code: Option<String>,
    pub consecutive_failures: u32,
    pub last_request_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderChannelInput {
    pub id: Option<String>,
    pub role: ChannelRole,
    pub provider_family: ProviderFamily,
    #[serde(default)]
    pub channel_kind: Option<ChannelKind>,
    #[serde(default)]
    pub preset_id: Option<String>,
    pub display_name: String,
    pub is_enabled: bool,
    pub base_url: String,
    pub text_endpoint_path: Option<String>,
    pub image_generation_path: Option<String>,
    pub image_edit_path: Option<String>,
    pub auth_type: AuthType,
    pub default_model: String,
    pub capabilities: ChannelCapabilities,
    pub config: ChannelConfig,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderChannelTemplate {
    pub id: String,
    pub display_name: String,
    pub description_key: String,
    pub channel: ProviderChannelInputTemplate,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderChannelInputTemplate {
    pub role: ChannelRole,
    pub provider_family: ProviderFamily,
    pub display_name: String,
    pub base_url: String,
    pub text_endpoint_path: Option<String>,
    pub image_generation_path: Option<String>,
    pub image_edit_path: Option<String>,
    pub auth_type: AuthType,
    pub default_model: String,
    pub capabilities: ChannelCapabilities,
    pub config: ChannelConfig,
}

impl ProviderChannelInput {
    pub fn validate(&self) -> Result<(), AppError> {
        validate_text(&self.display_name, "displayName", 1, 80)?;
        validate_text(&self.default_model, "defaultModel", 1, 128)?;
        validate_base_url(&self.base_url)?;
        validate_endpoint(self.text_endpoint_path.as_deref(), "textEndpointPath")?;
        validate_endpoint(self.image_generation_path.as_deref(), "imageGenerationPath")?;
        validate_endpoint(self.image_edit_path.as_deref(), "imageEditPath")?;
        validate_endpoint(
            self.config.connection_test_path.as_deref(),
            "connectionTestPath",
        )?;
        if let Some(model) = self.config.advanced_model.as_deref() {
            validate_text(model, "advancedModel", 1, 128)?;
        }
        if let Some(model) = self.config.image_tool_model.as_deref() {
            validate_text(model, "imageToolModel", 1, 128)?;
        }
        if let Some(model) = self.config.hosted_host_model.as_deref() {
            validate_text(model, "hostedHostModel", 1, 128)?;
        }
        validate_endpoint(self.config.hosted_image_path.as_deref(), "hostedImagePath")?;
        if let Some(protocol) = self.config.api_protocol.as_deref() {
            if !matches!(protocol, "responses" | "chat_completions") {
                return Err(invalid_channel(
                    "apiProtocol must be responses or chat_completions",
                ));
            }
        }
        if let Some(mode) = self.config.response_mode.as_deref() {
            let valid = matches!(
                mode,
                "auto" | "b64_json" | "url" | DASEIN_IMAGE_RESPONSE_MODE
            );
            if !valid {
                return Err(invalid_channel("responseMode must be auto, b64_json, url, or the DaseinAI direct_then_responses contract"));
            }
        }
        match self.role {
            ChannelRole::Text if self.text_endpoint_path.is_none() => {
                Err(invalid_channel("Text channels require a text endpoint"))
            }
            ChannelRole::Research if self.text_endpoint_path.is_none() => Err(invalid_channel(
                "Research channels require a Responses endpoint",
            )),
            ChannelRole::Image if self.image_generation_path.is_none() => Err(invalid_channel(
                "Image channels require an image generation endpoint",
            )),
            _ => Ok(()),
        }
    }
}

pub struct ChannelRepository<'a> {
    connection: &'a Connection,
}

impl<'a> ChannelRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn list(&self) -> Result<Vec<ProviderChannel>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, role, provider_family, display_name, is_default, is_enabled,
                      base_url, text_endpoint_path, image_generation_path, image_edit_path,
                      auth_type, default_model, capabilities_json, config_json, created_at, updated_at,
                      channel_kind, preset_id
               FROM provider_channels
               ORDER BY role, is_default DESC, display_name"#,
        )?;
        let mut channels = statement
            .query_map([], map_channel)?
            .collect::<Result<Vec<_>, _>>()?;
        for channel in &mut channels {
            channel.runtime_status = self.runtime_status(&channel.id)?;
            if channel.role == ChannelRole::Text {
                channel.is_default = crate::repositories::SettingsRepository::new(self.connection)
                    .get("default_ai_channel_id")?
                    .as_deref()
                    == Some(channel.id.as_str());
            }
            if channel.role == ChannelRole::Research {
                channel.is_default = crate::repositories::SettingsRepository::new(self.connection)
                    .default_research_channel_id()?
                    .as_deref()
                    == Some(channel.id.as_str());
            }
        }
        Ok(channels)
    }

    pub fn get(&self, id: &str) -> Result<ProviderChannel, AppError> {
        let mut channel = self.connection
            .query_row(
                r#"SELECT id, role, provider_family, display_name, is_default, is_enabled,
                          base_url, text_endpoint_path, image_generation_path, image_edit_path,
                          auth_type, default_model, capabilities_json, config_json, created_at, updated_at,
                          channel_kind, preset_id
                   FROM provider_channels WHERE id = ?1"#,
                [id],
                map_channel,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => channel_not_found(),
                other => other.into(),
            })?;
        channel.runtime_status = self.runtime_status(id)?;
        if channel.role == ChannelRole::Text {
            channel.is_default = crate::repositories::SettingsRepository::new(self.connection)
                .get("default_ai_channel_id")?
                .as_deref()
                == Some(id);
        }
        if channel.role == ChannelRole::Research {
            channel.is_default = crate::repositories::SettingsRepository::new(self.connection)
                .default_research_channel_id()?
                .as_deref()
                == Some(id);
        }
        Ok(channel)
    }

    pub fn default_for_role(&self, role: ChannelRole) -> Result<ProviderChannel, AppError> {
        if matches!(role, ChannelRole::Text | ChannelRole::Research) {
            let channel = self.resolve_default_ai_channel()?;
            if role == ChannelRole::Research && !channel.capabilities.supports_web_search {
                return Err(AppError::new(
                    "RESEARCH_CAPABILITY_NOT_ENABLED",
                    "fresh.researchUnsupported",
                    None,
                ));
            }
            return Ok(channel);
        }
        let mut channel = self.connection
            .query_row(
                r#"SELECT id, role, provider_family, display_name, is_default, is_enabled,
                          base_url, text_endpoint_path, image_generation_path, image_edit_path,
                          auth_type, default_model, capabilities_json, config_json, created_at, updated_at,
                          channel_kind, preset_id
                   FROM provider_channels
                   WHERE role = ?1 AND is_default = 1 AND is_enabled = 1"#,
                [role.as_str()],
                map_channel,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "PROVIDER_NOT_CONFIGURED",
                    "m3.errors.providerNotConfigured",
                    None,
                ),
                other => other.into(),
            })?;
        channel.runtime_status = self.runtime_status(&channel.id)?;
        Ok(channel)
    }

    /// The only runtime default for conversation, planning and research.
    /// Legacy defaults are imported once during database initialization, never here.
    pub fn resolve_default_ai_channel(&self) -> Result<ProviderChannel, AppError> {
        let channels = self.list()?;
        if !channels
            .iter()
            .any(|c| c.role == ChannelRole::Text && c.is_enabled)
        {
            return Err(AppError::new(
                "AI_CHANNEL_NOT_CONFIGURED",
                "fresh.noChannel",
                None,
            ));
        }
        let id = crate::repositories::SettingsRepository::new(self.connection)
            .get("default_ai_channel_id")?;
        channels
            .into_iter()
            .find(|c| {
                Some(c.id.as_str()) == id.as_deref() && c.role == ChannelRole::Text && c.is_enabled
            })
            .ok_or_else(|| {
                AppError::new("AI_DEFAULT_CHANNEL_REQUIRED", "fresh.selectDefault", None)
            })
    }

    pub fn import_legacy_ai_default(&self) -> Result<(), AppError> {
        let settings = crate::repositories::SettingsRepository::new(self.connection);
        if settings.get("unified_ai_contract_v1")?.is_some() {
            return Ok(());
        }
        {
            for channel in self.list()? {
                if channel.role == ChannelRole::Text
                    && (is_dasein_channel(&channel)
                        || channel.provider_family == ProviderFamily::OpenaiOfficial)
                    && channel
                        .text_endpoint_path
                        .as_deref()
                        .is_some_and(|p| p.ends_with("/responses"))
                    && channel.config.api_protocol.as_deref() != Some("chat_completions")
                    && !channel.capabilities.supports_web_search
                {
                    let mut capabilities = channel.capabilities;
                    capabilities.supports_web_search = true;
                    capabilities.research_protocol =
                        Some(ResearchProtocol::OpenaiResponsesWebSearch);
                    capabilities.research_capability_status = ResearchCapabilityStatus::Configured;
                    self.connection.execute(
                        "UPDATE provider_channels SET capabilities_json=?2 WHERE id=?1",
                        params![
                            channel.id,
                            serde_json::to_string(&capabilities).map_err(json_error)?
                        ],
                    )?;
                }
            }
        }
        if settings.get("default_ai_channel_id")?.is_none() {
            let mut statement = self.connection.prepare("SELECT id FROM provider_channels WHERE role='text' AND is_enabled=1 AND is_default=1 AND COALESCE(json_extract(config_json,'$.channelRole'),'text')='text'")?;
            let defaults = statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            if defaults.len() == 1 {
                settings.set("default_ai_channel_id", &defaults[0])?;
            }
        }
        settings.set("unified_ai_contract_v1", "1")?;
        Ok(())
    }

    pub fn record_runtime_success(
        &self,
        channel_id: &str,
        route: &str,
        http_status: Option<u16>,
        request_id: Option<&str>,
    ) -> Result<(), AppError> {
        if matches!(route, "connection" | "text" | "research") {
            return self.record_ai_verification(channel_id, route, http_status, None, request_id);
        }
        validate_runtime_route(route)?;
        self.connection.execute(
            r#"INSERT INTO provider_channel_runtime_status
                 (provider_channel_id, route, last_success_at, last_http_status,
                  last_error_code, consecutive_failures, last_request_id, updated_at)
               VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?3,
                       NULL, 0, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
               ON CONFLICT(provider_channel_id, route) DO UPDATE SET
                 last_success_at = excluded.last_success_at,
                 last_http_status = excluded.last_http_status,
                 last_error_code = NULL,
                 consecutive_failures = 0,
                 last_request_id = excluded.last_request_id,
                 updated_at = excluded.updated_at"#,
            params![channel_id, route, http_status.map(i64::from), request_id],
        )?;
        Ok(())
    }

    pub fn record_runtime_failure(
        &self,
        channel_id: &str,
        route: &str,
        http_status: Option<u16>,
        error_code: &str,
        request_id: Option<&str>,
    ) -> Result<(), AppError> {
        if matches!(route, "connection" | "text" | "research") {
            return self.record_ai_verification(
                channel_id,
                route,
                http_status,
                Some(error_code),
                request_id,
            );
        }
        validate_runtime_route(route)?;
        self.connection.execute(
            r#"INSERT INTO provider_channel_runtime_status
                 (provider_channel_id, route, last_failure_at, last_http_status,
                  last_error_code, consecutive_failures, last_request_id, updated_at)
               VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?3,
                       ?4, 1, ?5, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
               ON CONFLICT(provider_channel_id, route) DO UPDATE SET
                 last_failure_at = excluded.last_failure_at,
                 last_http_status = excluded.last_http_status,
                 last_error_code = excluded.last_error_code,
                 consecutive_failures = provider_channel_runtime_status.consecutive_failures + 1,
                 last_request_id = excluded.last_request_id,
                 updated_at = excluded.updated_at"#,
            params![
                channel_id,
                route,
                http_status.map(i64::from),
                error_code,
                request_id
            ],
        )?;
        Ok(())
    }

    fn record_ai_verification(
        &self,
        id: &str,
        route: &str,
        http_status: Option<u16>,
        error: Option<&str>,
        request_id: Option<&str>,
    ) -> Result<(), AppError> {
        let settings = crate::repositories::SettingsRepository::new(self.connection);
        let key = format!("channel_verification:{id}:{route}");
        let previous = settings
            .get(&key)?
            .and_then(|value| serde_json::from_str::<ChannelRuntimeStatus>(&value).ok());
        let now = chrono::Utc::now().to_rfc3339();
        let status = ChannelRuntimeStatus {
            route: route.into(),
            last_success_at: if error.is_none() {
                Some(now.clone())
            } else {
                previous.as_ref().and_then(|v| v.last_success_at.clone())
            },
            last_failure_at: if error.is_some() {
                Some(now)
            } else {
                previous.as_ref().and_then(|v| v.last_failure_at.clone())
            },
            last_http_status: http_status,
            last_error_code: error.map(str::to_owned),
            consecutive_failures: if error.is_some() {
                previous.map(|v| v.consecutive_failures).unwrap_or(0) + 1
            } else {
                0
            },
            last_request_id: request_id.map(str::to_owned),
        };
        settings.set(&key, &serde_json::to_string(&status).map_err(json_error)?)
    }

    pub fn invalidate_research_verification(&self, id: &str) -> Result<(), AppError> {
        let mut channel = self.get(id)?;
        if matches!(channel.role, ChannelRole::Text | ChannelRole::Research) {
            reset_research_verification(&mut channel.capabilities);
            self.connection.execute(
                "UPDATE provider_channels SET capabilities_json = ?2 WHERE id = ?1",
                params![
                    id,
                    serde_json::to_string(&channel.capabilities).map_err(json_error)?
                ],
            )?;
        }
        for route in ["connection", "text", "research"] {
            self.connection.execute(
                "DELETE FROM app_settings WHERE key=?1",
                [format!("channel_verification:{id}:{route}")],
            )?;
        }
        Ok(())
    }

    pub fn record_research_verification(
        &self,
        channel_id: &str,
        status: ResearchCapabilityStatus,
        http_status: Option<u16>,
        error_code: Option<&str>,
        request_id: Option<&str>,
    ) -> Result<ProviderChannel, AppError> {
        let mut channel = self.get(channel_id)?;
        channel.capabilities.research_capability_status = status;
        channel.capabilities.last_test_status = Some(
            if matches!(status, ResearchCapabilityStatus::Verified) {
                "success"
            } else {
                "failed"
            }
            .to_owned(),
        );
        channel.capabilities.last_http_status = http_status;
        channel.capabilities.last_error_code = error_code.map(str::to_owned);
        channel.capabilities.request_id = request_id.map(str::to_owned);
        if matches!(status, ResearchCapabilityStatus::Verified) {
            channel.capabilities.last_verified_at = Some(chrono::Utc::now().to_rfc3339());
        }
        let capabilities = serde_json::to_string(&channel.capabilities).map_err(json_error)?;
        self.connection.execute(
            "UPDATE provider_channels SET capabilities_json = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            params![channel_id, capabilities],
        )?;
        self.record_ai_verification(channel_id, "research", http_status, error_code, request_id)?;
        self.get(channel_id)
    }

    pub fn record_image_verification(
        &self,
        channel_id: &str,
        success: bool,
        route: &str,
        http_status: Option<u16>,
        error_code: Option<&str>,
        request_id: Option<&str>,
    ) -> Result<ProviderChannel, AppError> {
        if route != "direct" && route != "hosted" {
            return Err(invalid_channel("Invalid image verification route"));
        }
        let mut channel = self.get(channel_id)?;
        if channel.role != ChannelRole::Image {
            return Err(invalid_channel(
                "Image verification requires an image channel",
            ));
        }
        channel.capabilities.last_test_status =
            Some(if success { "verified" } else { "failed" }.to_owned());
        channel.capabilities.last_verified_at = Some(chrono::Utc::now().to_rfc3339());
        channel.capabilities.last_http_status = http_status;
        channel.capabilities.last_error_code = error_code.map(str::to_owned);
        channel.capabilities.request_id = request_id.map(str::to_owned);
        let capabilities = serde_json::to_string(&channel.capabilities).map_err(json_error)?;
        self.connection.execute(
            "UPDATE provider_channels SET capabilities_json = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            params![channel_id, capabilities],
        )?;
        self.get(channel_id)
    }

    fn runtime_status(&self, channel_id: &str) -> Result<Vec<ChannelRuntimeStatus>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT route, last_success_at, last_failure_at, last_http_status,
                      last_error_code, consecutive_failures, last_request_id
               FROM provider_channel_runtime_status
               WHERE provider_channel_id = ?1 ORDER BY route"#,
        )?;
        let mut statuses = statement
            .query_map([channel_id], |row| {
                Ok(ChannelRuntimeStatus {
                    route: row.get(0)?,
                    last_success_at: row.get(1)?,
                    last_failure_at: row.get(2)?,
                    last_http_status: row.get::<_, Option<i64>>(3)?.map(|value| value as u16),
                    last_error_code: row.get(4)?,
                    consecutive_failures: row.get::<_, i64>(5)? as u32,
                    last_request_id: row.get(6)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for route in ["connection", "text", "research"] {
            if let Some(value) = crate::repositories::SettingsRepository::new(self.connection)
                .get(&format!("channel_verification:{channel_id}:{route}"))?
            {
                statuses.push(serde_json::from_str(&value).map_err(json_error)?);
            }
        }
        Ok(statuses)
    }

    pub fn save(&self, input: ProviderChannelInput) -> Result<ProviderChannel, AppError> {
        input.validate()?;
        let mut input = input;
        input.config.channel_role = Some(input.role);
        if let Some(id) = input.id.as_deref() {
            let old = self.get(id)?;
            if old.role != input.role || old.provider_family != input.provider_family {
                return Err(invalid_channel("Channel role and family cannot be changed"));
            }
            if matches!(input.role, ChannelRole::Text | ChannelRole::Research) {
                let unchanged = old.base_url == input.base_url.trim_end_matches('/')
                    && old.text_endpoint_path == input.text_endpoint_path
                    && old.default_model == input.default_model.trim()
                    && old.auth_type == input.auth_type
                    && old.config.auth_header_name == input.config.auth_header_name
                    && old.config.research_send_store == input.config.research_send_store
                    && old.capabilities.supports_web_search
                        == input.capabilities.supports_web_search
                    && old.capabilities.research_protocol == input.capabilities.research_protocol;
                let supports = input.capabilities.supports_web_search;
                let protocol = input.capabilities.research_protocol;
                input.capabilities = old.capabilities;
                input.capabilities.supports_web_search = supports;
                input.capabilities.research_protocol = protocol;
                if !unchanged {
                    reset_research_verification(&mut input.capabilities);
                }
            }
        } else if matches!(input.role, ChannelRole::Text | ChannelRole::Research) {
            reset_research_verification(&mut input.capabilities);
        }
        let id = input
            .id
            .clone()
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let existing: Option<(
            String,
            Option<String>,
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
            String,
            String,
            String,
        )> = self
            .connection
            .query_row(
                r#"SELECT channel_kind, preset_id, role, provider_family, base_url,
                          text_endpoint_path, image_generation_path, image_edit_path,
                          auth_type, default_model, capabilities_json
                   FROM provider_channels WHERE id = ?1"#,
                [&id],
                |row| {
                    Ok((
                        row.get(0)?,
                        row.get(1)?,
                        row.get(2)?,
                        row.get(3)?,
                        row.get(4)?,
                        row.get(5)?,
                        row.get(6)?,
                        row.get(7)?,
                        row.get(8)?,
                        row.get(9)?,
                        row.get(10)?,
                    ))
                },
            )
            .optional()?;
        let requested_kind = input.channel_kind.unwrap_or(ChannelKind::Custom);
        if existing.is_none() && requested_kind != ChannelKind::Custom {
            return Err(invalid_channel(
                "Only custom channels can be created directly",
            ));
        }
        if existing.is_none() && input.preset_id.is_some() {
            return Err(invalid_channel(
                "A custom channel cannot reference a built-in preset",
            ));
        }
        if existing
            .as_ref()
            .is_some_and(|value| value.0 == ChannelKind::Preset.as_str())
        {
            let preset = existing.as_ref().unwrap();
            let capabilities = serde_json::to_string(&input.capabilities).map_err(json_error)?;
            if input.role == ChannelRole::Research {
                let old: ChannelCapabilities =
                    serde_json::from_str(&preset.10).map_err(json_error)?;
                if input.capabilities.supports_web_search != old.supports_web_search
                    || input.capabilities.research_protocol != old.research_protocol
                    || input.config.research_send_store == Some(false)
                    || input.config.auth_header_name.is_some()
                {
                    return Err(invalid_channel("Preset search contract is protected"));
                }
            }
            if input.role.storage_str() != preset.2
                || input.provider_family.storage_str() != preset.3
                || input.base_url.trim_end_matches('/') != preset.4
                || input.text_endpoint_path.as_deref() != preset.5.as_deref()
                || input.image_generation_path.as_deref() != preset.6.as_deref()
                || input.image_edit_path.as_deref() != preset.7.as_deref()
                || input.auth_type.as_str() != preset.8
                || (input.role != ChannelRole::Research && input.default_model.trim() != preset.9)
                || (input.role != ChannelRole::Research && capabilities != preset.10)
            {
                return Err(invalid_channel("Built-in preset fields are managed by the application; copy the channel to edit its contract"));
            }
        }
        let existing_default: Option<i64> = self
            .connection
            .query_row(
                "SELECT is_default = 1 FROM provider_channels WHERE id = ?1",
                [&id],
                |row| row.get(0),
            )
            .optional()?;
        let research_default = crate::repositories::SettingsRepository::new(self.connection)
            .default_research_channel_id()?
            == Some(id.clone());
        if (existing_default == Some(1) || research_default) && !input.is_enabled {
            return Err(invalid_channel("The default channel cannot be disabled"));
        }
        let capabilities = serde_json::to_string(&input.capabilities).map_err(json_error)?;
        let config = serde_json::to_string(&input.config).map_err(json_error)?;
        self.connection.execute(
            r#"INSERT INTO provider_channels
                 (id, role, provider_family, display_name, is_default, is_enabled, base_url,
                  text_endpoint_path, image_generation_path, image_edit_path, auth_type,
                  default_model, capabilities_json, config_json, created_at, updated_at,
                  channel_kind, preset_id)
               VALUES
                 (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  COALESCE((SELECT channel_kind FROM provider_channels WHERE id = ?1), 'custom'),
                  (SELECT preset_id FROM provider_channels WHERE id = ?1))
               ON CONFLICT(id) DO UPDATE SET
                 display_name = excluded.display_name,
                 is_enabled = excluded.is_enabled,
                 base_url = excluded.base_url,
                 text_endpoint_path = excluded.text_endpoint_path,
                 image_generation_path = excluded.image_generation_path,
                 image_edit_path = excluded.image_edit_path,
                 auth_type = excluded.auth_type,
                 default_model = excluded.default_model,
                 capabilities_json = excluded.capabilities_json,
                 config_json = excluded.config_json,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"#,
            params![
                id,
                input.role.storage_str(),
                input.provider_family.storage_str(),
                input.display_name.trim(),
                i64::from(input.is_enabled),
                input.base_url.trim_end_matches('/'),
                input.text_endpoint_path,
                input.image_generation_path,
                input.image_edit_path,
                input.auth_type.as_str(),
                input.default_model.trim(),
                capabilities,
                config,
            ],
        )?;
        if input.role == ChannelRole::Text
            && input.is_enabled
            && input.capabilities.supports_structured_text
            && input.capabilities.supports_strict_json_schema
            && crate::repositories::SettingsRepository::new(self.connection)
                .get("default_ai_channel_id")?
                .is_none()
            && self
                .list()?
                .iter()
                .filter(|c| c.role == ChannelRole::Text && c.is_enabled)
                .count()
                == 1
        {
            self.set_default(&id)?;
        }
        self.get(&id)
    }

    pub fn create_from_template(&self, template_id: &str) -> Result<ProviderChannel, AppError> {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == template_id)
            .ok_or_else(|| invalid_channel("Unknown provider template"))?;
        let channel = template.channel;
        let created = self.save(ProviderChannelInput {
            id: None,
            role: channel.role,
            provider_family: channel.provider_family,
            channel_kind: None,
            preset_id: None,
            display_name: channel.display_name,
            is_enabled: true,
            base_url: channel.base_url,
            text_endpoint_path: channel.text_endpoint_path,
            image_generation_path: channel.image_generation_path,
            image_edit_path: channel.image_edit_path,
            auth_type: channel.auth_type,
            default_model: channel.default_model,
            capabilities: channel.capabilities,
            config: channel.config,
        })?;
        if matches!(
            template_id,
            "openai_official_text"
                | "openai_official_image"
                | "daseinai_text"
                | "daseinai_image"
                | "openai_official_research"
                | "daseinai_research"
        ) {
            self.connection.execute(
                "UPDATE provider_channels SET channel_kind = 'preset', preset_id = ?2 WHERE id = ?1",
                params![created.id, template_id],
            )?;
        }
        self.get(&created.id)
    }

    pub fn copy_as_custom(&self, id: &str) -> Result<ProviderChannel, AppError> {
        let source = self.get(id)?;
        let mut capabilities = source.capabilities.clone();
        capabilities.supports_custom_base_url = true;
        if source.role == ChannelRole::Image && is_dasein_channel(&source) {
            capabilities.supports_reference_images = false;
            capabilities.supports_image_edits = false;
            capabilities.max_reference_images = 0;
            capabilities.supported_reference_mime_types.clear();
            capabilities.verification = "custom_unverified".to_owned();
        }
        let mut config = source.config;
        config.channel_role = Some(source.role);
        if source.role == ChannelRole::Research {
            reset_research_verification(&mut capabilities);
        }
        let created = self.save(ProviderChannelInput {
            id: None,
            role: source.role,
            provider_family: ProviderFamily::OpenaiCompatibleCustom,
            channel_kind: Some(ChannelKind::Custom),
            preset_id: None,
            display_name: format!("{} Copy", source.display_name),
            is_enabled: true,
            base_url: source.base_url,
            text_endpoint_path: source.text_endpoint_path,
            image_generation_path: source.image_generation_path,
            image_edit_path: source.image_edit_path,
            auth_type: source.auth_type,
            default_model: source.default_model,
            capabilities,
            config,
        })?;
        self.get(&created.id)
    }

    pub fn set_default(&self, id: &str) -> Result<ProviderChannel, AppError> {
        let channel = self.get(id)?;
        if !channel.is_enabled {
            return Err(invalid_channel("Disabled channels cannot be selected"));
        }
        let capable = match channel.role {
            ChannelRole::Text => {
                channel.capabilities.supports_structured_text
                    && channel.capabilities.supports_strict_json_schema
            }
            ChannelRole::Image => channel.capabilities.supports_image_generation,
            ChannelRole::Research => {
                channel.capabilities.supports_web_search
                    && channel.capabilities.research_protocol
                        == Some(ResearchProtocol::OpenaiResponsesWebSearch)
                    && !matches!(
                        channel.capabilities.research_capability_status,
                        ResearchCapabilityStatus::Unsupported | ResearchCapabilityStatus::Failed
                    )
            }
        };
        if !capable {
            return Err(AppError::new(
                "CAPABILITY_NOT_SUPPORTED",
                "m3.errors.capabilityNotSupported",
                None,
            ));
        }
        if channel.role == ChannelRole::Research {
            self.connection.execute(
                r#"INSERT INTO app_settings (key, value, created_at, updated_at)
                   VALUES ('default_research_channel_id', ?1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"#,
                [id],
            )?;
            return self.get(id);
        }
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute(
            "UPDATE provider_channels SET is_default = 0 WHERE role = ?1",
            [channel.role.as_str()],
        )?;
        transaction.execute(
            r#"UPDATE provider_channels
               SET is_default = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            [id],
        )?;
        if channel.role == ChannelRole::Text {
            crate::repositories::SettingsRepository::new(&transaction)
                .set("default_ai_channel_id", id)?;
        }
        transaction.commit()?;
        self.get(id)
    }

    pub fn delete(&self, id: &str) -> Result<(), AppError> {
        self.get(id)?;
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute("DELETE FROM app_settings WHERE key IN ('default_ai_channel_id', 'default_research_channel_id') AND value = ?1", [id])?;
        transaction.execute("DELETE FROM provider_channels WHERE id = ?1", [id])?;
        transaction.commit()?;
        Ok(())
    }
}

pub fn channel_templates() -> Vec<ProviderChannelTemplate> {
    vec![
        template(
            "openai_official_text",
            "OpenAI Official · Text",
            "m3.providers.templates.openaiText",
            text_template(
                ProviderFamily::OpenaiOfficial,
                "OpenAI Official · Text",
                "https://api.openai.com",
                "/v1/responses",
                "gpt-5.6-terra",
                "verified",
                false,
            ),
        ),
        template(
            "openai_official_image",
            "OpenAI Official · Image",
            "m3.providers.templates.openaiImage",
            image_template(
                ProviderFamily::OpenaiOfficial,
                "OpenAI Official · Image",
                "https://api.openai.com",
                "/v1/images/generations",
                "gpt-image-2",
                "verified",
                false,
                true,
            ),
        ),
        template(
            "daseinai_text",
            "DaseinAI · Text",
            "m3.providers.templates.daseinText",
            text_template(
                ProviderFamily::OpenaiCompatibleCustom,
                "DaseinAI · Text",
                DASEIN_BASE_URL,
                DASEIN_TEXT_PATH,
                "gpt-5.6-terra",
                "experimental",
                true,
            ),
        ),
        template(
            "daseinai_image",
            "DaseinAI",
            "m3.providers.templates.daseinImage",
            dasein_image_template(),
        ),
        template(
            "openai_official_research",
            "OpenAI Official · Research",
            "m3.providers.templates.openaiResearch",
            research_template(
                ProviderFamily::OpenaiOfficial,
                "OpenAI Official · Research",
                "https://api.openai.com",
                "/v1/responses",
                "gpt-6-astra",
                false,
            ),
        ),
        template(
            "daseinai_research",
            "DaseinAI · Research",
            "m3.providers.templates.daseinResearch",
            research_template(
                ProviderFamily::DaseinAi,
                "DaseinAI · Research",
                DASEIN_BASE_URL,
                "/v1/responses",
                "model-id",
                true,
            ),
        ),
        template(
            "openai_compatible_research",
            "OpenAI-Compatible · Research",
            "m3.providers.templates.compatibleResearch",
            research_template(
                ProviderFamily::OpenaiCompatibleCustom,
                "OpenAI-Compatible · Research",
                "https://relay.example.com",
                "/v1/responses",
                "model-id",
                true,
            ),
        ),
        template(
            "openai_compatible_text",
            "OpenAI-Compatible · Text",
            "m3.providers.templates.compatibleText",
            unsupported_text_template(),
        ),
        template(
            "openai_compatible_image",
            "OpenAI-Compatible · Image",
            "m3.providers.templates.compatibleImage",
            image_template(
                ProviderFamily::OpenaiCompatibleCustom,
                "OpenAI-Compatible · Image",
                "https://api.example.com",
                "/v1/images/generations",
                "gpt-image-2",
                "experimental",
                true,
                false,
            ),
        ),
        template(
            "gemini_official_text",
            "Gemini Official · Text",
            "m3.providers.templates.geminiText",
            gemini_template(),
        ),
    ]
}

fn template(
    id: &str,
    display_name: &str,
    description_key: &str,
    channel: ProviderChannelInputTemplate,
) -> ProviderChannelTemplate {
    ProviderChannelTemplate {
        id: id.to_owned(),
        display_name: display_name.to_owned(),
        description_key: description_key.to_owned(),
        channel,
    }
}

fn text_template(
    family: ProviderFamily,
    display_name: &str,
    base_url: &str,
    endpoint: &str,
    model: &str,
    verification: &str,
    custom_base_url: bool,
) -> ProviderChannelInputTemplate {
    ProviderChannelInputTemplate {
        role: ChannelRole::Text,
        provider_family: family,
        display_name: display_name.to_owned(),
        base_url: base_url.to_owned(),
        text_endpoint_path: Some(endpoint.to_owned()),
        image_generation_path: None,
        image_edit_path: None,
        auth_type: AuthType::Bearer,
        default_model: model.to_owned(),
        capabilities: ChannelCapabilities {
            supports_structured_text: true,
            supports_image_generation: false,
            supports_image_edits: false,
            supports_reference_images: false,
            max_reference_images: 0,
            supported_reference_mime_types: Vec::new(),
            supports_strict_json_schema: true,
            supports_custom_base_url: custom_base_url,
            accepts_b64_json: false,
            accepts_url: false,
            verification: verification.to_owned(),
            supports_web_search: true,
            research_protocol: Some(ResearchProtocol::OpenaiResponsesWebSearch),
            research_capability_status: ResearchCapabilityStatus::Configured,
            last_verified_at: None,
            last_test_status: None,
            last_http_status: None,
            last_error_code: None,
            request_id: None,
        },
        config: ChannelConfig {
            advanced_model: Some("gpt-5.6-sol".to_owned()),
            connection_test_path: Some("/v1/models".to_owned()),
            ..ChannelConfig::default()
        },
    }
}

fn unsupported_text_template() -> ProviderChannelInputTemplate {
    let mut template = text_template(
        ProviderFamily::OpenaiCompatibleCustom,
        "OpenAI-Compatible · Text",
        "https://api.example.com",
        "/v1/responses",
        "model-id",
        "experimental",
        true,
    );
    template.capabilities.supports_structured_text = true;
    template.capabilities.supports_strict_json_schema = true;
    template.capabilities.supports_web_search = false;
    template.capabilities.research_protocol = None;
    template.capabilities.research_capability_status = ResearchCapabilityStatus::Unsupported;
    template.config.api_protocol = Some("responses".to_owned());
    template
}

fn research_template(
    family: ProviderFamily,
    display_name: &str,
    base_url: &str,
    endpoint: &str,
    model: &str,
    custom_base_url: bool,
) -> ProviderChannelInputTemplate {
    ProviderChannelInputTemplate {
        role: ChannelRole::Research,
        provider_family: family,
        display_name: display_name.to_owned(),
        base_url: base_url.to_owned(),
        text_endpoint_path: Some(endpoint.to_owned()),
        image_generation_path: None,
        image_edit_path: None,
        auth_type: AuthType::Bearer,
        default_model: model.to_owned(),
        capabilities: ChannelCapabilities {
            supports_structured_text: false,
            supports_image_generation: false,
            supports_image_edits: false,
            supports_reference_images: false,
            max_reference_images: 0,
            supported_reference_mime_types: Vec::new(),
            supports_strict_json_schema: false,
            supports_custom_base_url: custom_base_url,
            accepts_b64_json: false,
            accepts_url: false,
            verification: "configured_unverified".to_owned(),
            supports_web_search: true,
            research_protocol: Some(ResearchProtocol::OpenaiResponsesWebSearch),
            research_capability_status: ResearchCapabilityStatus::Configured,
            last_verified_at: None,
            last_test_status: None,
            last_http_status: None,
            last_error_code: None,
            request_id: None,
        },
        config: ChannelConfig {
            api_protocol: Some("responses".to_owned()),
            connection_test_path: None,
            ..ChannelConfig::default()
        },
    }
}

fn image_template(
    family: ProviderFamily,
    display_name: &str,
    base_url: &str,
    endpoint: &str,
    model: &str,
    verification: &str,
    custom_base_url: bool,
    send_output_format: bool,
) -> ProviderChannelInputTemplate {
    ProviderChannelInputTemplate {
        role: ChannelRole::Image,
        provider_family: family,
        display_name: display_name.to_owned(),
        base_url: base_url.to_owned(),
        text_endpoint_path: None,
        image_generation_path: Some(endpoint.to_owned()),
        image_edit_path: None,
        auth_type: AuthType::Bearer,
        default_model: model.to_owned(),
        capabilities: ChannelCapabilities {
            supports_structured_text: false,
            supports_image_generation: true,
            supports_image_edits: false,
            supports_reference_images: false,
            max_reference_images: 0,
            supported_reference_mime_types: Vec::new(),
            supports_strict_json_schema: false,
            supports_custom_base_url: custom_base_url,
            accepts_b64_json: true,
            accepts_url: true,
            verification: verification.to_owned(),
            supports_web_search: false,
            research_protocol: None,
            research_capability_status: ResearchCapabilityStatus::Unsupported,
            last_verified_at: None,
            last_test_status: None,
            last_http_status: None,
            last_error_code: None,
            request_id: None,
        },
        config: ChannelConfig {
            image_tool_model: None,
            hosted_host_model: None,
            hosted_image_path: None,
            connection_test_path: Some("/v1/models".to_owned()),
            response_mode: Some("auto".to_owned()),
            output_format: Some("png".to_owned()),
            size_enforcement: Some("off".to_owned()),
            send_output_format,
            advanced_model: None,
            ..ChannelConfig::default()
        },
    }
}

fn dasein_image_template() -> ProviderChannelInputTemplate {
    let mut template = image_template(
        ProviderFamily::OpenaiCompatibleCustom,
        "DaseinAI",
        DASEIN_BASE_URL,
        DASEIN_IMAGE_PATH,
        DASEIN_IMAGE_MODEL,
        "verified_contract",
        true,
        false,
    );
    template.capabilities.accepts_url = false;
    template.capabilities.supports_image_edits = true;
    template.capabilities.supports_reference_images = true;
    template.capabilities.max_reference_images = 5;
    template.capabilities.supported_reference_mime_types = vec![
        "image/png".to_owned(),
        "image/jpeg".to_owned(),
        "image/webp".to_owned(),
    ];
    template.config.image_tool_model = Some(DASEIN_IMAGE_TOOL_MODEL.to_owned());
    template.config.hosted_host_model = Some(DASEIN_HOSTED_MODEL.to_owned());
    template.config.hosted_image_path = Some(DASEIN_HOSTED_IMAGE_PATH.to_owned());
    template.config.response_mode = Some(DASEIN_IMAGE_RESPONSE_MODE.to_owned());
    template
}

fn gemini_template() -> ProviderChannelInputTemplate {
    ProviderChannelInputTemplate {
        role: ChannelRole::Text,
        provider_family: ProviderFamily::GeminiOfficial,
        display_name: "Gemini Official · Text".to_owned(),
        base_url: "https://generativelanguage.googleapis.com".to_owned(),
        text_endpoint_path: Some("/v1beta/models/{model}:generateContent".to_owned()),
        image_generation_path: None,
        image_edit_path: None,
        auth_type: AuthType::ApiKeyHeader,
        default_model: "gemini-model-id".to_owned(),
        capabilities: ChannelCapabilities {
            supports_structured_text: false,
            supports_image_generation: false,
            supports_image_edits: false,
            supports_reference_images: false,
            max_reference_images: 0,
            supported_reference_mime_types: Vec::new(),
            supports_strict_json_schema: false,
            supports_custom_base_url: false,
            accepts_b64_json: false,
            accepts_url: false,
            verification: "template_only".to_owned(),
            supports_web_search: false,
            research_protocol: None,
            research_capability_status: ResearchCapabilityStatus::Unsupported,
            last_verified_at: None,
            last_test_status: None,
            last_http_status: None,
            last_error_code: None,
            request_id: None,
        },
        config: ChannelConfig::default(),
    }
}

fn map_channel(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProviderChannel> {
    let preset_id: Option<String> = row.get(17)?;
    let auth_type = parse_auth_type(&row.get::<_, String>(10)?)?;
    let capabilities_json: String = row.get(12)?;
    let config_json: String = row.get(13)?;
    let capabilities: ChannelCapabilities =
        serde_json::from_str(&capabilities_json).map_err(sql_json_error)?;
    let config: ChannelConfig = serde_json::from_str(&config_json).map_err(sql_json_error)?;
    let role = config.channel_role.map(Ok).unwrap_or_else(|| {
        parse_role_with_capability(
            &row.get::<_, String>(1)?,
            &capabilities,
            preset_id.as_deref(),
        )
    })?;
    let family = parse_family_with_preset(&row.get::<_, String>(2)?, preset_id.as_deref())?;
    Ok(ProviderChannel {
        id: row.get(0)?,
        role,
        provider_family: family,
        channel_kind: parse_channel_kind(&row.get::<_, String>(16)?)?,
        preset_id,
        display_name: row.get(3)?,
        is_default: row.get::<_, i64>(4)? == 1,
        is_enabled: row.get::<_, i64>(5)? == 1,
        base_url: row.get(6)?,
        text_endpoint_path: row.get(7)?,
        image_generation_path: row.get(8)?,
        image_edit_path: row.get(9)?,
        auth_type,
        default_model: row.get(11)?,
        capabilities,
        config,
        created_at: row.get(14)?,
        updated_at: row.get(15)?,
        runtime_status: Vec::new(),
    })
}

fn validate_runtime_route(route: &str) -> Result<(), AppError> {
    if matches!(route, "direct" | "hosted") {
        Ok(())
    } else {
        Err(invalid_channel("Unknown image route"))
    }
}

fn parse_role_with_capability(
    value: &str,
    capabilities: &ChannelCapabilities,
    preset_id: Option<&str>,
) -> rusqlite::Result<ChannelRole> {
    match value {
        "text"
            if preset_id.is_some_and(|id| id.ends_with("_research"))
                || (capabilities.supports_web_search
                    && capabilities.research_protocol.is_some()
                    && !capabilities.supports_structured_text) =>
        {
            Ok(ChannelRole::Research)
        }
        "text" => Ok(ChannelRole::Text),
        "image" => Ok(ChannelRole::Image),
        _ => Err(sql_value_error("invalid channel role")),
    }
}

fn parse_family_with_preset(
    value: &str,
    preset_id: Option<&str>,
) -> rusqlite::Result<ProviderFamily> {
    match value {
        "openai_official" => Ok(ProviderFamily::OpenaiOfficial),
        "gemini_official" => Ok(ProviderFamily::GeminiOfficial),
        "openai_compatible_custom" if preset_id.is_some_and(|id| id == "daseinai_research") => {
            Ok(ProviderFamily::DaseinAi)
        }
        "openai_compatible_custom" => Ok(ProviderFamily::OpenaiCompatibleCustom),
        _ => Err(sql_value_error("invalid provider family")),
    }
}

fn parse_auth_type(value: &str) -> rusqlite::Result<AuthType> {
    match value {
        "bearer" => Ok(AuthType::Bearer),
        "api_key_header" => Ok(AuthType::ApiKeyHeader),
        _ => Err(sql_value_error("invalid auth type")),
    }
}

fn parse_channel_kind(value: &str) -> rusqlite::Result<ChannelKind> {
    match value {
        "preset" => Ok(ChannelKind::Preset),
        "custom" => Ok(ChannelKind::Custom),
        _ => Err(sql_value_error("invalid channel kind")),
    }
}

fn validate_base_url(value: &str) -> Result<(), AppError> {
    let url = Url::parse(value.trim()).map_err(|_| invalid_channel("Base URL is invalid"))?;
    if url.username() != ""
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(invalid_channel(
            "Base URL cannot contain credentials, query, or fragment",
        ));
    }
    if url.host_str().is_none() {
        return Err(invalid_channel("Host is required"));
    }
    let local_http = url.scheme() == "http"
        && url.host_str().is_some_and(|host| {
            host.eq_ignore_ascii_case("localhost")
                || host
                    .parse::<IpAddr>()
                    .is_ok_and(|address| address.is_loopback())
        });
    if url.scheme() != "https" && !local_http {
        return Err(invalid_channel("Base URL must use HTTPS"));
    }
    Ok(())
}

fn validate_endpoint(value: Option<&str>, field: &str) -> Result<(), AppError> {
    if let Some(value) = value {
        if !value.starts_with('/')
            || value.len() > 240
            || value.contains("//")
            || value.contains(['?', '#', '\\'])
            || value.split('/').any(|part| part == ".." || part == ".")
        {
            return Err(invalid_channel(format!(
                "{field} must be an absolute endpoint path"
            )));
        }
    }
    Ok(())
}

pub fn endpoint_url(base_url: &str, path: &str) -> Result<String, AppError> {
    validate_base_url(base_url)?;
    validate_endpoint(Some(path), "endpointPath")?;
    let mut base = Url::parse(base_url.trim())
        .map_err(|_| invalid_channel("Provider endpoint URL is invalid"))?;
    let base_path = base.path().trim_matches('/');
    let endpoint_path = path.trim_matches('/');
    let endpoint_path = if base_path.ends_with("/v1") && endpoint_path.starts_with("v1/") {
        endpoint_path.trim_start_matches("v1/")
    } else {
        endpoint_path
    };
    let joined = if base_path.is_empty() {
        endpoint_path.to_owned()
    } else if endpoint_path == base_path || endpoint_path.starts_with(&format!("{base_path}/")) {
        endpoint_path.to_owned()
    } else {
        format!("{base_path}/{endpoint_path}")
    };
    base.set_path(&format!("/{joined}"));
    Ok(base.to_string().trim_end_matches('/').to_owned())
}

pub fn is_dasein_channel(channel: &ProviderChannel) -> bool {
    if channel.provider_family == ProviderFamily::DaseinAi {
        return true;
    }
    Url::parse(channel.base_url.trim())
        .ok()
        .and_then(|url| url.host_str().map(str::to_owned))
        .is_some_and(|host| host.eq_ignore_ascii_case("api.daseinai.xyz"))
        || channel
            .display_name
            .trim()
            .to_ascii_lowercase()
            .starts_with("daseinai")
}

fn validate_text(value: &str, field: &str, minimum: usize, maximum: usize) -> Result<(), AppError> {
    let length = value.trim().chars().count();
    if length < minimum || length > maximum {
        return Err(invalid_channel(format!(
            "{field} must contain {minimum}-{maximum} characters"
        )));
    }
    Ok(())
}

fn invalid_channel(detail: impl Into<String>) -> AppError {
    AppError::new(
        "INVALID_PROVIDER_CHANNEL",
        "m3.errors.invalidProviderChannel",
        Some(detail.into()),
    )
}

fn channel_not_found() -> AppError {
    AppError::new(
        "PROVIDER_NOT_CONFIGURED",
        "m3.errors.providerNotConfigured",
        None,
    )
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "INVALID_PROVIDER_CHANNEL",
        "m3.errors.invalidProviderChannel",
        Some(error.to_string()),
    )
}

fn sql_json_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(error))
}

fn sql_value_error(message: &str) -> rusqlite::Error {
    sql_json_error(serde_json::Error::io(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        message,
    )))
}

fn deserialize_boolish<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    match value {
        serde_json::Value::Bool(value) => Ok(value),
        serde_json::Value::Number(value) if value.as_i64() == Some(0) => Ok(false),
        serde_json::Value::Number(value) if value.as_i64() == Some(1) => Ok(true),
        _ => Err(serde::de::Error::custom("expected a boolean or 0/1")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::run_migrations;

    fn database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
    }

    #[test]
    fn channel_crud_and_default_switch_are_persistent() {
        let connection = database();
        let repository = ChannelRepository::new(&connection);
        let dasein = repository.create_from_template("daseinai_text").unwrap();
        assert_eq!(dasein.display_name, "DaseinAI · Text");
        assert!(dasein.capabilities.supports_structured_text);
        let selected = repository.set_default(&dasein.id).unwrap();
        assert!(selected.is_default);
        assert_eq!(
            repository.default_for_role(ChannelRole::Text).unwrap().id,
            dasein.id
        );
        let openai = repository
            .create_from_template("openai_official_text")
            .unwrap();
        repository.set_default(&openai.id).unwrap();
        repository.delete(&dasein.id).unwrap();
        assert!(repository.get(&dasein.id).is_err());
    }

    #[test]
    fn dasein_image_preset_declares_direct_and_hosted_responses_contracts() {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == "daseinai_image")
            .unwrap();
        assert_eq!(template.channel.display_name, "DaseinAI");
        assert_eq!(template.channel.base_url, DASEIN_BASE_URL);
        assert_eq!(
            template.channel.image_generation_path.as_deref(),
            Some(DASEIN_IMAGE_PATH)
        );
        assert_eq!(
            endpoint_url(
                &template.channel.base_url,
                template.channel.image_generation_path.as_deref().unwrap()
            )
            .unwrap(),
            "https://api.daseinai.xyz/images/generations"
        );
        assert_eq!(template.channel.default_model, DASEIN_IMAGE_MODEL);
        assert_eq!(
            template.channel.config.image_tool_model.as_deref(),
            Some(DASEIN_IMAGE_TOOL_MODEL)
        );
        assert_eq!(
            template.channel.config.hosted_host_model.as_deref(),
            Some(DASEIN_HOSTED_MODEL)
        );
        assert_eq!(
            template.channel.config.hosted_image_path.as_deref(),
            Some(DASEIN_HOSTED_IMAGE_PATH)
        );
        assert_eq!(
            template.channel.config.response_mode.as_deref(),
            Some(DASEIN_IMAGE_RESPONSE_MODE)
        );
        assert!(template.channel.capabilities.accepts_b64_json);
        assert!(!template.channel.capabilities.accepts_url);
    }

    #[test]
    fn dasein_text_endpoint_joins_without_moving_v1_into_the_base_url() {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == "daseinai_text")
            .unwrap();
        assert_eq!(template.channel.base_url, DASEIN_BASE_URL);
        assert_eq!(
            template.channel.text_endpoint_path.as_deref(),
            Some(DASEIN_TEXT_PATH)
        );
        assert_eq!(
            endpoint_url(
                &template.channel.base_url,
                template.channel.text_endpoint_path.as_deref().unwrap()
            )
            .unwrap(),
            "https://api.daseinai.xyz/v1/responses"
        );
    }

    #[test]
    fn endpoint_url_resolves_base_paths_without_duplicate_segments() {
        assert_eq!(
            endpoint_url("https://example.com", "/v1/responses").unwrap(),
            "https://example.com/v1/responses"
        );
        assert_eq!(
            endpoint_url("https://example.com/v1", "/v1/responses").unwrap(),
            "https://example.com/v1/responses"
        );
        assert_eq!(
            endpoint_url("https://api.example.com/openai", "/custom/path").unwrap(),
            "https://api.example.com/openai/custom/path"
        );
    }

    #[test]
    fn editable_custom_text_can_become_m2_default_when_capable() {
        let connection = database();
        let repository = ChannelRepository::new(&connection);
        let custom = repository
            .create_from_template("openai_compatible_text")
            .unwrap();
        let selected = repository.set_default(&custom.id).unwrap();
        assert_eq!(selected.id, custom.id);
        assert!(selected.is_default);
    }

    #[test]
    fn runtime_status_persists_real_request_outcomes_by_route() {
        let connection = database();
        let repository = ChannelRepository::new(&connection);
        let channel = repository.create_from_template("daseinai_image").unwrap();
        repository
            .record_runtime_failure(
                &channel.id,
                "direct",
                Some(502),
                "UPSTREAM_UNAVAILABLE",
                Some("req-failed-1"),
            )
            .unwrap();
        repository
            .record_runtime_failure(
                &channel.id,
                "direct",
                Some(503),
                "UPSTREAM_UNAVAILABLE",
                Some("req-failed-2"),
            )
            .unwrap();
        let failed = repository.get(&channel.id).unwrap();
        let direct = failed
            .runtime_status
            .iter()
            .find(|status| status.route == "direct")
            .unwrap();
        assert_eq!(direct.consecutive_failures, 2);
        assert_eq!(direct.last_http_status, Some(503));
        assert_eq!(direct.last_request_id.as_deref(), Some("req-failed-2"));

        repository
            .record_runtime_success(&channel.id, "direct", Some(200), Some("req-success"))
            .unwrap();
        let recovered = repository.get(&channel.id).unwrap();
        let direct = recovered
            .runtime_status
            .iter()
            .find(|status| status.route == "direct")
            .unwrap();
        assert_eq!(direct.consecutive_failures, 0);
        assert_eq!(direct.last_http_status, Some(200));
        assert_eq!(direct.last_request_id.as_deref(), Some("req-success"));
        assert!(direct.last_success_at.is_some());
        assert!(direct.last_failure_at.is_some());
    }

    #[test]
    fn image_verification_keeps_failure_metadata_without_marking_hosted_verified() {
        let connection = database();
        let repository = ChannelRepository::new(&connection);
        let channel = repository.create_from_template("daseinai_image").unwrap();
        let failed = repository
            .record_image_verification(
                &channel.id,
                false,
                "direct",
                Some(502),
                Some("UPSTREAM_ACCESS_FORBIDDEN"),
                Some("req-image-1"),
            )
            .unwrap();
        assert_eq!(
            failed.capabilities.last_test_status.as_deref(),
            Some("failed")
        );
        assert_eq!(failed.capabilities.last_http_status, Some(502));
        assert_eq!(
            failed.capabilities.last_error_code.as_deref(),
            Some("UPSTREAM_ACCESS_FORBIDDEN")
        );
        assert_eq!(
            failed.capabilities.request_id.as_deref(),
            Some("req-image-1")
        );
        assert!(failed.capabilities.last_verified_at.is_some());
        assert!(failed
            .runtime_status
            .iter()
            .all(|status| status.route != "hosted"));
    }
}

fn reset_research_verification(capabilities: &mut ChannelCapabilities) {
    capabilities.research_capability_status = if capabilities.supports_web_search {
        ResearchCapabilityStatus::Configured
    } else {
        ResearchCapabilityStatus::Unsupported
    };
    capabilities.last_verified_at = None;
    capabilities.last_test_status = None;
    capabilities.last_http_status = None;
    capabilities.last_error_code = None;
    capabilities.request_id = None;
}

#[cfg(test)]
#[path = "research_channel_tests.rs"]
mod research_tests;
