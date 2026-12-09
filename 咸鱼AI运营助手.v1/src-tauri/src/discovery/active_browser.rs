use super::{
    readonly::source_config,
    search::{BrowserSearch, DiscoveryRequest, SearchPost, Source},
};
use crate::{
    browser::{cdp, process},
    error::AppError,
};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};

#[derive(Default)]
pub struct EdgeSearch {
    pub diagnostics: Value,
}
// One user-initiated navigation, bounded DOM reads, no platform API or interactions.
pub fn read_note(url: &str) -> Result<Value, AppError> {
    let parsed = crate::mvp_discovery::validated_post_url(url)?;
    let parts: Vec<_> = parsed.path().trim_matches('/').split('/').collect();
    if parsed.host_str() != Some("www.xiaohongshu.com")
        || parts.len() != 2
        || !matches!(parts[0], "explore" | "search_result")
    {
        return Err(AppError::invalid_input("只支持小红书原帖正文读取"));
    }
    let socket = target(Source::Xiaohongshu)?;
    command(&socket, "Page.bringToFront", json!({}))?;
    command(&socket, "Page.navigate", json!({"url":url}))?;
    let mut last = json!({"state":"unreadable","url":url});
    for _ in 0..12 {
        std::thread::sleep(Duration::from_millis(500));
        last = evaluate(&socket, include_str!("note_page.js"))?;
        if let Some(error) = state_error(last["state"].as_str().unwrap_or("")) {
            return Err(error);
        }
        // The heading can render before the body. Allow the bounded wait to finish
        // instead of declaring a partially loaded note title-only immediately.
        let same_note = last["url"]
            .as_str()
            .and_then(|v| reqwest::Url::parse(v).ok())
            .is_some_and(|v| {
                v.host_str() == parsed.host_str()
                    && v.path().trim_end_matches('/').rsplit('/').next() == parts.last().copied()
            });
        if last["state"] == "visible"
            && same_note
            && last["body"].as_str().is_some_and(|v| !v.trim().is_empty())
        {
            return Ok(last);
        }
    }
    Ok(last)
}
fn error(code: &str, key: &str) -> AppError {
    AppError::new(code, key, None)
}
fn unavailable() -> AppError {
    error(
        "DISCOVERY_BROWSER_UNAVAILABLE",
        "discoverySearch.browserUnavailable",
    )
}
fn client() -> Result<reqwest::blocking::Client, AppError> {
    reqwest::blocking::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| unavailable())
}
fn entries(port: u16) -> Result<Vec<Value>, AppError> {
    client()?
        .get(format!("http://127.0.0.1:{port}/json/list"))
        .send()
        .and_then(|v| v.json())
        .map_err(|_| unavailable())
}
pub fn select_target(pages: &[Value], host: &str, port: u16) -> Option<String> {
    pages
        .iter()
        .filter(|p| p["type"] == "page")
        .find_map(|page| {
            let url = reqwest::Url::parse(page["url"].as_str()?).ok()?;
            let socket = page["webSocketDebuggerUrl"].as_str()?;
            let parsed = reqwest::Url::parse(socket).ok()?;
            (url.scheme() == "https"
                && url.host_str() == Some(host)
                && parsed.scheme() == "ws"
                && parsed.host_str() == Some("127.0.0.1")
                && parsed.port() == Some(port))
            .then(|| socket.to_owned())
        })
}
#[derive(Debug, PartialEq)]
pub enum TargetAction {
    Reuse,
    OpenTarget,
    Launch,
}
pub fn target_action(has_process: bool, has_target: bool) -> TargetAction {
    if !has_process {
        TargetAction::Launch
    } else if has_target {
        TargetAction::Reuse
    } else {
        TargetAction::OpenTarget
    }
}
fn target(source: Source) -> Result<String, AppError> {
    let id = match source {
        Source::Xiaohongshu => "xiaohongshu-public",
        Source::Qianfan => "xiaohongshu-qianfan",
        Source::Xianyu => "xianyu-public",
        Source::Auto => return Err(unavailable()),
    };
    let (profile_name, host) = source_config(id)?;
    let profile = Path::new(r"D:\咸鱼AI运营助手数据\browser-profiles").join(profile_name);
    let processes = process::find_dedicated_edge_processes(&profile);
    let existing = processes.first();
    let selected = existing.and_then(|p| {
        entries(p.port)
            .ok()
            .and_then(|pages| select_target(&pages, host, p.port))
    });
    let port = existing
        .map(|p| p.port)
        .unwrap_or(cdp::available_local_port()?);
    let home = match source {
        Source::Qianfan => super::qianfan::APP_ORIGIN,
        Source::Xiaohongshu => "https://www.xiaohongshu.com/explore",
        _ => "https://www.goofish.com/",
    };
    match target_action(existing.is_some(), selected.is_some()) {
        TargetAction::Reuse => return Ok(selected.unwrap()),
        TargetAction::OpenTarget => {
            // Standard local CDP target creation, never a platform's hidden API.
            client()?
                .put(format!("http://127.0.0.1:{port}/json/new?{home}"))
                .send()
                .map_err(|_| unavailable())?
                .error_for_status()
                .map_err(|_| unavailable())?;
        }
        TargetAction::Launch => {
            let executable = [
                std::env::var_os("ProgramFiles(x86)"),
                std::env::var_os("ProgramFiles"),
            ]
            .into_iter()
            .flatten()
            .map(|base| {
                std::path::PathBuf::from(base).join(r"Microsoft\Edge\Application\msedge.exe")
            })
            .find(|p| p.is_file())
            .ok_or_else(unavailable)?;
            std::fs::create_dir_all(&profile)?;
            let cache = profile.join("cache");
            std::fs::create_dir_all(&cache)?;
            std::process::Command::new(executable)
                .arg(format!("--user-data-dir={}", profile.display()))
                .arg(format!("--disk-cache-dir={}", cache.display()))
                .arg("--remote-debugging-address=127.0.0.1")
                .arg(format!("--remote-debugging-port={port}"))
                .arg("--no-first-run")
                .arg(home)
                .env("TEMP", &cache)
                .env("TMP", &cache)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()?;
        }
    }
    for _ in 0..40 {
        if let Ok(pages) = entries(port) {
            if let Some(socket) = select_target(&pages, host, port) {
                return Ok(socket);
            }
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Err(unavailable())
}
fn evaluate(socket: &str, script: &str) -> Result<Value, AppError> {
    let value = command(
        socket,
        "Runtime.evaluate",
        json!({"expression":script,"returnByValue":true,"userGesture":true}),
    )?;
    if value.get("exceptionDetails").is_some() {
        return Err(error(
            "DISCOVERY_PAGE_CHANGED",
            "discoverySearch.pageChanged",
        ));
    }
    Ok(value["result"]["value"].clone())
}
pub fn state_error(state: &str) -> Option<AppError> {
    match state {
        "auth_required" => Some(error(
            "DISCOVERY_AUTH_REQUIRED",
            "discoverySearch.loginExpired",
        )),
        "verification_required" => Some(error(
            "DISCOVERY_VERIFICATION_REQUIRED",
            "discoverySearch.verificationRequired",
        )),
        "permission_insufficient" => {
            Some(error("PERMISSION_INSUFFICIENT", "fresh.sourcePermission"))
        }
        _ => None,
    }
}
impl BrowserSearch for EdgeSearch {
    fn diagnostics(&self) -> Value {
        self.diagnostics.clone()
    }
    fn qianfan_available(&self) -> bool {
        let profile = Path::new(r"D:\咸鱼AI运营助手数据\browser-profiles\xiaohongshu-qianfan");
        process::find_dedicated_edge_processes(profile)
            .iter()
            .any(|p| {
                entries(p.port).ok().is_some_and(|pages| {
                    select_target(&pages, super::qianfan::APP_HOST, p.port).is_some()
                })
            })
    }
    fn search(
        &mut self,
        source: Source,
        request: &DiscoveryRequest,
        emit: &mut dyn FnMut(&str),
    ) -> Result<Vec<SearchPost>, AppError> {
        let socket = target(source)?;
        command(&socket, "Page.bringToFront", json!({}))?;
        if source == Source::Xiaohongshu {
            // Start from the public home UI, not an old result or an open note overlay.
            command(
                &socket,
                "Page.navigate",
                json!({"url":"https://www.xiaohongshu.com/explore"}),
            )?;
            std::thread::sleep(Duration::from_millis(500));
        }
        // Open a Qianfan capability only by a visible, exact menu label.
        if source == Source::Qianfan {
            let opened = evaluate(
                &socket,
                r#"(() => { const el=[...document.querySelectorAll('a,button,[role="menuitem"]')].find(n=>n.getClientRects().length && ['热搜词','商品机会'].includes((n.textContent||'').trim())); if(el){el.click();return true} return false })()"#,
            )?;
            if opened != true {
                return Err(error(
                    "DISCOVERY_CAPABILITY_UNAVAILABLE",
                    "discoverySearch.qianfanUnavailable",
                ));
            }
        }
        let mut focused = false;
        for _ in 0..80 {
            // The visible server-rendered input can exist before its search handler is ready.
            // A real desktop trace showed clicks during readyState=loading staying on /explore.
            if evaluate(&socket, "document.readyState")? != "complete" {
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }
            let snapshot = evaluate(&socket, include_str!("search_page.js"))?;
            if let Some(error) = state_error(snapshot["state"].as_str().unwrap_or("")) {
                return Err(error);
            }
            let result = evaluate(&socket, include_str!("focus_search.js"))?;
            if result == true {
                focused = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        if !focused {
            return Err(error(
                "DISCOVERY_PAGE_CHANGED",
                "discoverySearch.pageChanged",
            ));
        }
        // Normal keyboard input, including Unicode; never interpolate the query into JS.
        if source == Source::Xiaohongshu {
            command(
                &socket,
                "Input.insertText",
                json!({"text":request.topic.trim()}),
            )?;
            // Input updates expand the current search box and move its submit icon.
            // Wait for that render before locating the actual clickable control.
            std::thread::sleep(Duration::from_millis(500));
            let mut button = Value::Null;
            let mut previous = Value::Null;
            for _ in 0..20 {
                let current = evaluate(&socket, include_str!("submit_search.js"))?;
                if current != Value::Null && current == previous {
                    button = current;
                    break;
                }
                previous = current;
                std::thread::sleep(Duration::from_millis(150));
            }
            if button["query"].as_str() != Some(request.topic.trim())
                || !button["x"].is_number()
                || !button["y"].is_number()
            {
                return Err(error(
                    "DISCOVERY_PAGE_CHANGED",
                    "discoverySearch.pageChanged",
                ));
            }
            click_visible_search(&socket, &button)?;
        } else {
            submit_query(&request.topic, &mut |method, params| {
                command(&socket, method, params)
            })?;
        }
        read_search(&socket, source, request, emit, &mut self.diagnostics)
    }
}

fn click_visible_search(socket: &str, button: &Value) -> Result<(), AppError> {
    // The dedicated Edge window can lose OS focus to the desktop client.
    // Scope focus to this one CDP session so normal visible input is delivered;
    // restore it before disconnecting. No login, verification or visibility check
    // is bypassed. A failed command drops the session and is never retried.
    command_batch(
        socket,
        &[
            (
                "Emulation.setFocusEmulationEnabled",
                json!({"enabled":true}),
            ),
            (
                "Input.dispatchMouseEvent",
                json!({"type":"mouseMoved","x":button["x"],"y":button["y"],"button":"none"}),
            ),
            (
                "Input.dispatchMouseEvent",
                json!({"type":"mousePressed","x":button["x"],"y":button["y"],"button":"left","buttons":1,"clickCount":1}),
            ),
            (
                "Input.dispatchMouseEvent",
                json!({"type":"mouseReleased","x":button["x"],"y":button["y"],"button":"left","buttons":0,"clickCount":1}),
            ),
            (
                "Emulation.setFocusEmulationEnabled",
                json!({"enabled":false}),
            ),
        ],
    )?;
    Ok(())
}

// Read the already submitted query. Keeping this separate also permits resuming
// observation after a page-adapter repair without sending a second search.
fn read_search(
    socket: &str,
    source: Source,
    request: &DiscoveryRequest,
    emit: &mut dyn FnMut(&str),
    diagnostics: &mut Value,
) -> Result<Vec<SearchPost>, AppError> {
    for _ in 0..48 {
        std::thread::sleep(Duration::from_millis(250));
        let location = evaluate(socket, "location.href")?;
        let navigation_seen = match source {
            Source::Xiaohongshu => {
                matches_search_page(location.as_str().unwrap_or_default(), &request.topic)
            }
            Source::Xianyu => {
                reqwest::Url::parse(location.as_str().unwrap_or_default()).is_ok_and(|url| {
                    url.scheme() == "https"
                        && url.host_str() == Some("www.goofish.com")
                        && url.path().contains("search")
                        && url
                            .query_pairs()
                            .any(|(_, value)| value == request.topic.trim())
                })
            }
            _ => true,
        };
        let snapshot = evaluate(socket, include_str!("search_page.js"))?;
        *diagnostics = json!({"stage":"waiting_initial_results","navigationMatched":navigation_seen,"pageState":snapshot["state"],"domCards":snapshot["cardCount"],"extracted":snapshot["rows"].as_array().map_or(0,Vec::len)});
        if let Some(error) = state_error(snapshot["state"].as_str().unwrap_or("")) {
            return Err(error);
        }
        if !navigation_seen {
            continue;
        }
        match snapshot["state"].as_str() {
            Some("results") => {
                emit("collecting_sources");
                return collect_search(socket, source, request, snapshot, diagnostics);
            }
            Some("empty") => {
                *diagnostics = json!({"stopReason":"source_empty"});
                return Ok(vec![]);
            }
            _ => {}
        }
    }
    Err(error("DISCOVERY_SEARCH_TIMEOUT", "discoverySearch.timeout"))
}

#[cfg(test)]
fn read_submitted_search(
    socket: &str,
    source: Source,
    request: &DiscoveryRequest,
    emit: &mut dyn FnMut(&str),
) -> Result<Vec<SearchPost>, AppError> {
    read_search(socket, source, request, emit, &mut Value::Null)
}
fn collect_search(
    socket: &str,
    source: Source,
    request: &DiscoveryRequest,
    first: Value,
    diagnostics: &mut Value,
) -> Result<Vec<SearchPost>, AppError> {
    let started = std::time::Instant::now();
    let (collected, result) = super::collection::collect_limited(
        first,
        |scroll| {
            if scroll {
                return evaluate(socket, include_str!("scroll_search.js"));
            }
            std::thread::sleep(Duration::from_millis(500));
            if source == Source::Xiaohongshu
                && !matches_search_page(
                    evaluate(socket, "location.href")?.as_str().unwrap_or(""),
                    &request.topic,
                )
            {
                return Err(error(
                    "DISCOVERY_PAGE_CHANGED",
                    "discoverySearch.pageChanged",
                ));
            }
            evaluate(socket, include_str!("search_page.js"))
        },
        || {
            started.elapsed()
                >= Duration::from_secs(if source == Source::Xiaohongshu {
                    90
                } else {
                    45
                })
        },
        if source == Source::Xiaohongshu {
            40
        } else {
            24
        },
    );
    *diagnostics = serde_json::to_value(&collected.stats).unwrap_or_default();
    diagnostics["strategy"] = json!("scroll_local_time_filter");
    result?;
    Ok(collected.rows)
}

fn submit_query(
    topic: &str,
    send: &mut dyn FnMut(&str, Value) -> Result<Value, AppError>,
) -> Result<(), AppError> {
    send("Input.insertText", json!({"text": topic.trim()}))?;
    for kind in ["keyDown", "keyUp"] {
        send(
            "Input.dispatchKeyEvent",
            json!({"type":kind,"key":"Enter","code":"Enter","windowsVirtualKeyCode":13,"nativeVirtualKeyCode":13}),
        )?;
    }
    Ok(())
}

fn matches_search_page(url: &str, topic: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        // The current UI percent-encodes its keyword before the URL serializer
        // encodes it again. Compare against exactly one extra encoding only.
        let mut expected = reqwest::Url::parse("https://www.xiaohongshu.com/").unwrap();
        expected
            .query_pairs_mut()
            .append_pair("keyword", topic.trim());
        let encoded = expected
            .query()
            .unwrap()
            .trim_start_matches("keyword=")
            .replace('+', "%20");
        url.scheme() == "https"
            && url.host_str() == Some("www.xiaohongshu.com")
            && matches!(url.path(), "/search_result" | "/search_result_ai")
            && url
                .query_pairs()
                .any(|(key, value)| key == "keyword" && (value == topic.trim() || value == encoded))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires a dedicated local Edge; explicit opt-in for a public search"]
    fn local_edge_transport_probe() {
        assert_eq!(
            std::env::var("XIANYU_LOCAL_EDGE_PROBE").as_deref(),
            Ok("readonly")
        );
        let profile = Path::new(r"D:\咸鱼AI运营助手数据\browser-profiles\xiaohongshu-web");
        let processes = process::find_dedicated_edge_processes(profile);
        assert!(!processes.is_empty(), "Dedicated Edge not detected");
        let port = processes[0].port;
        let pages = entries(port).expect("Local CDP list");
        let socket = select_target(&pages, "www.xiaohongshu.com", port).expect("Dedicated page");
        assert_eq!(evaluate(&socket, "1 + 1").unwrap(), json!(2));
        if std::env::var("XIANYU_LOCAL_EDGE_SEARCH").as_deref() == Ok("ceramic-cup") {
            let request = DiscoveryRequest {
                source: Source::Xiaohongshu,
                topic: "陶瓷咖啡杯".into(),
                platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
                time_window: crate::research::domain::ResearchTimeWindow::Last7Days,
                category: "all".into(),
            };
            let mut browser = EdgeSearch::default();
            let result = browser.search(Source::Xiaohongshu, &request, &mut |_| {});
            println!("diagnostics: {}", browser.diagnostics);
            match result {
                Ok(rows) => {
                    println!("rows: {}", rows.len());
                    assert!(!rows.is_empty(), "Live search returned no verifiable posts");
                    assert!(rows.iter().all(|row| row.url.is_some()));
                }
                Err(e) => panic!("{} {:?}", e.code, e.diagnostic),
            }
        }
    }

    #[test]
    fn mouse_ack_after_five_seconds_is_received_without_resending() {
        use std::net::TcpListener;
        use tungstenite::Message;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut socket = tungstenite::accept(stream).unwrap();
            let request: Value =
                serde_json::from_str(socket.read().unwrap().to_text().unwrap()).unwrap();
            assert_eq!(request["method"], "Input.dispatchMouseEvent");
            std::thread::sleep(Duration::from_millis(5200));
            socket
                .send(Message::Text(
                    json!({"id":request["id"],"result":{"ack":true}})
                        .to_string()
                        .into(),
                ))
                .unwrap();
            // The client must finish the single command, not resend it after five seconds.
            assert!(!matches!(socket.read(), Ok(Message::Text(_))));
        });
        let result = command(
            &format!("ws://127.0.0.1:{port}/devtools/page/test"),
            "Input.dispatchMouseEvent",
            json!({"type":"mouseMoved","x":1,"y":1}),
        )
        .unwrap();
        assert_eq!(result, json!({"ack":true}));
        server.join().unwrap();
    }

    #[test]
    fn visible_search_click_restores_focus_and_submits_only_once() {
        use std::net::TcpListener;
        use tungstenite::Message;
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .unwrap();
            let mut socket = tungstenite::accept(stream).unwrap();
            let mut requests = Vec::new();
            for _ in 0..5 {
                let request: Value =
                    serde_json::from_str(socket.read().unwrap().to_text().unwrap()).unwrap();
                socket
                    .send(Message::Text(
                        json!({"id":request["id"],"result":{}}).to_string().into(),
                    ))
                    .unwrap();
                requests.push(request);
            }
            assert_eq!(requests[0]["method"], "Emulation.setFocusEmulationEnabled");
            assert_eq!(requests[0]["params"]["enabled"], true);
            assert_eq!(requests[4]["method"], "Emulation.setFocusEmulationEnabled");
            assert_eq!(requests[4]["params"]["enabled"], false);
            let pressed = requests
                .iter()
                .filter(|r| r["params"]["type"] == "mousePressed")
                .count();
            let released = requests
                .iter()
                .filter(|r| r["params"]["type"] == "mouseReleased")
                .count();
            assert_eq!((pressed, released), (1, 1));
            for r in &requests[1..4] {
                assert_eq!(r["method"], "Input.dispatchMouseEvent");
                assert_eq!(r["params"]["x"], 42);
                assert_eq!(r["params"]["y"], 24);
            }
        });
        click_visible_search(
            &format!("ws://127.0.0.1:{port}/devtools/page/test"),
            &json!({"x":42,"y":24}),
        )
        .unwrap();
        server.join().unwrap();
    }
    #[test]
    #[ignore = "v1.6.1 user-authorized read-only desktop searches; no database or paid API"]
    fn live_v161_bounded_search_comparison() {
        assert_eq!(
            std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
            Ok("v161-readonly")
        );
        let report_dir = crate::database::test_data_root()
            .parent()
            .unwrap()
            .to_path_buf();
        let mut reports = vec![];
        for topic in ["高跟", "APP定制"] {
            let request = DiscoveryRequest {
                source: Source::Xiaohongshu,
                topic: topic.into(),
                platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
                time_window: crate::research::domain::ResearchTimeWindow::Last30Days,
                category: "all".into(),
            };
            let mut browser = EdgeSearch::default();
            let result = browser.search(Source::Xiaohongshu, &request, &mut |_| {});
            match result {
                Ok(rows) => {
                    let socket = target(Source::Xiaohongshu).unwrap();
                    let final_page = evaluate(&socket, include_str!("search_page.js")).unwrap();
                    let final_rows: Vec<SearchPost> =
                        serde_json::from_value(final_page["rows"].clone()).unwrap();
                    let collected: std::collections::HashSet<_> = rows
                        .iter()
                        .filter_map(|r| {
                            r.url
                                .as_deref()
                                .and_then(crate::mvp_discovery::post_identity)
                        })
                        .collect();
                    let missed = final_rows
                        .iter()
                        .filter_map(|r| {
                            r.url
                                .as_deref()
                                .and_then(crate::mvp_discovery::post_identity)
                        })
                        .filter(|id| !collected.contains(id))
                        .count();
                    let (filtered, unknown) = super::super::search::filter_posts_with_time_policy(
                        rows,
                        request.time_window,
                        chrono::Utc::now(),
                        true,
                    );
                    reports.push(json!({"topic":topic,"window":"last_30_days","browser":browser.diagnostics,"finalDomRows":final_rows.len(),"finalDomNotCollected":missed,"within":filtered.iter().filter(|r|r.time_status.as_deref()==Some("within")).count(),"outside":filtered.iter().filter(|r|r.time_status.as_deref()==Some("outside")).count(),"unknown":unknown,"returned":filtered.len()}));
                }
                Err(e) => {
                    reports
                        .push(json!({"topic":topic,"error":e.code,"browser":browser.diagnostics}));
                    break;
                }
            }
        }
        std::fs::write(
            report_dir.join("live-search.json"),
            serde_json::to_vec_pretty(&reports).unwrap(),
        )
        .unwrap();
        println!("{}", serde_json::to_string(&reports).unwrap());
        assert_eq!(
            reports.len(),
            2,
            "platform unavailable; do not claim live acceptance"
        );
        assert!(
            reports
                .iter()
                .all(|r| r.get("error").is_none() && r["finalDomNotCollected"] == 0),
            "live comparison incomplete"
        );
    }

    #[test]
    fn observed_new_search_route_accepts_double_encoded_unicode_only_for_the_requested_topic() {
        for topic in ["2026年诺贝尔奖物理得主", "C++ 100% 入门"] {
            let mut url =
                reqwest::Url::parse("https://www.xiaohongshu.com/search_result_ai").unwrap();
            url.query_pairs_mut().append_pair("keyword", topic);
            let encoded = url
                .query()
                .unwrap()
                .trim_start_matches("keyword=")
                .replace('+', "%20");
            url.set_query(None);
            url.query_pairs_mut().append_pair("keyword", &encoded);
            assert!(matches_search_page(url.as_str(), topic));
            assert!(!matches_search_page(url.as_str(), "different query"));
            url.set_host(Some("example.com")).unwrap();
            assert!(!matches_search_page(url.as_str(), topic));
        }
    }

    #[test]
    #[ignore = "read the existing single authorized search result only; never submit or navigate"]
    fn live_read_existing_authenticated_search() {
        assert_eq!(
            std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
            Ok("read-existing-search-only")
        );
        let root = Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance");
        assert_eq!(crate::rehearsal::root().unwrap().as_deref(), Some(root));
        let profile = Path::new(r"D:\咸鱼AI运营助手数据\browser-profiles\xiaohongshu-web");
        let process = process::find_dedicated_edge_processes(profile)
            .into_iter()
            .next()
            .expect("Dedicated session required");
        let pages = entries(process.port).unwrap();
        let socket = select_target(&pages, "www.xiaohongshu.com", process.port)
            .expect("Existing page required");
        let request = DiscoveryRequest {
            source: Source::Xiaohongshu,
            topic: "2026年诺贝尔奖物理得主".into(),
            platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
            time_window: crate::research::domain::ResearchTimeWindow::Last3Days,
            category: "rising".into(),
        };
        assert!(matches_search_page(
            evaluate(&socket, "location.href")
                .unwrap()
                .as_str()
                .unwrap(),
            &request.topic
        ));
        let rows =
            read_submitted_search(&socket, Source::Xiaohongshu, &request, &mut |_| {}).unwrap();
        let read_count = rows.len();
        let (posts, unknown) =
            super::super::search::filter_posts(rows, request.time_window, chrono::Utc::now());
        let report = json!({"mode":"read_existing_search_only","newSearchSubmissions":0,"researchRequests":0,"pageResults":read_count,"within72Hours":posts.len(),"unknownTimeExcluded":unknown,"posts":posts});
        std::fs::write(
            root.join("discovery-existing-search-completion.json"),
            serde_json::to_vec_pretty(&report).unwrap(),
        )
        .unwrap();
        println!("Existing query: {} real page results; {} confirmed within 72 hours; {} unknown times excluded", read_count, posts.len(), unknown);
        assert!(
            !posts.is_empty(),
            "No confirmed results; do not claim verified-result PASS"
        );
    }

    #[test]
    fn chinese_query_is_submitted_as_normal_keyboard_input_and_requires_matching_results() {
        let topic = "2026年诺贝尔奖物理得主";
        let mut sent = vec![];
        submit_query(topic, &mut |method, params| {
            sent.push((method.to_owned(), params));
            Ok(Value::Null)
        })
        .unwrap();
        assert_eq!(sent.len(), 3);
        assert_eq!(sent[0], ("Input.insertText".into(), json!({"text":topic})));
        assert_eq!(sent[1].1["type"], "keyDown");
        assert_eq!(sent[2].1["type"], "keyUp");
        let mut url = reqwest::Url::parse("https://www.xiaohongshu.com/search_result").unwrap();
        url.query_pairs_mut().append_pair("keyword", topic);
        assert!(matches_search_page(url.as_str(), topic));
        assert!(!matches_search_page(
            "https://www.xiaohongshu.com/explore",
            topic
        ));
        assert!(!matches_search_page(url.as_str(), "上一次搜索"));
    }
}

// A non-responsive browser must not leave the workflow running indefinitely.
fn command(socket: &str, method: &str, params: Value) -> Result<Value, AppError> {
    command_batch(socket, &[(method, params)]).map(|mut values| values.remove(0))
}
fn command_batch(socket: &str, commands: &[(&str, Value)]) -> Result<Vec<Value>, AppError> {
    use std::net::{SocketAddr, TcpStream};
    use tungstenite::Message;
    let url = reqwest::Url::parse(socket).map_err(|_| unavailable())?;
    if url.scheme() != "ws" || url.host_str() != Some("127.0.0.1") {
        return Err(unavailable());
    }
    let port = url.port().ok_or_else(unavailable)?;
    let stream = TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_secs(3),
    )
    .map_err(|_| unavailable())?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(5)))?;
    let (mut connection, _) = tungstenite::client(socket, stream).map_err(|_| unavailable())?;
    let mut replies = Vec::new();
    for (index, (method, params)) in commands.iter().enumerate() {
        // Edge can acknowledge a hover just after its own five-second compositor
        // wait. Keep a bounded margin; never resend an input event on timeout.
        stream_timeout_for_command(&mut connection, method)?;
        let id = index + 1;
        connection
            .send(Message::Text(
                json!({"id":id,"method":method,"params":params})
                    .to_string()
                    .into(),
            ))
            .map_err(|_| unavailable())?;
        loop {
            if let Message::Text(text) = connection.read().map_err(|e| {
                unavailable().with_diagnostic(format!("Local CDP {method} read: {e}"))
            })? {
                let value: Value = serde_json::from_str(&text).map_err(|_| unavailable())?;
                if value["id"] != id {
                    continue;
                }
                if value.get("error").is_some() {
                    return Err(error(
                        "DISCOVERY_PAGE_CHANGED",
                        "discoverySearch.pageChanged",
                    ));
                }
                replies.push(value["result"].clone());
                break;
            }
        }
    }
    Ok(replies)
}

fn stream_timeout_for_command(
    connection: &mut tungstenite::WebSocket<std::net::TcpStream>,
    method: &str,
) -> Result<(), AppError> {
    let seconds = if method == "Input.dispatchMouseEvent" {
        10
    } else {
        5
    };
    connection
        .get_mut()
        .set_read_timeout(Some(Duration::from_secs(seconds)))?;
    Ok(())
}
