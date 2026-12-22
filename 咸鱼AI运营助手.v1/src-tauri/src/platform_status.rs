use crate::{
    browser::{cdp, process},
    error::AppError,
};
use serde::Serialize;
use serde_json::json;
use std::{path::PathBuf, time::Duration};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformStatus {
    id: String,
    state: String,
}

fn config(id: &str) -> Result<(&'static str, &'static str, &'static str), AppError> {
    match id {
        "qianfan" => Ok((
            "xiaohongshu-qianfan",
            "ark.xiaohongshu.com",
            crate::discovery::qianfan::LOGIN_URL,
        )),
        "xiaohongshu" => {
            let (profile, host) = crate::discovery::readonly::source_config("xiaohongshu-public")?;
            Ok((profile, host, "https://www.xiaohongshu.com/explore"))
        }
        "xianyu" => Ok(("xianyu", "www.goofish.com", "https://www.goofish.com/")),
        _ => Err(AppError::invalid_input("Unknown platform")),
    }
}

fn profile(name: &str) -> PathBuf {
    PathBuf::from(r"D:\咸鱼AI运营助手数据\browser-profiles").join(name)
}

pub fn classify(auth: bool, login: bool) -> &'static str {
    if auth && !login {
        "authenticated"
    } else if login {
        "auth_required"
    } else {
        "unknown"
    }
}

pub fn detect() -> Vec<PlatformStatus> {
    ["qianfan", "xiaohongshu", "xianyu"]
        .into_iter()
        .map(|id| {
            let (name, host, _) = config(id).unwrap();
            let state =
                detect_one(id, &profile(name), host).unwrap_or_else(|| "unknown".to_owned());
            PlatformStatus {
                id: id.to_owned(),
                state,
            }
        })
        .collect()
}

fn detect_one(id: &str, profile: &std::path::Path, host: &str) -> Option<String> {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(2))
        .build()
        .ok()?;
    for process in process::find_dedicated_edge_processes(profile) {
        let pages = client
            .get(format!("http://127.0.0.1:{}/json/list", process.port))
            .send()
            .ok()?
            .json::<Vec<serde_json::Value>>()
            .ok()?;
        for page in pages {
            if page["type"].as_str() != Some("page") {
                continue;
            }
            let url = reqwest::Url::parse(page["url"].as_str()?).ok()?;
            if id == "qianfan" && url.host_str() == Some("customer.xiaohongshu.com") {
                return Some("auth_required".into());
            }
            if url.host_str() != Some(host) {
                continue;
            }
            let socket = page["webSocketDebuggerUrl"].as_str()?;
            let socket_url = reqwest::Url::parse(socket).ok()?;
            if socket_url.host_str() != Some("127.0.0.1") || socket_url.port() != Some(process.port)
            {
                continue;
            }
            // Read visible state only. Never read cookies, inputs, passwords or verification codes.
            let result = cdp::command(socket, "Runtime.evaluate", json!({"expression": "(() => { const t = document.body?.innerText || ''; return { auth: /退出登录|退出账号|店铺管理|买点洞察/.test(t) || Array.from(document.querySelectorAll('a[href]')).some(a => /^(我|个人主页|我的主页)$/.test((a.textContent || '').trim()) && /user.profile|personal/.test(a.getAttribute('href') || '')), login: /扫码登录|手机号登录|登录后查看/.test(t) }; })()", "returnByValue": true})).ok()?;
            let value = &result["result"]["value"];
            return Some(
                classify(
                    value["auth"].as_bool().unwrap_or(false),
                    value["login"].as_bool().unwrap_or(false),
                )
                .into(),
            );
        }
    }
    None
}

pub fn open(id: &str) -> Result<(), AppError> {
    let (name, _, url) = config(id)?;
    let profile = profile(name);
    // Never fall back to the person's everyday browser profile.
    for base in [
        std::env::var_os("ProgramFiles(x86)"),
        std::env::var_os("ProgramFiles"),
    ]
    .into_iter()
    .flatten()
    {
        let exe = PathBuf::from(base).join(r"Microsoft\Edge\Application\msedge.exe");
        if exe.is_file() {
            std::fs::create_dir_all(&profile)?;
            let port = process::find_dedicated_edge_processes(&profile)
                .first()
                .map(|p| p.port)
                .unwrap_or(cdp::available_local_port()?);
            std::process::Command::new(exe)
                .arg(format!("--user-data-dir={}", profile.display()))
                .arg("--remote-debugging-address=127.0.0.1")
                .arg(format!("--remote-debugging-port={port}"))
                .arg(url)
                .spawn()?;
            return Ok(());
        }
    }
    Err(AppError::new("BROWSER_NOT_FOUND", "errors.unknown", None))
}

#[cfg(test)]
mod tests {
    #[test]
    fn xiaohongshu_login_and_discovery_share_the_user_selected_profile() {
        let (profile, host, login_url) = super::config("xiaohongshu").unwrap();
        assert_eq!(profile, "xiaohongshu-web");
        assert_eq!(host, "www.xiaohongshu.com");
        assert_eq!(login_url, "https://www.xiaohongshu.com/explore");
        assert_eq!(
            (profile, host),
            crate::discovery::readonly::source_config("xiaohongshu-public").unwrap()
        );
    }

    #[test]
    fn no_assumed_login_from_profile_or_old_database() {
        assert_eq!(super::classify(false, false), "unknown");
        assert_eq!(super::classify(false, true), "auth_required");
        assert_eq!(super::classify(true, false), "authenticated");
        assert_eq!(super::classify(true, true), "auth_required");
        assert!(super::config("arbitrary URL").is_err());
    }
}
