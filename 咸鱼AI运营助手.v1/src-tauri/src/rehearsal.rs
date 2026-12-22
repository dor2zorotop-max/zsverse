//! Explicit, local-only RC startup. Normal installations keep their original identities.
use crate::error::AppError;
use std::path::{Component, Path, PathBuf};

pub fn root() -> Result<Option<PathBuf>, AppError> {
    if uses_release_data() {
        let local = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or_else(|| AppError::invalid_input("LOCALAPPDATA is required"))?;
        return validate_root_path(&local.join("ZSVerse").join("Payathon")).map(Some);
    }
    resolve_root(
        option_env!("XIANYU_FRESH_ACCEPTANCE_ROOT"),
        std::env::var_os("XIANYU_RC_DATA_ROOT").map(PathBuf::from),
    )
}

fn resolve_root(
    pinned: Option<&str>,
    environment: Option<PathBuf>,
) -> Result<Option<PathBuf>, AppError> {
    // Acceptance binaries must also be isolated when double-clicked in Explorer.
    // This build-time pin cannot be overridden by a process environment variable.
    if let Some(root) = pinned {
        return validate_root(Path::new(root)).map(Some);
    }
    environment.map(|value| validate_root(&value)).transpose()
}

pub fn active() -> bool {
    uses_release_data() || option_env!("XIANYU_FRESH_ACCEPTANCE_ROOT").is_some()
        || std::env::var_os("XIANYU_RC_DATA_ROOT").is_some()
}

fn uses_release_data() -> bool {
    option_env!("XIANYU_PAYATHON_BUILD") == Some("1")
        || option_env!("XIANYU_ZSVERSE_V1") == Some("1")
}

fn validate_root(path: &Path) -> Result<PathBuf, AppError> {
    let allowed_roots = [
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.14.0-precloud-p0"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.13.0-precloud-productization"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.12.0-local-commercial"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.11.0-commercial-center"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\mvp-1-acceptance"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-d2-rc"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-ux-reorg"),
        Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.10.0-commercial-closed-loop-candidate"),
    ];
    if !path.is_absolute()
        || !allowed_roots
            .iter()
            .any(|allowed| path.starts_with(allowed))
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(AppError::invalid_input(
            "RC data root must stay inside the isolated rehearsal directory",
        ));
    }
    validate_root_path(path)
}

fn validate_root_path(path: &Path) -> Result<PathBuf, AppError> {
    if path.components().any(|part| matches!(part, Component::ParentDir)) {
        return Err(AppError::invalid_input("Application data path contains a parent component"));
    }
    // Refuse junctions/symlinks in every existing ancestor, including the root.
    for parent in path.ancestors().filter(|parent| parent.exists()) {
        let metadata = std::fs::symlink_metadata(parent)?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err(AppError::invalid_input(
                    "RC data root cannot use reparse points",
                ));
            }
        }
    }
    Ok(path.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_acceptance_binary_never_falls_back_to_production() {
        let pinned = r"D:\咸鱼AI运营助手数据\temp\mvp-1-acceptance";
        assert_eq!(
            resolve_root(Some(pinned), None).unwrap(),
            Some(PathBuf::from(pinned))
        );
        assert_eq!(
            resolve_root(Some(pinned), Some(PathBuf::from(r"D:\咸鱼AI运营助手数据"))).unwrap(),
            Some(PathBuf::from(pinned))
        );
        assert!(resolve_root(Some(r"D:\咸鱼AI运营助手数据"), None).is_err());
    }

    #[test]
    fn rehearsal_cannot_redirect_to_production_or_another_drive() {
        for path in [
            r"D:\咸鱼AI运营助手数据",
            r"C:\temp",
            r"D:\咸鱼AI运营助手数据\temp\0.9-d2-rc\..\..",
            r"D:\咸鱼AI运营助手数据\temp\0.9-d2-rc-other",
            "relative",
        ] {
            assert!(validate_root(Path::new(path)).is_err());
        }
        assert!(validate_root(Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-d2-rc\fresh")).is_ok());
        assert!(validate_root(Path::new(
            r"D:\咸鱼AI运营助手数据\temp\0.9-ux-reorg\gui-data"
        ))
        .is_ok());
    }
}
