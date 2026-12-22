use serde::Serialize;
use std::fmt::{Display, Formatter};

/// Only populated by the image transport after credential/prompt redaction.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderErrorInfo {
    pub message: String,
    pub code: Option<String>,
    pub error_type: Option<String>,
    pub param: Option<String>,
    pub details_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppError {
    pub code: String,
    pub message_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub http_status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    #[serde(skip)]
    pub diagnostic: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_error: Option<ProviderErrorInfo>,
}

impl AppError {
    pub fn new(code: &str, message_key: &str, detail: impl Into<Option<String>>) -> Self {
        Self {
            code: code.to_owned(),
            message_key: message_key.to_owned(),
            detail: detail.into(),
            http_status: None,
            request_id: None,
            diagnostic: None,
            provider_error: None,
        }
    }

    pub fn with_http_metadata(mut self, status: u16, request_id: Option<&str>) -> Self {
        self.http_status = Some(status);
        self.request_id = request_id.map(str::to_owned);
        self
    }

    pub fn with_diagnostic(mut self, diagnostic: impl Into<String>) -> Self {
        self.diagnostic = Some(diagnostic.into());
        self
    }

    pub fn runtime_required() -> Self {
        Self::new("DATA_ROOT_NOT_READY", "errors.dataRootNotReady", None)
    }

    pub fn invalid_input(detail: impl Into<String>) -> Self {
        Self::new("INVALID_INPUT", "errors.invalidInput", Some(detail.into()))
    }
}

impl Display for AppError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}", self.code)
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        Self::new(
            "IO_ERROR",
            "errors.fileOperationFailed",
            Some(error.to_string()),
        )
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        Self::new(
            "DATABASE_ERROR",
            "errors.databaseFailed",
            Some(error.to_string()),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn internal_diagnostics_are_not_serialized_to_the_frontend() {
        let error = AppError::new("TEST", "errors.unknown", None)
            .with_diagnostic("sanitized backend diagnostic");
        let serialized = serde_json::to_string(&error).unwrap();
        assert!(!serialized.contains("diagnostic"));
        assert!(!serialized.contains("sanitized backend diagnostic"));
    }
}
