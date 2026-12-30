use crate::state::AppState;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const FILL: &str = include_str!("../../src/features/platform/creatorFill.js");
const OPEN_ERROR: &str = "无法打开官方创作页";
const INVALID: &str = "请检查发布内容或图片格式及大小";

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Platform {
    Xiaohongshu,
    Xianyu,
    Douyin,
}

impl Platform {
    fn target(self) -> Url {
        let address = match self {
            Self::Xiaohongshu => "https://creator.xiaohongshu.com/publish/publish?target=image",
            Self::Xianyu => "https://www.goofish.com/publish",
            Self::Douyin => "https://creator.douyin.com/creator-micro/content/upload",
        };
        Url::parse(address).expect("static creator URL")
    }

    fn allows(self, url: &Url) -> bool {
        if !secure(url) {
            return false;
        }
        if is_editor(url, &self.target()) {
            return true;
        }
        let path = url.path().strip_suffix('/').unwrap_or(url.path());
        matches!(
            (self, url.host_str(), path),
            (
                Self::Xiaohongshu,
                Some("creator.xiaohongshu.com"),
                "/login" | "/creator/login"
            ) | (Self::Xianyu, Some("www.goofish.com"), "/login")
                | (
                    Self::Xianyu,
                    Some("login.taobao.com"),
                    "/member/login.jhtml" | "/member/login.jhtm"
                )
                | (
                    Self::Xianyu,
                    Some("passport.goofish.com"),
                    "/mini_login.htm"
                )
                | (
                    Self::Douyin,
                    Some("creator.douyin.com"),
                    "" | "/login" | "/creator-micro/login" | "/creator-micro"
                )
        )
    }
}

fn secure(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
}

fn is_editor(url: &Url, target: &Url) -> bool {
    secure(url) && url.host_str() == target.host_str() && url.path() == target.path()
}

fn local_main(label: &str, url: &Url) -> bool {
    label == "main"
        && (matches!(
            (url.scheme(), url.host_str(), url.port()),
            ("tauri", Some("localhost"), None) | ("http" | "https", Some("tauri.localhost"), None)
        ) || (cfg!(debug_assertions)
            && url.origin().ascii_serialization() == "http://localhost:1420"))
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Draft {
    title: String,
    text: String,
    #[serde(default)]
    price: String,
    images: Vec<String>,
}

impl Draft {
    fn validate(&self) -> Result<(), &'static str> {
        if self.title.len() > 4096
            || self.text.len() > 256 * 1024
            || self.price.len() > 64
            || self.images.len() > 35
            || self.images.iter().map(String::len).sum::<usize>() > 64 * 1024 * 1024
            || (self.images.is_empty()
                && self.title.trim().is_empty()
                && self.text.trim().is_empty())
        {
            return Err(INVALID);
        }
        for image in &self.images {
            let (mime, data) = image.split_once(',').ok_or(INVALID)?;
            if !matches!(
                mime,
                "data:image/png;base64" | "data:image/jpeg;base64" | "data:image/webp;base64"
            ) || data.is_empty()
                || STANDARD.decode(data).is_err()
            {
                return Err(INVALID);
            }
        }
        Ok(())
    }
}

fn profile(state: &AppState, target: &Url) -> Option<PathBuf> {
    if crate::billing::client::cloud_base().is_some() && !crate::billing::client::is_cloud_session()
    {
        return None;
    }
    let runtime = state.runtime.lock();
    Some(
        runtime
            .as_ref()?
            .paths
            .webview_data()
            .join("creator")
            .join(target.host_str()?),
    )
}

fn ready_guard(target: &Url) -> String {
    format!(
        r#"window === window.top && location.origin === '{}' && location.pathname === '{}'
        && !location.username && !location.password && document.readyState === 'complete'
        && !!document.querySelector('input[type=file],textarea,[contenteditable=true],input[placeholder*="标题"]')"#,
        target.origin().ascii_serialization(),
        target.path()
    )
}

// WebView2 can finish loading a login page and reach the editor later via SPA routing.
// Probe only for a boolean, never read cookies, field contents, or redirect parameters.
async fn ready(window: &WebviewWindow, guard: &str) -> bool {
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    let result = window.eval_with_callback(guard.to_owned(), move |value| {
        let _ = tx.try_send(value == "true");
    });
    result.is_ok()
        && matches!(
            tokio::time::timeout(Duration::from_secs(2), rx.recv()).await,
            Ok(Some(true))
        )
}

// One task owns the draft. Reloads only update the readiness flag.
async fn deliver(
    window: WebviewWindow,
    target: Url,
    directory: PathBuf,
    loaded: Arc<AtomicBool>,
    draft: Draft,
) {
    let guard = ready_guard(&target);
    let current = || profile(&window.state::<AppState>(), &target).as_ref() == Some(&directory);
    let editor =
        || loaded.load(Ordering::Acquire) && window.url().is_ok_and(|url| is_editor(&url, &target));
    let deadline = tokio::time::Instant::now() + Duration::from_secs(600);
    while tokio::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(750)).await;
        if window
            .app_handle()
            .get_webview_window(window.label())
            .is_none()
            || !current()
        {
            return;
        }
        if !editor() || !ready(&window, &guard).await {
            continue;
        }
        let Ok(script) = fill_script(&guard, &draft) else {
            return;
        };
        if current() && editor() {
            let _ = window.eval(script);
            return;
        }
    }
}

fn fill_script(guard: &str, draft: &Draft) -> serde_json::Result<String> {
    let json = serde_json::to_string(draft)?;
    Ok(format!(
        r#"(() => {{
        if (!({guard})) return;
        {FILL}
        void fillCreatorDraft({json}).catch(() => {{}});
    }})()"#
    ))
}

#[tauri::command]
pub(crate) async fn prefill_publish_platform(
    window: WebviewWindow,
    platform: Platform,
    draft: Option<Draft>,
) -> Result<(), &'static str> {
    if !window
        .url()
        .is_ok_and(|url| local_main(window.label(), &url))
    {
        return Err(OPEN_ERROR);
    }
    if let Some(content) = &draft {
        content.validate()?;
    }
    let target = platform.target();
    let directory = profile(&window.state::<AppState>(), &target).ok_or("请先登录智枢万象")?;
    std::fs::create_dir_all(&directory).map_err(|_| OPEN_ERROR)?;
    let loaded = Arc::new(AtomicBool::new(false));
    let page = loaded.clone();
    let creator = WebviewWindowBuilder::new(
        window.app_handle(),
        format!("creator-{}", uuid::Uuid::new_v4()),
        WebviewUrl::External(target.clone()),
    )
    .title("官方创作页 · 请核对后手动发布")
    .inner_size(1200.0, 820.0)
    .data_directory(directory.clone())
    .disable_drag_drop_handler()
    .on_navigation(move |url| platform.allows(url))
    .on_new_window(|_, _| NewWindowResponse::Deny)
    .on_page_load(move |_, payload| {
        page.store(
            payload.event() == PageLoadEvent::Finished,
            Ordering::Release,
        );
    })
    .build()
    .map_err(|_| OPEN_ERROR)?;
    if let Some(draft) = draft {
        tauri::async_runtime::spawn(deliver(creator, target, directory, loaded, draft));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_local_main_can_request_a_creator_window() {
        let app = Url::parse("http://tauri.localhost/index.html").unwrap();
        assert!(local_main("main", &app));
        assert!(!local_main("creator", &app));
        assert!(!local_main("main", &Platform::Douyin.target()));
        assert!(crate::app_mode::Mode::Production.command_allowed("prefill_publish_platform"));
    }

    #[test]
    fn login_redirects_never_receive_a_draft() {
        for (platform, login) in [
            (
                Platform::Xianyu,
                "https://login.taobao.com/member/login.jhtml",
            ),
            (Platform::Douyin, "https://creator.douyin.com/"),
            (
                Platform::Xiaohongshu,
                "https://creator.xiaohongshu.com/login",
            ),
        ] {
            let target = platform.target();
            let login = Url::parse(login).unwrap();
            assert!(platform.allows(&target));
            assert!(platform.allows(&login));
            assert!(!is_editor(&login, &target));
            assert!(is_editor(&target.join("?from=login").unwrap(), &target));
            assert!(!platform.allows(&target.join("/settings").unwrap()));
        }
    }

    #[test]
    fn rejects_other_origins_and_lookalike_routes() {
        for address in [
            "http://www.goofish.com/publish",
            "https://www.goofish.com:444/publish",
            "https://www.goofish.com.example.org/publish",
            "https://user@www.goofish.com/publish",
            "https://www.goofish.com/publish/edit",
            "https://www.goofish.com/other#/publish",
            "https://creator.xiaohongshu.com/login",
            "https://creator.douyin.com/creator-micro/content/upload",
            "about:blank",
            "tauri://localhost/index.html",
        ] {
            assert!(!Platform::Xianyu.allows(&Url::parse(address).unwrap()));
        }
    }

    #[test]
    fn accepts_inline_images_and_encodes_text_as_data() {
        let mut draft = Draft {
            title: "标题".into(),
            text: "引号\"\n换行".into(),
            price: "12.50".into(),
            images: vec!["data:image/png;base64,YQ==".into()],
        };
        draft.validate().unwrap();
        let guard = ready_guard(&Platform::Xianyu.target());
        let script = fill_script(&guard, &draft).unwrap();
        assert!(script.contains(&guard));
        assert!(script.contains(&serde_json::to_string(&draft.text).unwrap()));
        assert_eq!(script.matches("void fillCreatorDraft(").count(), 1);
        for invalid in [
            "https://example.org/a.png",
            "data:image/svg+xml;base64,YQ==",
            "data:image/jpeg;base64,%",
        ] {
            draft.images[0] = invalid.into();
            assert!(draft.validate().is_err());
        }
    }
}
