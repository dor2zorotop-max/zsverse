use crate::error::AppError;
use std::path::{Component, Path, PathBuf};

fn folder_error(code: &str, key: &str, path: &Path) -> AppError {
    AppError::new(code, key, Some(path.display().to_string()))
}

pub fn open_with(
    path: &Path,
    create: bool,
    managed_roots: &[PathBuf],
    opener: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), AppError> {
    let fail = || folder_error("FOLDER_OPEN_FAILED", "folders.openFailed", path);
    // Accept local absolute paths only; never interpret shell syntax or URLs.
    if !path.is_absolute()
        || !matches!(path.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), std::path::Prefix::Disk(_)))
    {
        return Err(fail());
    }
    if !path.exists() {
        if !create {
            return Err(folder_error("FOLDER_NOT_FOUND", "folders.notFound", path));
        }
        if path.components().any(|c| matches!(c, Component::ParentDir))
            || !managed_roots.iter().any(|root| path.starts_with(root))
        {
            return Err(fail());
        }
        for ancestor in path.ancestors().filter(|p| p.exists()) {
            use std::os::windows::fs::MetadataExt;
            if std::fs::symlink_metadata(ancestor)
                .map_err(|_| fail())?
                .file_attributes()
                & 0x400
                != 0
            {
                return Err(fail());
            }
        }
        std::fs::create_dir_all(path).map_err(|_| fail())?;
    }
    let normalized = path.canonicalize().map_err(|_| fail())?;
    if !normalized.is_dir() {
        return Err(fail());
    }
    opener(&normalized).map_err(|_| fail())
}

pub fn explorer(path: &Path) -> std::io::Result<()> {
    // Explorer receives one literal argument; no command shell is involved.
    let explorer =
        PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()))
            .join("explorer.exe");
    let argument = path.to_string_lossy();
    std::process::Command::new(explorer)
        .arg(argument.strip_prefix(r"\\?\").unwrap_or(&argument))
        .spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_folders_normalization_missing_create_and_failure() {
        let root =
            crate::database::test_data_root().join(format!("folders-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        for name in [
            "data",
            "Chinese 中文",
            "with spaces",
            "templates",
            "exports",
            "backups",
            "logs",
            "browser-profiles",
        ] {
            let path = root.join(name);
            assert_eq!(
                open_with(&path, false, &[root.clone()], |_| panic!(
                    "must not open missing directory"
                ))
                .unwrap_err()
                .code,
                "FOLDER_NOT_FOUND"
            );
            open_with(&path, true, &[root.clone()], |actual| {
                assert_eq!(actual, path.canonicalize().unwrap());
                Ok(())
            })
            .unwrap();
            open_with(&path.join("."), false, &[], |_| Ok(())).unwrap();
        }
        assert_eq!(
            open_with(&root, false, &[], |_| Err(std::io::Error::other(
                "launch failed"
            )))
            .unwrap_err()
            .code,
            "FOLDER_OPEN_FAILED"
        );
        for bad in [
            "https://example.com",
            "relative",
            r"\\server\share",
            "cmd /c start",
        ] {
            assert!(open_with(Path::new(bad), true, &[root.clone()], |_| panic!()).is_err());
        }
        assert!(open_with(
            &root.join(r"..\outside"),
            true,
            &[root.clone()],
            |_| panic!()
        )
        .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
