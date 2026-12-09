use axum::{
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum BackendError {
    #[error("configuration error: {0}")]
    Config(String),
    #[error("database error: {0}")]
    Database(#[from] tokio_postgres::Error),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("unauthorized")]
    Unauthorized,
    #[error("forbidden")]
    Forbidden,
    #[error("change your temporary password before continuing")]
    PasswordChangeRequired,
    #[error("not found")]
    NotFound,
    #[error("conflict: {0}")]
    Conflict(String),
    #[error("insufficient credits")]
    InsufficientCredits,
    #[error("invalid task transition: {0}")]
    InvalidTransition(String),
    #[error("provider unavailable: {0}")]
    ProviderUnavailable(String),
    #[error("service temporarily unavailable")]
    Unavailable,
    #[error("{0}")]
    Sms(#[from] crate::sms::SmsError),
    #[error("request rate limit exceeded")]
    RateLimited,
    #[error("provider budget limit exceeded")]
    BudgetExceeded,
    #[error("internal error")]
    Internal,
}

#[derive(Serialize)]
struct ErrorBody {
    code: &'static str,
    message: String,
}

impl IntoResponse for BackendError {
    fn into_response(self) -> Response {
        let (status, code) = match &self {
            Self::Unavailable => (StatusCode::SERVICE_UNAVAILABLE, "temporarily_unavailable"),
            Self::Sms(error) => (StatusCode::SERVICE_UNAVAILABLE, error.code()),
            Self::RateLimited => (StatusCode::TOO_MANY_REQUESTS, "rate_limited"),
            Self::BudgetExceeded => (StatusCode::PAYMENT_REQUIRED, "budget_exceeded"),
            Self::Invalid(_) => (StatusCode::BAD_REQUEST, "invalid_request"),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "forbidden"),
            Self::PasswordChangeRequired => (StatusCode::FORBIDDEN, "password_change_required"),
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            Self::Conflict(_) => (StatusCode::CONFLICT, "conflict"),
            Self::InsufficientCredits => (StatusCode::PAYMENT_REQUIRED, "insufficient_credits"),
            Self::InvalidTransition(_) => (StatusCode::CONFLICT, "invalid_transition"),
            Self::ProviderUnavailable(_) => {
                (StatusCode::SERVICE_UNAVAILABLE, "provider_unavailable")
            }
            Self::Config(_) | Self::Database(_) | Self::Internal => {
                (StatusCode::INTERNAL_SERVER_ERROR, "internal_error")
            }
        };
        Json(ErrorBody {
            code,
            message: match self {
                Self::Config(_) | Self::Database(_) | Self::Internal => "request failed".into(),
                other => other.to_string(),
            },
        })
        .with_status(status)
        .into_response()
    }
}

trait JsonStatus {
    fn with_status(self, status: StatusCode) -> (StatusCode, Self);
}
impl<T> JsonStatus for Json<T> {
    fn with_status(self, status: StatusCode) -> (StatusCode, Self) {
        (status, self)
    }
}
