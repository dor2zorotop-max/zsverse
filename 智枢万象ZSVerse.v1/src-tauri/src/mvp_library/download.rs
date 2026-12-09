//! Local byte-for-byte exports. Never changes an asset or its draft links.
use super::*;
use std::{io, path::PathBuf};

fn export_error(code: &str) -> AppError {
    AppError::new(code, "image.export", None)
}

pub fn filename(db: &Connection, paths: &AppPaths, id: &str) -> Result<String, AppError> {
    let source = managed_path(db, paths, id)?;
    let bytes = fs::read(&source).map_err(|_| export_error("IMAGE_MISSING"))?;
    let ext = match image::guess_format(&bytes) {
        Ok(image::ImageFormat::Png) => "png",
        Ok(image::ImageFormat::Jpeg) => "jpg",
        Ok(image::ImageFormat::WebP) => "webp",
        _ => return Err(export_error("IMAGE_CORRUPT")),
    };
    let name: String = db.query_row("SELECT original_name FROM assets WHERE id=?1", [id], |r| {
        r.get(0)
    })?;
    let stem = name
        .rsplit_once('.')
        .filter(|(_, e)| ["png", "jpg", "jpeg", "webp"].contains(&e.to_ascii_lowercase().as_str()))
        .map_or(name.as_str(), |(s, _)| s);
    let safe: String = stem
        .chars()
        .take(120)
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let safe = safe.trim_matches([' ', '.']);
    // Prefix also avoids reserved Windows device names (CON, NUL, COM1, etc.).
    let safe = if safe.is_empty() { "image" } else { safe };
    let reserved = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ]
    .contains(&safe.to_ascii_uppercase().as_str());
    Ok(format!(
        "{}{}.{}",
        if reserved { "image-" } else { "" },
        safe,
        ext
    ))
}

fn export_directory(paths: &AppPaths, directory: &Path) -> Result<PathBuf, AppError> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err(export_error("IMAGE_EXPORT_DIRECTORY"));
    }
    let directory = directory.canonicalize()?;
    // No exports into application-owned business data, including the formal data root.
    let root = paths.root().canonicalize()?;
    let normalize = |p: &Path| {
        p.to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_lowercase()
    };
    let target = normalize(&directory);
    let formal = normalize(Path::new(r"D:\咸鱼AI运营助手数据"));
    if directory.starts_with(root) || target == formal || target.starts_with(&(formal + "\\")) {
        return Err(export_error("IMAGE_EXPORT_PROTECTED"));
    }
    Ok(directory)
}

fn copy_new(source: &Path, destination: &Path) -> Result<(), AppError> {
    let mut input = fs::File::open(source).map_err(|_| export_error("IMAGE_MISSING"))?;
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(destination)
        .map_err(|e| {
            export_error(if e.kind() == io::ErrorKind::AlreadyExists {
                "IMAGE_EXPORT_EXISTS"
            } else {
                "IMAGE_EXPORT_FAILED"
            })
        })?;
    if io::copy(&mut input, &mut output)
        .and_then(|_| output.sync_all())
        .is_err()
    {
        drop(output);
        let _ = fs::remove_file(destination);
        return Err(export_error("IMAGE_EXPORT_FAILED"));
    }
    Ok(())
}

pub fn single(
    db: &Connection,
    paths: &AppPaths,
    id: &str,
    destination: &Path,
) -> Result<(), AppError> {
    let parent = export_directory(
        paths,
        destination
            .parent()
            .ok_or_else(|| export_error("IMAGE_EXPORT_DIRECTORY"))?,
    )?;
    let name = destination
        .file_name()
        .ok_or_else(|| export_error("IMAGE_EXPORT_DIRECTORY"))?;
    let source = managed_path(db, paths, id)?;
    copy_new(&source, &parent.join(name))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFailure {
    id: String,
    code: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub succeeded: usize,
    pub failures: Vec<ExportFailure>,
}

pub fn batch(
    db: &Connection,
    paths: &AppPaths,
    ids: Vec<String>,
    directory: &Path,
) -> Result<ExportReport, AppError> {
    if ids.is_empty() || ids.len() > 1000 {
        return Err(AppError::invalid_input("请选择 1–1000 张图片"));
    }
    let directory = export_directory(paths, directory)?;
    let mut report = ExportReport {
        succeeded: 0,
        failures: vec![],
    };
    let mut seen = std::collections::HashSet::new();
    for id in ids.into_iter().filter(|id| seen.insert(id.clone())) {
        let result = (|| {
            let source = managed_path(db, paths, &id)?;
            let name = filename(db, paths, &id)?;
            let (stem, ext) = name.rsplit_once('.').unwrap();
            for suffix in 0..10000 {
                let file = if suffix == 0 {
                    name.clone()
                } else {
                    format!("{stem} ({suffix}).{ext}")
                };
                match copy_new(&source, &directory.join(file)) {
                    Err(e) if e.code == "IMAGE_EXPORT_EXISTS" => continue,
                    other => return other,
                }
            }
            Err(export_error("IMAGE_EXPORT_EXISTS"))
        })();
        match result {
            Ok(()) => report.succeeded += 1,
            Err(e) => report.failures.push(ExportFailure { id, code: e.code }),
        }
    }
    Ok(report)
}

#[tauri::command]
pub fn image_download_name(id: String, state: State<'_, AppState>) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    filename(&c.connection, &c.paths, &id)
}
#[tauri::command]
pub fn download_image(
    id: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    single(&c.connection, &c.paths, &id, Path::new(&destination))
}
#[tauri::command]
pub fn download_images(
    ids: Vec<String>,
    directory: String,
    state: State<'_, AppState>,
) -> Result<ExportReport, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    batch(&c.connection, &c.paths, ids, Path::new(&directory))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_bytes_custom_name_collision_partial_failure_and_persistence() {
        let temp = crate::database::test_data_root().join(format!("download-{}", Uuid::new_v4()));
        let paths = AppPaths::new(temp.join("data"));
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let source = temp.join("original.png");
        image::DynamicImage::new_rgb8(3, 2).save(&source).unwrap();
        let imported = import(&db, &paths, source.to_str().unwrap()).unwrap();
        let id = &imported[0].id;
        let draft = to_draft(&db, &save(&db, super::super::tests::template()).unwrap().id).unwrap();
        link(&db, id, &draft.id, true).unwrap();
        workflow::rename(&db, id, "我的商品").unwrap();
        let out = temp.join("exports");
        fs::create_dir(&out).unwrap();
        single(&db, &paths, id, &out.join("自选名称.png")).unwrap();
        assert_eq!(
            fs::read(&source).unwrap(),
            fs::read(out.join("自选名称.png")).unwrap()
        );
        assert_eq!(
            single(&db, &paths, id, &out.join("自选名称.png"))
                .unwrap_err()
                .code,
            "IMAGE_EXPORT_EXISTS"
        );
        assert_eq!(
            single(&db, &paths, id, &paths.assets().join("bad.png"))
                .unwrap_err()
                .code,
            "IMAGE_EXPORT_PROTECTED"
        );
        let report = batch(
            &db,
            &paths,
            vec![id.clone(), id.clone(), "missing".into()],
            &out,
        )
        .unwrap();
        assert_eq!(report.succeeded, 1);
        assert_eq!(report.failures.len(), 1);
        batch(&db, &paths, vec![id.clone()], &out).unwrap();
        assert!(out.join("我的商品 (1).png").exists());
        assert_eq!(
            fs::read(out.join("我的商品.png")).unwrap(),
            fs::read(&source).unwrap()
        );
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        assert_eq!(images(&db).unwrap()[0].draft_ids, vec![draft.id]);
        assert_eq!(images(&db).unwrap()[0].name, "我的商品");
        drop(db);
        fs::remove_dir_all(temp).unwrap();
    }
}
