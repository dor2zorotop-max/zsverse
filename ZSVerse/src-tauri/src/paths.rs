use crate::error::AppError;
use serde::Serialize;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;
use walkdir::WalkDir;

const LOW_SPACE_BYTES: u64 = 5 * 1024 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct AppPaths {
    root: PathBuf,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathValidation {
    pub valid: bool,
    pub writable: bool,
    pub available_bytes: u64,
    pub warnings: Vec<String>,
    pub error_key: Option<String>,
}

impl AppPaths {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn database_dir(&self) -> PathBuf {
        self.root.join("database")
    }

    pub fn database(&self) -> PathBuf {
        self.database_dir().join("xianyu-ai.db")
    }

    pub fn products(&self) -> PathBuf {
        self.root.join("products")
    }

    pub fn assets(&self) -> PathBuf {
        self.root.join("assets")
    }

    pub fn templates(&self) -> PathBuf {
        self.root.join("templates")
    }

    pub fn generated(&self) -> PathBuf {
        self.root.join("generated")
    }

    pub fn imports(&self) -> PathBuf {
        self.root.join("imports")
    }

    pub fn exports(&self) -> PathBuf {
        self.root.join("exports")
    }

    pub fn browser(&self) -> PathBuf {
        self.root.join("browser")
    }

    pub fn browser_profile(&self) -> PathBuf {
        self.browser().join("profile")
    }

    pub fn xianyu_browser_profile(&self) -> PathBuf {
        self.browser_profile().join("xianyu")
    }

    pub fn browser_binaries(&self) -> PathBuf {
        self.browser().join("browsers")
    }

    pub fn browser_downloads(&self) -> PathBuf {
        self.browser().join("downloads")
    }

    pub fn browser_diagnostics(&self) -> PathBuf {
        self.browser().join("diagnostics")
    }

    pub fn browser_temp(&self) -> PathBuf {
        self.browser().join("temp")
    }

    pub fn xianyu_browser_session(&self) -> PathBuf {
        self.browser().join("xianyu-session.json")
    }

    pub fn cache(&self) -> PathBuf {
        self.root.join("cache")
    }

    pub fn webview_data(&self) -> PathBuf {
        self.cache().join("webview")
    }

    pub fn logs(&self) -> PathBuf {
        self.root.join("logs")
    }

    pub fn backups(&self) -> PathBuf {
        self.root.join("backups")
    }

    pub fn temp(&self) -> PathBuf {
        self.root.join("temp")
    }

    pub fn required_directories(&self) -> Vec<PathBuf> {
        vec![
            self.database_dir(),
            self.products(),
            self.assets(),
            self.templates(),
            self.generated(),
            self.imports(),
            self.exports(),
            self.xianyu_browser_profile(),
            self.browser_binaries(),
            self.browser_downloads(),
            self.browser_diagnostics(),
            self.browser_temp(),
            self.cache(),
            self.webview_data(),
            self.logs(),
            self.backups(),
            self.temp(),
        ]
    }

    pub fn create_all(&self) -> Result<(), AppError> {
        fs::create_dir_all(&self.root)?;
        for directory in self.required_directories() {
            fs::create_dir_all(directory)?;
        }
        self.verify_writable()?;
        Ok(())
    }

    fn verify_writable(&self) -> Result<(), AppError> {
        let probe = self.root.join(format!(".write-probe-{}", Uuid::new_v4()));
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe)
            .map_err(|error| {
                AppError::new(
                    "PATH_NOT_WRITABLE",
                    "errors.pathNotWritable",
                    Some(error.to_string()),
                )
            })?;
        file.write_all(b"ok")?;
        drop(file);
        fs::remove_file(probe)?;
        Ok(())
    }

    pub fn total_size(&self) -> u64 {
        WalkDir::new(&self.root)
            .follow_links(false)
            .into_iter()
            .filter_map(Result::ok)
            .filter_map(|entry| entry.metadata().ok())
            .filter(|metadata| metadata.is_file())
            .map(|metadata| metadata.len())
            .sum()
    }
}

pub fn recommended_data_root() -> Option<PathBuf> {
    let drive = Path::new(r"D:\");
    drive
        .exists()
        .then(|| PathBuf::from(r"D:\咸鱼AI运营助手数据"))
}

pub fn prepare_bootstrap_webview_data(executable: &Path) -> Result<PathBuf, AppError> {
    let install_directory = executable.parent().ok_or_else(|| {
        AppError::new(
            "WEBVIEW_PATH_UNAVAILABLE",
            "errors.webviewPathUnavailable",
            None,
        )
    })?;
    let directory = install_directory.join(".webview-bootstrap");
    fs::create_dir_all(&directory)?;
    fs::write(
        directory.join(".xianyu-ai-owned"),
        b"webview bootstrap cache",
    )?;
    Ok(directory)
}

pub fn validate_root(path: &Path) -> PathValidation {
    if path.as_os_str().is_empty() || !path.is_absolute() {
        return PathValidation {
            valid: false,
            writable: false,
            available_bytes: 0,
            warnings: Vec::new(),
            error_key: Some("errors.pathMustBeAbsolute".to_owned()),
        };
    }
    if path.is_file() {
        return PathValidation {
            valid: false,
            writable: false,
            available_bytes: 0,
            warnings: Vec::new(),
            error_key: Some("errors.pathIsFile".to_owned()),
        };
    }

    let ancestor = existing_ancestor(path);
    let available_bytes = ancestor
        .as_deref()
        .and_then(|value| fs2::available_space(value).ok())
        .unwrap_or_default();
    let writable = ancestor
        .as_deref()
        .and_then(|value| value.metadata().ok())
        .is_some_and(|metadata| !metadata.permissions().readonly());
    let mut warnings = Vec::new();
    if available_bytes < LOW_SPACE_BYTES {
        warnings.push("warnings.lowDiskSpace".to_owned());
    }
    if is_system_drive(path) {
        warnings.push("warnings.systemDriveSelected".to_owned());
    }

    PathValidation {
        valid: ancestor.is_some() && writable,
        writable,
        available_bytes,
        warnings,
        error_key: (!writable).then(|| "errors.pathNotWritable".to_owned()),
    }
}

pub fn existing_ancestor(path: &Path) -> Option<PathBuf> {
    let mut current = path.to_path_buf();
    loop {
        if current.exists() {
            return Some(current);
        }
        if !current.pop() {
            return None;
        }
    }
}

fn is_system_drive(path: &Path) -> bool {
    path.to_string_lossy()
        .to_ascii_lowercase()
        .starts_with("c:\\")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_paths_are_derived_from_one_root() {
        let paths = AppPaths::new(r"E:\BusinessData");
        assert_eq!(
            paths.database(),
            PathBuf::from(r"E:\BusinessData\database\xianyu-ai.db")
        );
        assert_eq!(
            paths.xianyu_browser_profile(),
            PathBuf::from(r"E:\BusinessData\browser\profile\xianyu")
        );
        assert_eq!(
            paths.browser_downloads(),
            PathBuf::from(r"E:\BusinessData\browser\downloads")
        );
        assert_eq!(
            paths.browser_diagnostics(),
            PathBuf::from(r"E:\BusinessData\browser\diagnostics")
        );
        assert_eq!(
            paths.webview_data(),
            PathBuf::from(r"E:\BusinessData\cache\webview")
        );
        assert_eq!(paths.logs(), PathBuf::from(r"E:\BusinessData\logs"));
    }

    #[test]
    fn bootstrap_webview_data_is_placed_next_to_the_executable() {
        let executable = Path::new(r"F:\Apps\XianyuAI\app.exe");
        assert_eq!(
            executable.parent().unwrap().join(".webview-bootstrap"),
            PathBuf::from(r"F:\Apps\XianyuAI\.webview-bootstrap")
        );
    }
}
