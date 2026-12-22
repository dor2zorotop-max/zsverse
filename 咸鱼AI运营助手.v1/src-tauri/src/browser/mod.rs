mod adapter;
pub(crate) mod cdp;
mod domain;
pub(crate) mod metrics_adapter;
pub(crate) mod process;
mod service;

pub(crate) use cdp::sanitize_published_url;

pub use domain::{
    BrowserDetectionResult, BrowserStatus, DiagnosticResult, LoginState, PageInspection, PageState,
    PublishResultEvidence, PublishResultState,
};
pub use metrics_adapter::XIANYU_METRICS_ADAPTER_VERSION;
pub use service::{BrowserAutomationService, LocalEdgeBrowserService, MetricsCollectionService};
