use super::{
    domain::*,
    service::{self, invalid},
};
use crate::{error::AppError, paths::AppPaths, repositories};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

const ENTRIES: [&str; 7] = [
    "title.txt",
    "body.txt",
    "hashtags.txt",
    "sources.json",
    "manifest.json",
    "cover",
    "images",
];
const JOURNAL: &str = ".export-transaction.json";

#[derive(Serialize, Deserialize)]
struct Journal {
    export_id: String,
    original: Vec<String>,
}

fn reject_link(path: &Path) -> Result<(), AppError> {
    let metadata = fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(invalid("path"));
        }
    }
    if metadata.file_type().is_symlink() {
        return Err(invalid("path"));
    }
    Ok(())
}

fn safe_tree(path: &Path) -> Result<(), AppError> {
    reject_link(path)?;
    if path.is_dir() {
        for entry in walkdir::WalkDir::new(path).follow_links(false) {
            let entry = entry.map_err(|_| invalid("path"))?;
            reject_link(entry.path())?;
        }
    }
    Ok(())
}

fn package_directory(paths: &AppPaths, id: &str, create: bool) -> Result<PathBuf, AppError> {
    if uuid::Uuid::parse_str(id)
        .map_err(|_| invalid("path"))?
        .to_string()
        != id
    {
        return Err(invalid("path"));
    }
    reject_link(paths.root())?;
    let root = paths.root().canonicalize()?;
    let mut directory = root.clone();
    for component in ["exports", "social", id] {
        directory = directory.join(component);
        if !directory.try_exists()? {
            if !create {
                return Err(invalid("exportFirst"));
            }
            fs::create_dir(&directory)?;
        }
        reject_link(&directory)?;
        if !directory.is_dir() || !directory.canonicalize()?.starts_with(&root) {
            return Err(invalid("path"));
        }
    }
    Ok(directory)
}

// Only delete a named child inside this validated post package; never follow links.
fn remove_child(directory: &Path, name: &str) -> Result<(), AppError> {
    if !ENTRIES.contains(&name) && ![".staging", ".previous", JOURNAL].contains(&name) {
        return Err(invalid("path"));
    }
    let path = directory.join(name);
    if path.try_exists()? {
        safe_tree(&path)?;
        if path.is_dir() {
            fs::remove_dir_all(path)?;
        } else {
            fs::remove_file(path)?;
        }
    }
    Ok(())
}

fn recover(connection: &Connection, directory: &Path) -> Result<(), AppError> {
    let journal_path = directory.join(JOURNAL);
    if !journal_path.try_exists()? {
        return Ok(());
    }
    safe_tree(directory)?;
    let journal: Journal =
        serde_json::from_slice(&fs::read(&journal_path)?).map_err(|_| invalid("package"))?;
    if journal
        .original
        .iter()
        .any(|name| !ENTRIES.contains(&name.as_str()))
    {
        return Err(invalid("package"));
    }
    let committed:bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM social_publish_events WHERE event_type='exported' AND json_extract(metadata_json,'$.exportId')=?1)",[&journal.export_id],|r|r.get(0))?;
    if !committed {
        for name in ENTRIES {
            let previous = directory.join(".previous").join(name);
            if previous.try_exists()? {
                remove_child(directory, name)?;
                fs::rename(previous, directory.join(name))?;
            } else if !journal.original.iter().any(|old| old == name) {
                remove_child(directory, name)?;
            }
        }
    }
    remove_child(directory, ".staging")?;
    remove_child(directory, ".previous")?;
    remove_child(directory, JOURNAL)?;
    Ok(())
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

fn managed_asset(paths: &AppPaths, path: &Path) -> Result<PathBuf, AppError> {
    let root = paths.root().canonicalize()?;
    let resolved = path.canonicalize()?;
    if !["assets", "generated", "imports", "products"]
        .iter()
        .any(|name| resolved.starts_with(root.join(name)))
    {
        return Err(invalid("asset"));
    }
    let mut current = root.clone();
    for component in resolved
        .strip_prefix(&root)
        .map_err(|_| invalid("asset"))?
        .components()
    {
        current.push(component.as_os_str());
        reject_link(&current)?;
    }
    if !resolved.is_file() || resolved.metadata()?.len() > 50 * 1024 * 1024 {
        return Err(invalid("asset"));
    }
    Ok(resolved)
}

pub fn export(
    connection: &Connection,
    paths: &AppPaths,
    id: &str,
) -> Result<SocialExportResult, AppError> {
    // Validate ID before looking up database or touching any export path.
    if uuid::Uuid::parse_str(id)
        .map_err(|_| invalid("path"))?
        .to_string()
        != id
    {
        return Err(invalid("path"));
    }
    let detail = service::get(connection, id)?;
    if detail.status == SocialPublishStatus::Archived {
        return Err(invalid("state"));
    }
    service::validate_ready(connection, id)?;
    let directory = package_directory(paths, id, true)?;
    safe_tree(&directory)?;
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join(".export.lock"))?;
    fs2::FileExt::try_lock_exclusive(&lock).map_err(|_| invalid("busy"))?;
    recover(connection, &directory)?;
    // Staging left before a journal was written never replaced the public package.
    remove_child(&directory, ".staging")?;
    remove_child(&directory, ".previous")?;
    let staging = directory.join(".staging");
    fs::create_dir(&staging)?;
    fs::create_dir(staging.join("cover"))?;
    fs::create_dir(staging.join("images"))?;
    let exported_at = service::now();
    let export_id = uuid::Uuid::new_v4().to_string();
    let result = (|| -> Result<(), AppError> {
        write_file(&staging.join("title.txt"), detail.item.title.as_bytes())?;
        write_file(&staging.join("body.txt"), detail.body.as_bytes())?;
        write_file(&staging.join("hashtags.txt"), detail.hashtags.as_bytes())?;
        let sources:Vec<_>=detail.sources.iter().map(|s|json!({"title":s.title,"canonical_url":s.canonical_url,"domain":s.source_domain,"published_at":s.published_at,"retrieved_at":s.retrieved_at})).collect();
        write_file(
            &staging.join("sources.json"),
            serde_json::to_string_pretty(&sources)
                .map_err(|_| invalid("package"))?
                .as_bytes(),
        )?;
        let all_assets = repositories::list_assets(connection)?;
        for (index, linked) in detail.assets.iter().enumerate() {
            let asset = all_assets
                .iter()
                .find(|a| a.id == linked.asset_id)
                .ok_or_else(|| invalid("asset"))?;
            let extension = match asset.mime_type.as_str() {
                "image/png" => "png",
                "image/jpeg" => "jpg",
                "image/webp" => "webp",
                _ => return Err(invalid("asset")),
            };
            let source = managed_asset(
                paths,
                Path::new(asset.final_path.as_deref().unwrap_or(&asset.local_path)),
            )?;
            let destination = staging
                .join(if linked.role == SocialAssetRole::XhsCover {
                    "cover"
                } else {
                    "images"
                })
                .join(format!("image-{:03}.{extension}", index + 1));
            fs::copy(source, destination)?;
        }
        let manifest = json!({"post_id":id,"platform":"xiaohongshu","export_id":export_id,"exported_at":exported_at,"title":detail.item.title,"status":detail.status,"asset_count":detail.assets.len(),"source_count":detail.sources.len(),"app_version":env!("CARGO_PKG_VERSION")});
        write_file(
            &staging.join("manifest.json"),
            serde_json::to_string_pretty(&manifest)
                .map_err(|_| invalid("package"))?
                .as_bytes(),
        )?;
        let original = ENTRIES
            .iter()
            .filter(|name| directory.join(name).exists())
            .map(|s| s.to_string())
            .collect::<Vec<_>>();
        let journal = Journal {
            export_id: export_id.clone(),
            original: original.clone(),
        };
        write_file(
            &directory.join(JOURNAL),
            serde_json::to_string(&journal)
                .map_err(|_| invalid("package"))?
                .as_bytes(),
        )?;
        fs::create_dir(directory.join(".previous"))?;
        for name in &original {
            fs::rename(directory.join(name), directory.join(".previous").join(name))?;
        }
        for name in ENTRIES {
            fs::rename(staging.join(name), directory.join(name))?;
        }
        let tx = connection.unchecked_transaction()?;
        tx.execute("INSERT INTO social_publish_state(social_post_id,last_exported_at,last_exported_revision) VALUES (?1,?2,?3) ON CONFLICT(social_post_id) DO UPDATE SET last_exported_at=excluded.last_exported_at,last_exported_revision=excluded.last_exported_revision",params![id,exported_at,service::revision(&detail)])?;
        service::event(
            &tx,
            id,
            "exported",
            None,
            json!({"exportId":export_id,"assetCount":detail.assets.len(),"sourceCount":detail.sources.len()}),
        )?;
        tx.commit()?;
        Ok(())
    })();
    if let Err(error) = result {
        // Recovery is limited to this post and restores its previous package on failure.
        recover(connection, &directory)?;
        remove_child(&directory, ".staging")?;
        return Err(error);
    }
    recover(connection, &directory)?;
    Ok(SocialExportResult {
        directory: directory.to_string_lossy().into_owned(),
        exported_at,
        asset_count: detail.assets.len(),
        source_count: detail.sources.len(),
    })
}

pub fn existing_directory(
    connection: &Connection,
    paths: &AppPaths,
    id: &str,
) -> Result<String, AppError> {
    service::get(connection, id)?;
    let directory = package_directory(paths, id, false)?;
    safe_tree(&directory)?;
    if directory.join(JOURNAL).exists() {
        return Err(invalid("package"));
    }
    let manifest: serde_json::Value = serde_json::from_slice(
        &fs::read(directory.join("manifest.json")).map_err(|_| invalid("exportFirst"))?,
    )
    .map_err(|_| invalid("package"))?;
    if manifest["post_id"] != id || ENTRIES.iter().any(|name| !directory.join(name).exists()) {
        return Err(invalid("package"));
    }
    Ok(directory.to_string_lossy().into_owned())
}
