use serde::{Deserialize, Serialize};

pub const XIANYU_ADAPTER_VERSION: &str = "xianyu-web.v1";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LoginState {
    Unknown,
    LoggedOut,
    LoginRequired,
    LoggedIn,
    SecurityVerificationRequired,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PageState {
    Unknown,
    Home,
    Login,
    PublishForm,
    PublishSuccess,
    SecurityVerification,
    Unsupported,
    NetworkError,
    BrowserClosed,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDetection {
    pub detected: bool,
    pub selector_type: Option<String>,
    pub accessible_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XianyuPublishPageFingerprint {
    pub path_matches: bool,
    pub image_signal: bool,
    pub description_signal: bool,
    pub price_signal: bool,
    pub final_submit_signal: bool,
    pub matched: bool,
}

impl FieldDetection {
    #[cfg(test)]
    pub fn missing() -> Self {
        Self {
            detected: false,
            selector_type: None,
            accessible_name: None,
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageInspection {
    pub adapter_version: String,
    pub page_state: PageState,
    pub login_state: LoginState,
    pub url: String,
    pub title: String,
    pub title_field: FieldDetection,
    pub description_field: FieldDetection,
    pub price_field: FieldDetection,
    pub image_upload: FieldDetection,
    pub final_submit: FieldDetection,
    pub fingerprint: XianyuPublishPageFingerprint,
    pub structure_changed: bool,
    pub security_challenge: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PublishResultState {
    Success,
    Failure,
    Ambiguous,
    SecurityVerificationRequired,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishResultEvidence {
    pub state: PublishResultState,
    pub page_url: String,
    pub published_url: Option<String>,
    pub signal: Option<String>,
    pub security_challenge: bool,
    pub trusted_item_page: bool,
    pub detail_loaded: bool,
    pub snapshot_matches: bool,
    pub title_matches: bool,
    pub description_matches: bool,
    pub price_matches: bool,
    pub seller_controls: bool,
    pub publish_source: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub available: bool,
    pub state: String,
    pub engine: String,
    pub executable_path: Option<String>,
    pub profile_path: String,
    pub binaries_path: String,
    pub downloads_path: String,
    pub diagnostics_path: String,
    pub temp_path: String,
    pub publish_mode: String,
    pub adapter_version: String,
    pub connected: bool,
    pub process_running: bool,
    pub process_id: Option<u32>,
    pub launch_timestamp: Option<String>,
    pub cdp_host: String,
    pub cdp_port: Option<u16>,
    pub cdp_reachable: bool,
    pub page_count: usize,
    pub current_url: Option<String>,
    pub adapter_detectable: bool,
    pub can_reconnect: bool,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserDetectionResult {
    pub browser: BrowserStatus,
    pub inspection: PageInspection,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticResult {
    pub directory: String,
    pub screenshot_path: String,
    pub snapshot_path: String,
    pub browser: BrowserStatus,
    pub inspection: PageInspection,
}
