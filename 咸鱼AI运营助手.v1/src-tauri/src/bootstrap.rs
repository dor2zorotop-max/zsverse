use crate::error::AppError;
use serde::Serialize;
use std::path::PathBuf;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const REGISTRY_PATH: &str = r"Software\XianyuAIOperationsAssistant";
const DEFAULT_LANGUAGE: &str = "zh-CN";

#[derive(Debug, Clone)]
pub struct BootstrapConfig {
    pub data_root: Option<PathBuf>,
    pub first_run_complete: bool,
    pub language: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapStatus {
    pub data_root: Option<String>,
    pub first_run_complete: bool,
    pub language: String,
    pub recommended_data_root: Option<String>,
    pub startup_error_key: Option<String>,
}

#[derive(Debug, Default)]
pub struct BootstrapStore;

impl BootstrapStore {
    pub fn load(&self) -> Result<BootstrapConfig, AppError> {
        if let Some(root) = crate::rehearsal::root()? {
            let language = std::fs::read_to_string(root.join("rc-language.txt"))
                .map(|value| normalize_language(value.trim()))
                .unwrap_or_else(|_| DEFAULT_LANGUAGE.to_owned());
            return Ok(BootstrapConfig {
                data_root: Some(root),
                first_run_complete: true,
                language,
            });
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = match hkcu.open_subkey(REGISTRY_PATH) {
            Ok(key) => key,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(BootstrapConfig {
                    data_root: None,
                    first_run_complete: false,
                    language: DEFAULT_LANGUAGE.to_owned(),
                });
            }
            Err(error) => return Err(error.into()),
        };

        let data_root = key
            .get_value::<String, _>("DataRoot")
            .ok()
            .filter(|value| !value.trim().is_empty())
            .map(PathBuf::from);
        let first_run_complete = key
            .get_value::<u32, _>("FirstRunComplete")
            .unwrap_or_default()
            == 1;
        let language = key
            .get_value::<String, _>("UiLanguage")
            .ok()
            .filter(|value| matches!(value.as_str(), "zh-CN" | "en-US"))
            .unwrap_or_else(|| DEFAULT_LANGUAGE.to_owned());

        Ok(BootstrapConfig {
            data_root,
            first_run_complete,
            language,
        })
    }

    pub fn complete_first_run(&self, data_root: &str, language: &str) -> Result<(), AppError> {
        if crate::rehearsal::active() {
            self.set_data_root(data_root)?;
            self.set_language(language)?;
            return Ok(());
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu.create_subkey(REGISTRY_PATH)?;
        key.set_value("DataRoot", &data_root)?;
        key.set_value("UiLanguage", &normalize_language(language))?;
        key.set_value("FirstRunComplete", &1_u32)?;
        Ok(())
    }

    pub fn set_data_root(&self, data_root: &str) -> Result<(), AppError> {
        if let Some(root) = crate::rehearsal::root()? {
            return if root == PathBuf::from(data_root) {
                Ok(())
            } else {
                Err(AppError::invalid_input(
                    "Cannot change data root during RC rehearsal",
                ))
            };
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu.create_subkey(REGISTRY_PATH)?;
        key.set_value("DataRoot", &data_root)?;
        Ok(())
    }

    pub fn set_language(&self, language: &str) -> Result<String, AppError> {
        let normalized = normalize_language(language);
        if let Some(root) = crate::rehearsal::root()? {
            std::fs::create_dir_all(&root)?;
            std::fs::write(root.join("rc-language.txt"), &normalized)?;
            return Ok(normalized);
        }
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (key, _) = hkcu.create_subkey(REGISTRY_PATH)?;
        key.set_value("UiLanguage", &normalized)?;
        Ok(normalized)
    }
}

pub fn normalize_language(language: &str) -> String {
    match language {
        "en-US" => "en-US".to_owned(),
        _ => DEFAULT_LANGUAGE.to_owned(),
    }
}
