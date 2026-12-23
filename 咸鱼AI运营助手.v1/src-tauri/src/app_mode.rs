//! Immutable build policy. Runtime variables and IPC payloads cannot upgrade privileges.
use crate::error::AppError;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Development,
    Compatibility,
    Acceptance,
    ReleaseCandidate,
    Production,
}
impl Mode {
    pub fn parse(value: Option<&str>, debug: bool) -> Self {
        match value {
            Some("development") if debug => Self::Development,
            Some("compatibility") => Self::Compatibility,
            Some("acceptance") => Self::Acceptance,
            Some("production") => Self::Production,
            _ => Self::ReleaseCandidate,
        }
    }
    pub fn personal(self) -> bool {
        matches!(self, Self::Development | Self::Compatibility)
    }
    pub fn tests(self) -> bool {
        matches!(
            self,
            Self::Development | Self::Compatibility | Self::Acceptance
        )
    }
    pub fn label(self) -> &'static str {
        match self {
            Self::Development => "开发模式",
            Self::Compatibility => "个人兼容模式",
            Self::Acceptance => "本地验收 · 测试模式",
            Self::ReleaseCandidate => "发行候选",
            Self::Production => "生产模式",
        }
    }
    pub fn command_allowed(self, command: &str) -> bool {
        if self.personal() {
            return true;
        }
        // Explicit local/managed workbench surface. Newly registered IPCs fail closed.
        matches!(
            command,
            "billing_status"
                | "billing_connect_cloud"
                | "billing_admin_test_login"
                | "billing_restore_cloud"
                | "billing_phone"
                | "billing_snapshot"
                | "billing_account_request"
                | "platform_request"
                | "prefill_publish_platform"
                | "workspace_list_drafts"
                | "workspace_list_all"
                | "local_library"
                | "save_library_zip"
                | "workspace_save_entry"
                | "workspace_list_assets"
                | "workspace_read_asset"
                | "workspace_upload_asset"
                | "workspace_delete_asset"
                | "workspace_upload_draft"
                | "workspace_import_draft"
                | "workspace_list_templates"
                | "workspace_upload_template"
                | "workspace_import_template"
                | "platform_open_source"
                | "billing_wallet_request"
                | "billing_open_nowpay"
                | "billing_admin_request"
                | "billing_disconnect"
                | "mvp_status"
                | "mvp_generate"
                | "mvp_list_drafts"
                | "mvp_save_draft"
                | "mvp_delete_draft"
                | "mvp_data_directory"
                | "open_local_folder"
                | "bootstrap_status"
                | "get_settings"
                | "set_language"
                | "set_launch_minimized"
                | "list_templates"
                | "save_template"
                | "delete_template"
                | "template_to_draft"
                | "list_images"
                | "import_image"
                | "image_preview"
                | "reference_file_preview"
                | "pick_chat_attachments"
                | "upload_chat_attachment"
                | "link_image"
                | "delete_image"
                | "image_download_name"
                | "download_image"
                | "download_images"
                | "import_workflow_images"
                | "save_image_to_library"
                | "set_image_purpose"
                | "rename_workflow_image"
                | "copy_workflow_image"
                | "export_draft_package"
                | "draft_publication_records"
                | "open_publish_platform"
                | "image_chat_list"
                | "image_chat_create"
                | "image_chat_rename"
                | "image_chat_delete"
                | "image_chat_cancel"
                | "image_chat_send"
                | "mvp_image_capability"
                | "image_chat_vision_capability"
                | "mvp_generate_image"
                | "mvp_search_discovery"
                | "mvp_save_discovery_selection"
                | "mvp_list_discovery_selections"
                | "mvp_read_discovery_body"
                | "mvp_delete_discovery_selection"
                | "mvp_open_discovery_url"
                | "publishing_capabilities"
                | "list_social_publish_posts"
                | "get_social_publish_post"
                | "create_social_post"
                | "set_social_publish_asset"
                | "export_social_publish_package"
                | "get_social_export_directory"
                | "record_social_publication"
                | "transition_social_publish"
        ) || (self.tests()
            && matches!(
                command,
                "billing_connect_test"
                    | "billing_snapshot"
                    | "billing_wallet_request"
                    | "billing_admin_request"
                    | "billing_export_mock_image"
            ))
    }
}
pub fn current() -> Mode {
    Mode::parse(
        option_env!("XIANYU_APP_MODE").or(if cfg!(debug_assertions) {
            Some("development")
        } else {
            None
        }),
        cfg!(debug_assertions),
    )
}
pub fn require_personal() -> Result<(), AppError> {
    if current().personal() {
        Ok(())
    } else {
        Err(disabled())
    }
}
pub fn disabled() -> AppError {
    AppError::new(
        "SERVICE_NOT_CONFIGURED",
        "errors.unknown",
        Some("账户 AI 服务尚未开放，请稍后再试。此版本不使用个人 API 配置。".into()),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_is_closed_for_missing_unknown_or_development_mode() {
        for v in [None, Some("bad"), Some("development")] {
            let m = Mode::parse(v, false);
            assert!(!m.personal());
            assert!(!m.tests());
        }
    }
    #[test]
    fn consumer_cannot_invoke_keys_tests_admin_or_new_commands() {
        for m in [Mode::ReleaseCandidate, Mode::Production] {
            for c in [
                "billing_connect_test",
                "mvp_save_config",
                "save_openai_key",
                "save_provider_credential",
                "test_provider_channel",
                "generate_product_content",
                "new_unreviewed_command",
            ] {
                assert!(!m.command_allowed(c), "{c}");
            }
            for c in [
                "billing_status",
                "billing_account_request",
                "mvp_save_draft",
                "download_image",
                "image_chat_list",
            ] {
                assert!(m.command_allowed(c), "{c}");
            }
        }
    }
    #[test]
    fn acceptance_supports_server_authorized_testing_but_no_personal_keys() {
        assert!(Mode::Acceptance.tests());
        assert!(!Mode::Acceptance.personal());
        assert!(Mode::Acceptance.command_allowed("billing_admin_request"));
        assert!(Mode::Acceptance.command_allowed("billing_account_request"));
        assert!(!Mode::Acceptance.command_allowed("mvp_save_config"));
        assert!(Mode::Compatibility.personal());
    }
}
