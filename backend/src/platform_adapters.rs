//! Platform adapters: explicit manual-only capabilities. Never scrape or claim remote success.
use crate::error::BackendError;
use serde_json::{json, Value};

pub trait PlatformResearchProvider {
    fn platform(&self) -> &'static str;
    fn search_posts(&self) -> Value {
        json!({"status":"MANUAL_ONLY","platform":self.platform()})
    }
    fn get_post_details(&self) -> Value {
        self.search_posts()
    }
    fn get_engagement_metrics(&self) -> Value {
        self.search_posts()
    }
    fn list_comments(&self) -> Value {
        json!({"status":"AUTHORIZATION_REQUIRED"})
    }
    fn get_source_link(&self) -> &'static str;
}
pub struct XiaohongshuResearchProvider;
pub struct XianyuResearchProvider;
impl PlatformResearchProvider for XiaohongshuResearchProvider {
    fn platform(&self) -> &'static str {
        "xiaohongshu"
    }
    fn get_source_link(&self) -> &'static str {
        "https://www.xiaohongshu.com/explore"
    }
}
impl PlatformResearchProvider for XianyuResearchProvider {
    fn platform(&self) -> &'static str {
        "xianyu"
    }
    fn get_source_link(&self) -> &'static str {
        "https://www.goofish.com/"
    }
}
pub trait PlatformPublisher {
    fn prepare_content(&self, value: &Value) -> Result<Value, BackendError> {
        self.validate_content(value)?;
        Ok(value.clone())
    }
    fn validate_content(&self, value: &Value) -> Result<(), BackendError> {
        if value["title"].as_str().is_none_or(|s| s.trim().is_empty())
            || value["body"].as_str().is_none_or(|s| s.trim().is_empty())
        {
            return Err(BackendError::Invalid("title and body required".into()));
        }
        Ok(())
    }
    fn upload_media(&self) -> Value {
        json!({"status":"MANUAL_ONLY"})
    }
    fn submit_post(&self) -> Result<(), BackendError> {
        Err(BackendError::Forbidden)
    }
    fn query_publish_status(&self) -> Value {
        json!({"status":"NOT_AVAILABLE","verified":false})
    }
    fn cancel_publish(&self) -> Value {
        json!({"status":"MANUAL_ONLY","remoteCancellation":false})
    }
}
pub struct XiaohongshuPublisher;
pub struct XianyuPublisher;
impl PlatformPublisher for XiaohongshuPublisher {}
impl PlatformPublisher for XianyuPublisher {}
pub fn capabilities() -> Value {
    json!({"platforms":["xiaohongshu","xianyu"],"search":"MANUAL_ONLY","comments":"AUTHORIZATION_REQUIRED","officialPublish":"REQUIRES_APPROVAL","approvedAutomation":"NOT_AVAILABLE","manualPublish":"AVAILABLE","platformApiCost":"UNKNOWN"})
}
