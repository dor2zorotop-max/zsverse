use super::{errors, AIProviderConfig, TextProvider};
use crate::{
    ai::domain::{StructuredTextRequest, StructuredTextResult, TokenUsage},
    error::AppError,
    models::ProviderTestResult,
};
use async_trait::async_trait;
use reqwest::{Client, Response};
use serde_json::{json, Value};
use std::time::Duration;

pub struct OpenAIProvider {
    client: Client,
    config: AIProviderConfig,
    api_key: String,
    attempts: u8,
}

impl OpenAIProvider {
    pub fn single_request(config: AIProviderConfig, api_key: String) -> Result<Self, AppError> {
        let mut provider = Self::with_timeout(config, api_key, Duration::from_secs(180))?;
        provider.attempts = 1;
        Ok(provider)
    }
    pub fn new(config: AIProviderConfig, api_key: String) -> Result<Self, AppError> {
        Self::with_timeout(config, api_key, Duration::from_secs(60))
    }

    fn with_timeout(
        config: AIProviderConfig,
        api_key: String,
        timeout: Duration,
    ) -> Result<Self, AppError> {
        let builder = Client::builder().timeout(timeout);
        #[cfg(test)]
        let builder = builder.no_proxy();
        let client = builder
            .build()
            .map_err(|_| AppError::new("HTTP_CLIENT_ERROR", "m2.errors.networkError", None))?;
        Ok(Self {
            client,
            config,
            api_key,
            attempts: 2,
        })
    }

    fn endpoint(&self, path: &str) -> Result<String, AppError> {
        crate::providers::channel::endpoint_url(&self.config.base_url, path)
    }

    fn authenticated(&self, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match self.config.auth_header_name.as_deref() {
            Some(header) => request.header(header, &self.api_key),
            None => request.bearer_auth(&self.api_key),
        }
    }

    async fn send_structured_request(
        &self,
        request: &StructuredTextRequest,
    ) -> Result<Response, AppError> {
        let body = if self.config.api_protocol == "chat_completions" {
            json!({
                "model": request.model,
                "messages": [{"role":"system","content":request.instructions},{"role":"user","content":request.input}],
                "response_format": {"type":"json_object"},
                "max_tokens": request.max_output_tokens,
            })
        } else {
            json!({
                "model": request.model,
                "instructions": request.instructions,
                "input": [{
                    "role": "user",
                    "content": [{ "type": "input_text", "text": request.input }]
                }],
                "text": {
                    "format": {
                        "type": "json_schema",
                        "name": request.schema_name,
                        "schema": request.schema,
                        "strict": true
                    }
                },
                "max_output_tokens": request.max_output_tokens,
                "store": false
            })
        };

        for attempt in 0..self.attempts {
            match self
                .authenticated(
                    self.client
                        .post(self.endpoint(&self.config.text_endpoint_path)?),
                )
                .json(&body)
                .send()
                .await
            {
                Ok(response)
                    if response.status().is_server_error() && attempt + 1 < self.attempts =>
                {
                    continue
                }
                Ok(response) => return Ok(response),
                Err(error) if attempt + 1 < self.attempts => {
                    if error.is_builder() {
                        return Err(errors::map_network_error(error));
                    }
                }
                Err(error) => return Err(errors::map_network_error(error)),
            }
        }
        Err(AppError::new(
            "NETWORK_ERROR",
            "m2.errors.networkError",
            None,
        ))
    }
}

#[async_trait]
impl TextProvider for OpenAIProvider {
    async fn test_connection(&self) -> Result<ProviderTestResult, AppError> {
        let response = self
            .authenticated(self.client.get(self.endpoint(&self.config.models_path)?))
            .send()
            .await
            .map_err(errors::map_network_error)?;
        if matches!(response.status().as_u16(), 404 | 405) {
            return Ok(ProviderTestResult {
                success: true,
                message: "Provider is configured; model listing endpoint is not supported"
                    .to_owned(),
                output: None,
            });
        }
        if !response.status().is_success() {
            return Err(
                errors::map_http_error(response, errors::UnauthorizedCode::Unauthorized).await,
            );
        }
        Ok(ProviderTestResult {
            success: true,
            message: "OpenAI connection verified".to_owned(),
            output: None,
        })
    }

    async fn test_text(&self, prompt: &str) -> Result<ProviderTestResult, AppError> {
        let prompt = prompt.trim();
        if prompt.is_empty() || prompt.len() > 2_000 {
            return Err(AppError::invalid_input(
                "Test prompt must be 1-2000 characters",
            ));
        }
        let body = if self.config.api_protocol == "chat_completions" {
            json!({
                "model": self.config.operations_model,
                "messages": [{"role": "user", "content": prompt}],
                "max_tokens": 256
            })
        } else {
            json!({
                "model": self.config.operations_model,
                "input": prompt,
                "max_output_tokens": 256,
                "store": false
            })
        };
        let response = self
            .authenticated(
                self.client
                    .post(self.endpoint(&self.config.text_endpoint_path)?),
            )
            .json(&body)
            .send()
            .await
            .map_err(errors::map_network_error)?;
        if !response.status().is_success() {
            return Err(
                errors::map_http_error(response, errors::UnauthorizedCode::Unauthorized).await,
            );
        }
        let payload: Value = response.json().await.map_err(|_| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                None,
            )
        })?;
        let output = extract_output_text(&payload).ok_or_else(|| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                None,
            )
        })?;
        Ok(ProviderTestResult {
            success: true,
            message: "Text generation completed".to_owned(),
            output: Some(output),
        })
    }

    async fn generate_structured(
        &self,
        request: &StructuredTextRequest,
    ) -> Result<StructuredTextResult, AppError> {
        let response = self.send_structured_request(request).await?;
        if !response.status().is_success() {
            return Err(
                errors::map_http_error(response, errors::UnauthorizedCode::Unauthorized).await,
            );
        }
        let request_id = response
            .headers()
            .get("x-request-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let payload: Value = response.json().await.map_err(|_| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                None,
            )
        })?;
        if let Some(refusal) = extract_refusal(&payload) {
            return Err(AppError::new(
                "REFUSAL",
                "m2.errors.aiRefused",
                Some(errors::sanitize_detail(&refusal)),
            ));
        }
        let output_text = extract_output_text(&payload).ok_or_else(|| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                None,
            )
        })?;
        let output = serde_json::from_str(&output_text).map_err(|_| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                None,
            )
        })?;
        Ok(StructuredTextResult {
            output,
            usage: extract_usage(&payload),
            request_id,
        })
    }
}

fn extract_output_text(payload: &Value) -> Option<String> {
    if let Some(value) = payload.get("output_text").and_then(Value::as_str) {
        return Some(value.to_owned());
    }
    if let Some(value) = payload
        .pointer("/choices/0/message/content")
        .and_then(Value::as_str)
    {
        return Some(value.to_owned());
    }
    payload
        .get("output")?
        .as_array()?
        .iter()
        .flat_map(|item| {
            item.get("content")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .find_map(|content| {
            (content.get("type").and_then(Value::as_str) == Some("output_text"))
                .then(|| {
                    content
                        .get("text")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .flatten()
        })
}

fn extract_refusal(payload: &Value) -> Option<String> {
    payload
        .get("output")?
        .as_array()?
        .iter()
        .flat_map(|item| {
            item.get("content")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
        })
        .find_map(|content| {
            (content.get("type").and_then(Value::as_str) == Some("refusal"))
                .then(|| {
                    content
                        .get("refusal")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .flatten()
        })
}

fn extract_usage(payload: &Value) -> TokenUsage {
    let usage = payload.get("usage");
    TokenUsage {
        input_tokens: usage
            .and_then(|value| value.get("input_tokens"))
            .and_then(Value::as_i64),
        output_tokens: usage
            .and_then(|value| value.get("output_tokens"))
            .and_then(Value::as_i64),
        total_tokens: usage
            .and_then(|value| value.get("total_tokens"))
            .and_then(Value::as_i64),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
        time::Duration,
    };

    struct StubResponse {
        status: u16,
        body: String,
        delay: Duration,
    }

    fn spawn_server(responses: Vec<StubResponse>) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        thread::spawn(move || {
            for stub in responses {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = [0_u8; 8_192];
                let _ = stream.read(&mut request);
                thread::sleep(stub.delay);
                let status_text = match stub.status {
                    200 => "OK",
                    401 => "Unauthorized",
                    429 => "Too Many Requests",
                    500 => "Internal Server Error",
                    _ => "Error",
                };
                let response = format!(
                    "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-Request-Id: test-request-id\r\nConnection: close\r\n\r\n{}",
                    stub.status,
                    status_text,
                    stub.body.len(),
                    stub.body
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });
        format!("http://{address}")
    }

    fn request() -> StructuredTextRequest {
        StructuredTextRequest {
            model: "test-model".to_owned(),
            instructions: "test".to_owned(),
            input: "test".to_owned(),
            schema_name: "test_schema".to_owned(),
            schema: json!({ "type": "object" }),
            max_output_tokens: 100,
        }
    }

    fn provider(base_url: String, timeout: Duration) -> OpenAIProvider {
        OpenAIProvider::with_timeout(
            AIProviderConfig {
                provider: "openai".to_owned(),
                operations_model: "test-model".to_owned(),
                advanced_model: "test-model".to_owned(),
                image_model: "test-image".to_owned(),
                base_url,
                text_endpoint_path: "/v1/responses".to_owned(),
                models_path: "/v1/models".to_owned(),
                api_protocol: "responses".to_owned(),
                auth_header_name: None,
            },
            "test-key-not-real".to_owned(),
            timeout,
        )
        .unwrap()
    }

    fn success_body() -> String {
        json!({
            "output": [{
                "content": [{
                    "type": "output_text",
                    "text": "{\"ok\":true}"
                }]
            }],
            "usage": { "input_tokens": 10, "output_tokens": 20, "total_tokens": 30 }
        })
        .to_string()
    }

    #[test]
    fn extracts_text_from_responses_api_shape() {
        let payload = json!({
            "output": [{"content": [{"type": "output_text", "text": "ok"}]}]
        });
        assert_eq!(extract_output_text(&payload).as_deref(), Some("ok"));
    }

    #[test]
    fn maps_401_to_unauthorized() {
        let base = spawn_server(vec![StubResponse {
            status: 401,
            body: json!({"error":{"code":"invalid_api_key","message":"bad key"}}).to_string(),
            delay: Duration::ZERO,
        }]);
        let error = tauri::async_runtime::block_on(
            provider(base, Duration::from_secs(1)).generate_structured(&request()),
        )
        .unwrap_err();
        assert_eq!(error.code, "UNAUTHORIZED");
    }

    #[test]
    fn maps_429_to_rate_limited() {
        let base = spawn_server(vec![StubResponse {
            status: 429,
            body: json!({"error":{"code":"rate_limit_exceeded","message":"slow down"}}).to_string(),
            delay: Duration::ZERO,
        }]);
        let error = tauri::async_runtime::block_on(
            provider(base, Duration::from_secs(1)).generate_structured(&request()),
        )
        .unwrap_err();
        assert_eq!(error.code, "RATE_LIMITED");
    }

    #[test]
    fn retries_one_transient_500() {
        let base = spawn_server(vec![
            StubResponse {
                status: 500,
                body: json!({"error":{"code":"server_error","message":"temporary"}}).to_string(),
                delay: Duration::ZERO,
            },
            StubResponse {
                status: 200,
                body: success_body(),
                delay: Duration::ZERO,
            },
        ]);
        let result = tauri::async_runtime::block_on(
            provider(base, Duration::from_secs(1)).generate_structured(&request()),
        )
        .unwrap();
        assert_eq!(result.output["ok"], true);
    }

    #[test]
    fn maps_timeout() {
        let base = spawn_server(vec![
            StubResponse {
                status: 200,
                body: success_body(),
                delay: Duration::from_millis(150),
            },
            StubResponse {
                status: 200,
                body: success_body(),
                delay: Duration::from_millis(150),
            },
        ]);
        let error = tauri::async_runtime::block_on(
            provider(base, Duration::from_millis(30)).generate_structured(&request()),
        )
        .unwrap_err();
        assert_eq!(error.code, "TIMEOUT");
    }

    #[test]
    fn mvp_single_request_timeout_never_returns_synthetic_content() {
        let base = spawn_server(vec![StubResponse {
            status: 200,
            body: success_body(),
            delay: Duration::from_millis(150),
        }]);
        let mut client = provider(base, Duration::from_millis(25));
        client.attempts = 1;
        let error =
            tauri::async_runtime::block_on(client.generate_structured(&request())).unwrap_err();
        assert_eq!(error.code, "TIMEOUT");
    }

    #[test]
    fn rejects_malformed_structured_output() {
        let base = spawn_server(vec![StubResponse {
            status: 200,
            body: json!({
                "output": [{"content": [{"type": "output_text", "text": "not-json"}]}]
            })
            .to_string(),
            delay: Duration::ZERO,
        }]);
        let error = tauri::async_runtime::block_on(
            provider(base, Duration::from_secs(1)).generate_structured(&request()),
        )
        .unwrap_err();
        assert_eq!(error.code, "INVALID_STRUCTURED_OUTPUT");
    }

    #[test]
    fn maps_model_refusal() {
        let base = spawn_server(vec![StubResponse {
            status: 200,
            body: json!({
                "output": [{"content": [{"type": "refusal", "refusal": "Cannot assist"}]}]
            })
            .to_string(),
            delay: Duration::ZERO,
        }]);
        let error = tauri::async_runtime::block_on(
            provider(base, Duration::from_secs(1)).generate_structured(&request()),
        )
        .unwrap_err();
        assert_eq!(error.code, "REFUSAL");
    }
}
