//! Safe publishing adapter contracts.
//!
//! These adapters deliberately do not perform network publication. They describe
//! what a future approved platform integration must prove before it can submit.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PublishPlatform {
    Xianyu,
    Xiaohongshu,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PublishExecutionMode {
    ManualAssisted,
    ApprovedApi,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapability {
    pub platform: PublishPlatform,
    pub connected: bool,
    pub authorized: bool,
    pub automatic_publish: bool,
    pub execution_mode: PublishExecutionMode,
    pub reason: String,
}

pub trait PublisherAdapter {
    fn platform(&self) -> PublishPlatform;
    fn capability(&self) -> PlatformCapability;
    fn submit(&self) -> Result<(), String>;
}

/// Current Xianyu adapter: browser assisted form filling, with user submission.
pub struct XianyuPublisher;

impl PublisherAdapter for XianyuPublisher {
    fn platform(&self) -> PublishPlatform {
        PublishPlatform::Xianyu
    }
    fn capability(&self) -> PlatformCapability {
        PlatformCapability {
            platform: PublishPlatform::Xianyu,
            connected: false,
            authorized: false,
            automatic_publish: false,
            execution_mode: PublishExecutionMode::ManualAssisted,
            reason: "需要用户连接浏览器并确认最终发布；当前没有获批的自动发布 API".to_owned(),
        }
    }
    fn submit(&self) -> Result<(), String> {
        Err("Xianyu publication remains manual-confirmation only".to_owned())
    }
}

/// Current Xiaohongshu adapter: local content preparation/export only.
pub struct XiaohongshuPublisher;

impl PublisherAdapter for XiaohongshuPublisher {
    fn platform(&self) -> PublishPlatform {
        PublishPlatform::Xiaohongshu
    }
    fn capability(&self) -> PlatformCapability {
        PlatformCapability {
            platform: PublishPlatform::Xiaohongshu,
            connected: false,
            authorized: false,
            automatic_publish: false,
            execution_mode: PublishExecutionMode::ManualAssisted,
            reason: "当前未取得可验证的官方发布权限，仅支持审核、导出和人工发布".to_owned(),
        }
    }
    fn submit(&self) -> Result<(), String> {
        Err("Xiaohongshu automatic publication is not configured".to_owned())
    }
}

pub fn capabilities() -> Vec<PlatformCapability> {
    vec![
        XianyuPublisher.capability(),
        XiaohongshuPublisher.capability(),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platforms_fail_closed_without_approved_automatic_access() {
        for capability in capabilities() {
            assert!(!capability.connected);
            assert!(!capability.authorized);
            assert!(!capability.automatic_publish);
            assert_eq!(
                capability.execution_mode,
                PublishExecutionMode::ManualAssisted
            );
        }
    }

    #[test]
    fn adapters_never_claim_submission_success() {
        assert!(XianyuPublisher.submit().is_err());
        assert!(XiaohongshuPublisher.submit().is_err());
    }
}
