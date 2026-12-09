use super::domain::{DiscoveryCapabilityState, DiscoveryProviderConfig, DiscoveryProviderKind};

/// Registry of discovery routes. Network adapters are intentionally kept out of
/// this layer so a configured source cannot be mistaken for a live verification.
pub fn built_in_providers() -> Vec<DiscoveryProviderConfig> {
    vec![
        // The authenticated Qianfan account exposes a browser-only, read-only
        // surface.  Keep login required because the capability is tied to the
        // dedicated Edge profile, while advertising only the fields we have
        // actually observed.  Community post search remains an explicit
        // fallback in the workspace because no stable contract was verified.
        DiscoveryProviderConfig {
            id: "xiaohongshu-qianfan".into(),
            kind: DiscoveryProviderKind::XiaohongshuQianfan,
            display_name: "小红书千帆".into(),
            state: DiscoveryCapabilityState::Verified,
            requires_login: true,
            supports_public_sources: false,
        },
        DiscoveryProviderConfig {
            id: "xiaohongshu-public".into(),
            kind: DiscoveryProviderKind::XiaohongshuPublicSearch,
            display_name: "小红书公开检索".into(),
            state: DiscoveryCapabilityState::Verified,
            requires_login: false,
            supports_public_sources: true,
        },
        DiscoveryProviderConfig {
            id: "xianyu-public".into(),
            kind: DiscoveryProviderKind::XianyuPublicSearch,
            display_name: "闲鱼公开检索".into(),
            state: DiscoveryCapabilityState::Verified,
            requires_login: false,
            supports_public_sources: true,
        },
        DiscoveryProviderConfig {
            id: "generic-discovery".into(),
            kind: DiscoveryProviderKind::GenericDiscoverySource,
            display_name: "通用发现源".into(),
            state: DiscoveryCapabilityState::Configured,
            requires_login: false,
            supports_public_sources: true,
        },
        DiscoveryProviderConfig {
            id: "manual-import".into(),
            kind: DiscoveryProviderKind::ManualImport,
            display_name: "手工导入".into(),
            state: DiscoveryCapabilityState::Verified,
            requires_login: false,
            supports_public_sources: false,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn built_ins_mark_authenticated_qianfan_as_readonly_verified() {
        let providers = built_in_providers();
        let qianfan = providers
            .iter()
            .find(|provider| provider.kind == DiscoveryProviderKind::XiaohongshuQianfan)
            .unwrap();
        assert_eq!(qianfan.state, DiscoveryCapabilityState::Verified);
        assert!(qianfan.requires_login);
        assert!(!qianfan.supports_public_sources);
        assert!(providers
            .iter()
            .any(|provider| provider.kind == DiscoveryProviderKind::ManualImport));
    }
}
