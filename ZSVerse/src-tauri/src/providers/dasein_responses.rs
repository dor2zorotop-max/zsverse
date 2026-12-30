use super::{errors, ImageGenerationProvider, OpenAICompatibleImageProvider};
use crate::{
    error::AppError,
    image_generation::domain::{
        ImageDelivery, ImageProviderOutput, ImageProviderRequest, ImageProviderResult,
        ImageRoutePolicy,
    },
    providers::channel::{endpoint_url, AuthType, ProviderChannel},
};
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    header::{ACCEPT, USER_AGENT},
    Client,
};
use serde_json::{json, Value};
use std::time::Duration;

const IMAGE_REQUEST_TIMEOUT: Duration = Duration::from_secs(600);
const MAX_IMAGE_BYTES: usize = 50 * 1024 * 1024;
const USER_AGENT_VALUE: &str =
    concat!("xianyu-ai-operations-assistant/", env!("CARGO_PKG_VERSION"));
const RESPONSE_MODE: &str = "responses_image_tool";

pub struct DaseinImageProvider {
    direct: Box<dyn ImageGenerationProvider>,
    hosted: Box<dyn ImageGenerationProvider>,
    hosted_host_model: String,
}

impl DaseinImageProvider {
    pub fn new(channel: ProviderChannel, api_key: String) -> Result<Self, AppError> {
        let hosted_path =
            channel.config.hosted_image_path.clone().ok_or_else(|| {
                invalid_configuration("DaseinAI hosted image endpoint is required")
            })?;
        let hosted_host_model = channel
            .config
            .hosted_host_model
            .clone()
            .ok_or_else(|| invalid_configuration("DaseinAI hosted host model is required"))?;
        let direct = OpenAICompatibleImageProvider::new(channel.clone(), api_key.clone())?;
        let mut hosted_channel = channel;
        hosted_channel.image_generation_path = Some(hosted_path);
        let hosted = DaseinResponsesImageProvider::new(hosted_channel, api_key)?;
        Ok(Self {
            direct: Box::new(direct),
            hosted: Box::new(hosted),
            hosted_host_model,
        })
    }

    #[cfg(test)]
    fn with_providers(
        direct: Box<dyn ImageGenerationProvider>,
        hosted: Box<dyn ImageGenerationProvider>,
        hosted_host_model: &str,
    ) -> Self {
        Self {
            direct,
            hosted,
            hosted_host_model: hosted_host_model.to_owned(),
        }
    }
}

#[async_trait]
impl ImageGenerationProvider for DaseinImageProvider {
    async fn generate(
        &self,
        request: &ImageProviderRequest,
    ) -> Result<ImageProviderResult, AppError> {
        if request.route_policy == ImageRoutePolicy::HostedOnly {
            return self.generate_hosted(request).await;
        }
        if request.route_policy == ImageRoutePolicy::DirectThenHosted {
            return Err(AppError::new(
                "EXPLICIT_ROUTE_CONFIRMATION_REQUIRED",
                "m3e.errors.hostedConfirmationRequired",
                None,
            ));
        }
        self.direct
            .generate(request)
            .await
            .map(|result| tag_route(result, "images_api"))
    }
}

impl DaseinImageProvider {
    async fn generate_hosted(
        &self,
        request: &ImageProviderRequest,
    ) -> Result<ImageProviderResult, AppError> {
        let mut hosted_request = request.clone();
        hosted_request.model = self.hosted_host_model.clone();
        self.hosted
            .generate(&hosted_request)
            .await
            .map(|result| tag_route(result, "hosted_responses_confirmed"))
    }
}

fn tag_route(mut result: ImageProviderResult, route: &str) -> ImageProviderResult {
    let mut metadata = serde_json::from_str::<Value>(&result.response_json_sanitized)
        .unwrap_or_else(|_| json!({}));
    metadata["route"] = Value::String(route.to_owned());
    result.response_json_sanitized = metadata.to_string();
    result
}

pub struct DaseinResponsesImageProvider {
    client: Client,
    channel: ProviderChannel,
    api_key: String,
}

impl DaseinResponsesImageProvider {
    pub fn new(channel: ProviderChannel, api_key: String) -> Result<Self, AppError> {
        Self::with_timeout(channel, api_key, IMAGE_REQUEST_TIMEOUT)
    }

    fn with_timeout(
        channel: ProviderChannel,
        api_key: String,
        timeout: Duration,
    ) -> Result<Self, AppError> {
        let builder = Client::builder()
            .timeout(timeout)
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never());
        #[cfg(test)]
        let builder = builder.no_proxy();
        let client = builder
            .build()
            .map_err(|_| AppError::new("HTTP_CLIENT_ERROR", "m2.errors.networkError", None))?;
        Ok(Self {
            client,
            channel,
            api_key,
        })
    }

    fn authenticated(&self, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match self.channel.auth_type {
            AuthType::Bearer => request.bearer_auth(&self.api_key),
            AuthType::ApiKeyHeader => request.header(
                self.channel
                    .config
                    .auth_header_name
                    .as_deref()
                    .unwrap_or("x-api-key"),
                &self.api_key,
            ),
        }
    }
}

#[async_trait]
impl ImageGenerationProvider for DaseinResponsesImageProvider {
    async fn generate(
        &self,
        request: &ImageProviderRequest,
    ) -> Result<ImageProviderResult, AppError> {
        if request.count != 1 {
            return Err(AppError::new(
                "IMAGE_COUNT_UNSUPPORTED",
                "m3.errors.imageValidationFailed",
                Some(
                    "DaseinAI Responses image generation supports one image per request".to_owned(),
                ),
            ));
        }

        let path = self
            .channel
            .image_generation_path
            .as_deref()
            .ok_or_else(capability_error)?;
        let tool_model = self
            .channel
            .config
            .image_tool_model
            .as_deref()
            .ok_or_else(|| invalid_configuration("DaseinAI image tool model is required"))?;
        let output_format = if request.output_format.as_str() == "auto" {
            self.channel
                .config
                .output_format
                .as_deref()
                .unwrap_or("png")
        } else {
            request.output_format.as_str()
        };
        let body = hosted_request_body(request, tool_model, output_format);
        let response = self
            .authenticated(
                self.client
                    .post(endpoint_url(&self.channel.base_url, path)?),
            )
            .header(ACCEPT, "text/event-stream")
            .header(USER_AGENT, USER_AGENT_VALUE)
            .json(&body)
            .send()
            .await
            .map_err(errors::map_image_network_error)?;
        if !response.status().is_success() {
            let error = errors::map_http_error_redacted(
                response,
                errors::UnauthorizedCode::InvalidApiKey,
                &[&self.api_key, &request.prompt],
            )
            .await;
            return Err(errors::for_image(error, true));
        }

        let http_status = response.status().as_u16();
        let header_request_id = errors::request_id_from_headers(response.headers());
        let raw_response = response
            .text()
            .await
            .map_err(errors::map_image_network_error)?;
        let parsed = parse_response(&raw_response, header_request_id)?;
        let bytes = STANDARD.decode(&parsed.encoded).map_err(|_| {
            AppError::new("IMAGE_DECODE_FAILED", "m3.errors.imageDecodeFailed", None)
        })?;
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            return Err(AppError::new(
                "IMAGE_DECODE_FAILED",
                "m3.errors.imageDecodeFailed",
                Some("Decoded image is empty or exceeds 50 MiB".to_owned()),
            ));
        }

        Ok(ImageProviderResult {
            images: vec![ImageProviderOutput {
                bytes,
                delivery: ImageDelivery::Base64,
            }],
            response_json_sanitized: json!({
                "httpStatus": http_status,
                "requestId": parsed.request_id,
                "imageCount": 1,
                "deliveryModes": ["image_generation_call.result"],
                "responseMode": RESPONSE_MODE,
                "hostModel": request.model,
                "imageToolModel": tool_model
                ,"referenceImageCount": request.references.len()
            })
            .to_string(),
        })
    }
}

#[derive(Debug)]
struct ParsedResponse {
    encoded: String,
    request_id: Option<String>,
}

fn parse_response(
    raw: &str,
    header_request_id: Option<String>,
) -> Result<ParsedResponse, AppError> {
    let payloads = response_payloads(raw);
    let request_id = header_request_id.or_else(|| {
        payloads
            .iter()
            .find_map(errors::request_id_from_payload)
            .or_else(|| payloads.iter().find_map(response_id))
    });
    if let Some(encoded) = payloads.iter().rev().find_map(image_result) {
        return Ok(ParsedResponse {
            encoded: encoded.to_owned(),
            request_id,
        });
    }
    if let Some(message) = payloads.iter().find_map(response_failure_message) {
        return Err(responses_failure(message, request_id.as_deref()));
    }
    Err(AppError::new(
        "INVALID_RESPONSE_FORMAT",
        "m3.errors.invalidResponseFormat",
        request_id.map(|id| format!("request id: {id}")),
    )
    .with_diagnostic("Responses stream completed without image_generation_call.result"))
}

fn response_payloads(raw: &str) -> Vec<Value> {
    let payloads = raw
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(str::trim)
        .filter(|data| !data.is_empty() && *data != "[DONE]")
        .filter_map(|data| serde_json::from_str(data).ok())
        .collect::<Vec<_>>();
    if payloads.is_empty() {
        serde_json::from_str(raw).into_iter().collect()
    } else {
        payloads
    }
}

fn image_result(value: &Value) -> Option<&str> {
    match value {
        Value::Object(object) => {
            if object.get("type").and_then(Value::as_str) == Some("image_generation_call") {
                if let Some(result) = object.get("result").and_then(Value::as_str) {
                    return Some(result);
                }
            }
            object.values().find_map(image_result)
        }
        Value::Array(values) => values.iter().find_map(image_result),
        _ => None,
    }
}

fn response_id(value: &Value) -> Option<String> {
    value
        .pointer("/response/id")
        .or_else(|| value.get("id"))
        .and_then(Value::as_str)
        .map(errors::sanitize_detail)
}

fn response_failure_message(value: &Value) -> Option<&str> {
    if value.get("type").and_then(Value::as_str) != Some("response.failed") {
        return None;
    }
    value
        .pointer("/response/error/message")
        .or_else(|| value.pointer("/error/message"))
        .and_then(Value::as_str)
}

fn responses_failure(message: &str, request_id: Option<&str>) -> AppError {
    let normalized = message.to_ascii_lowercase();
    let detail = request_id.map(|id| format!("request id: {id}"));
    let (code, message_key) = if normalized.contains("quota")
        || normalized.contains("billing")
        || normalized.contains("credit")
    {
        ("BILLING_OR_QUOTA", "m2.errors.apiBillingOrQuota")
    } else if normalized.contains("unauthorized") || normalized.contains("invalid_api_key") {
        ("INVALID_API_KEY", "m3.errors.invalidApiKey")
    } else if normalized.contains("forbidden") {
        (
            "UPSTREAM_ACCESS_FORBIDDEN",
            "m3.errors.daseinUpstreamAccessForbidden",
        )
    } else if normalized.contains("model") {
        ("MODEL_NOT_FOUND", "m3.errors.imageModelNotFound")
    } else if normalized.contains("size") {
        ("SIZE_MISMATCH", "m3.errors.sizeMismatch")
    } else {
        (
            "UPSTREAM_UNAVAILABLE",
            "m3.errors.daseinUpstreamTemporarilyUnavailable",
        )
    };
    AppError::new(code, message_key, detail).with_diagnostic(format!(
        "responses_failure={}",
        errors::sanitize_detail(message)
    ))
}

fn capability_error() -> AppError {
    AppError::new(
        "CAPABILITY_NOT_SUPPORTED",
        "m3.errors.capabilityNotSupported",
        None,
    )
}

fn invalid_configuration(detail: &str) -> AppError {
    AppError::new(
        "INVALID_PROVIDER_CHANNEL",
        "m3.errors.invalidProviderChannel",
        Some(detail.to_owned()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::channel::{
        channel_templates, DASEIN_HOSTED_IMAGE_PATH, DASEIN_HOSTED_MODEL, DASEIN_IMAGE_MODEL,
        DASEIN_IMAGE_TOOL_MODEL,
    };
    use std::{
        io::{Read, Write},
        net::TcpListener,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        },
        thread,
    };

    fn channel(base_url: String) -> ProviderChannel {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == "daseinai_image")
            .unwrap()
            .channel;
        ProviderChannel {
            id: "dasein-test".to_owned(),
            role: template.role,
            provider_family: template.provider_family,
            channel_kind: crate::providers::channel::ChannelKind::Preset,
            preset_id: Some("daseinai_image".to_owned()),
            display_name: template.display_name,
            is_default: true,
            is_enabled: true,
            base_url,
            text_endpoint_path: template.text_endpoint_path,
            image_generation_path: Some(DASEIN_HOSTED_IMAGE_PATH.to_owned()),
            image_edit_path: template.image_edit_path,
            auth_type: template.auth_type,
            default_model: template.default_model,
            capabilities: template.capabilities,
            config: template.config,
            created_at: String::new(),
            updated_at: String::new(),
            runtime_status: Vec::new(),
        }
    }

    fn request() -> ImageProviderRequest {
        ImageProviderRequest {
            model: DASEIN_HOSTED_MODEL.to_owned(),
            prompt: "Generate a simple geometric test image".to_owned(),
            size: "1024x1024".to_owned(),
            quality: crate::image_generation::domain::ImageQuality::Low,
            output_format: crate::image_generation::domain::ImageOutputFormat::Png,
            count: 1,
            send_output_format: false,
            route_policy: ImageRoutePolicy::DirectOnly,
            references: Vec::new(),
        }
    }

    fn spawn_server(
        status: u16,
        body: String,
        content_type: &str,
    ) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let content_type = content_type.to_owned();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = vec![0_u8; 64 * 1024];
            let length = stream.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..length]).into_owned();
            let response = format!(
                "HTTP/1.1 {status} Test\r\nContent-Type: {content_type}\r\nX-Request-Id: req-dasein-test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            request
        });
        (format!("http://{address}"), handle)
    }

    #[test]
    fn sends_responses_image_tool_request_and_decodes_sse_result() {
        let encoded = STANDARD.encode(b"image-bytes");
        let event = json!({
            "type": "response.output_item.done",
            "response": { "id": "resp-test" },
            "item": { "type": "image_generation_call", "status": "completed", "result": encoded }
        });
        let (base_url, handle) = spawn_server(
            200,
            format!("event: response.output_item.done\ndata: {event}\n\ndata: [DONE]\n\n"),
            "text/event-stream",
        );
        let provider = DaseinResponsesImageProvider::with_timeout(
            channel(base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let result = tauri::async_runtime::block_on(provider.generate(&request())).unwrap();
        let raw_request = handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"image-bytes");
        assert!(raw_request.contains("POST /responses"));
        let (headers, raw_body) = raw_request.split_once("\r\n\r\n").unwrap();
        let headers = headers.to_ascii_lowercase();
        assert!(headers.contains("authorization: bearer test-secret"));
        assert!(headers.contains("accept: text/event-stream"));
        let body: Value = serde_json::from_str(raw_body).unwrap();
        assert_eq!(body["model"], DASEIN_HOSTED_MODEL);
        assert_eq!(body["tools"][0]["model"], DASEIN_IMAGE_TOOL_MODEL);
        assert_eq!(body["tools"][0]["type"], "image_generation");
        assert_eq!(body["tools"][0]["quality"], "low");
        assert_eq!(body["stream"], true);
        assert!(body.get("tool_choice").is_none());
    }

    #[test]
    fn hosted_request_contains_every_reference_image() {
        let encoded = STANDARD.encode(b"image-bytes");
        let event = json!({
            "type": "response.output_item.done",
            "response": { "id": "resp-reference" },
            "item": { "type": "image_generation_call", "status": "completed", "result": encoded }
        });
        let (base_url, handle) = spawn_server(
            200,
            format!("data: {event}\n\ndata: [DONE]\n\n"),
            "text/event-stream",
        );
        let provider = DaseinResponsesImageProvider::with_timeout(
            channel(base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let mut request = request();
        request.references = vec![
            crate::image_generation::domain::ImageProviderReference {
                mime_type: "image/png".to_owned(),
                bytes: b"first-reference".to_vec(),
            },
            crate::image_generation::domain::ImageProviderReference {
                mime_type: "image/webp".to_owned(),
                bytes: b"second-reference".to_vec(),
            },
        ];
        tauri::async_runtime::block_on(provider.generate(&request)).unwrap();
        let raw_request = handle.join().unwrap();
        let (_, raw_body) = raw_request.split_once("\r\n\r\n").unwrap();
        let body: Value = serde_json::from_str(raw_body).unwrap();
        let content = body["input"][0]["content"].as_array().unwrap();
        assert_eq!(content.len(), 3);
        assert_eq!(content[1]["type"], "input_image");
        assert_eq!(
            content[1]["image_url"],
            format!(
                "data:image/png;base64,{}",
                STANDARD.encode(b"first-reference")
            )
        );
        assert_eq!(content[2]["type"], "input_image");
        assert_eq!(
            content[2]["image_url"],
            format!(
                "data:image/webp;base64,{}",
                STANDARD.encode(b"second-reference")
            )
        );
    }

    #[test]
    fn group_permission_rejection_preserves_provider_evidence() {
        let message = "Image generation is not enabled for this group (no charge for this request). Please use a key from a group that supports image generation; if you use this key through another platform, please contact that platform.";
        let (base_url, handle) = spawn_server(
            400,
            json!({"error":{"type":"invalid_request_error","message":message}}).to_string(),
            "application/json; charset=utf-8",
        );
        let provider = DaseinResponsesImageProvider::with_timeout(
            channel(base_url),
            "test-secret".into(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        let captured = handle.join().unwrap();
        assert!(captured.starts_with("POST /responses "));
        assert_eq!(error.http_status, Some(400));
        let details = error.provider_error.unwrap();
        assert_eq!(details.message, message);
        assert_eq!(details.error_type.as_deref(), Some("invalid_request_error"));
        assert!(details.details_available);
        assert!(!error.diagnostic.unwrap().contains("test-secret"));
        let chinese =
            "当前分组尚未启用图片生成，本次请求不收费。请联系服务商确认权限，不要重复请求。";
        assert_eq!(
            errors::safe_image_message(chinese, &["test-secret"]),
            chinese
        );
    }

    #[test]
    fn maps_stream_failure_and_text_only_completion() {
        let failure = json!({
            "type": "response.failed",
            "response": { "id": "resp-failed", "error": { "message": "upstream error" } }
        });
        let error = parse_response(&format!("data: {failure}\n\n"), None).unwrap_err();
        assert_eq!(error.code, "UPSTREAM_UNAVAILABLE");
        assert_eq!(error.detail.as_deref(), Some("request id: resp-failed"));

        let completed = json!({
            "type": "response.completed",
            "response": { "id": "resp-text", "output": [{ "type": "message" }] }
        });
        let error = parse_response(&format!("data: {completed}\n\n"), None).unwrap_err();
        assert_eq!(error.code, "INVALID_RESPONSE_FORMAT");
        assert_eq!(error.detail.as_deref(), Some("request id: resp-text"));
    }

    #[test]
    fn rejects_multiple_images_without_sending_requests() {
        let mut request = request();
        request.count = 2;
        let provider = DaseinResponsesImageProvider::with_timeout(
            channel("http://127.0.0.1:9".to_owned()),
            "test-secret".to_owned(),
            Duration::from_millis(20),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request)).unwrap_err();
        assert_eq!(error.code, "IMAGE_COUNT_UNSUPPORTED");
    }

    #[test]
    fn maps_http_errors_before_sse_parsing() {
        let (base_url, handle) = spawn_server(
            502,
            json!({ "error": { "message": "upstream service temporarily unavailable" } })
                .to_string(),
            "application/json",
        );
        let provider = DaseinResponsesImageProvider::with_timeout(
            channel(base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        handle.join().unwrap();
        assert_eq!(error.code, "UPSTREAM_UNAVAILABLE");
        assert_eq!(
            error.message_key,
            "m3.errors.daseinUpstreamTemporarilyUnavailable"
        );
        assert_eq!(error.detail.as_deref(), Some("request id: req-dasein-test"));
    }

    #[derive(Clone)]
    struct StubProvider {
        calls: Arc<AtomicUsize>,
        expected_model: String,
        result: Result<ImageProviderResult, AppError>,
    }

    #[async_trait]
    impl ImageGenerationProvider for StubProvider {
        async fn generate(
            &self,
            request: &ImageProviderRequest,
        ) -> Result<ImageProviderResult, AppError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            assert_eq!(request.model, self.expected_model);
            self.result.clone()
        }
    }

    fn stub_success() -> ImageProviderResult {
        ImageProviderResult {
            images: vec![ImageProviderOutput {
                bytes: vec![1, 2, 3],
                delivery: ImageDelivery::Base64,
            }],
            response_json_sanitized: json!({ "httpStatus": 200 }).to_string(),
        }
    }

    fn direct_request() -> ImageProviderRequest {
        let mut request = request();
        request.model = DASEIN_IMAGE_MODEL.to_owned();
        request
    }

    #[test]
    fn direct_success_never_calls_hosted() {
        let direct_calls = Arc::new(AtomicUsize::new(0));
        let hosted_calls = Arc::new(AtomicUsize::new(0));
        let provider = DaseinImageProvider::with_providers(
            Box::new(StubProvider {
                calls: direct_calls.clone(),
                expected_model: DASEIN_IMAGE_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            Box::new(StubProvider {
                calls: hosted_calls.clone(),
                expected_model: DASEIN_HOSTED_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            DASEIN_HOSTED_MODEL,
        );
        let result = tauri::async_runtime::block_on(provider.generate(&direct_request())).unwrap();
        let metadata: Value = serde_json::from_str(&result.response_json_sanitized).unwrap();
        assert_eq!(metadata["route"], "images_api");
        assert_eq!(direct_calls.load(Ordering::SeqCst), 1);
        assert_eq!(hosted_calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn definitive_upstream_failure_never_calls_hosted() {
        let direct_calls = Arc::new(AtomicUsize::new(0));
        let hosted_calls = Arc::new(AtomicUsize::new(0));
        let provider = DaseinImageProvider::with_providers(
            Box::new(StubProvider {
                calls: direct_calls.clone(),
                expected_model: DASEIN_IMAGE_MODEL.to_owned(),
                result: Err(AppError::new(
                    "UPSTREAM_ACCESS_FORBIDDEN",
                    "m3.errors.upstreamAccessForbidden",
                    None,
                )),
            }),
            Box::new(StubProvider {
                calls: hosted_calls.clone(),
                expected_model: DASEIN_HOSTED_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            DASEIN_HOSTED_MODEL,
        );
        let error =
            tauri::async_runtime::block_on(provider.generate(&direct_request())).unwrap_err();
        assert_eq!(error.code, "UPSTREAM_ACCESS_FORBIDDEN");
        assert_eq!(direct_calls.load(Ordering::SeqCst), 1);
        assert_eq!(hosted_calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn direct_then_hosted_is_rejected_before_any_http_request() {
        let direct_calls = Arc::new(AtomicUsize::new(0));
        let hosted_calls = Arc::new(AtomicUsize::new(0));
        let provider = DaseinImageProvider::with_providers(
            Box::new(StubProvider {
                calls: direct_calls.clone(),
                expected_model: DASEIN_IMAGE_MODEL.to_owned(),
                result: Err(AppError::new(
                    "UPSTREAM_ACCESS_FORBIDDEN",
                    "m3.errors.upstreamAccessForbidden",
                    None,
                )),
            }),
            Box::new(StubProvider {
                calls: hosted_calls.clone(),
                expected_model: DASEIN_HOSTED_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            DASEIN_HOSTED_MODEL,
        );
        let mut request = direct_request();
        request.route_policy = ImageRoutePolicy::DirectThenHosted;
        let error = tauri::async_runtime::block_on(provider.generate(&request)).unwrap_err();
        assert_eq!(error.code, "EXPLICIT_ROUTE_CONFIRMATION_REQUIRED");
        assert_eq!(direct_calls.load(Ordering::SeqCst), 0);
        assert_eq!(hosted_calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn hosted_only_skips_direct_after_user_confirmation() {
        let direct_calls = Arc::new(AtomicUsize::new(0));
        let hosted_calls = Arc::new(AtomicUsize::new(0));
        let provider = DaseinImageProvider::with_providers(
            Box::new(StubProvider {
                calls: direct_calls.clone(),
                expected_model: DASEIN_IMAGE_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            Box::new(StubProvider {
                calls: hosted_calls.clone(),
                expected_model: DASEIN_HOSTED_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            DASEIN_HOSTED_MODEL,
        );
        let mut request = direct_request();
        request.route_policy = ImageRoutePolicy::HostedOnly;
        let result = tauri::async_runtime::block_on(provider.generate(&request)).unwrap();
        let metadata: Value = serde_json::from_str(&result.response_json_sanitized).unwrap();
        assert_eq!(metadata["route"], "hosted_responses_confirmed");
        assert_eq!(direct_calls.load(Ordering::SeqCst), 0);
        assert_eq!(hosted_calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn ambiguous_timeout_does_not_fall_back() {
        let hosted_calls = Arc::new(AtomicUsize::new(0));
        let provider = DaseinImageProvider::with_providers(
            Box::new(StubProvider {
                calls: Arc::new(AtomicUsize::new(0)),
                expected_model: DASEIN_IMAGE_MODEL.to_owned(),
                result: Err(AppError::new(
                    "TIMEOUT",
                    "m3.errors.imageNetworkError",
                    None,
                )),
            }),
            Box::new(StubProvider {
                calls: hosted_calls.clone(),
                expected_model: DASEIN_HOSTED_MODEL.to_owned(),
                result: Ok(stub_success()),
            }),
            DASEIN_HOSTED_MODEL,
        );
        let error =
            tauri::async_runtime::block_on(provider.generate(&direct_request())).unwrap_err();
        assert_eq!(error.code, "TIMEOUT");
        assert_eq!(hosted_calls.load(Ordering::SeqCst), 0);
    }
}

fn hosted_request_body(
    request: &ImageProviderRequest,
    tool_model: &str,
    output_format: &str,
) -> Value {
    let reference_content = request
        .references
        .iter()
        .map(|reference| {
            json!({
                "type": "input_image",
                "image_url": format!(
                    "data:{};base64,{}",
                    reference.mime_type,
                    STANDARD.encode(&reference.bytes)
                )
            })
        })
        .collect::<Vec<_>>();
    let mut content = vec![json!({ "type": "input_text", "text": request.prompt })];
    content.extend(reference_content);
    json!({
        "model": request.model,
        "store": false,
        "instructions": "You must fulfill this request by using the image_generation tool.",
        "input": [{
            "type": "message",
            "role": "user",
            "content": content
        }],
        "tools": [{
            "type": "image_generation",
            "model": tool_model,
            "size": request.size,
            "quality": request.quality.as_str(),
            "output_format": output_format,
            "background": "auto",
            "partial_images": 1
        }],
        "stream": true
    })
}

#[cfg(test)]
#[path = "hosted_live_acceptance.rs"]
mod hosted_live_acceptance;
