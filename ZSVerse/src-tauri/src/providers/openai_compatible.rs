use super::{errors, ImageGenerationProvider};
use crate::{
    error::AppError,
    image_generation::domain::{
        ImageDelivery, ImageProviderOutput, ImageProviderRequest, ImageProviderResult,
    },
    providers::channel::{endpoint_url, is_dasein_channel, AuthType, ProviderChannel},
};
use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    header::{ACCEPT, USER_AGENT},
    Client, Url,
};
use serde_json::{json, Value};
use std::{collections::BTreeSet, time::Duration};

const MAX_IMAGE_BYTES: usize = 50 * 1024 * 1024;
const IMAGE_REQUEST_TIMEOUT: Duration = Duration::from_secs(600);
const APP_IMAGE_USER_AGENT: &str =
    concat!("xianyu-ai-operations-assistant/", env!("CARGO_PKG_VERSION"));
const DASEIN_IMAGE_USER_AGENT: &str = "codex-image2-api-skill/1.0";

pub struct OpenAICompatibleImageProvider {
    client: Client,
    generation_client: Client,
    channel: ProviderChannel,
    api_key: String,
}

impl OpenAICompatibleImageProvider {
    pub fn new(channel: ProviderChannel, api_key: String) -> Result<Self, AppError> {
        Self::with_timeout(channel, api_key, IMAGE_REQUEST_TIMEOUT)
    }

    fn with_timeout(
        channel: ProviderChannel,
        api_key: String,
        timeout: Duration,
    ) -> Result<Self, AppError> {
        let builder = Client::builder().timeout(timeout);
        #[cfg(test)]
        let builder = builder.no_proxy();
        let client = builder
            .build()
            .map_err(|_| AppError::new("HTTP_CLIENT_ERROR", "m2.errors.networkError", None))?;
        // A configured Images generation is a single potentially billable POST.
        // Keep ordinary download GET behavior on the original client.
        let generation_client = if channel
            .config
            .mvp_image
            .as_ref()
            .is_some_and(|c| c.protocol == "images")
        {
            let builder = Client::builder()
                .timeout(timeout)
                .retry(reqwest::retry::never())
                .redirect(reqwest::redirect::Policy::none());
            #[cfg(test)]
            let builder = builder.no_proxy();
            builder
                .build()
                .map_err(|_| AppError::new("HTTP_CLIENT_ERROR", "m2.errors.networkError", None))?
        } else {
            client.clone()
        };
        Ok(Self {
            client,
            generation_client,
            channel,
            api_key,
        })
    }

    fn endpoint(&self, path: &str) -> Result<String, AppError> {
        endpoint_url(&self.channel.base_url, path)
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

    fn user_agent(&self) -> &'static str {
        if is_dasein_channel(&self.channel) {
            DASEIN_IMAGE_USER_AGENT
        } else {
            APP_IMAGE_USER_AGENT
        }
    }

    async fn download_image(&self, raw_url: &str) -> Result<Vec<u8>, AppError> {
        let url = Url::parse(raw_url).map_err(|_| {
            AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                None,
            )
        })?;
        #[cfg(test)]
        let local_http = url.scheme() == "http"
            && url
                .host_str()
                .is_some_and(|host| host == "localhost" || host == "127.0.0.1");
        #[cfg(not(test))]
        let local_http = false;
        if url.scheme() != "https" && !local_http {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                None,
            ));
        }
        if !local_http && url.host_str().is_some_and(is_private_host) {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                None,
            ));
        }
        let response = self
            .client
            .get(url)
            .header(USER_AGENT, self.user_agent())
            .send()
            .await
            .map_err(|e| download_error(errors::map_image_network_error(e)))?;
        if !response.status().is_success() {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                Some(format!("HTTP {}", response.status().as_u16())),
            ));
        }
        let mime = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let http_status = response.status().as_u16();
        if response
            .content_length()
            .is_some_and(|length| length > MAX_IMAGE_BYTES as u64)
        {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                Some("Image response exceeded 50 MiB".to_owned()),
            ));
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|e| download_error(errors::map_image_network_error(e)))?;
        if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_FAILED",
                "m3.errors.imageDownloadFailed",
                Some("Downloaded image is empty or too large".to_owned()),
            ));
        }
        if !mime.is_empty()
            && !matches!(
                mime.as_str(),
                "image/png" | "image/jpeg" | "image/webp" | "application/octet-stream"
            )
            && image::guess_format(&bytes).is_err()
        {
            return Err(AppError::new(
                "IMAGE_DOWNLOAD_CONTENT_TYPE",
                "m3.errors.imageDownloadFailed",
                None,
            )
            .with_http_metadata(http_status, None));
        }
        Ok(bytes.to_vec())
    }
}

fn download_error(error: AppError) -> AppError {
    AppError::new(
        if error.code == "TIMEOUT" {
            "IMAGE_DOWNLOAD_TIMEOUT"
        } else {
            "IMAGE_DOWNLOAD_FAILED"
        },
        "m3.errors.imageDownloadFailed",
        None,
    )
}

pub(crate) fn image_request_body(request: &ImageProviderRequest) -> Value {
    let mut body = json!({
        "model": request.model,
        "prompt": request.prompt,
        "size": request.size,
        "quality": request.quality.as_str(),
        "n": request.count,
    });
    if request.send_output_format && request.output_format.as_str() != "auto" {
        body["output_format"] = Value::String(request.output_format.as_str().to_owned());
    }
    body
}

fn is_private_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    host.parse::<std::net::IpAddr>()
        .is_ok_and(|address| match address {
            std::net::IpAddr::V4(address) => {
                address.is_private()
                    || address.is_loopback()
                    || address.is_link_local()
                    || address.is_unspecified()
            }
            std::net::IpAddr::V6(address) => {
                address.is_loopback() || address.is_unspecified() || address.is_unique_local()
            }
        })
}

#[async_trait]
impl ImageGenerationProvider for OpenAICompatibleImageProvider {
    async fn generate(
        &self,
        request: &ImageProviderRequest,
    ) -> Result<ImageProviderResult, AppError> {
        if !request.references.is_empty() {
            return Err(AppError::new(
                "IMAGE_REFERENCE_UNSUPPORTED",
                "image.references",
                None,
            ));
        }
        let path = self
            .channel
            .image_generation_path
            .as_deref()
            .ok_or_else(|| {
                AppError::new(
                    "CAPABILITY_NOT_SUPPORTED",
                    "m3.errors.capabilityNotSupported",
                    None,
                )
            })?;
        let body = image_request_body(request);
        let response = self
            .authenticated(self.generation_client.post(self.endpoint(path)?))
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, self.user_agent())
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
            return Err(errors::for_image(error, is_dasein_channel(&self.channel)));
        }
        self.decode_response(response).await
    }
}
impl OpenAICompatibleImageProvider {
    pub(crate) async fn decode_response(
        &self,
        response: reqwest::Response,
    ) -> Result<ImageProviderResult, AppError> {
        let http_status = response.status().as_u16();
        let header_request_id = errors::request_id_from_headers(response.headers());
        let mime = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let safe_mime = if mime.len() < 100
            && mime
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "/.+-_".contains(c))
        {
            mime.clone()
        } else {
            "unavailable".into()
        };
        let parsed = async {
            // Retain compatibility with valid JSON served under an imprecise MIME header.
            // Classify the header only when decoding actually fails; never invent a new schema.
            let payload: Value = response.json().await.map_err(|e| {
                if e.is_timeout() || !e.is_decode() {
                    errors::map_image_network_error(e)
                } else {
                    AppError::new(
                        if !mime.is_empty()
                            && mime != "application/json"
                            && !mime.ends_with("+json")
                        {
                            "IMAGE_RESPONSE_CONTENT_TYPE"
                        } else {
                            "INVALID_RESPONSE_FORMAT"
                        },
                        "m3.errors.invalidResponseFormat",
                        None,
                    )
                }
            })?;
            let request_id = header_request_id
                .clone()
                .or_else(|| errors::request_id_from_payload(&payload));
            let data = payload
                .get("data")
                .and_then(Value::as_array)
                .ok_or_else(|| {
                    AppError::new(
                        "INVALID_RESPONSE_FORMAT",
                        "m3.errors.invalidResponseFormat",
                        None,
                    )
                })?;
            if data.is_empty() {
                return Err(AppError::new(
                    "INVALID_RESPONSE_FORMAT",
                    "m3.errors.invalidResponseFormat",
                    Some("Provider returned no images".to_owned()),
                ));
            }

            let mut images = Vec::with_capacity(data.len());
            let mut delivery_modes = BTreeSet::new();
            let response_mode = self
                .channel
                .config
                .response_mode
                .as_deref()
                .unwrap_or("auto");
            for item in data {
                if let Some(encoded) = item.get("b64_json").and_then(Value::as_str) {
                    if response_mode == "url" {
                        return Err(AppError::new(
                            "INVALID_RESPONSE_FORMAT",
                            "m3.errors.invalidResponseFormat",
                            Some("Channel requires URL image delivery".to_owned()),
                        ));
                    }
                    let bytes = STANDARD.decode(encoded).map_err(|_| {
                        AppError::new("IMAGE_DECODE_FAILED", "m3.errors.imageDecodeFailed", None)
                    })?;
                    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
                        return Err(AppError::new(
                            "IMAGE_DECODE_FAILED",
                            "m3.errors.imageDecodeFailed",
                            Some("Decoded image is empty or too large".to_owned()),
                        ));
                    }
                    delivery_modes.insert("b64_json");
                    images.push(ImageProviderOutput {
                        bytes,
                        delivery: ImageDelivery::Base64,
                    });
                } else if let Some(url) = item.get("url").and_then(Value::as_str) {
                    if response_mode == "b64_json" {
                        return Err(AppError::new(
                            "INVALID_RESPONSE_FORMAT",
                            "m3.errors.invalidResponseFormat",
                            Some("Channel requires b64_json image delivery".to_owned()),
                        ));
                    }
                    delivery_modes.insert("url");
                    images.push(ImageProviderOutput {
                        bytes: self.download_image(url).await?,
                        delivery: ImageDelivery::Url,
                    });
                } else {
                    return Err(AppError::new(
                        "INVALID_RESPONSE_FORMAT",
                        "m3.errors.invalidResponseFormat",
                        Some("Image item has neither b64_json nor url".to_owned()),
                    ));
                }
            }
            Ok(ImageProviderResult {
                response_json_sanitized: json!({
                    "httpStatus": http_status,
                    "requestId": request_id,
                    "imageCount": images.len(),
                    "deliveryModes": delivery_modes,
                })
                .to_string(),
                images,
            })
        }
        .await;
        parsed.map_err(|e: AppError| {
            let stage = if e.code.starts_with("IMAGE_DOWNLOAD") { "download" } else if e.code == "IMAGE_DECODE_FAILED" { "base64_decode" } else { "response_parse" };
            let diagnostic = json!({"stage":stage,"httpStatus":http_status,"contentType":safe_mime,"errorCode":e.code}).to_string();
            // Never retain response bodies, signed download URLs, prompts, credentials or base64.
            let e = if e.http_status.is_none() { e.with_http_metadata(http_status, header_request_id.as_deref()) } else { e };
            e.with_diagnostic(diagnostic)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::channel::channel_templates;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    fn channel_from_template(template_id: &str, base_url: String) -> ProviderChannel {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == template_id)
            .unwrap()
            .channel;
        ProviderChannel {
            id: "test-image".to_owned(),
            role: template.role,
            provider_family: template.provider_family,
            channel_kind: crate::providers::channel::ChannelKind::Custom,
            preset_id: None,
            display_name: template.display_name,
            is_default: true,
            is_enabled: true,
            base_url,
            text_endpoint_path: template.text_endpoint_path,
            image_generation_path: template.image_generation_path,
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

    fn channel(base_url: String) -> ProviderChannel {
        channel_from_template("openai_compatible_image", base_url)
    }

    fn request() -> ImageProviderRequest {
        ImageProviderRequest {
            model: "gpt-image-2".to_owned(),
            prompt: "simple product image".to_owned(),
            size: "1024x1024".to_owned(),
            quality: crate::image_generation::domain::ImageQuality::Low,
            output_format: crate::image_generation::domain::ImageOutputFormat::Png,
            count: 1,
            send_output_format: false,
            route_policy: crate::image_generation::domain::ImageRoutePolicy::DirectOnly,
            references: Vec::new(),
        }
    }

    fn spawn_server(
        response_body: String,
        content_type: &str,
    ) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let content_type = content_type.to_owned();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = vec![0_u8; 32 * 1024];
            let length = stream.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..length]).into_owned();
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response_body}",
                response_body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            request
        });
        (format!("http://{address}"), handle)
    }

    fn spawn_error_server(status: u16, body: String) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0_u8; 4096];
            let _ = stream.read(&mut buffer);
            let reason = if status == 401 {
                "Unauthorized"
            } else {
                "Error"
            };
            let response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nX-Request-Id: test-request-{status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
        });
        format!("http://{address}")
    }

    #[test]
    fn single_post_policy_keeps_original_download_get_redirect_behavior() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let destination = format!("{base}/original.png");
        let server = thread::spawn(move || {
            for index in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut buffer = [0; 4096];
                let n = stream.read(&mut buffer).unwrap();
                let raw = String::from_utf8_lossy(&buffer[..n]).to_lowercase();
                assert!(raw.starts_with("get "));
                assert!(!raw.contains("authorization"));
                if index == 0 {
                    write!(stream,"HTTP/1.1 302 Found\r\nLocation: {destination}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                } else {
                    write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 14\r\nConnection: close\r\n\r\noriginal-bytes").unwrap();
                }
            }
        });
        let mut channel = channel(base.clone());
        channel.config.mvp_image = Some(crate::providers::channel::UnifiedImageConfig {
            endpoint: format!("{base}/images/generations"),
            model: "gpt-image-2".into(),
            protocol: "images".into(),
            host_model: String::new(),
            preferences: None,
        });
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel,
            "mock-only".into(),
            Duration::from_secs(3),
        )
        .unwrap();
        let bytes =
            tauri::async_runtime::block_on(provider.download_image(&format!("{base}/redirect")))
                .unwrap();
        server.join().unwrap();
        assert_eq!(bytes, b"original-bytes");
    }

    #[test]
    fn high_quality_failure_never_replays_downgrades_or_follows_redirects() {
        for status in [400, 403, 307] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let location = format!("{base}/unexpected");
            let server = thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0; 4096];
                let payload = loop {
                    let n = stream.read(&mut buffer).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buffer[..n]);
                    if let Some(end) = bytes.windows(4).position(|v| v == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&bytes[..end]);
                        let len: usize = headers
                            .lines()
                            .find_map(|l| {
                                l.to_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse().unwrap())
                            })
                            .unwrap();
                        if bytes.len() >= end + 4 + len {
                            break serde_json::from_slice::<Value>(&bytes[end + 4..end + 4 + len])
                                .unwrap();
                        }
                    }
                };
                assert_eq!(payload["quality"], "high");
                assert_eq!(payload["size"], "1152x1536");
                assert_eq!(payload["n"], 1);
                let body = r#"{"error":{"message":"quality not permitted for this account","type":"permission_error"}}"#;
                write!(stream,"HTTP/1.1 {status} Error\r\nContent-Type: application/json\r\nX-Request-Id: local-quality-test\r\nLocation: {location}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
                drop(stream);
                listener
            });
            let mut channel = channel(base.clone());
            channel.config.mvp_image = Some(crate::providers::channel::UnifiedImageConfig {
                endpoint: format!("{base}/images/generations"),
                model: "gpt-image-2".into(),
                protocol: "images".into(),
                host_model: String::new(),
                preferences: None,
            });
            let provider = OpenAICompatibleImageProvider::with_timeout(
                channel,
                "mock-only".into(),
                Duration::from_secs(1),
            )
            .unwrap();
            let mut req = request();
            req.quality = crate::image_generation::domain::ImageQuality::High;
            req.size = "1152x1536".into();
            let error = tauri::async_runtime::block_on(provider.generate(&req)).unwrap_err();
            assert_eq!(error.http_status, Some(status));
            assert_eq!(error.request_id.as_deref(), Some("local-quality-test"));
            let listener = server.join().unwrap();
            listener.set_nonblocking(true).unwrap();
            assert_eq!(
                listener.accept().unwrap_err().kind(),
                std::io::ErrorKind::WouldBlock
            );
            assert_eq!(
                req.quality,
                crate::image_generation::domain::ImageQuality::High
            );
        }
    }

    #[test]
    fn compatible_images_payload_and_b64_response_are_supported() {
        let encoded = STANDARD.encode(b"image-bytes");
        let (base_url, handle) = spawn_server(
            json!({ "data": [{ "b64_json": encoded }] }).to_string(),
            "application/json",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let result = tauri::async_runtime::block_on(provider.generate(&request())).unwrap();
        let raw_request = handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"image-bytes");
        assert!(raw_request.contains("POST /v1/images/generations"));
        let (headers, raw_body) = raw_request.split_once("\r\n\r\n").unwrap();
        let headers = headers.to_ascii_lowercase();
        assert!(headers.contains("authorization: bearer test-secret"));
        assert!(headers.contains("accept: application/json"));
        assert!(headers.contains(&format!("user-agent: {APP_IMAGE_USER_AGENT}")));
        let body: Value = serde_json::from_str(raw_body).unwrap();
        assert_eq!(
            body,
            json!({
                "model": "gpt-image-2",
                "prompt": request().prompt,
                "size": "1024x1024",
                "quality": "low",
                "n": 1,
            })
        );
        for unsupported in ["output_format", "response_format", "moderation"] {
            assert!(body.get(unsupported).is_none());
        }
    }

    #[test]
    fn custom_response_mode_rejects_an_unexpected_delivery() {
        let (base_url, handle) = spawn_server(
            json!({ "data": [{ "url": "https://example.com/image.png" }] }).to_string(),
            "application/json",
        );
        let mut configured = channel(base_url);
        configured.config.response_mode = Some("b64_json".to_owned());
        let provider = OpenAICompatibleImageProvider::with_timeout(
            configured,
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        let _ = handle.join();
        assert_eq!(error.code, "INVALID_RESPONSE_FORMAT");
    }

    #[test]
    fn dasein_direct_transport_uses_images_endpoint_and_parity_user_agent() {
        let encoded = STANDARD.encode(b"dasein-direct-image");
        let (base_url, handle) = spawn_server(
            json!({ "data": [{ "b64_json": encoded }] }).to_string(),
            "application/json",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel_from_template("daseinai_image", base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let result = tauri::async_runtime::block_on(provider.generate(&request())).unwrap();
        let raw_request = handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"dasein-direct-image");
        assert!(raw_request.contains("POST /images/generations"));
        assert!(raw_request
            .to_ascii_lowercase()
            .contains(&format!("user-agent: {DASEIN_IMAGE_USER_AGENT}")));
    }

    #[test]
    fn openai_official_contract_keeps_its_endpoint_and_output_format() {
        let encoded = STANDARD.encode(b"official-image");
        let (base_url, handle) = spawn_server(
            json!({ "data": [{ "b64_json": encoded }] }).to_string(),
            "application/json",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel_from_template("openai_official_image", base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let mut official_request = request();
        official_request.model = "gpt-image-2".to_owned();
        official_request.size = "1024x1024".to_owned();
        official_request.send_output_format = true;
        let result = tauri::async_runtime::block_on(provider.generate(&official_request)).unwrap();
        let raw_request = handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"official-image");
        assert!(raw_request.contains("POST /v1/images/generations"));
        let (_, raw_body) = raw_request.split_once("\r\n\r\n").unwrap();
        let body: Value = serde_json::from_str(raw_body).unwrap();
        assert_eq!(
            body.get("output_format").and_then(Value::as_str),
            Some("png")
        );
        assert!(raw_request
            .to_ascii_lowercase()
            .contains(&format!("user-agent: {APP_IMAGE_USER_AGENT}")));
    }

    #[test]
    fn url_response_downloads_without_forwarding_authorization() {
        let image_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let image_address = image_listener.local_addr().unwrap();
        let image_handle = thread::spawn(move || {
            let (mut stream, _) = image_listener.accept().unwrap();
            let mut buffer = vec![0_u8; 4096];
            let length = stream.read(&mut buffer).unwrap();
            let request = String::from_utf8_lossy(&buffer[..length]).into_owned();
            let body = b"downloaded-image";
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            stream.write_all(body).unwrap();
            request
        });
        let (base_url, api_handle) = spawn_server(
            json!({ "data": [{ "url": format!("http://{image_address}/image.png") }] }).to_string(),
            "application/json",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(base_url),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let result = tauri::async_runtime::block_on(provider.generate(&request())).unwrap();
        api_handle.join().unwrap();
        let download_request = image_handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"downloaded-image");
        let download_request = download_request.to_ascii_lowercase();
        assert!(!download_request.contains("authorization"));
        assert!(download_request.contains(&format!("user-agent: {APP_IMAGE_USER_AGENT}")));
    }

    #[test]
    fn maps_invalid_key_and_upstream_failures() {
        let unauthorized = spawn_error_server(
            401,
            json!({"error":{"code":"invalid_api_key","message":"invalid key"}}).to_string(),
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(unauthorized),
            "invalid-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "INVALID_API_KEY");
        assert_eq!(error.message_key, "m3.errors.invalidApiKey");

        let forbidden = spawn_error_server(502, "Upstream access forbidden".to_owned());
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(forbidden),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "UPSTREAM_ACCESS_FORBIDDEN");
        assert_eq!(error.message_key, "m3.errors.upstreamAccessForbidden");
        assert_eq!(
            error.detail.as_deref(),
            Some("request id: test-request-502")
        );
        assert!(error
            .diagnostic
            .as_deref()
            .unwrap()
            .contains("Upstream access forbidden"));

        let unavailable = spawn_error_server(
            502,
            json!({"error":{"message":"Upstream service temporarily unavailable","type":"upstream_error"}})
                .to_string(),
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(unavailable),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "UPSTREAM_UNAVAILABLE");
        assert_eq!(
            error.message_key,
            "m3.errors.upstreamTemporarilyUnavailable"
        );
        assert_eq!(
            error.detail.as_deref(),
            Some("request id: test-request-502")
        );

        let unavailable = spawn_error_server(
            503,
            json!({"error":{"message":"Upstream service temporarily unavailable","type":"upstream_error"}})
                .to_string(),
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(unavailable),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "UPSTREAM_UNAVAILABLE");
        assert_eq!(
            error.message_key,
            "m3.errors.upstreamTemporarilyUnavailable"
        );
        assert_eq!(
            error.detail.as_deref(),
            Some("request id: test-request-503")
        );
    }

    #[test]
    fn v161_invalid_json_base64_and_content_type_have_distinct_diagnostics() {
        for (body, mime, code) in [
            (
                json!({"output_text":"正向提示词、负面提示词、建议参数"}).to_string(),
                "application/json",
                "INVALID_RESPONSE_FORMAT",
            ),
            (
                "正向提示词、负面提示词、建议参数".to_owned(),
                "text/plain",
                "IMAGE_RESPONSE_CONTENT_TYPE",
            ),
            (
                "<html>gateway error</html>".to_owned(),
                "text/html",
                "IMAGE_RESPONSE_CONTENT_TYPE",
            ),
            (
                "{truncated".to_owned(),
                "application/json",
                "INVALID_RESPONSE_FORMAT",
            ),
            (
                json!({"data":[]}).to_string(),
                "application/json",
                "INVALID_RESPONSE_FORMAT",
            ),
            (
                json!({"data":[{"b64_json":"not base64!"}]}).to_string(),
                "application/json",
                "IMAGE_DECODE_FAILED",
            ),
        ] {
            let (url, handle) = spawn_server(body, mime);
            let provider = OpenAICompatibleImageProvider::with_timeout(
                channel(url),
                "must-not-log-secret".into(),
                Duration::from_secs(2),
            )
            .unwrap();
            let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
            handle.join().unwrap();
            assert_eq!(error.code, code);
            assert_eq!(error.http_status, Some(200));
            let diagnostic = error.diagnostic.unwrap();
            assert!(diagnostic.contains("contentType"));
            assert!(!diagnostic.contains("must-not-log-secret"));
            assert!(!diagnostic.contains("gateway error"));
        }
    }
    #[test]
    fn v161_valid_json_with_imprecise_mime_remains_compatible() {
        let (url, handle) = spawn_server(
            json!({"data":[{"b64_json":STANDARD.encode(b"image bytes")}]}).to_string(),
            "text/plain",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(url),
            "test-secret".into(),
            Duration::from_secs(2),
        )
        .unwrap();
        let result = tauri::async_runtime::block_on(provider.generate(&request())).unwrap();
        handle.join().unwrap();
        assert_eq!(result.images[0].bytes, b"image bytes");
    }
    #[test]
    fn v161_http_auth_quota_rate_limit_and_server_errors_are_distinct() {
        for (status, body, code) in [
            (
                401,
                json!({"error":{"code":"invalid_api_key"}}),
                "INVALID_API_KEY",
            ),
            (
                403,
                json!({"error":{"message":"permission denied"}}),
                "FORBIDDEN",
            ),
            (
                402,
                json!({"error":{"message":"payment needed"}}),
                "BILLING_OR_QUOTA",
            ),
            (
                429,
                json!({"error":{"code":"insufficient_quota"}}),
                "BILLING_OR_QUOTA",
            ),
            (429, json!({"error":{"code":"rate_limit"}}), "RATE_LIMITED"),
            (
                500,
                json!({"error":{"message":"internal error"}}),
                "UPSTREAM_UNAVAILABLE",
            ),
            (
                504,
                json!({"error":{"message":"gateway timeout"}}),
                "TIMEOUT",
            ),
        ] {
            let url = spawn_error_server(status, body.to_string());
            let provider = OpenAICompatibleImageProvider::with_timeout(
                channel(url),
                "test-secret".into(),
                Duration::from_secs(2),
            )
            .unwrap();
            let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
            assert_eq!(error.code, code);
            assert_eq!(error.http_status, Some(status));
        }
    }
    #[test]
    fn v161_download_errors_remain_download_errors_and_do_not_retry_generation() {
        let refused = {
            let socket = TcpListener::bind("127.0.0.1:0").unwrap();
            format!("http://{}", socket.local_addr().unwrap())
        };
        for (download_url, expected) in [
            (
                spawn_error_server(403, "forbidden download".into()),
                "IMAGE_DOWNLOAD_FAILED",
            ),
            (refused.clone(), "IMAGE_DOWNLOAD_TIMEOUT"),
        ] {
            let (url, handle) = spawn_server(
                json!({"data":[{"url":download_url}]}).to_string(),
                "application/json",
            );
            let provider = OpenAICompatibleImageProvider::with_timeout(
                channel(url),
                "test-secret".into(),
                Duration::from_secs(2),
            )
            .unwrap();
            let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
            handle.join().unwrap();
            if download_url == refused {
                assert!(matches!(
                    error.code.as_str(),
                    "IMAGE_DOWNLOAD_FAILED" | "IMAGE_DOWNLOAD_TIMEOUT"
                ));
            } else {
                assert_eq!(error.code, expected);
            }
            assert!(error.diagnostic.unwrap().contains("download"));
        }
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(refused),
            "test-secret".into(),
            Duration::from_secs(1),
        )
        .unwrap();
        assert!(matches!(
            tauri::async_runtime::block_on(provider.generate(&request()))
                .unwrap_err()
                .code
                .as_str(),
            "NETWORK_ERROR" | "TIMEOUT"
        ));
        let (download_url, download_handle) =
            spawn_server("<html>not an image</html>".into(), "text/html");
        let (url, handle) = spawn_server(
            json!({"data":[{"url":download_url}]}).to_string(),
            "application/json",
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(url),
            "test-secret".into(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        handle.join().unwrap();
        download_handle.join().unwrap();
        assert_eq!(error.code, "IMAGE_DOWNLOAD_CONTENT_TYPE");
    }

    #[test]
    fn maps_model_size_and_timeout_for_image_channels() {
        let model = spawn_error_server(
            400,
            json!({"error":{"code":"model_not_found","message":"model not found"}}).to_string(),
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(model),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "MODEL_NOT_FOUND");
        assert_eq!(error.message_key, "m3.errors.imageModelNotFound");

        let size = spawn_error_server(
            400,
            json!({"error":{"code":"invalid_size","message":"size is unavailable"}}).to_string(),
        );
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(size),
            "test-secret".to_owned(),
            Duration::from_secs(2),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "SIZE_MISMATCH");
        assert_eq!(error.message_key, "m3.errors.sizeMismatch");

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        thread::spawn(move || {
            let (_stream, _) = listener.accept().unwrap();
            thread::sleep(Duration::from_millis(150));
        });
        let provider = OpenAICompatibleImageProvider::with_timeout(
            channel(format!("http://{address}")),
            "test-secret".to_owned(),
            Duration::from_millis(20),
        )
        .unwrap();
        let error = tauri::async_runtime::block_on(provider.generate(&request())).unwrap_err();
        assert_eq!(error.code, "TIMEOUT");
        assert_eq!(error.message_key, "m3.errors.imageNetworkError");
    }
}
