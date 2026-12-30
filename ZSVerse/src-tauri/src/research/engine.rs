use crate::{
    error::AppError,
    providers::channel::{
        endpoint_url, AuthType, ChannelRole, ProviderChannel, ProviderFamily,
        ResearchCapabilityStatus, ResearchProtocol,
    },
    research::{
        domain::{
            ResearchProviderCapabilities, ResearchProviderMetadata, ResearchRequest,
            ResearchResponse, ResearchResultDraft, ResearchSourceType,
        },
        planner::ResearchQueryPlanner,
        provider::ResearchProvider,
    },
};
use async_trait::async_trait;
use chrono::Utc;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CredentialState {
    Configured,
    Missing,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedResearchChannel {
    pub channel_id: String,
    pub display_name: String,
    pub provider_family: ProviderFamily,
    pub base_url: String,
    pub endpoint: String,
    pub final_url: String,
    pub model: String,
    pub auth_type: AuthType,
    pub research_protocol: ResearchProtocol,
    pub capability_status: ResearchCapabilityStatus,
    pub credential_state: CredentialState,
    pub timeout_ms: u64,
    pub auth_header_name: Option<String>,
    pub send_store: bool,
}
impl ResolvedResearchChannel {
    pub fn from_channel(
        channel: &ProviderChannel,
        credential_configured: bool,
    ) -> Result<Self, AppError> {
        if !matches!(channel.role, ChannelRole::Text | ChannelRole::Research)
            || !channel.is_enabled
            || !channel.capabilities.supports_web_search
        {
            return Err(research_error("RESEARCH_CAPABILITY_NOT_ENABLED"));
        }
        let protocol = channel
            .capabilities
            .research_protocol
            .ok_or_else(|| research_error("RESEARCH_CAPABILITY_NOT_ENABLED"))?;
        if protocol != ResearchProtocol::OpenaiResponsesWebSearch {
            return Err(research_error("WEB_SEARCH_NOT_SUPPORTED"));
        }
        if channel.default_model.trim().is_empty() {
            return Err(AppError::invalid_input("Research model is required"));
        }
        if let Some(name) = channel.config.auth_header_name.as_deref() {
            let name = reqwest::header::HeaderName::from_bytes(name.as_bytes())
                .map_err(|_| AppError::invalid_input("Invalid authentication header"))?;
            if [
                "host",
                "cookie",
                "content-length",
                "content-type",
                "connection",
                "transfer-encoding",
            ]
            .contains(&name.as_str())
            {
                return Err(AppError::invalid_input("Reserved authentication header"));
            }
        }
        let endpoint = channel
            .text_endpoint_path
            .clone()
            .ok_or_else(|| AppError::invalid_input("Research endpoint is required"))?;
        Ok(Self {
            channel_id: channel.id.clone(),
            display_name: channel.display_name.clone(),
            provider_family: channel.provider_family,
            base_url: channel.base_url.clone(),
            final_url: endpoint_url(&channel.base_url, &endpoint)?,
            endpoint,
            model: channel.default_model.clone(),
            auth_type: channel.auth_type,
            research_protocol: protocol,
            capability_status: channel.capabilities.research_capability_status,
            credential_state: if credential_configured {
                CredentialState::Configured
            } else {
                CredentialState::Missing
            },
            timeout_ms: channel
                .config
                .timeout_ms
                .unwrap_or(60_000)
                .clamp(1_000, 120_000),
            auth_header_name: channel.config.auth_header_name.clone(),
            send_store: channel.provider_family == ProviderFamily::OpenaiOfficial
                || channel.config.research_send_store != Some(false),
        })
    }
}
pub struct ResponsesWebSearchEngine {
    resolved: ResolvedResearchChannel,
    api_key: String,
    client: Client,
}
impl ResponsesWebSearchEngine {
    pub fn new(
        channel: &ProviderChannel,
        api_key: String,
        credential_configured: bool,
    ) -> Result<Self, AppError> {
        let resolved = ResolvedResearchChannel::from_channel(channel, credential_configured)?;
        if api_key.trim().is_empty() {
            return Err(research_error("API_KEY_NOT_CONFIGURED"));
        }
        let builder = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_millis(resolved.timeout_ms));
        #[cfg(test)]
        let builder = builder.no_proxy();
        let client = builder
            .build()
            .map_err(|_| research_error("NETWORK_ERROR"))?;
        Ok(Self {
            resolved,
            api_key,
            client,
        })
    }
    pub fn request_body(&self, query: &str) -> Value {
        let mut body = json!({
            "model":self.resolved.model, "tools":[{"type":"web_search"}],
            "tool_choice":{"type":"web_search"}, "include":["web_search_call.action.sources"],
            "parallel_tool_calls":false, "input":query
        });
        if self.resolved.send_store {
            body["store"] = json!(false);
        }
        body
    }
    async fn send_query(
        &self,
        query: &str,
    ) -> Result<
        (
            Vec<ResearchResultDraft>,
            Vec<ResearchCitation>,
            Option<String>,
        ),
        AppError,
    > {
        // Exactly one HTTP request per query; never retry an ambiguous paid execution.
        let request = self
            .client
            .post(&self.resolved.final_url)
            .json(&self.request_body(query));
        let request = match self.resolved.auth_type {
            AuthType::Bearer => request.bearer_auth(&self.api_key),
            AuthType::ApiKeyHeader => request.header(
                self.resolved
                    .auth_header_name
                    .as_deref()
                    .unwrap_or("x-api-key"),
                &self.api_key,
            ),
        };
        let mut response = request.send().await.map_err(network_error)?;
        let status = response.status().as_u16();
        let mut request_id = ["x-request-id", "request-id", "x-trace-id"]
            .iter()
            .find_map(|key| response.headers().get(*key)?.to_str().ok())
            .and_then(|v| safe_request_id(v, &self.api_key));
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            if bytes.len() + chunk.len() > 2_000_000 {
                return Err(error_with_metadata("INVALID_RESPONSE", status, request_id));
            }
            bytes.extend_from_slice(&chunk);
        }
        let payload: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if request_id.is_none() {
            request_id = payload
                .get("request_id")
                .and_then(Value::as_str)
                .and_then(|v| safe_request_id(v, &self.api_key));
        }
        if !(200..300).contains(&status) {
            return Err(error_with_metadata(
                map_status(status, &payload),
                status,
                request_id,
            ));
        }
        let (results, citations) =
            ResponsesWebSearchParser::parse(query, &Utc::now().to_rfc3339(), &payload)
                .map_err(|e| error_with_metadata(&e.code, status, request_id.clone()))?;
        Ok((results, citations, request_id))
    }
}
#[async_trait]
impl ResearchProvider for ResponsesWebSearchEngine {
    fn capabilities(&self) -> ResearchProviderCapabilities {
        ResearchProviderCapabilities {
            supports_web_search: true,
            research_protocol: Some(self.resolved.research_protocol),
        }
    }
    fn provider_metadata(&self) -> ResearchProviderMetadata {
        ResearchProviderMetadata {
            provider_family: self.resolved.provider_family,
            provider_channel_id: Some(self.resolved.channel_id.clone()),
            display_name: self.resolved.display_name.clone(),
        }
    }
    async fn search(&self, request: &ResearchRequest) -> Result<ResearchResponse, AppError> {
        let started_at = Utc::now().to_rfc3339();
        let queries = ResearchQueryPlanner::plan(request)?;
        let mut results = Vec::new();
        let mut citations = Vec::new();
        let mut request_id = None;
        for query in &queries {
            let (mut sources, mut refs, rid) = match self.send_query(query).await {
                Ok(result) => result,
                Err(error) if error.code == "NO_RESEARCH_RESULTS" => continue,
                Err(error) => return Err(error),
            };
            sources.retain(|r| {
                match r
                    .published_at
                    .as_deref()
                    .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok())
                {
                    Some(published) => published >= request.time_window.start(Utc::now()),
                    None => true,
                }
            });
            results.append(&mut sources);
            citations.append(&mut refs);
            request_id = rid.or(request_id);
        }
        if results.is_empty() {
            return Err(research_error("NO_RESEARCH_RESULTS"));
        }
        let query_count = queries.len() as u32;
        Ok(ResearchResponse {
            provider_channel_id: Some(self.resolved.channel_id.clone()),
            provider_family: self.resolved.provider_family,
            queries,
            results,
            citations,
            started_at,
            completed_at: Utc::now().to_rfc3339(),
            request_count: query_count,
            query_count,
            request_id,
        })
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchCitation {
    pub url: String,
    pub title: String,
    pub query: String,
    pub output_index: usize,
    pub content_index: usize,
    pub start_index: Option<usize>,
    pub end_index: Option<usize>,
    pub cited_text: Option<String>,
}
pub struct ResponsesWebSearchParser;
impl ResponsesWebSearchParser {
    pub fn parse(
        query: &str,
        retrieved_at: &str,
        payload: &Value,
    ) -> Result<(Vec<ResearchResultDraft>, Vec<ResearchCitation>), AppError> {
        let output = payload
            .get("output")
            .and_then(Value::as_array)
            .ok_or_else(|| research_error("INVALID_RESPONSE"))?;
        if payload.get("status").and_then(Value::as_str) != Some("completed")
            || payload.get("error").is_some_and(|e| !e.is_null())
        {
            return Err(research_error("INVALID_RESPONSE"));
        }
        let mut results = Vec::new();
        let mut citations = Vec::new();
        for (output_index, item) in output.iter().enumerate() {
            match item.get("type").and_then(Value::as_str) {
                Some("message") => {
                    for (content_index, content) in item
                        .get("content")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .enumerate()
                    {
                        if content.get("type").and_then(Value::as_str) != Some("output_text") {
                            continue;
                        }
                        let text = content.get("text").and_then(Value::as_str).unwrap_or("");
                        for annotation in content
                            .get("annotations")
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                        {
                            if annotation.get("type").and_then(Value::as_str)
                                != Some("url_citation")
                            {
                                continue;
                            }
                            let start = annotation
                                .get("start_index")
                                .and_then(Value::as_u64)
                                .map(|n| n as usize);
                            let end = annotation
                                .get("end_index")
                                .and_then(Value::as_u64)
                                .map(|n| n as usize);
                            let cited = start
                                .zip(end)
                                .filter(|(s, e)| s <= e && *e <= text.chars().count())
                                .map(|(s, e)| text.chars().skip(s).take(e - s).collect::<String>());
                            if let Some(result) =
                                source_result(annotation, query, retrieved_at, cited.clone())
                            {
                                citations.push(ResearchCitation {
                                    url: result.canonical_url.clone(),
                                    title: result.title.clone(),
                                    query: query.to_owned(),
                                    output_index,
                                    content_index,
                                    start_index: start,
                                    end_index: end,
                                    cited_text: cited,
                                });
                                results.push(result);
                            }
                        }
                    }
                }
                Some("web_search_call") => {
                    for source in item
                        .pointer("/action/sources")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                    {
                        if source.get("type").and_then(Value::as_str) == Some("url") {
                            if let Some(result) = source_result(source, query, retrieved_at, None) {
                                results.push(result);
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if results.is_empty() {
            return Err(research_error("NO_RESEARCH_RESULTS"));
        }
        Ok((results, citations))
    }
}
fn source_result(
    value: &Value,
    query: &str,
    retrieved_at: &str,
    snippet: Option<String>,
) -> Option<ResearchResultDraft> {
    let canonical_url =
        crate::research::url::canonicalize_research_url(value.get("url")?.as_str()?).ok()?;
    let parsed = reqwest::Url::parse(&canonical_url).ok()?;
    let domain = parsed.host_str()?.to_ascii_lowercase();
    let title = value
        .get("title")
        .and_then(Value::as_str)
        .filter(|v| !v.trim().is_empty())
        .unwrap_or(&domain)
        .chars()
        .take(500)
        .collect();
    Some(ResearchResultDraft {
        title,
        canonical_url,
        source_domain: domain,
        published_at: value
            .get("published_at")
            .and_then(Value::as_str)
            .and_then(|v| chrono::DateTime::parse_from_rfc3339(v).ok())
            .map(|v| v.to_rfc3339()),
        retrieved_at: retrieved_at.to_owned(),
        snippet: snippet.map(|v| v.chars().take(4000).collect()),
        query: query.to_owned(),
        relevance: None,
        source_type: ResearchSourceType::Unknown,
    })
}
pub fn research_error(code: &str) -> AppError {
    AppError::new(code, &format!("research.errors.{code}"), None)
}
fn network_error(error: reqwest::Error) -> AppError {
    research_error(if error.is_timeout() {
        "TIMEOUT"
    } else {
        "NETWORK_ERROR"
    })
}
fn safe_request_id(value: &str, secret: &str) -> Option<String> {
    if (!secret.is_empty() && value.contains(secret))
        || value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    {
        return None;
    }
    Some(value.to_owned())
}
pub fn error_with_metadata(code: &str, status: u16, request_id: Option<String>) -> AppError {
    AppError::new(
        code,
        &format!("research.errors.{code}"),
        Some(format!(
            "HTTP {status}; request id: {}",
            request_id.as_deref().unwrap_or("unavailable")
        )),
    )
    .with_diagnostic(json!({"httpStatus":status,"requestId":request_id}).to_string())
}
fn map_status(status: u16, payload: &Value) -> &'static str {
    let code = payload
        .pointer("/error/code")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_lowercase();
    let message = payload
        .pointer("/error/message")
        .and_then(Value::as_str)
        .or_else(|| payload.get("message").and_then(Value::as_str))
        .unwrap_or("")
        .to_ascii_lowercase();
    match status {
        401 => "INVALID_API_KEY",
        403 => "ACCESS_FORBIDDEN",
        429 => "RATE_LIMITED",
        400 | 404 if code.contains("model") || message.contains("model not found") => {
            "MODEL_NOT_FOUND"
        }
        400 | 404 | 422
            if message.contains("tool")
                || message.contains("web_search")
                || code.contains("tool") =>
        {
            "WEB_SEARCH_NOT_SUPPORTED"
        }
        408 | 504 => "TIMEOUT",
        500..=599 => "UPSTREAM_UNAVAILABLE",
        _ => "INVALID_RESPONSE",
    }
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
