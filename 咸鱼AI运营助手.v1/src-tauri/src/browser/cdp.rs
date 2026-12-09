use crate::error::AppError;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    net::TcpListener,
    time::Duration,
};
use tungstenite::{connect, Message, WebSocket};

#[derive(Debug, Clone)]
pub struct CdpHealth {
    pub socket_url: String,
    pub page_count: usize,
    pub current_url: String,
}

pub fn available_local_port() -> Result<u16, AppError> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

pub fn wait_for_page(port: u16) -> Result<CdpHealth, AppError> {
    for _ in 0..50 {
        if let Ok(health) = probe(port) {
            return Ok(health);
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    Err(AppError::new(
        "BROWSER_CONNECTION_TIMEOUT",
        "m5.errors.browserConnectionTimeout",
        None,
    ))
}

pub fn probe(port: u16) -> Result<CdpHealth, AppError> {
    let entries = page_entries(port)?;
    let health = select_page_target(&entries).ok_or_else(|| {
        AppError::new(
            "BROWSER_PAGE_NOT_FOUND",
            "m5.errors.browserNotConnected",
            None,
        )
    })?;
    command(
        &health.socket_url,
        "Runtime.evaluate",
        json!({"expression": "1", "returnByValue": true}),
    )?;
    Ok(health)
}

pub fn goofish_page_targets(port: u16) -> Result<Vec<CdpHealth>, AppError> {
    let entries = page_entries(port)?;
    Ok(entries
        .iter()
        .filter(|entry| entry.get("type").and_then(Value::as_str) == Some("page"))
        .filter_map(|entry| {
            let socket_url = entry.get("webSocketDebuggerUrl")?.as_str()?;
            let raw_url = entry.get("url")?.as_str()?;
            let url = reqwest::Url::parse(raw_url).ok()?;
            url.host_str()
                .is_some_and(|host| host.ends_with("goofish.com"))
                .then(|| CdpHealth {
                    socket_url: socket_url.to_owned(),
                    page_count: 0,
                    current_url: sanitize_url(raw_url),
                })
        })
        .collect())
}

fn page_entries(port: u16) -> Result<Vec<Value>, AppError> {
    let endpoint = format!("http://127.0.0.1:{port}/json/list");
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(network_error)?;
    let response = client.get(&endpoint).send().map_err(network_error)?;
    response.json::<Vec<Value>>().map_err(network_error)
}

fn select_page_target(entries: &[Value]) -> Option<CdpHealth> {
    let pages = entries
        .iter()
        .filter(|entry| entry.get("type").and_then(Value::as_str) == Some("page"))
        .filter_map(|entry| {
            let socket_url = entry.get("webSocketDebuggerUrl")?.as_str()?;
            let url = entry.get("url")?.as_str()?;
            let parsed = reqwest::Url::parse(url).ok()?;
            matches!(parsed.scheme(), "http" | "https").then(|| (socket_url, url, parsed))
        })
        .collect::<Vec<_>>();
    let selected = pages
        .iter()
        .find(|(_, _, url)| {
            url.host_str()
                .is_some_and(|host| host.ends_with("goofish.com"))
                && url.path() == "/publish"
        })
        .or_else(|| {
            pages.iter().find(|(_, _, url)| {
                url.host_str()
                    .is_some_and(|host| host.ends_with("goofish.com"))
                    && url.path() != "/"
            })
        })
        .or_else(|| {
            pages.iter().find(|(_, _, url)| {
                url.host_str()
                    .is_some_and(|host| host.ends_with("goofish.com"))
            })
        })
        .or_else(|| pages.first())?;
    Some(CdpHealth {
        socket_url: selected.0.to_owned(),
        page_count: pages.len(),
        current_url: sanitize_url(selected.1),
    })
}

pub fn sanitize_url(value: &str) -> String {
    reqwest::Url::parse(value)
        .ok()
        .and_then(|url| {
            let host = url.host_str()?;
            let port = url
                .port()
                .map(|value| format!(":{value}"))
                .unwrap_or_default();
            Some(format!("{}://{}{}{}", url.scheme(), host, port, url.path()))
        })
        .unwrap_or_else(|| "unavailable".to_owned())
}

pub fn sanitize_published_url(value: &str) -> Option<String> {
    let parsed = reqwest::Url::parse(value).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    if parsed.scheme() != "https" || !matches!(host.as_str(), "goofish.com" | "www.goofish.com") {
        return None;
    }
    let path = parsed.path();
    if path
        .strip_prefix("/item/")
        .or_else(|| path.strip_prefix("/item2/"))
        .is_some_and(|id| {
            let id = id.trim_end_matches('/');
            !id.is_empty()
                && id.chars().all(|character| {
                    character.is_ascii_alphanumeric() || matches!(character, '-' | '_')
                })
        })
    {
        return Some(format!(
            "https://www.goofish.com{}",
            path.trim_end_matches('/')
        ));
    }
    if path == "/item" {
        let id = parsed
            .query_pairs()
            .find_map(|(key, value)| (key == "id").then_some(value))?;
        if !id.is_empty()
            && id.chars().all(|character| {
                character.is_ascii_alphanumeric() || matches!(character, '-' | '_')
            })
        {
            return Some(format!("https://www.goofish.com/item?id={id}"));
        }
    }
    None
}

pub fn command(socket_url: &str, method: &str, params: Value) -> Result<Value, AppError> {
    let (mut socket, _) = connect(socket_url).map_err(cdp_error)?;
    command_on_socket(&mut socket, 1, method, params)
}

pub fn set_file_input_files(
    socket_url: &str,
    selector: &str,
    files: &[String],
) -> Result<(), AppError> {
    let (mut socket, _) = connect(socket_url).map_err(cdp_error)?;
    let document = command_on_socket(&mut socket, 1, "DOM.getDocument", json!({"depth": 0}))?;
    let root_id = document
        .get("root")
        .and_then(|root| root.get("nodeId"))
        .and_then(Value::as_i64)
        .ok_or_else(|| {
            AppError::new("BROWSER_PROTOCOL_ERROR", "m5.errors.browserProtocol", None)
        })?;
    let result = command_on_socket(
        &mut socket,
        2,
        "DOM.querySelector",
        json!({"nodeId": root_id, "selector": selector}),
    )?;
    let node_id = result.get("nodeId").and_then(Value::as_i64).unwrap_or(0);
    if node_id == 0 {
        return Err(AppError::new(
            "PAGE_STRUCTURE_UNSUPPORTED",
            "m5.unsupported",
            Some(format!("Missing semantic selector: {selector}")),
        ));
    }
    command_on_socket(
        &mut socket,
        3,
        "DOM.setFileInputFiles",
        json!({"nodeId": node_id, "files": files}),
    )?;
    Ok(())
}

fn command_on_socket<S: Read + Write>(
    socket: &mut WebSocket<S>,
    id: i64,
    method: &str,
    params: Value,
) -> Result<Value, AppError> {
    socket
        .send(Message::Text(
            json!({"id": id, "method": method, "params": params})
                .to_string()
                .into(),
        ))
        .map_err(cdp_error)?;
    loop {
        let message = socket.read().map_err(cdp_error)?;
        let Message::Text(text) = message else {
            continue;
        };
        let value: Value = serde_json::from_str(&text).map_err(cdp_error)?;
        if value.get("id").and_then(Value::as_i64) != Some(id) {
            continue;
        }
        if let Some(error) = value.get("error") {
            return Err(AppError::new(
                "BROWSER_PROTOCOL_ERROR",
                "m5.errors.browserProtocol",
                Some(sanitize(error.to_string())),
            ));
        }
        return Ok(value.get("result").cloned().unwrap_or(Value::Null));
    }
}

pub fn evaluate(socket_url: &str, script: &str) -> Result<Value, AppError> {
    evaluate_with_options(socket_url, script, false)
}

pub fn evaluate_with_user_gesture(socket_url: &str, script: &str) -> Result<Value, AppError> {
    evaluate_with_options(socket_url, script, true)
}

fn evaluate_with_options(
    socket_url: &str,
    script: &str,
    user_gesture: bool,
) -> Result<Value, AppError> {
    let result = command(
        socket_url,
        "Runtime.evaluate",
        json!({
            "expression": script,
            "returnByValue": true,
            "awaitPromise": true,
            "userGesture": user_gesture
        }),
    )?;
    Ok(result
        .get("result")
        .and_then(|value| value.get("value"))
        .cloned()
        .unwrap_or(Value::Null))
}

fn sanitize(value: String) -> String {
    value.chars().take(500).collect()
}

fn network_error(error: reqwest::Error) -> AppError {
    AppError::new(
        "BROWSER_NETWORK_ERROR",
        "m5.errors.browserNetwork",
        Some(sanitize(error.to_string())),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_selection_prefers_goofish_and_ignores_extensions() {
        let entries = vec![
            json!({"type":"page","url":"chrome-extension://abc/page.html","webSocketDebuggerUrl":"ws://extension"}),
            json!({"type":"page","url":"https://example.com/","webSocketDebuggerUrl":"ws://example"}),
            json!({"type":"page","url":"https://www.goofish.com/publish?private=value","webSocketDebuggerUrl":"ws://goofish"}),
        ];
        let health = select_page_target(&entries).unwrap();
        assert_eq!(health.socket_url, "ws://goofish");
        assert_eq!(health.page_count, 2);
        assert_eq!(health.current_url, "https://www.goofish.com/publish");
    }

    #[test]
    fn target_selection_prefers_publish_page_over_goofish_home() {
        let entries = vec![
            json!({"type":"page","url":"https://www.goofish.com/","webSocketDebuggerUrl":"ws://home"}),
            json!({"type":"page","url":"https://www.goofish.com/publish","webSocketDebuggerUrl":"ws://publish"}),
        ];
        let health = select_page_target(&entries).unwrap();
        assert_eq!(health.socket_url, "ws://publish");
    }

    #[test]
    fn target_selection_prefers_result_page_when_publish_form_is_gone() {
        let entries = vec![
            json!({"type":"page","url":"https://www.goofish.com/","webSocketDebuggerUrl":"ws://home"}),
            json!({"type":"page","url":"https://www.goofish.com/item/123","webSocketDebuggerUrl":"ws://item"}),
        ];
        let health = select_page_target(&entries).unwrap();
        assert_eq!(health.socket_url, "ws://item");
    }

    #[test]
    fn diagnostic_urls_never_keep_query_or_fragment_data() {
        assert_eq!(
            sanitize_url("https://www.goofish.com/publish?account=private#token"),
            "https://www.goofish.com/publish"
        );
    }

    #[test]
    fn published_urls_are_trusted_and_strip_sensitive_parameters() {
        assert_eq!(
            sanitize_published_url("https://www.goofish.com/item/abc-123?token=secret#section"),
            Some("https://www.goofish.com/item/abc-123".to_owned())
        );
        assert_eq!(
            sanitize_published_url("https://goofish.com/item?id=123&token=secret"),
            Some("https://www.goofish.com/item?id=123".to_owned())
        );
        assert_eq!(
            sanitize_published_url(
                "https://www.goofish.com/item?id=1072896855769&categoryId=&spm=a21ybx.publish.0"
            ),
            Some("https://www.goofish.com/item?id=1072896855769".to_owned())
        );
        assert!(sanitize_published_url("https://evil.example/item/123").is_none());
        assert!(sanitize_published_url("https://www.goofish.com/publish").is_none());
    }
}

fn cdp_error(error: impl std::fmt::Display) -> AppError {
    AppError::new(
        "BROWSER_PROTOCOL_ERROR",
        "m5.errors.browserProtocol",
        Some(sanitize(error.to_string())),
    )
}
