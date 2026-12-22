use crate::{error::AppError, mvp, paths::AppPaths, state::AppState};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{fs, io::Cursor, path::Path};
use tauri::State;
use uuid::Uuid;
pub mod chat_tasks;
pub mod download;
pub mod edit_chat;
pub mod generation;
pub mod image_chat;
pub mod image_config;
pub mod vision_chat;
pub mod workflow;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub category: String,
    pub title: String,
    pub body: String,
    pub tags: String,
    pub image_suggestion: String,
    #[serde(default)]
    pub updated_at: Option<String>,
}
pub fn templates(db: &Connection) -> Result<Vec<Template>, AppError> {
    let mut stmt = db.prepare("SELECT id,COALESCE(NULLIF(name,''),title),platform,category,title,body,tags,image_suggestion,updated_at FROM content_templates WHERE platform IN ('xiaohongshu','xianyu') ORDER BY updated_at DESC,id")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Template {
                id: r.get(0)?,
                name: r.get(1)?,
                platform: r.get(2)?,
                category: r.get(3)?,
                title: r.get(4)?,
                body: r.get(5)?,
                tags: r.get(6)?,
                image_suggestion: r.get(7)?,
                updated_at: r.get(8)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}
pub fn save(db: &Connection, mut input: Template) -> Result<Template, AppError> {
    if input.name.trim().is_empty()
        || input.name.chars().count() > 100
        || input.title.trim().is_empty()
        || input.title.chars().count() > 500
        || input.body.trim().is_empty()
        || input.body.chars().count() > 30000
        || input.tags.len() > 10000
        || input.image_suggestion.len() > 10000
        || input.category.chars().count() > 100
        || !matches!(input.platform.as_str(), "xiaohongshu" | "xianyu" | "douyin")
    {
        return Err(AppError::invalid_input(
            "请填写模板名称、标题、正文，并检查长度",
        ));
    }
    if input.id.is_empty() {
        input.id = Uuid::new_v4().to_string();
    }
    if input.id.len() > 128 {
        return Err(AppError::invalid_input("模板标识无效"));
    }
    db.execute("INSERT INTO content_templates(id,name,title,platform,category,body,tags,image_suggestion,library_id,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'default-library',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET name=excluded.name,title=excluded.title,platform=excluded.platform,category=excluded.category,body=excluded.body,tags=excluded.tags,image_suggestion=excluded.image_suggestion,updated_at=excluded.updated_at",params![input.id,input.name,input.title,input.platform,input.category,input.body,input.tags,input.image_suggestion])?;
    input.updated_at = db.query_row(
        "SELECT updated_at FROM content_templates WHERE id=?1",
        [&input.id],
        |r| r.get(0),
    )?;
    Ok(input)
}
pub fn to_draft(db: &Connection, id: &str) -> Result<mvp::MvpDraft, AppError> {
    let t = templates(db)?
        .into_iter()
        .find(|t| t.id == id)
        .ok_or_else(|| AppError::invalid_input("模板不存在"))?;
    mvp::save(
        db,
        mvp::DraftInput {
            id: None,
            topic: t.name,
            platform: t.platform,
            title: t.title,
            body: t.body,
            tags: t.tags,
            image_suggestion: t.image_suggestion,
            selling_points: String::new(),
            reference_context: None,
            title_options: None,
        },
    )
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryImage {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub size_bytes: i64,
    pub missing: bool,
    pub draft_ids: Vec<String>,
    pub metadata: workflow::ImageMetadata,
}
pub fn images(db: &Connection) -> Result<Vec<LibraryImage>, AppError> {
    let mut stmt=db.prepare("SELECT a.id,a.original_name,a.created_at,a.size_bytes,a.local_path FROM assets a JOIN mvp_library_assets m ON m.asset_id=a.id ORDER BY a.created_at DESC")?;
    let mut images = stmt
        .query_map([], |r| {
            let path: String = r.get(4)?;
            Ok(LibraryImage {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                size_bytes: r.get(3)?,
                missing: !Path::new(&path).is_file(),
                draft_ids: vec![],
                metadata: workflow::ImageMetadata::default(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    for item in &mut images {
        item.metadata = workflow::metadata(db, &item.id)?;
        let mut s = db
            .prepare("SELECT draft_id FROM mvp_draft_assets WHERE asset_id=?1 ORDER BY draft_id")?;
        item.draft_ids = s
            .query_map([&item.id], |r| r.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
    }
    Ok(images)
}
fn validate_image(path: &Path) -> Result<image::DynamicImage, AppError> {
    let size = path
        .metadata()
        .map_err(|_| AppError::new("IMAGE_MISSING", "image.missing", None))?
        .len();
    if size == 0 || size > 10 * 1024 * 1024 {
        return Err(AppError::new("IMAGE_SIZE_LIMIT", "image.size", None));
    }
    let bytes = fs::read(path)?;
    let format = image::guess_format(&bytes)
        .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
    if !matches!(
        format,
        image::ImageFormat::Png | image::ImageFormat::Jpeg | image::ImageFormat::WebP
    ) {
        return Err(AppError::new("IMAGE_FORMAT", "image.format", None));
    }
    let dimensions = image::ImageReader::with_format(Cursor::new(&bytes), format)
        .into_dimensions()
        .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
    if u64::from(dimensions.0) * u64::from(dimensions.1) > 16_000_000 {
        return Err(AppError::new("IMAGE_SIZE_LIMIT", "image.size", None));
    }
    image::load_from_memory_with_format(&bytes, format)
        .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))
}
pub fn import(
    db: &Connection,
    paths: &AppPaths,
    source: &str,
) -> Result<Vec<LibraryImage>, AppError> {
    let selected = import_selected(db, paths, source, false)?;
    for image in selected.into_iter().filter(|image| image.metadata.reference_only) {
        let mut metadata = image.metadata;
        metadata.reference_only = false;
        workflow::set_metadata(db, &image.id, &metadata)?;
    }
    images(db)
}
// Import callers that create message attachments need only this source's assets,
// not the full library returned by the historical library-refresh command.
pub(super) fn import_selected(
    db: &Connection,
    paths: &AppPaths,
    source: &str,
    reference_only: bool,
) -> Result<Vec<LibraryImage>, AppError> {
    validate_image(Path::new(source))?;
    let assets = crate::assets::import_files(db, paths, vec![source.into()])?;
    let ids: Vec<_> = assets.iter().map(|a| a.id.clone()).collect();
    for a in assets {
        let known: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM mvp_library_assets WHERE asset_id=?1)",
            [&a.id],
            |r| r.get(0),
        )?;
        db.execute(
            "INSERT OR IGNORE INTO mvp_library_assets(asset_id) VALUES(?1)",
            [&a.id],
        )?;
        if !known {
            workflow::set_metadata(
                db,
                &a.id,
                &workflow::ImageMetadata {
                    source: "imported".into(),
                    purpose: "reference".into(),
                    reference_only,
                    ..Default::default()
                },
            )?;
        }
        let destination = managed_path(db, paths, &a.id)?;
        if validate_image(&destination).is_err() {
            // A known hash may refer to a deleted or damaged managed copy.
            // Repair only within our assets directory, never the user's original.
            fs::copy(source, &destination)?;
        }
    }
    Ok(images(db)?
        .into_iter()
        .filter(|i| ids.contains(&i.id))
        .collect())
}
fn managed_path(
    db: &Connection,
    paths: &AppPaths,
    id: &str,
) -> Result<std::path::PathBuf, AppError> {
    let p:String=db.query_row("SELECT local_path FROM assets a JOIN mvp_library_assets m ON a.id=m.asset_id WHERE a.id=?1",[id],|r|r.get(0))?;
    let path = std::path::PathBuf::from(p);
    let root = paths.assets().canonicalize()?;
    // Missing files can be unregistered; existing files must resolve within managed assets.
    let parent = path
        .parent()
        .ok_or_else(|| AppError::invalid_input("图片路径无效"))?
        .canonicalize()?;
    if parent != root || path.exists() && !path.canonicalize()?.starts_with(&root) {
        return Err(AppError::invalid_input("图片不是托管素材"));
    }
    Ok(path)
}
pub fn preview(
    db: &Connection,
    paths: &AppPaths,
    id: &str,
    thumbnail: bool,
) -> Result<String, AppError> {
    let path = managed_path(db, paths, id)?;
    let image = validate_image(&path)?;
    if !thumbnail {
        let bytes = fs::read(&path)?;
        let mime = match image::guess_format(&bytes) {
            Ok(image::ImageFormat::Jpeg) => "image/jpeg",
            Ok(image::ImageFormat::WebP) => "image/webp",
            _ => "image/png",
        };
        return Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)));
    }
    let image = if thumbnail {
        image.thumbnail(320, 320)
    } else {
        image
    };
    let mut bytes = Cursor::new(Vec::new());
    image
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes.into_inner())
    ))
}
pub fn link(db: &Connection, asset_id: &str, draft_id: &str, linked: bool) -> Result<(), AppError> {
    if linked {
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM mvp_library_assets WHERE asset_id=?1)",
            [asset_id],
            |r| r.get::<_, bool>(0),
        )? {
            return Err(AppError::invalid_input("图片不存在"));
        }
        db.execute(
            "INSERT OR IGNORE INTO mvp_draft_assets(draft_id,asset_id) VALUES(?1,?2)",
            params![draft_id, asset_id],
        )?;
    } else {
        db.execute(
            "DELETE FROM mvp_draft_assets WHERE draft_id=?1 AND asset_id=?2",
            params![draft_id, asset_id],
        )?;
    }
    Ok(())
}
pub fn remove_image(
    db: &Connection,
    paths: &AppPaths,
    id: &str,
    confirmed: bool,
) -> Result<(), AppError> {
    if !confirmed {
        return Err(AppError::invalid_input("删除图片需要确认引用关系"));
    }
    let path = managed_path(db, paths, id)?;
    // Never delete assets owned by another workflow, even when imported by hash deduplication.
    for table in [
        "product_image_items",
        "social_post_assets",
        "image_generation_assets",
        "image_generation_references",
        "product_image_set_references",
    ] {
        let count: i64 = db.query_row(
            &format!("SELECT COUNT(*) FROM {table} WHERE asset_id=?1"),
            [id],
            |r| r.get(0),
        )?;
        if count > 0 {
            return Err(AppError::new("IMAGE_IN_USE", "image.inUse", None));
        }
    }
    if db.query_row(
        "SELECT product_id IS NOT NULL FROM assets WHERE id=?1",
        [id],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(AppError::new("IMAGE_IN_USE", "image.inUse", None));
    }
    let tx = db.unchecked_transaction()?;
    tx.execute("DELETE FROM assets WHERE id=?1", [id])?;
    // Stage the managed copy so a failed database commit can restore it.
    let staged = path.with_file_name(format!(".deleting-{}", Uuid::new_v4()));
    let existed = path.exists();
    if existed {
        fs::rename(&path, &staged)?;
    }
    if let Err(error) = tx.commit() {
        if existed {
            fs::rename(&staged, &path)?;
        }
        return Err(error.into());
    }
    if existed {
        fs::remove_file(&staged)?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_templates(state: State<'_, AppState>) -> Result<Vec<Template>, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates(&c.connection)
}
#[tauri::command]
pub fn save_template(input: Template, state: State<'_, AppState>) -> Result<Template, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    save(&c.connection, input)
}
#[tauri::command]
pub fn delete_template(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::templates::delete(&c.connection, &id)
}
#[tauri::command]
pub fn template_to_draft(
    id: String,
    state: State<'_, AppState>,
) -> Result<mvp::MvpDraft, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    to_draft(&c.connection, &id)
}
#[tauri::command]
pub fn list_images(state: State<'_, AppState>) -> Result<Vec<LibraryImage>, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    images(&c.connection)
}
#[tauri::command]
pub fn import_image(
    source: String,
    state: State<'_, AppState>,
) -> Result<Vec<LibraryImage>, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    import(&c.connection, &c.paths, &source)
}
#[tauri::command]
pub fn reference_file_preview(source: String) -> Result<String, AppError> {
    let path = Path::new(&source);
    if !path.is_absolute() {
        return Err(AppError::invalid_input("请选择本地图片"));
    }
    let image = validate_image(path)?.thumbnail(320, 320);
    let mut bytes = Cursor::new(Vec::new());
    image
        .write_to(&mut bytes, image::ImageFormat::Png)
        .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(bytes.into_inner())
    ))
}

#[tauri::command]
pub fn image_preview(
    id: String,
    thumbnail: bool,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    preview(&c.connection, &c.paths, &id, thumbnail)
}
#[tauri::command]
pub fn link_image(
    asset_id: String,
    draft_id: String,
    linked: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    link(&c.connection, &asset_id, &draft_id, linked)
}
#[tauri::command]
pub fn delete_image(
    id: String,
    confirmed: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let _target = mvp::GenerationGuard::acquire(&format!(
        "image:{}:target:{}",
        c.paths.root().display(),
        id
    ))?;
    remove_image(&c.connection, &c.paths, &id, confirmed)
}

#[cfg(test)]
mod tests;
