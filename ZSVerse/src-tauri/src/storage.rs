use crate::{
    error::AppError,
    models::{MigrationResult, TemplateStoragePreview},
    paths::{existing_ancestor, AppPaths},
};
use rusqlite::{backup::Backup, Connection};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fmt::Write as _,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use walkdir::WalkDir;

pub fn create_database_backup(
    source: &Connection,
    backup_directory: &Path,
) -> Result<PathBuf, AppError> {
    fs::create_dir_all(backup_directory)?;
    let filename = format!(
        "xianyu-ai-{}.db",
        chrono::Local::now().format("%Y%m%d-%H%M%S")
    );
    let destination_path = backup_directory.join(filename);
    let mut destination = Connection::open(&destination_path)?;
    {
        let backup = Backup::new(source, &mut destination)?;
        backup.run_to_completion(64, Duration::from_millis(10), None)?;
    }
    Ok(destination_path)
}

pub fn migrate_directory(
    source: &AppPaths,
    destination: &AppPaths,
) -> Result<MigrationResult, AppError> {
    validate_migration(source.root(), destination.root())?;
    let source_manifest = manifest(source.root())?;
    let source_bytes = source_manifest.values().map(|entry| entry.0).sum::<u64>();
    let free_space = existing_ancestor(destination.root())
        .as_deref()
        .and_then(|path| fs2::available_space(path).ok())
        .unwrap_or_default();
    if free_space < source_bytes.saturating_add(256 * 1024 * 1024) {
        return Err(AppError::new(
            "MIGRATION_SPACE_INSUFFICIENT",
            "errors.migrationSpaceInsufficient",
            None,
        ));
    }

    fs::create_dir_all(destination.root())?;
    let mut copied_files = 0;
    for entry in WalkDir::new(source.root())
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !is_webview_cache(entry.path(), source.root()))
    {
        let entry = entry.map_err(|error| {
            AppError::new(
                "MIGRATION_FAILED",
                "errors.migrationFailed",
                Some(error.to_string()),
            )
        })?;
        let relative = entry.path().strip_prefix(source.root()).map_err(|error| {
            AppError::new(
                "MIGRATION_FAILED",
                "errors.migrationFailed",
                Some(error.to_string()),
            )
        })?;
        let target = destination.root().join(relative);
        if entry.file_type().is_dir() {
            fs::create_dir_all(target)?;
        } else if entry.file_type().is_file() {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
            }
            copy_file(entry.path(), &target)?;
            copied_files += 1;
        }
    }

    let destination_manifest = manifest(destination.root())?;
    if source_manifest != destination_manifest {
        return Err(AppError::new(
            "MIGRATION_VERIFY_FAILED",
            "errors.migrationVerifyFailed",
            None,
        ));
    }

    Ok(MigrationResult {
        data_root: destination.root().to_string_lossy().into_owned(),
        old_root_retained: source.root().to_string_lossy().into_owned(),
        copied_files,
        copied_bytes: source_bytes,
    })
}

pub fn preview_template_directory(
    source: &Path,
    destination: &Path,
) -> Result<TemplateStoragePreview, AppError> {
    let required_bytes = manifest(source)?.values().map(|entry| entry.0).sum();
    let file_count = manifest(source)?.len();
    let available_bytes = existing_ancestor(destination)
        .as_deref()
        .and_then(|path| fs2::available_space(path).ok())
        .unwrap_or_default();
    Ok(TemplateStoragePreview {
        current_path: source.to_string_lossy().into_owned(),
        destination: destination.to_string_lossy().into_owned(),
        available_bytes,
        required_bytes,
        file_count,
        verified: false,
    })
}

pub fn migrate_template_directory(
    source: &Path,
    destination: &Path,
) -> Result<TemplateStoragePreview, AppError> {
    validate_migration(source, destination)?;
    let source_manifest = manifest(source)?;
    let required_bytes = source_manifest.values().map(|entry| entry.0).sum::<u64>();
    let available_bytes = existing_ancestor(destination)
        .as_deref()
        .and_then(|path| fs2::available_space(path).ok())
        .unwrap_or_default();
    if available_bytes < required_bytes.saturating_add(64 * 1024 * 1024) {
        return Err(AppError::new(
            "MIGRATION_SPACE_INSUFFICIENT",
            "errors.migrationSpaceInsufficient",
            None,
        ));
    }
    if destination.exists() && destination.read_dir()?.next().is_some() {
        return Err(AppError::new(
            "MIGRATION_DESTINATION_NOT_EMPTY",
            "errors.migrationDestinationNotEmpty",
            None,
        ));
    }
    fs::create_dir_all(destination)?;
    let copy_result: Result<(), AppError> = (|| {
        for entry in WalkDir::new(source).follow_links(false) {
            let entry = entry.map_err(|error| {
                AppError::new(
                    "MIGRATION_FAILED",
                    "errors.migrationFailed",
                    Some(error.to_string()),
                )
            })?;
            let relative = entry.path().strip_prefix(source).map_err(|error| {
                AppError::new(
                    "MIGRATION_FAILED",
                    "errors.migrationFailed",
                    Some(error.to_string()),
                )
            })?;
            let target = destination.join(relative);
            if entry.file_type().is_dir() {
                fs::create_dir_all(target)?;
            } else {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)?;
                }
                copy_file(entry.path(), &target)?;
            }
        }
        Ok(())
    })();
    if let Err(error) = copy_result {
        let _ = fs::remove_dir_all(destination);
        return Err(error);
    }
    let verified = source_manifest == manifest(destination)?;
    if !verified {
        let _ = fs::remove_dir_all(destination);
        return Err(AppError::new(
            "MIGRATION_VERIFY_FAILED",
            "errors.migrationVerifyFailed",
            None,
        ));
    }
    preview_template_directory(source, destination).map(|mut result| {
        result.verified = true;
        result
    })
}

fn validate_migration(source: &Path, destination: &Path) -> Result<(), AppError> {
    let source_text = normalized(source);
    let destination_text = normalized(destination);
    if source_text == destination_text
        || destination_text.starts_with(&(source_text.clone() + "\\"))
        || source_text.starts_with(&(destination_text.clone() + "\\"))
    {
        return Err(AppError::new(
            "MIGRATION_PATH_CONFLICT",
            "errors.migrationPathConflict",
            None,
        ));
    }
    if destination.exists() && destination.read_dir()?.next().is_some() {
        return Err(AppError::new(
            "MIGRATION_DESTINATION_NOT_EMPTY",
            "errors.migrationDestinationNotEmpty",
            None,
        ));
    }
    Ok(())
}

fn normalized(path: &Path) -> String {
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_ascii_lowercase()
}

fn copy_file(source: &Path, destination: &Path) -> Result<(), AppError> {
    let mut input = File::open(source)?;
    let mut output = File::create(destination)?;
    std::io::copy(&mut input, &mut output)?;
    output.flush()?;
    Ok(())
}

fn manifest(root: &Path) -> Result<BTreeMap<String, (u64, String)>, AppError> {
    let mut result = BTreeMap::new();
    for entry in WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|entry| !is_webview_cache(entry.path(), root))
    {
        let entry = entry.map_err(|error| {
            AppError::new(
                "MIGRATION_FAILED",
                "errors.migrationFailed",
                Some(error.to_string()),
            )
        })?;
        if !entry.file_type().is_file() {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(root)
            .map_err(|error| {
                AppError::new(
                    "MIGRATION_FAILED",
                    "errors.migrationFailed",
                    Some(error.to_string()),
                )
            })?
            .to_string_lossy()
            .replace('\\', "/");
        let size = entry
            .metadata()
            .map_err(|error| {
                AppError::new(
                    "MIGRATION_FAILED",
                    "errors.migrationFailed",
                    Some(error.to_string()),
                )
            })?
            .len();
        result.insert(relative, (size, sha256(entry.path())?));
    }
    Ok(result)
}

fn is_webview_cache(path: &Path, root: &Path) -> bool {
    path.strip_prefix(root)
        .is_ok_and(|relative| relative.starts_with(Path::new("cache").join("webview")))
}

fn sha256(path: &Path) -> Result<String, AppError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let digest = hasher.finalize();
    let mut encoded = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut encoded, "{byte:02x}");
    }
    Ok(encoded)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_excludes_recreatable_webview_cache() {
        let root = Path::new(r"E:\BusinessData");
        assert!(is_webview_cache(
            Path::new(r"E:\BusinessData\cache\webview\Default\Cache\index"),
            root
        ));
        assert!(!is_webview_cache(
            Path::new(r"E:\BusinessData\assets\product.png"),
            root
        ));
    }
}
