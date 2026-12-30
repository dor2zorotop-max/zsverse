use crate::{
    ai::repository::GenerationRepository,
    bootstrap::{BootstrapConfig, BootstrapStore},
    database::{open_database, schema_version},
    error::AppError,
    logging::AppLogger,
    models::{AppSettings, MigrationResult},
    paths::{prepare_bootstrap_webview_data, validate_root, AppPaths},
    repositories::SettingsRepository,
    storage,
};
use parking_lot::Mutex;
use rusqlite::Connection;
use std::path::{Path, PathBuf};

pub struct RuntimeContext {
    pub paths: AppPaths,
    pub connection: Connection,
    pub logger: AppLogger,
}

impl RuntimeContext {
    pub fn open(root: impl Into<PathBuf>) -> Result<Self, AppError> {
        let paths = AppPaths::new(root);
        paths.create_all()?;
        let connection = open_database(&paths.database())?;
        let logger = AppLogger::new(paths.logs())?;
        crate::mvp_library::image_chat::recover(&connection)?;
        let interrupted = GenerationRepository::new(&connection).mark_interrupted()?;
        if interrupted > 0 {
            logger.event("WARN", "interrupted AI generations marked as cancelled");
        }
        let interrupted_images =
            crate::image_generation::repository::ImageGenerationRepository::new(&connection)
                .mark_interrupted()?;
        if interrupted_images > 0 {
            logger.event("WARN", "interrupted image generations marked as cancelled");
        }
        let interrupted_publish_jobs =
            crate::publishing::repository::PublishingRepository::new(&connection)
                .mark_interrupted()?;
        if interrupted_publish_jobs > 0 {
            logger.event(
                "WARN",
                "interrupted browser publishing jobs marked as browser closed",
            );
        }
        logger.event("INFO", "runtime initialized");
        Ok(Self {
            paths,
            connection,
            logger,
        })
    }
}

/// Cloud identity comes from the verified /v1/me response, never from the webview.
pub(crate) fn cloud_data_root(base: &Path, origin: &str, user: &str) -> PathBuf {
    use sha2::{Digest, Sha256};
    let scope: String = Sha256::digest(format!("{origin}\n{user}").as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    base.join("cloud-accounts").join(scope)
}

pub struct AppState {
    pub(crate) bootstrap: BootstrapStore,
    pub(crate) runtime: std::sync::Arc<Mutex<Option<RuntimeContext>>>,
    pub(crate) startup_error: Mutex<Option<AppError>>,
    pub credentials: crate::credentials::SecureCredentialService,
    pub browser: crate::browser::LocalEdgeBrowserService,
}

impl AppState {
    pub fn load() -> Self {
        let bootstrap = BootstrapStore;
        let mut startup_error = None;
        let config = match bootstrap.load() {
            Ok(config) => config,
            Err(error) => {
                startup_error = Some(error);
                BootstrapConfig {
                    data_root: None,
                    first_run_complete: false,
                    language: "zh-CN".to_owned(),
                }
            }
        };
        let runtime = if config.first_run_complete {
            match config.data_root {
                Some(root) => match RuntimeContext::open(
                    if let Some(origin) = crate::billing::client::cloud_base() {
                        cloud_data_root(&root, &origin, "signed-out")
                    } else {
                        root.clone()
                    },
                ) {
                    Ok(context) => Some(context),
                    Err(error) => {
                        if crate::rehearsal::active() {
                            let _ = std::fs::write(
                                root.join("rc-startup-error.txt"),
                                format!("{}\n{:?}", error, error),
                            );
                        }
                        startup_error = Some(error);
                        None
                    }
                },
                None => {
                    startup_error = Some(AppError::runtime_required());
                    None
                }
            }
        } else {
            None
        };
        Self {
            bootstrap,
            runtime: std::sync::Arc::new(Mutex::new(runtime)),
            startup_error: Mutex::new(startup_error),
            credentials: crate::credentials::SecureCredentialService,
            browser: crate::browser::LocalEdgeBrowserService::default(),
        }
    }

    pub fn initialize(&self, data_root: &Path, language: &str) -> Result<(), AppError> {
        let validation = validate_root(data_root);
        if !validation.valid {
            return Err(AppError::new(
                "PATH_INVALID",
                validation
                    .error_key
                    .as_deref()
                    .unwrap_or("errors.pathNotWritable"),
                None,
            ));
        }
        let context = RuntimeContext::open(data_root.to_path_buf())?;
        let root_text = data_root.to_string_lossy().into_owned();
        self.bootstrap.complete_first_run(&root_text, language)?;
        *self.runtime.lock() = Some(context);
        *self.startup_error.lock() = None;
        Ok(())
    }

    pub fn webview_data_directory(&self) -> Result<PathBuf, AppError> {
        let config = self.bootstrap.load()?;
        if config.first_run_complete {
            if let Some(root) = config.data_root {
                let directory = AppPaths::new(root).webview_data();
                std::fs::create_dir_all(&directory)?;
                return Ok(directory);
            }
        }

        prepare_bootstrap_webview_data(&std::env::current_exe()?)
    }

    pub fn settings(&self) -> Result<AppSettings, AppError> {
        let bootstrap = self.bootstrap.load()?;
        let guard = self.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let settings = SettingsRepository::new(&context.connection);
        let free_space_bytes = fs2::available_space(context.paths.root()).unwrap_or_default();
        let ai_channel = crate::providers::channel::ChannelRepository::new(&context.connection)
            .resolve_default_ai_channel()
            .ok();
        let mut models = settings.models()?;
        if let Some(channel) = &ai_channel {
            models.operations_model = channel.default_model.clone();
            models.advanced_model = channel
                .config
                .advanced_model
                .clone()
                .unwrap_or_else(|| channel.default_model.clone());
        }
        Ok(AppSettings {
            language: bootstrap.language,
            data_root: context.paths.root().to_string_lossy().into_owned(),
            database_path: context.paths.database().to_string_lossy().into_owned(),
            asset_path: context.paths.assets().to_string_lossy().into_owned(),
            generated_path: context.paths.generated().to_string_lossy().into_owned(),
            browser_profile_path: context
                .paths
                .xianyu_browser_profile()
                .to_string_lossy()
                .into_owned(),
            browser_binaries_path: context
                .paths
                .browser_binaries()
                .to_string_lossy()
                .into_owned(),
            log_path: context.paths.logs().to_string_lossy().into_owned(),
            backup_path: context.paths.backups().to_string_lossy().into_owned(),
            data_size_bytes: context.paths.total_size(),
            free_space_bytes,
            schema_version: schema_version(&context.connection)?,
            app_version: env!("CARGO_PKG_VERSION").to_owned(),
            models,
            launch_minimized: settings
                .get("launch_minimized")?
                .is_some_and(|value| value == "true"),
            default_research_channel_id: ai_channel
                .filter(|c| c.capabilities.supports_web_search)
                .map(|c| c.id),
        })
    }

    pub fn set_language(&self, language: &str) -> Result<String, AppError> {
        let normalized = self.bootstrap.set_language(language)?;
        if let Some(context) = self.runtime.lock().as_ref() {
            SettingsRepository::new(&context.connection).set("ui_language", &normalized)?;
        }
        Ok(normalized)
    }

    pub fn set_launch_minimized(&self, enabled: bool) -> Result<(), AppError> {
        let guard = self.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        SettingsRepository::new(&context.connection)
            .set("launch_minimized", if enabled { "true" } else { "false" })
    }

    pub fn launch_minimized(&self) -> bool {
        let guard = self.runtime.lock();
        guard
            .as_ref()
            .and_then(|context| {
                SettingsRepository::new(&context.connection)
                    .get("launch_minimized")
                    .ok()
                    .flatten()
            })
            .is_some_and(|value| value == "true")
    }

    pub fn migrate_data_root(&self, destination: &Path) -> Result<MigrationResult, AppError> {
        if crate::rehearsal::active() {
            return Err(AppError::invalid_input(
                "Storage migration is disabled during RC rehearsal",
            ));
        }
        let validation = validate_root(destination);
        if !validation.valid {
            return Err(AppError::new(
                "PATH_INVALID",
                validation
                    .error_key
                    .as_deref()
                    .unwrap_or("errors.pathNotWritable"),
                None,
            ));
        }

        let mut guard = self.runtime.lock();
        let source_context = guard.take().ok_or_else(AppError::runtime_required)?;
        source_context
            .connection
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        source_context
            .logger
            .event("INFO", "data migration started");
        let source_paths = source_context.paths.clone();
        drop(source_context);

        let destination_paths = AppPaths::new(destination.to_path_buf());
        let result = storage::migrate_directory(&source_paths, &destination_paths);
        match result {
            Ok(result) => {
                let new_context = match RuntimeContext::open(destination.to_path_buf()) {
                    Ok(context) => context,
                    Err(error) => {
                        *guard = RuntimeContext::open(source_paths.root().to_path_buf()).ok();
                        return Err(error);
                    }
                };
                if let Err(error) = self.bootstrap.set_data_root(&destination.to_string_lossy()) {
                    *guard = RuntimeContext::open(source_paths.root().to_path_buf()).ok();
                    return Err(error);
                }
                new_context.logger.event("INFO", "data migration completed");
                *guard = Some(new_context);
                Ok(result)
            }
            Err(error) => {
                *guard = RuntimeContext::open(source_paths.root().to_path_buf()).ok();
                Err(error)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{models::ProductInput, repositories::ProductRepository};

    struct TestRuntimeRoot(PathBuf);

    impl Drop for TestRuntimeRoot {
        fn drop(&mut self) {
            if let Err(error) = std::fs::remove_dir_all(&self.0) {
                eprintln!("failed to remove runtime persistence test data: {error}");
            }
        }
    }

    #[test]
    fn cloud_accounts_use_distinct_local_stores_and_reopen_their_own_data() {
        let root = TestRuntimeRoot(
            crate::database::test_data_root()
                .join(format!("cloud-isolation-{}", uuid::Uuid::new_v4())),
        );
        let a = cloud_data_root(&root.0, "https://staging.example", "verified-user-a");
        let b = cloud_data_root(&root.0, "https://staging.example", "verified-user-b");
        assert_ne!(a, b);
        assert_ne!(
            a,
            cloud_data_root(&root.0, "https://other.example", "verified-user-a")
        );
        assert!(
            cloud_data_root(&root.0, "https://staging.example", "../../escape")
                .starts_with(root.0.join("cloud-accounts"))
        );
        {
            let account = RuntimeContext::open(&a).unwrap();
            SettingsRepository::new(&account.connection)
                .set("isolation_marker", "account-a")
                .unwrap();
            std::fs::write(
                account.paths.assets().join("private-image.txt"),
                b"fixture original bytes",
            )
            .unwrap();
        }
        {
            let account = RuntimeContext::open(&b).unwrap();
            let count: i64 = account
                .connection
                .query_row(
                    "SELECT count(*) FROM app_settings WHERE key='isolation_marker'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(count, 0);
            assert!(!account.paths.assets().join("private-image.txt").exists());
        }
        let reopened = RuntimeContext::open(&a).unwrap();
        let value: String = reopened
            .connection
            .query_row(
                "SELECT value FROM app_settings WHERE key='isolation_marker'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(value, "account-a");
        assert_eq!(
            std::fs::read(reopened.paths.assets().join("private-image.txt")).unwrap(),
            b"fixture original bytes"
        );
    }

    #[test]
    fn product_persists_after_runtime_reopen() {
        let root = TestRuntimeRoot(
            crate::database::test_data_root()
                .join(format!("runtime-persistence-{}", uuid::Uuid::new_v4())),
        );
        {
            let context = RuntimeContext::open(root.0.clone()).unwrap();
            ProductRepository::new(&context.connection)
                .save(ProductInput {
                    id: None,
                    sku: "M1-PERSIST-001".to_owned(),
                    category: "test".to_owned(),
                    title: "Persistence test product".to_owned(),
                    description: "Created by the runtime persistence test.".to_owned(),
                    price: 19.9,
                    status: "draft".to_owned(),
                })
                .unwrap();
        }

        let reopened_context = RuntimeContext::open(root.0.clone()).unwrap();
        let products = ProductRepository::new(&reopened_context.connection)
            .list()
            .unwrap();
        assert_eq!(products.len(), 1);
        assert_eq!(products[0].sku, "M1-PERSIST-001");
    }
}
