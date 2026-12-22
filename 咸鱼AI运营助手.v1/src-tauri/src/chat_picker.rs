use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::io::Read;
use tauri_plugin_dialog::DialogExt;

const IMAGES: &[&str] = &["png", "jpg", "jpeg", "webp"];
const DOCUMENTS: &[&str] = &["txt", "md", "csv", "json", "pdf", "docx"];
const MAX_BYTES: u64 = 8 * 1024 * 1024;
const MAX_COUNT: usize = 15;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    files: Vec<SelectedFile>,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectedFile {
    name: String,
    path: Option<String>,
    content_type: &'static str,
    data: String,
}

fn read_selection(
    paths: Vec<std::path::PathBuf>,
    remaining: usize,
) -> Result<Selection, &'static str> {
    let limit = remaining.min(MAX_COUNT);
    let truncated = paths.len() > limit;
    let mut files = Vec::new();
    let mut total = 0;
    for path in paths.into_iter().take(limit) {
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        let content_type = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            other if DOCUMENTS.contains(&other) => "application/octet-stream",
            _ => return Err("unsupported"),
        };
        let mut bytes = Vec::new();
        std::fs::File::open(&path)
            .map_err(|_| "read")?
            .take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "read")?;
        total += bytes.len() as u64;
        if bytes.is_empty() || bytes.len() as u64 > MAX_BYTES {
            return Err("size");
        }
        if total > 32 * 1024 * 1024 {
            return Err("total");
        }
        files.push(SelectedFile {
            name: path
                .file_name()
                .ok_or("unsupported")?
                .to_string_lossy()
                .into_owned(),
            path: content_type
                .starts_with("image/")
                .then(|| path.to_string_lossy().into_owned()),
            content_type,
            data: STANDARD.encode(bytes),
        });
    }
    Ok(Selection { files, truncated })
}

#[derive(Default)]
pub struct PendingDrop(std::sync::Mutex<Option<(String, Vec<std::path::PathBuf>)>>);

pub fn record_drop(window: &tauri::Window, event: &tauri::WindowEvent) {
    use tauri::Manager;
    if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
        let pending = window.state::<PendingDrop>();
        if let Ok(mut slot) = pending.0.lock() {
            *slot = Some((window.label().to_string(), paths.clone()));
        };
    }
}

// The renderer can only redeem the latest OS drop once, or request a dialog.
#[tauri::command]
pub async fn pick_chat_attachments(
    window: tauri::WebviewWindow,
    pending: tauri::State<'_, PendingDrop>,
    dropped: Option<Vec<std::path::PathBuf>>,
    remaining: usize,
) -> Result<Option<Selection>, &'static str> {
    if let Some(expected) = dropped {
        let (label, paths) = pending.0.lock().map_err(|_| "read")?.take().ok_or("read")?;
        if label != window.label() || paths != expected {
            return Err("read");
        }
        return read_selection(paths, remaining).map(Some);
    }
    let extensions = [IMAGES, DOCUMENTS].concat();
    let Some(files) = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Images & documents", &extensions)
        .blocking_pick_files()
    else {
        return Ok(None);
    };
    let paths = files
        .into_iter()
        .map(|file| file.into_path().map_err(|_| "unsupported"))
        .collect::<Result<Vec<_>, _>>()?;
    read_selection(paths, remaining).map(Some)
}

#[tauri::command]
pub async fn upload_chat_attachment(
    id: String,
    content_type: String,
    data: String,
) -> Result<String, crate::error::AppError> {
    use crate::error::AppError;
    if data.len() > MAX_BYTES.div_ceil(3) as usize * 4 {
        return Err(AppError::invalid_input("单个附件不能超过 8 MiB"));
    }
    let bytes = STANDARD
        .decode(data)
        .map_err(|_| AppError::invalid_input("附件数据无效"))?;
    tauri::async_runtime::spawn_blocking(move || {
        crate::billing::client::upload_attachment_for_asset(&id, &bytes, &content_type)
    })
    .await
    .map_err(|_| AppError::invalid_input("附件上传失败"))?
}
