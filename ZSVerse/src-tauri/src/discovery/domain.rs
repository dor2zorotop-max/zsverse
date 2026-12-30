use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscoveryProviderKind {
    XiaohongshuQianfan,
    XiaohongshuPublicSearch,
    XianyuPublicSearch,
    GenericDiscoverySource,
    ManualImport,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DiscoveryCapabilityState {
    Unsupported,
    Configured,
    Verified,
    ManualBlocked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryProviderConfig {
    pub id: String,
    pub kind: DiscoveryProviderKind,
    pub display_name: String,
    pub state: DiscoveryCapabilityState,
    pub requires_login: bool,
    pub supports_public_sources: bool,
}

impl DiscoveryProviderConfig {
    pub fn manual_blocked(
        id: impl Into<String>,
        kind: DiscoveryProviderKind,
        display_name: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            kind,
            display_name: display_name.into(),
            state: DiscoveryCapabilityState::ManualBlocked,
            requires_login: true,
            supports_public_sources: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoverySourceTrace {
    pub provider_id: String,
    pub provider_kind: DiscoveryProviderKind,
    pub source_url: Option<String>,
    pub retrieved_at: String,
    pub is_verified: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveryItem {
    pub id: String,
    pub title: String,
    pub summary: Option<String>,
    pub published_at: Option<String>,
    pub relevance: Option<u8>,
    pub trace: DiscoverySourceTrace,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_kind_uses_stable_frontend_names() {
        let value = serde_json::to_string(&DiscoveryProviderKind::XiaohongshuQianfan).unwrap();
        assert_eq!(value, "\"xiaohongshu_qianfan\"");
        let state = serde_json::to_string(&DiscoveryCapabilityState::ManualBlocked).unwrap();
        assert_eq!(state, "\"manual_blocked\"");
    }

    #[test]
    fn manual_blocked_provider_cannot_claim_public_support() {
        let config = DiscoveryProviderConfig::manual_blocked(
            "xhs-qianfan",
            DiscoveryProviderKind::XiaohongshuQianfan,
            "小红书千帆",
        );
        assert_eq!(config.state, DiscoveryCapabilityState::ManualBlocked);
        assert!(!config.supports_public_sources);
        assert!(config.requires_login);
    }
}
