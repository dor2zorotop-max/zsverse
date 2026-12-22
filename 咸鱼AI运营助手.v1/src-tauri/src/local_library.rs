use crate::{error::AppError, state::AppState};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    List,
    Save { kind: String, id: String, base_revision: i64, value: Value },
    Assets,
    Read { id: String },
    Upload { name: String, data: String },
    Remove { id: String },
}

#[tauri::command]
pub fn local_library(
    state: tauri::State<'_, AppState>,
    scope: Option<String>,
    request: Option<Request>,
) -> Result<Value, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let root = context.paths.root();
    let account = root.file_name().and_then(|s| s.to_str())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(AppError::runtime_required)?;
    let Some(request) = request else { return Ok(json!(account)) };
    if scope.as_deref() != Some(account) {
        return Err(AppError::invalid_input("账号已切换，请重新打开内容库"));
    }
    execute(&context.connection, request)
}

fn execute(db: &Connection, request: Request) -> Result<Value, AppError> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS library_entries (
        kind TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
        value TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(kind,id));
        CREATE TABLE IF NOT EXISTS library_files (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL,
        created TEXT NOT NULL, data BLOB NOT NULL);")?;
    match request {
        Request::List => {
            let mut stmt = db.prepare("SELECT kind,id,revision,value,updated FROM library_entries ORDER BY updated DESC")?;
            let entries = stmt.query_map([], |row| {
                let raw: String = row.get(3)?;
                let value: Value = serde_json::from_str(&raw).map_err(|e|
                    rusqlite::Error::FromSqlConversionFailure(3, rusqlite::types::Type::Text, Box::new(e)))?;
                Ok(json!({"kind":row.get::<_,String>(0)?, "id":row.get::<_,String>(1)?,
                    "revision":row.get::<_,i64>(2)?, "value":value, "updatedAt":row.get::<_,String>(4)?}))
            })?.collect::<Result<Vec<_>,_>>()?;
            Ok(json!({"entries":entries}))
        }
        Request::Save { kind, id, base_revision, value } => {
            if !matches!(kind.as_str(), "folder" | "post" | "draft" | "template")
                || id.is_empty() || (!value.is_null() && !value.is_object()) {
                return Err(AppError::invalid_input("无效的内容记录"));
            }
            let tx = db.unchecked_transaction()?;
            let current: Option<i64> = tx.query_row(
                "SELECT revision FROM library_entries WHERE kind=? AND id=?",
                params![kind, id], |row| row.get(0)).optional()?;
            if current.unwrap_or(0) != base_revision {
                return Err(AppError::invalid_input("内容已更新，请刷新后重试"));
            }
            if let Some(folder) = value["folderId"].as_str().filter(|id| !id.is_empty()) {
                let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM library_entries
                    WHERE kind='folder' AND id=? AND value!='null' AND NOT coalesce(json_extract(value,'$.deleted'),0))",
                    [folder], |r| r.get(0))?;
                if !exists { return Err(AppError::invalid_input("目标文件夹已删除")); }
            }
            if kind == "folder" && (value.is_null() || value["deleted"] == true) {
                let used: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM library_entries
                    WHERE json_extract(value,'$.folderId')=? AND NOT coalesce(json_extract(value,'$.deleted'),0))",
                    [&id], |r| r.get(0))?;
                if used { return Err(AppError::invalid_input("文件夹中仍有内容")); }
            }
            let revision = base_revision + 1;
            tx.execute("INSERT OR REPLACE INTO library_entries(kind,id,revision,value,updated) VALUES(?,?,?,?,?)",
                params![kind,id,revision,value.to_string(),chrono::Utc::now().to_rfc3339()])?;
            tx.commit()?;
            Ok(json!({"revision":revision}))
        }
        Request::Assets => {
            let mut stmt = db.prepare("SELECT id,name,mime,created,length(data) FROM library_files ORDER BY created DESC")?;
            let entries = stmt.query_map([], |r| Ok(json!({
                "id":r.get::<_,String>(0)?, "name":r.get::<_,String>(1)?, "contentType":r.get::<_,String>(2)?,
                "createdAt":r.get::<_,String>(3)?, "sizeBytes":r.get::<_,i64>(4)?
            })))?.collect::<Result<Vec<_>,_>>()?;
            Ok(json!({"entries":entries}))
        }
        Request::Read { id } => {
            Ok(db.query_row("SELECT mime,data FROM library_files WHERE id=?", [&id], |r|
                Ok(json!({"contentType":r.get::<_,String>(0)?, "base64":STANDARD.encode(r.get::<_,Vec<u8>>(1)?)})))?)
        }
        Request::Upload { name, data } => {
            let bytes = STANDARD.decode(data).map_err(|_| AppError::invalid_input("图片数据无效"))?;
            let mime = match image::guess_format(&bytes) {
                Ok(image::ImageFormat::Png) => "image/png",
                Ok(image::ImageFormat::Jpeg) => "image/jpeg",
                Ok(image::ImageFormat::WebP) => "image/webp",
                _ => return Err(AppError::invalid_input("仅支持 PNG、JPEG 和 WebP")),
            };
            let id = uuid::Uuid::new_v4().to_string();
            db.execute("INSERT INTO library_files(id,name,mime,created,data) VALUES(?,?,?,?,?)",
                params![id,name,mime,chrono::Utc::now().to_rfc3339(),bytes])?;
            Ok(json!({"id":id}))
        }
        Request::Remove { id } => {
            db.execute("DELETE FROM library_files WHERE id=?", [&id])?;
            Ok(Value::Null)
        }
    }
}

#[tauri::command]
pub async fn save_library_zip(window: tauri::WebviewWindow, name: String, data: String) -> Result<(), AppError> {
    let filename = std::path::Path::new(&name).file_name().and_then(|s| s.to_str()).unwrap_or("ZSVerse.zip");
    let file = window.dialog().file().set_parent(&window).set_file_name(filename)
        .add_filter("ZIP", &["zip"]).blocking_save_file()
        .ok_or_else(|| AppError::invalid_input("已取消导出"))?;
    let path = file.into_path().map_err(|_| AppError::invalid_input("文件路径无效"))?.with_extension("zip");
    let bytes = STANDARD.decode(data).map_err(|_| AppError::invalid_input("压缩包数据无效"))?;
    if !bytes.starts_with(b"PK") { return Err(AppError::invalid_input("压缩包数据无效")); }
    std::fs::write(path, bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn revisions_protect_folders_and_separate_stores() {
        let db = Connection::open_in_memory().unwrap();
        let other = Connection::open_in_memory().unwrap();
        let save = |kind: &str, base_revision, value| execute(&db, Request::Save {
            kind: kind.into(), id: kind.into(), base_revision, value,
        });
        save("folder", 0, json!({"name":"首个文件夹"})).unwrap();
        save("folder", 1, json!({"name":"已改名"})).unwrap();
        assert!(save("folder", 1, Value::Null).is_err());
        save("post", 0, json!({"folderId":"folder","text":"测试"})).unwrap();
        assert!(save("folder", 2, Value::Null).is_err());
        assert_eq!(execute(&other, Request::List).unwrap()["entries"], json!([]));
        save("post", 1, Value::Null).unwrap();
        save("folder", 2, Value::Null).unwrap();
        assert!(save("post", 2, json!({"folderId":"folder"})).is_err());
    }
}
