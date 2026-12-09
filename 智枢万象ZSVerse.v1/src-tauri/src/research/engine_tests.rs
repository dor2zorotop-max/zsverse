use super::*;
use crate::{
    acquisition::domain::TargetPlatform, database::run_migrations,
    providers::channel::ChannelRepository, research::domain::ResearchTimeWindow,
};
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{Arc, Mutex},
    thread,
};

fn fixture() -> Value {
    serde_json::from_str(include_str!("contract_fixture.synthetic.json")).unwrap()
}
fn channel(template: &str) -> ProviderChannel {
    let mut db = rusqlite::Connection::open_in_memory().unwrap();
    run_migrations(&mut db).unwrap();
    ChannelRepository::new(&db)
        .create_from_template(template)
        .unwrap()
}
fn request(count: u8) -> ResearchRequest {
    ResearchRequest {
        topic: "APP development".into(),
        target_platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last7Days,
        language: "zh-CN".into(),
        region: "CN".into(),
        max_queries: count,
        user_intent: None,
    }
}
// Loopback only. Each response closes its connection; captured requests prove request count/auth/path.
fn server(replies: Vec<(u16, String, u64)>) -> (String, thread::JoinHandle<Vec<String>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(false).unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let join = thread::spawn(move || {
        let mut requests = Vec::new();
        for (status, body, delay) in replies {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut bytes = Vec::new();
            loop {
                let mut chunk = [0; 4096];
                let read = stream.read(&mut chunk).unwrap();
                assert!(read > 0);
                bytes.extend_from_slice(&chunk[..read]);
                if let Some(end) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&bytes[..end]).to_lowercase();
                    let length: usize = headers
                        .lines()
                        .find_map(|l| l.strip_prefix("content-length: "))
                        .unwrap()
                        .parse()
                        .unwrap();
                    if bytes.len() >= end + 4 + length {
                        break;
                    }
                }
            }
            requests.push(String::from_utf8(bytes).unwrap());
            thread::sleep(Duration::from_millis(delay));
            let _ = write!(stream, "HTTP/1.1 {status} Mock\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-Request-Id: mock-request-1\r\nConnection: close\r\n\r\n{body}", body.len());
        }
        // No retries after any response (including ambiguous upstream failure).
        thread::sleep(Duration::from_millis(30));
        listener.set_nonblocking(true).unwrap();
        assert!(listener.accept().is_err());
        requests
    });
    (address, join)
}

#[test]
fn three_channel_contracts_use_configured_transport_and_isolated_auth() {
    let ids = Arc::new(Mutex::new(Vec::new()));
    for (index, template) in [
        "openai_official_research",
        "daseinai_research",
        "openai_compatible_research",
    ]
    .iter()
    .enumerate()
    {
        let mut channel = channel(template);
        ids.lock().unwrap().push(channel.id.clone());
        assert_eq!(channel.role, ChannelRole::Research);
        assert_eq!(
            channel.capabilities.research_capability_status,
            ResearchCapabilityStatus::Configured
        );
        let (url, handle) = server(vec![(200, fixture().to_string(), 0); 3]);
        channel.base_url = format!("{url}/custom");
        channel.text_endpoint_path = Some("/research/responses".into());
        channel.default_model = format!("user-model-{index}");
        if index == 2 {
            channel.auth_type = AuthType::ApiKeyHeader;
            channel.config.auth_header_name = Some("x-relay-key".into());
        }
        let key = format!("synthetic-secret-{index}");
        let engine = ResponsesWebSearchEngine::new(&channel, key.clone(), true).unwrap();
        let output = tauri::async_runtime::block_on(engine.search(&request(3))).unwrap();
        assert_eq!(output.query_count, 3);
        assert_eq!(output.request_count, 3);
        assert_eq!(output.citations.len(), 3);
        assert_eq!(output.request_id.as_deref(), Some("mock-request-1"));
        assert!(output.results.iter().all(|r| r.published_at.is_none()));
        let requests = handle.join().unwrap();
        assert_eq!(requests.len(), 3);
        for (i, raw) in requests.iter().enumerate() {
            assert!(raw.starts_with("POST /custom/research/responses HTTP/1.1"));
            assert!(raw.contains(&format!(
                "{}: {}{key}",
                if index == 2 {
                    "x-relay-key"
                } else {
                    "authorization"
                },
                if index == 2 { "" } else { "Bearer " }
            )));
            let body: Value = serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
            assert_eq!(body["input"], output.queries[i]);
            assert_eq!(body["model"], channel.default_model);
            assert_eq!(body["tools"][0]["type"], "web_search");
            assert_eq!(body["tool_choice"]["type"], "web_search");
            assert_eq!(body["include"][0], "web_search_call.action.sources");
            assert_eq!(body["store"], false);
            assert_eq!(body["parallel_tool_calls"], false);
            for other in 0..3 {
                if other != index {
                    assert!(!raw.contains(&format!("synthetic-secret-{other}")));
                }
            }
        }
    }
    let ids = ids.lock().unwrap();
    assert_ne!(ids[0], ids[1]);
    assert_ne!(ids[1], ids[2]);
}

#[test]
fn citations_and_sources_only_no_generated_or_arbitrary_urls() {
    let (results, refs) = ResponsesWebSearchParser::parse("query", "now", &fixture()).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(refs[0].url, "https://example.test/article");
    assert_eq!(refs[0].cited_text.as_deref(), Some("Evidence"));
    assert_eq!((refs[0].output_index, refs[0].content_index), (1, 0));
    for payload in [
        json!({"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"https://invented.test"}]}]}),
        json!({"status":"completed","output":[{"type":"unknown","url":"https://untrusted.test"}]}),
    ] {
        assert_eq!(
            ResponsesWebSearchParser::parse("q", "now", &payload)
                .unwrap_err()
                .code,
            "NO_RESEARCH_RESULTS"
        );
    }
    for payload in [
        json!({}),
        json!({"status":"incomplete","output":[]}),
        json!({"status":"completed","output":[],"error":{"message":"secret"}}),
    ] {
        assert_eq!(
            ResponsesWebSearchParser::parse("q", "now", &payload)
                .unwrap_err()
                .code,
            "INVALID_RESPONSE"
        );
    }
}

#[test]
fn http_failures_are_sanitized_and_never_retried() {
    for (status, message, expected) in [
        (401, "secret", "INVALID_API_KEY"),
        (403, "forbidden", "ACCESS_FORBIDDEN"),
        (429, "limit", "RATE_LIMITED"),
        (502, "Upstream access forbidden", "UPSTREAM_UNAVAILABLE"),
        (503, "down", "UPSTREAM_UNAVAILABLE"),
        (
            400,
            "web_search tool unsupported",
            "WEB_SEARCH_NOT_SUPPORTED",
        ),
        (404, "model not found", "MODEL_NOT_FOUND"),
        (200, "malformed", "INVALID_RESPONSE"),
    ] {
        let body = if status == 200 {
            "not-json".into()
        } else {
            json!({"error":{"message":message}}).to_string()
        };
        let (url, handle) = server(vec![(status, body, 0)]);
        let mut channel = channel("openai_compatible_research");
        channel.base_url = url;
        let engine = ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true).unwrap();
        let error = tauri::async_runtime::block_on(engine.search(&request(3))).unwrap_err();
        assert_eq!(error.code, expected, "status {status}");
        let encoded = serde_json::to_string(&error).unwrap();
        assert!(!encoded.contains("synthetic-key"));
        assert!(!encoded.contains(message) || message == "malformed");
        assert!(encoded.contains("mock-request-1"));
        assert_eq!(handle.join().unwrap().len(), 1);
    }
}

#[test]
fn timeout_and_network_failure_are_distinct() {
    let (url, handle) = server(vec![(200, fixture().to_string(), 1200)]);
    let mut channel = channel("openai_compatible_research");
    channel.base_url = url;
    channel.config.timeout_ms = Some(1000);
    let engine = ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true).unwrap();
    assert_eq!(
        tauri::async_runtime::block_on(engine.search(&request(1)))
            .unwrap_err()
            .code,
        "TIMEOUT"
    );
    handle.join().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    channel.base_url = format!("http://{}", listener.local_addr().unwrap());
    let reset = thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut byte = [0];
        let _ = stream.read(&mut byte);
        // Closing while unread request bytes remain produces a reset, independent of Windows connect timeouts.
    });
    let engine = ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true).unwrap();
    assert_eq!(
        tauri::async_runtime::block_on(engine.search(&request(1)))
            .unwrap_err()
            .code,
        "NETWORK_ERROR"
    );
    reset.join().unwrap();
}

#[test]
fn empty_query_can_be_followed_by_evidence_and_known_old_sources_are_filtered() {
    let mut old = fixture();
    old["output"][0]["action"]["sources"][0]["published_at"] = json!("2000-01-01T00:00:00Z");
    let (url, handle) = server(vec![
        (
            200,
            json!({"status":"completed","output":[]}).to_string(),
            0,
        ),
        (200, old.to_string(), 0),
    ]);
    let mut channel = channel("daseinai_research");
    channel.base_url = url;
    let engine = ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true).unwrap();
    let result = tauri::async_runtime::block_on(engine.search(&request(2))).unwrap();
    assert_eq!(result.query_count, 2);
    assert_eq!(result.results.len(), 1);
    assert!(result.results[0].published_at.is_none());
    handle.join().unwrap();
}

#[test]
fn resolver_validates_without_network_and_store_opt_out_is_relay_only() {
    let mut channel = channel("openai_compatible_research");
    channel.base_url = "https://relay.example.test/v1".into();
    channel.text_endpoint_path = Some("/responses".into());
    channel.config.research_send_store = Some(false);
    let engine = ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true).unwrap();
    assert_eq!(
        engine.resolved.final_url,
        "https://relay.example.test/v1/responses"
    );
    assert!(engine.request_body("q").get("store").is_none());
    channel.provider_family = ProviderFamily::OpenaiOfficial;
    assert_eq!(
        ResponsesWebSearchEngine::new(&channel, "synthetic-key".into(), true)
            .unwrap()
            .request_body("q")["store"],
        false
    );
    for url in [
        "http://relay.example.test",
        "https://user:pass@relay.example.test",
        "https://relay.example.test?key=secret",
    ] {
        channel.base_url = url.into();
        assert!(ResolvedResearchChannel::from_channel(&channel, false).is_err());
    }
    channel.base_url = "https://relay.example.test".into();
    for endpoint in ["//evil.test", "/../responses", "/responses?key=secret"] {
        channel.text_endpoint_path = Some(endpoint.into());
        assert!(ResolvedResearchChannel::from_channel(&channel, false).is_err());
    }
    assert!(safe_request_id("synthetic-key", "synthetic-key").is_none());
    assert!(safe_request_id("Authorization: secret", "key").is_none());
}
