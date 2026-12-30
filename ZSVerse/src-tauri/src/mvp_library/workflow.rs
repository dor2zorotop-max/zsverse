//! Content workflow metadata uses existing asset JSON and draft links; no schema migration.
use super::*;
use serde_json::json;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageMetadata {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub purpose: String,
    #[serde(default)]
    pub prompt: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aspect: Option<String>,
    #[serde(default)]
    pub reference_only: bool,
}

pub fn metadata(db: &Connection, id: &str) -> Result<ImageMetadata, AppError> {
    let value: String = db.query_row("SELECT COALESCE(json_extract(metadata_json,'$.contentWorkflow'),'{}') FROM assets WHERE id=?1", [id], |r|r.get(0))?;
    serde_json::from_str(&value).map_err(|_| AppError::invalid_input("图片信息无法读取"))
}
pub fn set_metadata(db: &Connection, id: &str, value: &ImageMetadata) -> Result<(), AppError> {
    db.execute("UPDATE assets SET metadata_json=json_set(metadata_json,'$.contentWorkflow',json(?1)) WHERE id=?2", params![serde_json::to_string(value).map_err(|_|AppError::invalid_input("图片信息无法保存"))?,id])?;
    Ok(())
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageReference {
    pub id: String,
    pub purpose: String,
}
pub fn reference_information(
    db: &Connection,
    refs: &[ImageReference],
) -> Result<serde_json::Value, AppError> {
    if refs.len() > 15 {
        return Err(AppError::invalid_input("最多使用15个参考文件"));
    }
    let library = images(db)?;
    let mut seen = std::collections::HashSet::new();
    let mut values = vec![];
    for reference in refs {
        if !matches!(
            reference.purpose.as_str(),
            "product" | "service" | "reference"
        ) || !seen.insert(&reference.id)
        {
            return Err(AppError::invalid_input("图片用途或引用无效"));
        }
        let image = library
            .iter()
            .find(|i| i.id == reference.id && !i.missing)
            .ok_or_else(|| AppError::invalid_input("参考图片不存在"))?;
        values.push(json!({"filename":image.name,"purpose":reference.purpose,"visualContentAvailable":false}));
    }
    Ok(
        json!({"mode":"filename_and_purpose_only","images":values,"constraint":"未读取图片视觉内容。仅依据主题、真实文件名和用户标注用途创作，不推断图片外观、产品规格、价格或功效，不声称看过图片。"}),
    )
}

#[tauri::command]
pub fn import_workflow_images(
    sources: Vec<String>,
    purpose: String,
    reference_only: Option<bool>,
    state: State<'_, AppState>,
) -> Result<Vec<LibraryImage>, AppError> {
    if sources.is_empty()
        || sources.len() > 15
        || !matches!(purpose.as_str(), "product" | "service" | "reference")
    {
        return Err(AppError::invalid_input("请选择1至15张图片及用途"));
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    // Validate the complete selection before copying anything.
    for path in &sources {
        validate_image(Path::new(path))?;
    }
    let mut ids = vec![];
    for path in sources {
        let asset = import_selected(&c.connection, &c.paths, &path, reference_only == Some(true))?.remove(0);
        let mut meta = asset.metadata;
        if reference_only != Some(true) {
            meta.reference_only = false;
        }
        meta.purpose = purpose.clone();
        set_metadata(&c.connection, &asset.id, &meta)?;
        ids.push(asset.id);
    }
    Ok(images(&c.connection)?
        .into_iter()
        .filter(|i| ids.contains(&i.id))
        .collect())
}

#[tauri::command]
pub fn save_image_to_library(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let mut image = metadata(&c.connection, &id)?;
    image.reference_only = false;
    set_metadata(&c.connection, &id, &image)
}

#[tauri::command]
pub fn set_image_purpose(
    id: String,
    purpose: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    if !matches!(purpose.as_str(), "product" | "service" | "reference") {
        return Err(AppError::invalid_input("图片用途无效"));
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    managed_path(&c.connection, &c.paths, &id)?;
    let mut meta = metadata(&c.connection, &id)?;
    meta.purpose = purpose;
    set_metadata(&c.connection, &id, &meta)
}

#[tauri::command]
pub fn copy_workflow_image(
    id: String,
    draft_id: Option<String>,
    prompt: String,
    state: State<'_, AppState>,
) -> Result<Vec<LibraryImage>, AppError> {
    if prompt.len() > 32000 {
        return Err(AppError::invalid_input("提示词过长"));
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let source = managed_path(&c.connection, &c.paths, &id)?;
    validate_image(&source)?;
    let new_id = Uuid::new_v4().to_string();
    let path = c.paths.assets().join(format!(
        "copy-{}.{}",
        new_id,
        source.extension().and_then(|s| s.to_str()).unwrap_or("png")
    ));
    let tx = c.connection.unchecked_transaction()?;
    let mut meta = metadata(&tx, &id)?;
    meta.parent_id = Some(id.clone());
    meta.prompt = prompt;
    tx.execute("INSERT INTO assets(id,local_path,original_name,asset_type,mime_type,origin,size_bytes,created_at,updated_at,metadata_json) SELECT ?1,?2,original_name,asset_type,mime_type,origin,size_bytes,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'),'{}' FROM assets WHERE id=?3",params![new_id,path.to_string_lossy(),id])?;
    tx.execute(
        "INSERT INTO mvp_library_assets(asset_id) VALUES(?1)",
        [&new_id],
    )?;
    set_metadata(&tx, &new_id, &meta)?;
    if let Some(draft) = draft_id.filter(|s| !s.is_empty()) {
        link(&tx, &new_id, &draft, true)?;
    }
    fs::copy(&source, &path)?;
    if let Err(error) = tx.commit() {
        let _ = fs::remove_file(path);
        return Err(error.into());
    }
    images(&c.connection)
}

pub fn save_with_images(
    db: &Connection,
    input: mvp::DraftInput,
    ids: Option<Vec<String>>,
) -> Result<mvp::MvpDraft, AppError> {
    let tx = db.unchecked_transaction()?;
    let draft = mvp::save(&tx, input)?;
    if let Some(ids) = ids {
        if ids.len() > 15 {
            return Err(AppError::invalid_input("参考图片过多"));
        }
        for id in ids {
            link(&tx, &id, &draft.id, true)?;
        }
    }
    tx.commit()?;
    Ok(draft)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPackage {
    pub directory: String,
    pub text: String,
    pub image_count: usize,
}
pub fn export(
    db: &Connection,
    paths: &AppPaths,
    draft_id: &str,
    platform: &str,
) -> Result<PublishPackage, AppError> {
    export_ordered(db, paths, draft_id, platform, None)
}
fn export_ordered(
    db: &Connection,
    paths: &AppPaths,
    draft_id: &str,
    platform: &str,
    image_ids: Option<Vec<String>>,
) -> Result<PublishPackage, AppError> {
    if !matches!(platform, "xiaohongshu" | "xianyu" | "douyin") {
        return Err(AppError::invalid_input("发布平台无效"));
    }
    let draft = mvp::list(db)?
        .into_iter()
        .find(|d| d.id == draft_id)
        .ok_or_else(|| AppError::invalid_input("请先保存草稿"))?;
    let mut selected: Vec<_> = images(db)?
        .into_iter()
        .filter(|i| i.draft_ids.iter().any(|d| d == draft_id))
        .collect();
    selected.sort_by(|a, b| a.created_at.cmp(&b.created_at).then(a.id.cmp(&b.id)));
    if let Some(ids) = image_ids {
        let unique: std::collections::HashSet<_> = ids.iter().collect();
        if unique.len() != ids.len()
            || ids.len() != selected.len()
            || selected.iter().any(|i| !unique.contains(&i.id))
        {
            return Err(AppError::invalid_input(
                "图片关联已变化，请重新打开发布预览",
            ));
        }
        selected.sort_by_key(|i| ids.iter().position(|id| id == &i.id).unwrap());
    }
    for image in &selected {
        validate_image(&managed_path(db, paths, &image.id)?)?;
    }
    let directory = paths.exports().join(format!("publish-{}", Uuid::new_v4()));
    fs::create_dir(&directory)?;
    let text = format!("{}\n\n{}\n\n{}", draft.title, draft.body, draft.tags);
    let result = (|| -> Result<(), AppError> {
        fs::write(directory.join("post.txt"), &text)?;
        let mut files = vec![];
        for (index, image) in selected.iter().enumerate() {
            let source = managed_path(db, paths, &image.id)?;
            let name = format!(
                "{:02}.{}",
                index + 1,
                source.extension().and_then(|s| s.to_str()).unwrap_or("png")
            );
            fs::copy(source, directory.join(&name))?;
            files.push(name);
        }
        fs::write(directory.join("manifest.json"),json!({"mode":"manual","published":false,"platform":platform,"draftId":draft.id,"title":draft.title,"body":draft.body,"tags":draft.tags,"images":files}).to_string())?;
        Ok(())
    })();
    if let Err(error) = result {
        let _ = fs::remove_dir_all(&directory);
        return Err(error);
    }
    Ok(PublishPackage {
        directory: directory.to_string_lossy().into(),
        text,
        image_count: selected.len(),
    })
}
#[tauri::command]
pub fn export_draft_package(
    draft_id: String,
    platform: String,
    image_ids: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<PublishPackage, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    export_ordered(&c.connection, &c.paths, &draft_id, &platform, image_ids)
}

#[tauri::command]
pub fn draft_publication_records(
    draft_id: String,
    record: Option<serde_json::Value>,
    state: State<'_, AppState>,
) -> Result<Vec<serde_json::Value>, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if !mvp::list(&c.connection)?.iter().any(|d| d.id == draft_id) {
        return Err(AppError::invalid_input("草稿不存在"));
    }
    publication_records(&c.paths, &draft_id, record)
}
fn publication_records(
    paths: &AppPaths,
    draft_id: &str,
    record: Option<serde_json::Value>,
) -> Result<Vec<serde_json::Value>, AppError> {
    let id = Uuid::parse_str(draft_id).map_err(|_| AppError::invalid_input("草稿标识无效"))?;
    let dir = paths
        .exports()
        .join("publication-records")
        .join(id.to_string());
    if let Some(record) = record {
        let platform = record["platform"].as_str().unwrap_or("");
        let status = record["status"].as_str().unwrap_or("");
        let url = record["url"].as_str().unwrap_or("").trim();
        if !matches!(platform, "xianyu" | "xiaohongshu")
            || !matches!(status, "published" | "failed")
            || url.len() > 2000
        {
            return Err(AppError::invalid_input("发布记录无效"));
        }
        if !url.is_empty() {
            let parsed =
                reqwest::Url::parse(url).map_err(|_| AppError::invalid_input("链接无效"))?;
            let host = parsed.host_str().unwrap_or("");
            let allowed = if platform == "xianyu" {
                host == "goofish.com" || host.ends_with(".goofish.com")
            } else {
                host == "xiaohongshu.com"
                    || host.ends_with(".xiaohongshu.com")
                    || host == "xhslink.com"
            };
            if parsed.scheme() != "https"
                || !allowed
                || !parsed.username().is_empty()
                || parsed.password().is_some()
            {
                return Err(AppError::invalid_input("请填写对应平台的 HTTPS 链接"));
            }
        }
        fs::create_dir_all(&dir)?;
        let entry = json!({"id":Uuid::new_v4().to_string(),"draftId":draft_id,"platform":platform,"status":status,"url":url,"recordedAt":chrono::Utc::now().to_rfc3339(),"source":"user_confirmation","platformVerified":false});
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(dir.join(format!("{}.json", entry["id"].as_str().unwrap())))?;
        file.write_all(entry.to_string().as_bytes())?;
        file.sync_all()?;
    }
    let mut entries = Vec::new();
    if dir.is_dir() {
        for file in fs::read_dir(dir)? {
            let path = file?.path();
            if path.extension().is_some_and(|e| e == "json") {
                entries.push(
                    serde_json::from_slice::<serde_json::Value>(&fs::read(path)?)
                        .map_err(|_| AppError::invalid_input("发布记录无法读取"))?,
                );
            }
        }
    }
    entries.sort_by(|a, b| b["recordedAt"].as_str().cmp(&a["recordedAt"].as_str()));
    Ok(entries)
}

#[tauri::command]
pub fn open_publish_platform(platform: String, app: tauri::AppHandle) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let url = match platform.as_str() {
        "xiaohongshu" => "https://creator.xiaohongshu.com/publish/publish?target=image",
        "xianyu" => "https://www.goofish.com/publish",
        "douyin" => "https://creator.douyin.com/creator-micro/content/upload",
        _ => return Err(AppError::invalid_input("发布平台无效")),
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| AppError::invalid_input("无法打开平台页面"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn publication_records_append_without_claiming_platform_verification() {
        let root =
            crate::database::test_data_root().join(format!("publish-records-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let id = Uuid::new_v4().to_string();
        assert!(publication_records(&paths, "../foreign", None).is_err());
        assert!(publication_records(
            &paths,
            &id,
            Some(json!({"platform":"xianyu","status":"published","url":"https://evil.test"}))
        )
        .is_err());
        assert!(publication_records(&paths, &id, None).unwrap().is_empty());
        let first=publication_records(&paths,&id,Some(json!({"platform":"xianyu","status":"published","url":"https://www.goofish.com/item?id=123"}))).unwrap();
        assert_eq!(first[0]["platformVerified"], false);
        let second = publication_records(
            &paths,
            &id,
            Some(json!({"platform":"xianyu","status":"failed","url":""})),
        )
        .unwrap();
        assert_eq!(second.len(), 2);
        assert!(second.contains(&first[0]));
        assert_eq!(
            publication_records(&paths, &Uuid::new_v4().to_string(), None)
                .unwrap()
                .len(),
            0
        );
    }
    #[test]
    fn references_reject_missing_assets_and_atomic_draft_save_rolls_back() {
        let root = crate::database::test_data_root().join(format!("v15-atomic-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        assert!(reference_information(
            &db,
            &[ImageReference {
                id: "missing".into(),
                purpose: "product".into()
            }]
        )
        .is_err());
        let t = super::super::save(&db, super::super::tests::template()).unwrap();
        let original = super::super::to_draft(&db, &t.id).unwrap();
        let input = mvp::DraftInput {
            id: Some(original.id.clone()),
            topic: original.topic.clone(),
            platform: original.platform.clone(),
            title: "should roll back".into(),
            body: original.body.clone(),
            tags: original.tags.clone(),
            selling_points: String::new(),
            image_suggestion: original.image_suggestion.clone(),
            reference_context: None,
            title_options: None,
        };
        assert!(save_with_images(&db, input, Some(vec!["missing".into()])).is_err());
        assert_eq!(mvp::list(&db).unwrap()[0].title, original.title);
        assert!(export(&db, &paths, &original.id, "unsupported").is_err());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }
}

#[tauri::command]
pub fn rename_workflow_image(
    id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    rename(&c.connection, &id, &name)
}
pub(super) fn rename(db: &Connection, id: &str, name: &str) -> Result<(), AppError> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 180 || name.chars().any(char::is_control) {
        return Err(AppError::invalid_input("图片名称需为1至180字"));
    }
    // Display name only; managed file paths and all foreign keys remain unchanged.
    let changed=db.execute("UPDATE assets SET original_name=?1 WHERE id=?2 AND EXISTS(SELECT 1 FROM mvp_library_assets WHERE asset_id=?2)",params![name,id])?;
    if changed != 1 {
        return Err(AppError::invalid_input("图片不存在"));
    }
    Ok(())
}
