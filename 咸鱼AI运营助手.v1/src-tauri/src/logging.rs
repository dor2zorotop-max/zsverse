use crate::error::AppError;
use chrono::Utc;
use parking_lot::Mutex;
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
};

const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Debug)]
pub struct AppLogger {
    path: PathBuf,
    lock: Mutex<()>,
}

impl AppLogger {
    pub fn new(log_directory: PathBuf) -> Result<Self, AppError> {
        fs::create_dir_all(&log_directory)?;
        Ok(Self {
            path: log_directory.join("xianyu-ai.log"),
            lock: Mutex::new(()),
        })
    }

    pub fn event(&self, level: &str, event: &str) {
        let _guard = self.lock.lock();
        if self.rotate_if_needed().is_err() {
            return;
        }
        let safe_event = sanitize(event);
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
        {
            let _ = writeln!(
                file,
                "{} [{}] {}",
                Utc::now().to_rfc3339(),
                level,
                safe_event
            );
        }
    }

    fn rotate_if_needed(&self) -> Result<(), AppError> {
        let size = self
            .path
            .metadata()
            .map(|value| value.len())
            .unwrap_or_default();
        if size < MAX_LOG_BYTES {
            return Ok(());
        }
        let rotated = self.path.with_extension("log.1");
        if rotated.exists() {
            fs::remove_file(&rotated)?;
        }
        fs::rename(&self.path, rotated)?;
        Ok(())
    }
}

fn sanitize(value: &str) -> String {
    let lower = value.to_ascii_lowercase();
    if lower.contains("authorization") || lower.contains("api key") || lower.contains("apikey") {
        "[redacted sensitive log event]".to_owned()
    } else {
        value.replace(['\r', '\n'], " ")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_log_events_are_redacted() {
        assert_eq!(
            sanitize("Authorization: Bearer secret"),
            "[redacted sensitive log event]"
        );
        assert_eq!(
            sanitize("database opened\ncleanly"),
            "database opened cleanly"
        );
    }
}
