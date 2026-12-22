use super::{
    adapter::XianyuPageAdapter,
    cdp,
    domain::{
        BrowserDetectionResult, BrowserStatus, DiagnosticResult, PageInspection,
        PublishResultEvidence, XIANYU_ADAPTER_VERSION,
    },
    metrics_adapter::{MetricsPageEvidence, XianyuMetricsAdapter},
    process,
};
use crate::publishing::domain::{PageDraftValidation, PublishSnapshot};
use crate::{error::AppError, paths::AppPaths};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

const XIANYU_HOME: &str = "https://www.goofish.com/";
pub trait BrowserAutomationService: Send + Sync {
    fn status(&self, paths: &AppPaths) -> BrowserStatus;
    fn launch(&self, paths: &AppPaths) -> Result<BrowserStatus, AppError>;
    fn reconnect_and_inspect(&self, paths: &AppPaths) -> Result<BrowserDetectionResult, AppError>;
    fn inspect(&self) -> Result<PageInspection, AppError>;
    fn diagnostic(&self, paths: &AppPaths) -> Result<DiagnosticResult, AppError>;
    #[allow(dead_code)]
    fn final_submit_action(&self) -> Result<(), AppError>;
    fn close(&self, paths: &AppPaths) -> Result<(), AppError>;
}

pub trait MetricsCollectionService: Send + Sync {
    fn read_own_item_metrics(&self, published_url: &str) -> Result<MetricsPageEvidence, AppError>;
}

#[derive(Default)]
pub struct LocalEdgeBrowserService {
    session: Mutex<Option<BrowserSession>>,
}

struct BrowserSession {
    process_id: u32,
    port: u16,
    socket_url: String,
    profile_path: PathBuf,
    launch_timestamp: String,
}

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionDescriptor {
    process_id: u32,
    port: u16,
    profile_path: String,
    launch_timestamp: String,
}

struct AttachmentObservation {
    process_running: bool,
    process_id: Option<u32>,
    port: Option<u16>,
    launch_timestamp: Option<String>,
    health: Option<cdp::CdpHealth>,
    error_code: Option<String>,
}

impl BrowserAutomationService for LocalEdgeBrowserService {
    fn status(&self, paths: &AppPaths) -> BrowserStatus {
        let edge = find_edge();
        let observation = self.refresh_attachment(paths);
        let inspection = observation
            .health
            .as_ref()
            .and_then(|health| self.inspect_socket(&health.socket_url).ok());
        let connected = observation.health.is_some();
        let page_count = observation
            .health
            .as_ref()
            .map_or(0, |health| health.page_count);
        let health_current_url = observation
            .health
            .as_ref()
            .map(|health| health.current_url.clone());
        let inspection_failed = connected && inspection.is_none();
        BrowserStatus {
            available: edge.is_some(),
            state: if connected {
                "connected"
            } else if observation.process_running {
                "automation_not_connected"
            } else if edge.is_some() {
                "ready"
            } else {
                "edge_not_found"
            }
            .to_owned(),
            engine: "system_edge".to_owned(),
            executable_path: edge.map(|path| path.to_string_lossy().into_owned()),
            profile_path: paths
                .xianyu_browser_profile()
                .to_string_lossy()
                .into_owned(),
            binaries_path: paths.browser_binaries().to_string_lossy().into_owned(),
            downloads_path: paths.browser_downloads().to_string_lossy().into_owned(),
            diagnostics_path: paths.browser_diagnostics().to_string_lossy().into_owned(),
            temp_path: paths.browser_temp().to_string_lossy().into_owned(),
            publish_mode: "assisted_manual_confirmation".to_owned(),
            adapter_version: XIANYU_ADAPTER_VERSION.to_owned(),
            connected,
            process_running: observation.process_running,
            process_id: observation.process_id,
            launch_timestamp: observation.launch_timestamp,
            cdp_host: "127.0.0.1".to_owned(),
            cdp_port: observation.port,
            cdp_reachable: connected,
            page_count,
            current_url: inspection
                .as_ref()
                .map(|value| value.url.clone())
                .or(health_current_url),
            adapter_detectable: inspection.is_some(),
            can_reconnect: observation.process_running,
            error_code: observation
                .error_code
                .or_else(|| inspection_failed.then(|| "PAGE_INSPECTION_FAILED".to_owned())),
        }
    }

    fn launch(&self, paths: &AppPaths) -> Result<BrowserStatus, AppError> {
        let current = self.status(paths);
        if current.connected {
            return Ok(current);
        }
        if current.process_running {
            return Err(AppError::new(
                "BROWSER_AUTOMATION_NOT_CONNECTED",
                "m5.errors.browserAutomationNotConnected",
                None,
            ));
        }
        let edge = find_edge()
            .ok_or_else(|| AppError::new("EDGE_NOT_FOUND", "m5.errors.edgeNotFound", None))?;
        fs::create_dir_all(paths.xianyu_browser_profile())?;
        fs::create_dir_all(paths.browser_downloads())?;
        let port = cdp::available_local_port()?;
        let mut command = Command::new(edge);
        command
            .arg(format!(
                "--user-data-dir={}",
                paths.xianyu_browser_profile().display()
            ))
            .arg(format!("--remote-debugging-port={port}"))
            .arg("--remote-debugging-address=127.0.0.1")
            .arg("--no-first-run")
            .arg("--new-window")
            .arg(XIANYU_HOME);
        let mut child = command.spawn()?;
        let health = match cdp::wait_for_page(port) {
            Ok(health) => health,
            Err(error) => {
                let _ = child.kill();
                return Err(error);
            }
        };
        let process_id = process::find_dedicated_edge_processes(&paths.xianyu_browser_profile())
            .into_iter()
            .find(|process| process.port == port)
            .map_or_else(|| child.id(), |process| process.pid);
        let launch_timestamp = chrono::Utc::now().to_rfc3339();
        cdp::command(
            &health.socket_url,
            "Browser.setDownloadBehavior",
            json!({"behavior": "allow", "downloadPath": paths.browser_downloads()}),
        )?;
        let session = BrowserSession {
            process_id,
            port,
            socket_url: health.socket_url,
            profile_path: paths.xianyu_browser_profile(),
            launch_timestamp,
        };
        self.save_session(paths, &session)?;
        *self.session.lock() = Some(session);
        Ok(self.status(paths))
    }

    fn reconnect_and_inspect(&self, paths: &AppPaths) -> Result<BrowserDetectionResult, AppError> {
        let status = self.status(paths);
        if !status.process_running {
            return Err(AppError::new(
                "BROWSER_CLOSED",
                "m5.errors.browserClosed",
                None,
            ));
        }
        if !status.cdp_reachable {
            return Err(AppError::new(
                "BROWSER_AUTOMATION_NOT_CONNECTED",
                "m5.errors.browserAutomationNotConnected",
                None,
            ));
        }
        let inspection = self.inspect()?;
        Ok(BrowserDetectionResult {
            browser: self.status(paths),
            inspection,
        })
    }

    fn inspect(&self) -> Result<PageInspection, AppError> {
        let socket = self.socket_url()?;
        self.inspect_socket(&socket)
    }

    fn diagnostic(&self, paths: &AppPaths) -> Result<DiagnosticResult, AppError> {
        let browser = self.status(paths);
        if !browser.connected {
            return Err(AppError::new(
                "BROWSER_AUTOMATION_NOT_CONNECTED",
                "m5.errors.browserAutomationNotConnected",
                None,
            ));
        }
        let inspection = self.inspect()?;
        let socket = self.socket_url()?;
        let directory = paths
            .browser_diagnostics()
            .join(chrono::Local::now().format("%Y%m%d-%H%M%S").to_string());
        fs::create_dir_all(&directory)?;
        let snapshot = cdp::evaluate(&socket, XianyuPageAdapter::sanitized_snapshot_script())?
            .as_str()
            .unwrap_or_default()
            .to_owned();
        let snapshot_path = directory.join("page.sanitized.html");
        fs::write(&snapshot_path, snapshot)?;
        fs::write(
            directory.join("inspection.json"),
            serde_json::to_vec_pretty(&json!({"browser": &browser, "inspection": &inspection}))
                .map_err(|error| {
                    AppError::new(
                        "DIAGNOSTIC_FAILED",
                        "m5.errors.diagnostic",
                        Some(error.to_string()),
                    )
                })?,
        )?;
        Ok(DiagnosticResult {
            directory: directory.to_string_lossy().into_owned(),
            screenshot_path: String::new(),
            snapshot_path: snapshot_path.to_string_lossy().into_owned(),
            browser,
            inspection,
        })
    }

    fn final_submit_action(&self) -> Result<(), AppError> {
        Err(AppError::new(
            "FINAL_SUBMIT_BLOCKED",
            "m5.errors.finalSubmitBlocked",
            None,
        ))
    }

    fn close(&self, paths: &AppPaths) -> Result<(), AppError> {
        let session = self.session.lock().take();
        if let Some(session) = session {
            let _ = cdp::command(&session.socket_url, "Browser.close", json!({}));
            std::thread::sleep(std::time::Duration::from_millis(300));
            let _ =
                process::terminate_process(session.process_id, session.port, &session.profile_path);
        } else {
            for process in process::find_dedicated_edge_processes(&paths.xianyu_browser_profile()) {
                let _ = process::terminate_process(
                    process.pid,
                    process.port,
                    &paths.xianyu_browser_profile(),
                );
            }
        }
        let _ = fs::remove_file(paths.xianyu_browser_session());
        Ok(())
    }
}

impl MetricsCollectionService for LocalEdgeBrowserService {
    fn read_own_item_metrics(&self, published_url: &str) -> Result<MetricsPageEvidence, AppError> {
        let trusted_url = cdp::sanitize_published_url(published_url).ok_or_else(|| {
            AppError::new(
                "METRICS_URL_UNTRUSTED",
                "m6.errors.metricsUrlUntrusted",
                None,
            )
        })?;
        let expected_item_id = item_id_from_url(&trusted_url).ok_or_else(|| {
            AppError::new(
                "METRICS_URL_UNTRUSTED",
                "m6.errors.metricsUrlUntrusted",
                None,
            )
        })?;
        let socket = self.socket_url()?;
        cdp::command(&socket, "Page.navigate", json!({"url": trusted_url}))?;
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let value = cdp::evaluate(&socket, XianyuMetricsAdapter::read_script())?;
            let mut evidence: MetricsPageEvidence =
                serde_json::from_value(value).map_err(|error| {
                    AppError::new(
                        "METRICS_PAGE_READ_FAILED",
                        "m6.errors.metricsPageReadFailed",
                        Some(error.to_string()),
                    )
                })?;
            evidence.page_url = cdp::sanitize_url(&evidence.page_url);
            if evidence.security_challenge {
                return Err(AppError::new(
                    "SECURITY_VERIFICATION_REQUIRED",
                    "m6.errors.securityVerificationRequired",
                    None,
                ));
            }
            if evidence.item_id.as_deref() != Some(expected_item_id.as_str()) {
                continue;
            }
            if evidence.page_unavailable {
                return Ok(evidence);
            }
            if evidence.trusted_item_page && evidence.own_item_page {
                return Ok(evidence);
            }
        }
        Err(AppError::new(
            "METRICS_OWN_ITEM_NOT_CONFIRMED",
            "m6.errors.metricsOwnItemNotConfirmed",
            None,
        ))
    }
}

impl LocalEdgeBrowserService {
    pub fn open_publish_page(&self) -> Result<PageInspection, AppError> {
        let socket = self.socket_url()?;
        let current = self.inspect_socket(&socket)?;
        let opened_from_home = !current.url.ends_with("/publish");
        if opened_from_home {
            let entry = cdp::evaluate_with_user_gesture(
                &socket,
                r#"(() => {
              const visible = (element) => {
                const style = getComputedStyle(element);
                const rect = element.getBoundingClientRect();
                return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
              };
              const matches = [...document.querySelectorAll('a[href]')].filter((element) => {
                if (!visible(element)) return false;
                try {
                  const url = new URL(element.href, location.href);
                  return url.hostname.endsWith('goofish.com') && url.pathname === '/publish';
                } catch { return false; }
              });
              document.querySelectorAll('[data-xianyu-ai-navigation]').forEach((element) => element.removeAttribute('data-xianyu-ai-navigation'));
              if (matches.length !== 1) return { ready: false, count: matches.length };
              const entry = matches[0];
              entry.setAttribute('data-xianyu-ai-navigation', 'publish');
              entry.focus();
              entry.click();
              return {
                activated: true,
                count: 1,
                role: entry.getAttribute('role') || 'link',
                name: (entry.getAttribute('aria-label') || entry.textContent || '').trim().slice(0, 80)
              };
                })()"#,
            )?;
            if entry.get("activated").and_then(Value::as_bool) != Some(true) {
                return Err(AppError::new(
                    "PUBLISH_ENTRY_NOT_FOUND",
                    "m5.errors.publishEntryNotFound",
                    Some(format!(
                        "Expected one visible /publish link, found {}",
                        entry.get("count").and_then(Value::as_u64).unwrap_or(0)
                    )),
                ));
            }
        }
        if !opened_from_home {
            return Ok(current);
        }
        for _ in 0..80 {
            std::thread::sleep(std::time::Duration::from_millis(250));
            let health = {
                let mut session = self.session.lock();
                let current = session.as_mut().ok_or_else(|| {
                    AppError::new("BROWSER_CLOSED", "m5.errors.browserClosed", None)
                })?;
                let health = cdp::probe(current.port)?;
                current.socket_url = health.socket_url.clone();
                health
            };
            let inspection = self.inspect_socket(&health.socket_url)?;
            if matches!(
                inspection.page_state,
                super::domain::PageState::Login
                    | super::domain::PageState::PublishForm
                    | super::domain::PageState::SecurityVerification
            ) {
                return Ok(inspection);
            }
        }
        self.inspect()
    }

    pub fn fill_publish_draft(
        &self,
        snapshot: &PublishSnapshot,
    ) -> Result<PageDraftValidation, AppError> {
        let (socket, _) = self.prepare_publish_form()?;
        let current = self.read_draft_validation(&socket, snapshot)?;
        if current.image_preview_count > 0 && current.image_preview_count != snapshot.images.len() {
            return Err(AppError::new(
                "PAGE_DRAFT_VALIDATION_FAILED",
                "m5.errors.draftValidation",
                Some("Existing image previews do not match the immutable snapshot".to_owned()),
            ));
        }
        if !snapshot.images.is_empty() && current.image_preview_count == 0 {
            upload_images(
                &socket,
                &snapshot
                    .images
                    .iter()
                    .map(|image| image.path.clone())
                    .collect::<Vec<_>>(),
            )?;
            self.wait_for_image_previews(&socket, snapshot)?;
        }
        let (socket, title_supported) = self.prepare_publish_form()?;
        if title_supported {
            fill_marked_field(&socket, "title", &snapshot.title)?;
        }
        fill_marked_field(&socket, "description", &snapshot.description)?;
        fill_marked_field(&socket, "price", &format_price(snapshot.price))?;
        self.wait_for_draft_validation(&socket, snapshot)
    }

    pub fn revalidate_publish_draft(
        &self,
        snapshot: &PublishSnapshot,
    ) -> Result<PageDraftValidation, AppError> {
        let (socket, _) = self.prepare_publish_form()?;
        self.wait_for_draft_validation(&socket, snapshot)
    }

    pub fn detect_publish_result(
        &self,
        snapshot: &PublishSnapshot,
    ) -> Result<PublishResultEvidence, AppError> {
        self.socket_url()?;
        let port = self
            .session
            .lock()
            .as_ref()
            .map(|session| session.port)
            .ok_or_else(|| AppError::new("BROWSER_CLOSED", "m5.errors.browserClosed", None))?;
        let results = cdp::goofish_page_targets(port)?
            .into_iter()
            .filter_map(|target| {
                cdp::evaluate(
                    &target.socket_url,
                    &XianyuPageAdapter::publish_result_script(snapshot),
                )
                .ok()
                .and_then(|value| serde_json::from_value::<PublishResultEvidence>(value).ok())
            })
            .map(|mut result| {
                result.page_url = cdp::sanitize_url(&result.page_url);
                result.published_url = result
                    .published_url
                    .as_deref()
                    .and_then(cdp::sanitize_published_url);
                result
            })
            .collect::<Vec<_>>();
        use super::domain::PublishResultState;
        results
            .iter()
            .find(|result| {
                result.state == PublishResultState::Success && result.published_url.is_some()
            })
            .or_else(|| {
                results
                    .iter()
                    .find(|result| result.state == PublishResultState::SecurityVerificationRequired)
            })
            .or_else(|| {
                results
                    .iter()
                    .find(|result| result.state == PublishResultState::Failure)
            })
            .or_else(|| results.first())
            .cloned()
            .ok_or_else(|| {
                AppError::new(
                    "PUBLISH_RESULT_DETECTION_FAILED",
                    "m5.errors.publishResultDetection",
                    None,
                )
            })
    }

    fn prepare_publish_form(&self) -> Result<(String, bool), AppError> {
        let socket = self.socket_url()?;
        let inspection = self.inspect()?;
        if inspection.security_challenge {
            return Err(AppError::new(
                "SECURITY_VERIFICATION_REQUIRED",
                "m5.securityStop",
                None,
            ));
        }
        if inspection.page_state != super::domain::PageState::PublishForm {
            return Err(AppError::new(
                if inspection.structure_changed {
                    "PAGE_STRUCTURE_CHANGED"
                } else {
                    "PAGE_STRUCTURE_UNSUPPORTED"
                },
                "m5.unsupported",
                None,
            ));
        }

        let marked = cdp::evaluate(&socket, XianyuPageAdapter::mark_publish_fields_script())?;
        if !marked
            .get("ready")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            return Err(AppError::new(
                "PAGE_STRUCTURE_UNSUPPORTED",
                "m5.unsupported",
                None,
            ));
        }
        let title_supported = marked
            .get("titleSupported")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Ok((socket, title_supported))
    }

    fn wait_for_draft_validation(
        &self,
        socket: &str,
        snapshot: &PublishSnapshot,
    ) -> Result<PageDraftValidation, AppError> {
        for _ in 0..180 {
            let validation = self.read_draft_validation(socket, snapshot)?;
            if draft_validation_complete(&validation) {
                return Ok(validation);
            }
            if !validation.security_challenge_absent {
                return Err(AppError::new(
                    "SECURITY_VERIFICATION_REQUIRED",
                    "m5.securityStop",
                    None,
                ));
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        self.read_draft_validation(socket, snapshot)
    }

    fn wait_for_image_previews(
        &self,
        socket: &str,
        snapshot: &PublishSnapshot,
    ) -> Result<(), AppError> {
        for _ in 0..180 {
            let validation = self.read_draft_validation(socket, snapshot)?;
            if validation.image_preview_detected {
                return Ok(());
            }
            if !validation.security_challenge_absent {
                return Err(AppError::new(
                    "SECURITY_VERIFICATION_REQUIRED",
                    "m5.securityStop",
                    None,
                ));
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        Err(AppError::new(
            "PAGE_DRAFT_VALIDATION_FAILED",
            "m5.errors.draftValidation",
            Some("Image previews did not finish before the validation timeout".to_owned()),
        ))
    }

    fn read_draft_validation(
        &self,
        socket: &str,
        snapshot: &PublishSnapshot,
    ) -> Result<PageDraftValidation, AppError> {
        let script = XianyuPageAdapter::draft_validation_script(
            &snapshot.title,
            &snapshot.description,
            &format_price(snapshot.price),
            snapshot.images.len(),
        );
        let value = cdp::evaluate(socket, &script)?;
        serde_json::from_value(value).map_err(|error| {
            AppError::new(
                "PAGE_DRAFT_VALIDATION_FAILED",
                "m5.errors.draftValidation",
                Some(error.to_string()),
            )
        })
    }

    fn socket_url(&self) -> Result<String, AppError> {
        let mut guard = self.session.lock();
        let session = guard.as_mut().ok_or_else(|| {
            AppError::new(
                "BROWSER_NOT_CONNECTED",
                "m5.errors.browserNotConnected",
                None,
            )
        })?;
        if !process::process_matches(session.process_id, session.port, &session.profile_path) {
            *guard = None;
            return Err(AppError::new(
                "BROWSER_CLOSED",
                "m5.errors.browserClosed",
                None,
            ));
        }
        let health = cdp::probe(session.port).map_err(|_| {
            AppError::new(
                "BROWSER_AUTOMATION_NOT_CONNECTED",
                "m5.errors.browserAutomationNotConnected",
                None,
            )
        })?;
        session.socket_url = health.socket_url;
        Ok(session.socket_url.clone())
    }

    fn inspect_socket(&self, socket: &str) -> Result<PageInspection, AppError> {
        let value = cdp::evaluate(socket, XianyuPageAdapter::live_inspection_script())?;
        let mut inspection: PageInspection = serde_json::from_value(value).map_err(|error| {
            AppError::new(
                "PAGE_INSPECTION_FAILED",
                "m5.errors.pageInspection",
                Some(error.to_string()),
            )
        })?;
        inspection.url = cdp::sanitize_url(&inspection.url);
        Ok(inspection)
    }

    fn refresh_attachment(&self, paths: &AppPaths) -> AttachmentObservation {
        let profile = paths.xianyu_browser_profile();
        if let Some(observation) = self.refresh_current_session(&profile) {
            return observation;
        }

        let descriptor = self.read_session(paths).filter(|descriptor| {
            normalized_path(Path::new(&descriptor.profile_path)) == normalized_path(&profile)
        });
        let mut candidates = process::find_dedicated_edge_processes(&profile);
        candidates.sort_by_key(|process| std::cmp::Reverse(process.start_time));
        if let Some(descriptor) = descriptor.as_ref() {
            candidates.sort_by_key(|process| process.pid != descriptor.process_id);
        }

        for candidate in &candidates {
            if let Ok(health) = cdp::probe(candidate.port) {
                let launch_timestamp = descriptor
                    .as_ref()
                    .filter(|value| {
                        value.process_id == candidate.pid && value.port == candidate.port
                    })
                    .map(|value| value.launch_timestamp.clone())
                    .unwrap_or_else(|| unix_timestamp(candidate.start_time));
                let session = BrowserSession {
                    process_id: candidate.pid,
                    port: candidate.port,
                    socket_url: health.socket_url.clone(),
                    profile_path: profile.clone(),
                    launch_timestamp: launch_timestamp.clone(),
                };
                let _ = self.save_session(paths, &session);
                *self.session.lock() = Some(session);
                return AttachmentObservation {
                    process_running: true,
                    process_id: Some(candidate.pid),
                    port: Some(candidate.port),
                    launch_timestamp: Some(launch_timestamp),
                    health: Some(health),
                    error_code: None,
                };
            }
        }

        let candidate = candidates.first();
        AttachmentObservation {
            process_running: candidate.is_some(),
            process_id: candidate.map(|value| value.pid),
            port: candidate.map(|value| value.port),
            launch_timestamp: candidate.map(|value| unix_timestamp(value.start_time)),
            health: None,
            error_code: candidate.map(|_| "BROWSER_AUTOMATION_NOT_CONNECTED".to_owned()),
        }
    }

    fn refresh_current_session(&self, profile: &Path) -> Option<AttachmentObservation> {
        let mut guard = self.session.lock();
        let session = guard.as_mut()?;
        if normalized_path(&session.profile_path) != normalized_path(profile)
            || !process::process_matches(session.process_id, session.port, profile)
        {
            *guard = None;
            return None;
        }
        match cdp::probe(session.port) {
            Ok(health) => {
                session.socket_url = health.socket_url.clone();
                Some(AttachmentObservation {
                    process_running: true,
                    process_id: Some(session.process_id),
                    port: Some(session.port),
                    launch_timestamp: Some(session.launch_timestamp.clone()),
                    health: Some(health),
                    error_code: None,
                })
            }
            Err(_) => Some(AttachmentObservation {
                process_running: true,
                process_id: Some(session.process_id),
                port: Some(session.port),
                launch_timestamp: Some(session.launch_timestamp.clone()),
                health: None,
                error_code: Some("BROWSER_AUTOMATION_NOT_CONNECTED".to_owned()),
            }),
        }
    }

    fn save_session(&self, paths: &AppPaths, session: &BrowserSession) -> Result<(), AppError> {
        let descriptor = SessionDescriptor {
            process_id: session.process_id,
            port: session.port,
            profile_path: session.profile_path.to_string_lossy().into_owned(),
            launch_timestamp: session.launch_timestamp.clone(),
        };
        fs::write(
            paths.xianyu_browser_session(),
            serde_json::to_vec_pretty(&descriptor).map_err(|error| {
                AppError::new(
                    "BROWSER_SESSION_FAILED",
                    "m5.errors.browserProtocol",
                    Some(error.to_string()),
                )
            })?,
        )?;
        Ok(())
    }

    fn read_session(&self, paths: &AppPaths) -> Option<SessionDescriptor> {
        fs::read(paths.xianyu_browser_session())
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    }
}

fn normalized_path(path: &Path) -> String {
    path.to_string_lossy()
        .trim_end_matches(['\\', '/'])
        .replace('/', "\\")
        .to_lowercase()
}

fn item_id_from_url(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()?
        .query_pairs()
        .find_map(|(key, value)| {
            (key == "id" && !value.is_empty() && value.chars().all(|value| value.is_ascii_digit()))
                .then(|| value.into_owned())
        })
}

fn unix_timestamp(value: u64) -> String {
    chrono::DateTime::from_timestamp(value as i64, 0)
        .unwrap_or_default()
        .to_rfc3339()
}

fn fill_marked_field(socket: &str, field: &str, value: &str) -> Result<(), AppError> {
    let focused = cdp::evaluate(
        socket,
        &format!(
            "(() => {{
                const element = document.querySelector({});
                if (!element) return false;
                element.focus();
                if (element.isContentEditable) {{
                    const selection = getSelection();
                    const range = document.createRange();
                    range.selectNodeContents(element);
                    selection.removeAllRanges();
                    selection.addRange(range);
                }} else if (typeof element.select === 'function') {{
                    element.select();
                }}
                return document.activeElement === element;
            }})()",
            serde_json::to_string(&format!("[data-xianyu-ai-field='{field}']"))
                .expect("selector is serializable")
        ),
    )?;
    if focused.as_bool() != Some(true) {
        return Err(AppError::new(
            "PAGE_STRUCTURE_UNSUPPORTED",
            "m5.unsupported",
            Some(format!("Unable to focus semantic field: {field}")),
        ));
    }
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyDown", "key": "a", "code": "KeyA", "modifiers": 2}),
    )?;
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyUp", "key": "a", "code": "KeyA", "modifiers": 2}),
    )?;
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyDown", "key": "Backspace", "code": "Backspace"}),
    )?;
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyUp", "key": "Backspace", "code": "Backspace"}),
    )?;
    cdp::command(socket, "Input.insertText", json!({"text": value}))?;
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyDown", "key": "Tab", "code": "Tab"}),
    )?;
    cdp::command(
        socket,
        "Input.dispatchKeyEvent",
        json!({"type": "keyUp", "key": "Tab", "code": "Tab"}),
    )?;
    Ok(())
}

fn upload_images(socket: &str, files: &[String]) -> Result<(), AppError> {
    cdp::set_file_input_files(socket, "[data-xianyu-ai-field='images']", files)
}

fn format_price(price: f64) -> String {
    let value = format!("{price:.2}");
    value.trim_end_matches('0').trim_end_matches('.').to_owned()
}

fn draft_validation_complete(validation: &PageDraftValidation) -> bool {
    (!validation.title_supported || validation.title_matches)
        && validation.description_matches
        && validation.price_matches
        && validation.image_preview_detected
        && validation.security_challenge_absent
        && validation.final_submit_detected
        && validation.final_submit_click_count == 0
}

fn find_edge() -> Option<PathBuf> {
    [
        Path::new(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
        Path::new(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
    ]
    .into_iter()
    .find(|path| path.is_file())
    .map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_project_browser_data_is_derived_from_data_root() {
        let paths = AppPaths::new(r"D:\BusinessData");
        let status = LocalEdgeBrowserService::default().status(&paths);
        for path in [
            status.profile_path,
            status.binaries_path,
            status.downloads_path,
            status.diagnostics_path,
            status.temp_path,
        ] {
            assert!(path.starts_with(r"D:\BusinessData\browser"), "{path}");
            assert!(!path.to_ascii_lowercase().contains("appdata"));
        }
    }

    #[test]
    fn final_submit_is_blocked_before_any_browser_command() {
        let service = LocalEdgeBrowserService::default();
        let error = service.final_submit_action().unwrap_err();
        assert_eq!(error.code, "FINAL_SUBMIT_BLOCKED");
    }

    #[test]
    #[ignore = "opens the visible system Edge browser against the real Xianyu website"]
    fn controlled_real_page_discovery() {
        let root = std::env::var_os("M5_REAL_DATA_ROOT")
            .map(PathBuf::from)
            .expect("M5_REAL_DATA_ROOT is required");
        let paths = AppPaths::new(root);
        paths.create_all().unwrap();
        let service = LocalEdgeBrowserService::default();
        let status = service.launch(&paths).unwrap();
        assert!(status.connected);
        let inspection = service.inspect().unwrap();
        eprintln!("M5 real page inspection: {inspection:#?}");
        let diagnostic = service.diagnostic(&paths).unwrap();
        eprintln!("M5 real diagnostic: {}", diagnostic.directory);
        service.close(&paths).unwrap();
    }

    #[test]
    #[ignore = "attaches read-only to an already running dedicated Edge session"]
    fn controlled_existing_session_reconnect() {
        let root = std::env::var_os("M5_REAL_DATA_ROOT")
            .map(PathBuf::from)
            .expect("M5_REAL_DATA_ROOT is required");
        let paths = AppPaths::new(root);
        let first_runtime = LocalEdgeBrowserService::default();
        let first = first_runtime.reconnect_and_inspect(&paths).unwrap();
        eprintln!(
            "M5 reconnect: pid={:?}, port={:?}, page={:?}, login={:?}, url={}",
            first.browser.process_id,
            first.browser.cdp_port,
            first.inspection.page_state,
            first.inspection.login_state,
            first.inspection.url
        );
        assert!(first.browser.process_running);
        assert!(first.browser.cdp_reachable);
        assert_eq!(first.browser.cdp_host, "127.0.0.1");
        assert!(first.browser.page_count >= 1);
        assert_eq!(first.inspection.page_state, super::super::PageState::Home);

        let restarted_runtime = LocalEdgeBrowserService::default();
        let restored = restarted_runtime.reconnect_and_inspect(&paths).unwrap();
        assert_eq!(restored.browser.process_id, first.browser.process_id);
        assert_eq!(restored.browser.cdp_port, first.browser.cdp_port);
        assert_eq!(
            restored.inspection.login_state,
            super::super::LoginState::LoggedIn
        );
    }

    #[test]
    #[ignore = "opens and preserves the visible dedicated Edge session"]
    fn controlled_launch_preserving_session() {
        let root = std::env::var_os("M5_REAL_DATA_ROOT")
            .map(PathBuf::from)
            .expect("M5_REAL_DATA_ROOT is required");
        let paths = AppPaths::new(root);
        paths.create_all().unwrap();
        let service = LocalEdgeBrowserService::default();
        let status = service.launch(&paths).unwrap();
        assert!(status.process_running);
        assert!(status.cdp_reachable);
        assert_eq!(status.cdp_host, "127.0.0.1");
        eprintln!(
            "M5 preserved launch: pid={:?}, port={:?}, url={:?}",
            status.process_id, status.cdp_port, status.current_url
        );
    }

    #[test]
    #[ignore = "uses the visible home-page publish entry and captures a sanitized real form diagnostic"]
    fn controlled_real_publish_entry_discovery() {
        let root = std::env::var_os("M5_REAL_DATA_ROOT")
            .map(PathBuf::from)
            .expect("M5_REAL_DATA_ROOT is required");
        let paths = AppPaths::new(root);
        let service = LocalEdgeBrowserService::default();
        let restored = service.reconnect_and_inspect(&paths).unwrap();
        assert!(restored
            .inspection
            .url
            .starts_with("https://www.goofish.com/"));
        assert!(!restored.inspection.security_challenge);
        let inspection = service.open_publish_page().unwrap();
        eprintln!("M5 real publish inspection: {inspection:#?}");
        if inspection.page_state != super::super::PageState::PublishForm {
            let socket = service.socket_url().unwrap();
            let inventory =
                cdp::evaluate(&socket, XianyuPageAdapter::sanitized_snapshot_script()).unwrap();
            eprintln!(
                "M5 sanitized publish controls:\n{}",
                inventory.as_str().unwrap_or_default()
            );
        }
        assert_eq!(inspection.page_state, super::super::PageState::PublishForm);
        let diagnostic = service.diagnostic(&paths).unwrap();
        eprintln!("M5 real publish diagnostic: {}", diagnostic.directory);
    }

    #[test]
    #[ignore = "reads only sanitized field and upload state from the current real draft"]
    fn controlled_real_draft_state_diagnostic() {
        let root = std::env::var_os("M5_REAL_DATA_ROOT")
            .map(PathBuf::from)
            .expect("M5_REAL_DATA_ROOT is required");
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let job_id = std::env::var("M5_REAL_JOB_ID").expect("M5_REAL_JOB_ID is required");
        let connection = rusqlite::Connection::open(database).unwrap();
        let expected_description = connection
            .query_row(
                "SELECT snapshot.description FROM publish_jobs job JOIN publish_snapshots snapshot ON snapshot.id = job.snapshot_id WHERE job.id = ?1",
                [&job_id],
                |row| row.get::<_, String>(0),
            )
            .unwrap();
        let paths = AppPaths::new(root);
        let service = LocalEdgeBrowserService::default();
        service.reconnect_and_inspect(&paths).unwrap();
        let socket = service.socket_url().unwrap();
        let script = r#"((expectedDescription) => {
              const description = document.querySelector('[data-xianyu-ai-field="description"]');
              const images = document.querySelector('[data-xianyu-ai-field="images"]');
              const normalizeWhitespace = (value) => String(value || '').replace(/\s+/g, ' ').trim();
              const tags = description ? [...description.querySelectorAll('*')].map((element) => element.tagName.toLowerCase()).slice(0, 30) : [];
              const uploadNodes = [...document.querySelectorAll('[class*="upload"]')].slice(0, 100).map((element) => ({
                tag: element.tagName.toLowerCase(),
                classes: String(element.className || '').split(/\s+/).filter((name) => /upload|progress|picture/i.test(name)).slice(0, 8),
                imageCount: element.querySelectorAll('img').length,
                fileInputCount: element.querySelectorAll('input[type="file"]').length,
                childCount: element.children.length,
              })).filter((item) => item.classes.length || item.imageCount || item.fileInputCount);
              return {
                description: {
                  found: Boolean(description),
                  contentEditable: Boolean(description?.isContentEditable),
                  textLength: (description?.textContent || '').length,
                  innerTextLength: (description?.innerText || '').length,
                  textExact: description?.textContent === expectedDescription,
                  innerTextExact: description?.innerText === expectedDescription,
                  textWhitespaceEquivalent: normalizeWhitespace(description?.textContent) === normalizeWhitespace(expectedDescription),
                  innerTextWhitespaceEquivalent: normalizeWhitespace(description?.innerText) === normalizeWhitespace(expectedDescription),
                  childTags: tags,
                },
                upload: {
                  selectedFiles: images?.files?.length || 0,
                  uploadNodes,
                  pageImageCount: document.querySelectorAll('img').length,
                },
              };
            })(__EXPECTED_DESCRIPTION__)"#
            .replace(
                "__EXPECTED_DESCRIPTION__",
                &serde_json::to_string(&expected_description).unwrap(),
            );
        let state = cdp::evaluate(&socket, &script).unwrap();
        eprintln!("M5 sanitized draft state: {state:#}");
    }
}
