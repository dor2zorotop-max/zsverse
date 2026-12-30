use crate::error::AppError;
use reqwest::{header::HeaderMap, Response, StatusCode};
use serde_json::{json, Value};

#[derive(Clone, Copy)]
pub enum UnauthorizedCode {
    Unauthorized,
    InvalidApiKey,
}

pub async fn map_http_error(response: Response, unauthorized: UnauthorizedCode) -> AppError {
    map_http_error_redacted(response, unauthorized, &[]).await
}

pub async fn map_http_error_redacted(
    response: Response,
    unauthorized: UnauthorizedCode,
    sensitive: &[&str],
) -> AppError {
    let status = response.status();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| safe_image_message(s, sensitive));
    let header_request_id = request_id_from_headers(response.headers());
    let raw_body = response.text().await.unwrap_or_default();
    let payload = serde_json::from_str::<Value>(&raw_body).unwrap_or_else(|_| json!({}));
    let request_id = header_request_id
        .or_else(|| request_id_from_payload(&payload))
        .map(|id| safe_image_message(&id, sensitive));
    let api_code = payload
        .pointer("/error/code")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_ascii_lowercase();
    let api_message = payload
        .pointer("/error/message")
        .and_then(Value::as_str)
        .or_else(|| payload.get("message").and_then(Value::as_str))
        .unwrap_or(&raw_body)
        .to_ascii_lowercase();
    let detail = request_id
        .as_deref()
        .map(|value| format!("request id: {}", sanitize_detail(value)));
    let message = payload
        .pointer("/error/message")
        .and_then(Value::as_str)
        .or_else(|| payload.get("message").and_then(Value::as_str))
        .or_else(|| payload.get("error").and_then(Value::as_str))
        .unwrap_or_else(|| {
            if serde_json::from_str::<Value>(&raw_body).is_ok() {
                ""
            } else {
                &raw_body
            }
        });
    let field = |name: &str| {
        payload
            .pointer(&format!("/error/{name}"))
            .or_else(|| payload.get(name))
            .filter(|v| v.is_string() || v.is_number())
            .map(|v| {
                safe_image_message(
                    v.as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| v.to_string())
                        .as_str(),
                    sensitive,
                )
            })
    };
    let safe_message = safe_image_message(message, sensitive);
    let details_available =
        !safe_message.is_empty() && safe_message != "[redacted sensitive upstream message]";
    let provider_error = crate::error::ProviderErrorInfo {
        message: safe_message,
        code: field("code"),
        error_type: field("type"),
        param: field("param"),
        details_available,
    };
    let diagnostic = json!({"stage":"provider_http","contentType":content_type,
        "upstreamMessage":provider_error.message,"providerError":provider_error,
        "responseBodySanitized":safe_error_body(&raw_body,sensitive),
        "bodyPolicy":"standard error fields only; unknown fields omitted; text bounded and redacted"}).to_string();

    let error = match status {
        StatusCode::PAYMENT_REQUIRED => AppError::new(
            "BILLING_OR_QUOTA",
            "m2.errors.apiBillingOrQuota",
            detail.clone(),
        ),
        StatusCode::UNAUTHORIZED => match unauthorized {
            UnauthorizedCode::Unauthorized => {
                AppError::new("UNAUTHORIZED", "m2.errors.apiUnauthorized", detail.clone())
            }
            UnauthorizedCode::InvalidApiKey => {
                AppError::new("INVALID_API_KEY", "m3.errors.invalidApiKey", detail.clone())
            }
        },
        StatusCode::FORBIDDEN
            if api_message.contains("upstream") && api_message.contains("forbidden") =>
        {
            AppError::new(
                "UPSTREAM_ACCESS_FORBIDDEN",
                "m3.errors.upstreamAccessForbidden",
                detail.clone(),
            )
        }
        StatusCode::BAD_GATEWAY if api_message.contains("forbidden") => AppError::new(
            "UPSTREAM_ACCESS_FORBIDDEN",
            "m3.errors.upstreamAccessForbidden",
            detail.clone(),
        ),
        StatusCode::BAD_GATEWAY | StatusCode::SERVICE_UNAVAILABLE => {
            AppError::new("UPSTREAM_UNAVAILABLE", "m2.errors.apiError", detail.clone())
        }
        StatusCode::FORBIDDEN => {
            AppError::new("FORBIDDEN", "m2.errors.apiForbidden", detail.clone())
        }
        StatusCode::TOO_MANY_REQUESTS
            if api_code == "insufficient_quota"
                || api_message.contains("quota")
                || api_message.contains("billing") =>
        {
            AppError::new(
                "BILLING_OR_QUOTA",
                "m2.errors.apiBillingOrQuota",
                detail.clone(),
            )
        }
        StatusCode::TOO_MANY_REQUESTS => {
            AppError::new("RATE_LIMITED", "m2.errors.apiRateLimited", detail.clone())
        }
        StatusCode::NOT_FOUND if api_code.contains("model") || api_message.contains("model") => {
            AppError::new(
                "MODEL_NOT_FOUND",
                "m2.errors.apiModelNotFound",
                detail.clone(),
            )
        }
        StatusCode::BAD_REQUEST if api_code == "upstream_text_reply" => {
            // Observed Dasein response: the upstream replied in text asking for an
            // original image. Keep the provider evidence; do not retry or mutate prompt.
            AppError::new("IMAGE_TEXT_REPLY", "image.textReply", detail.clone())
        }
        StatusCode::BAD_REQUEST
            if api_code.contains("model_not_found") || api_message.contains("model not found") =>
        {
            AppError::new(
                "MODEL_NOT_FOUND",
                "m2.errors.apiModelNotFound",
                detail.clone(),
            )
        }
        StatusCode::BAD_REQUEST if api_message.contains("size") || api_code.contains("size") => {
            AppError::new("SIZE_MISMATCH", "m3.errors.sizeMismatch", detail.clone())
        }
        StatusCode::REQUEST_TIMEOUT | StatusCode::GATEWAY_TIMEOUT => {
            AppError::new("TIMEOUT", "m2.errors.apiTimeout", detail.clone())
        }
        status if status.is_server_error() => {
            AppError::new("UPSTREAM_UNAVAILABLE", "m2.errors.apiError", detail)
        }
        _ => AppError::new("API_ERROR", "m2.errors.apiError", detail),
    };
    let mut error = error
        .with_http_metadata(status.as_u16(), request_id.as_deref())
        .with_diagnostic(diagnostic);
    // Existing text requests retain their public error shape.
    if !sensitive.is_empty() {
        error.provider_error = Some(provider_error);
    }
    error
}

fn safe_error_body(raw: &str, sensitive: &[&str]) -> Value {
    fn filter(value: &Value, sensitive: &[&str], depth: usize) -> Value {
        if depth > 3 {
            return json!("[omitted]");
        }
        match value {
            Value::Object(fields) => Value::Object(
                fields
                    .iter()
                    .filter(|(key, _)| {
                        matches!(
                            key.as_str(),
                            "error"
                                | "message"
                                | "code"
                                | "type"
                                | "param"
                                | "request_id"
                                | "requestId"
                        )
                    })
                    .map(|(k, v)| (k.clone(), filter(v, sensitive, depth + 1)))
                    .collect(),
            ),
            Value::String(s) => json!(safe_image_message(s, sensitive)),
            Value::Number(_) | Value::Null | Value::Bool(_) => value.clone(),
            _ => json!("[omitted]"),
        }
    }
    serde_json::from_str::<Value>(raw)
        .map(|v| filter(&v, sensitive, 0))
        .unwrap_or_else(|_| json!(safe_image_message(raw, sensitive)))
}

pub fn safe_image_message(value: &str, sensitive: &[&str]) -> String {
    let mut message = value.to_owned();
    for secret in sensitive.iter().filter(|s| !s.is_empty()) {
        message = message.replace(secret, "[redacted]");
        if let Ok(quoted) = serde_json::to_string(secret) {
            message = message.replace(quoted.trim_matches('"'), "[redacted]");
        }
    }
    let lower = message.to_lowercase();
    if [
        "authorization",
        "bearer ",
        "cookie",
        "api_key",
        "apikey",
        "sk-",
        "base64",
        "<html",
    ]
    .iter()
    .any(|v| lower.contains(v))
    {
        return "[redacted sensitive upstream message]".into();
    }
    // Chinese has no word-delimiting spaces: never classify a long UTF-8 sentence as a token.
    let mut safe = String::new();
    for word in message.split_whitespace() {
        if !safe.is_empty() {
            safe.push(' ');
        }
        if word.contains("://") {
            safe.push_str("[redacted URL]");
            continue;
        }
        let mut run = String::new();
        let flush = |run: &mut String, safe: &mut String| {
            if run.len() >= 64 {
                safe.push_str("[redacted]");
            } else {
                safe.push_str(run);
            }
            run.clear();
        };
        for c in word.chars() {
            if c.is_ascii_alphanumeric() || "_-/+=".contains(c) {
                run.push(c);
            } else {
                flush(&mut run, &mut safe);
                safe.push(c);
            }
        }
        flush(&mut run, &mut safe);
    }
    let truncated = safe.chars().count() > 2000;
    let mut result: String = safe.chars().take(2000).collect();
    if truncated {
        result.push_str("…[truncated]");
    }
    result
}

pub fn map_network_error(error: reqwest::Error) -> AppError {
    if error.is_timeout() {
        AppError::new("TIMEOUT", "m2.errors.apiTimeout", None)
    } else {
        AppError::new("NETWORK_ERROR", "m2.errors.networkError", None)
    }
}

pub fn map_image_network_error(error: reqwest::Error) -> AppError {
    let diagnostic = sanitize_detail(&error.to_string());
    if error.is_timeout() {
        AppError::new("TIMEOUT", "m3.errors.imageNetworkError", None)
            .with_diagnostic(format!("network_error={diagnostic}"))
    } else {
        AppError::new("NETWORK_ERROR", "m3.errors.imageNetworkError", None)
            .with_diagnostic(format!("network_error={diagnostic}"))
    }
}

pub fn for_image(mut error: AppError, is_dasein: bool) -> AppError {
    error.message_key = match error.code.as_str() {
        "INVALID_API_KEY" | "UNAUTHORIZED" => "m3.errors.invalidApiKey",
        "MODEL_NOT_FOUND" => "m3.errors.imageModelNotFound",
        "TIMEOUT" | "NETWORK_ERROR" => "m3.errors.imageNetworkError",
        "SIZE_MISMATCH" => "m3.errors.sizeMismatch",
        "UPSTREAM_ACCESS_FORBIDDEN" if is_dasein => "m3.errors.daseinUpstreamAccessForbidden",
        "UPSTREAM_ACCESS_FORBIDDEN" => "m3.errors.upstreamAccessForbidden",
        "UPSTREAM_UNAVAILABLE" if is_dasein => "m3.errors.daseinUpstreamTemporarilyUnavailable",
        "UPSTREAM_UNAVAILABLE" => "m3.errors.upstreamTemporarilyUnavailable",
        _ => return error,
    }
    .to_owned();
    error
}

pub fn request_id_from_headers(headers: &HeaderMap) -> Option<String> {
    ["x-request-id", "request-id", "x-trace-id"]
        .into_iter()
        .find_map(|name| headers.get(name))
        .and_then(|value| value.to_str().ok())
        .map(sanitize_detail)
        .filter(|value| !value.is_empty())
}

pub fn request_id_from_payload(payload: &Value) -> Option<String> {
    [
        "/request_id",
        "/requestId",
        "/error/request_id",
        "/error/requestId",
    ]
    .into_iter()
    .find_map(|pointer| payload.pointer(pointer).and_then(Value::as_str))
    .map(sanitize_detail)
    .filter(|value| !value.is_empty())
}

pub fn sanitize_detail(value: &str) -> String {
    value.replace(['\r', '\n'], " ").chars().take(300).collect()
}

fn sanitize_response_body(raw_body: &str) -> String {
    if raw_body.trim().is_empty() {
        return "empty".to_owned();
    }
    if let Ok(mut payload) = serde_json::from_str::<Value>(raw_body) {
        redact_sensitive_fields(&mut payload);
        return sanitize_detail(&payload.to_string());
    }
    let lower = raw_body.to_ascii_lowercase();
    if ["authorization", "api_key", "apikey", "secret", "token"]
        .iter()
        .any(|needle| lower.contains(needle))
    {
        "[redacted sensitive response body]".to_owned()
    } else {
        sanitize_detail(raw_body)
    }
}

fn redact_sensitive_fields(value: &mut Value) {
    match value {
        Value::Object(object) => {
            for (key, value) in object {
                let key = key.to_ascii_lowercase();
                if ["authorization", "api_key", "apikey", "secret", "token"]
                    .iter()
                    .any(|needle| key.contains(needle))
                {
                    *value = Value::String("[redacted]".to_owned());
                } else {
                    redact_sensitive_fields(value);
                }
            }
        }
        Value::Array(values) => values.iter_mut().for_each(redact_sensitive_fields),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_chinese_reason_is_preserved_but_embedded_secrets_are_not() {
        let reason = "这是模拟服务商返回的长中文错误消息，用于验证诊断脱敏不会把没有空格的中文句子误当成密钥，不能据此判断真实服务商的拒绝原因。请求尺寸为 864×1536 像素。";
        assert!(reason.len() > 100);
        assert_eq!(safe_image_message(reason, &[]), reason);
        let secret = "A".repeat(400);
        assert_eq!(
            safe_image_message(&format!("原因{secret}结束"), &[]),
            "原因[redacted]结束"
        );
        assert!(
            !safe_image_message("失败 https://example.test/img?signature=private", &[])
                .contains("signature")
        );
        assert_eq!(
            safe_image_message(&"中".repeat(2200), &[]).chars().count(),
            2012
        );
    }

    #[test]
    fn error_body_keeps_only_safe_standard_fields() {
        let body = json!({"error":{"message":"请求参数无效 secret-value private-prompt","type":"invalid_request_error","code":"bad_parameter","param":"size","debug":"private debug"},"data":[{"b64_json":"secret-image"}],"internal":"private"});
        let safe = safe_error_body(&body.to_string(), &["secret-value", "private-prompt"]);
        assert_eq!(safe["error"]["code"], "bad_parameter");
        assert_eq!(
            safe["error"]["message"],
            "请求参数无效 [redacted] [redacted]"
        );
        assert!(safe.get("data").is_none());
        assert!(safe["error"].get("debug").is_none());
        assert!(!safe.to_string().contains("private"));
    }

    #[test]
    fn image_diagnostics_keep_parameter_errors_but_remove_secrets_and_echoed_prompts() {
        assert_eq!(
            safe_image_message("Unsupported parameter: quality", &[]),
            "Unsupported parameter: quality"
        );
        let sanitized = safe_image_message(
            "invalid my-credential-value for private customer prompt",
            &["my-credential-value", "private customer prompt"],
        );
        assert!(!sanitized.contains("credential-value"));
        assert!(!sanitized.contains("private customer"));
        assert_eq!(
            safe_image_message("Bearer not-safe", &[]),
            "[redacted sensitive upstream message]"
        );
        assert!(!safe_image_message(&"A".repeat(10000), &[]).contains("AAAA"));
    }
    #[test]
    fn response_diagnostics_redact_sensitive_fields() {
        let sanitized = sanitize_response_body(
            r#"{"message":"invalid","api_key":"must-not-appear","request_id":"req-1"}"#,
        );
        assert!(!sanitized.contains("must-not-appear"));
        assert!(sanitized.contains("[redacted]"));
    }
}
