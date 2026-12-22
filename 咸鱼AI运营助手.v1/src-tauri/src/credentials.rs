use crate::providers::channel::{OPENAI_IMAGE_CHANNEL_ID, OPENAI_TEXT_CHANNEL_ID};
use crate::{error::AppError, models::CredentialStatus};
use keyring::Entry;

const SERVICE: &str = "com.xianyuai.operations-assistant";
const OPENAI_ACCOUNT: &str = "openai-api-key";

#[derive(Debug, Default)]
pub struct SecureCredentialService;

impl SecureCredentialService {
    fn entry(&self, channel_id: &str) -> Result<Entry, AppError> {
        crate::app_mode::require_personal()?;
        validate_channel_id(channel_id)?;
        let namespace = credential_service(crate::rehearsal::root()?.as_deref());
        Entry::new(&namespace, &account_name(channel_id)).map_err(|_| credential_error())
    }

    fn legacy_openai_entry(&self) -> Result<Entry, AppError> {
        crate::app_mode::require_personal()?;
        Entry::new(SERVICE, OPENAI_ACCOUNT).map_err(|_| {
            AppError::new(
                "CREDENTIAL_STORE_ERROR",
                "errors.credentialStoreFailed",
                None,
            )
        })
    }

    pub fn status_for_channel(&self, channel_id: &str) -> Result<CredentialStatus, AppError> {
        if matches!(channel_id, OPENAI_TEXT_CHANNEL_ID | OPENAI_IMAGE_CHANNEL_ID) {
            self.migrate_legacy_openai_key()?;
        }
        match self.entry(channel_id)?.get_password() {
            Ok(secret) => Ok(CredentialStatus {
                configured: true,
                masked_preview: Some(mask_secret(&secret)),
            }),
            Err(keyring::Error::NoEntry) => Ok(CredentialStatus {
                configured: false,
                masked_preview: None,
            }),
            Err(_) => Err(AppError::new(
                "CREDENTIAL_STORE_ERROR",
                "errors.credentialStoreFailed",
                None,
            )),
        }
    }

    pub fn save_openai_key(&self, api_key: &str) -> Result<CredentialStatus, AppError> {
        self.save_channel_secret(OPENAI_TEXT_CHANNEL_ID, api_key)?;
        self.save_channel_secret(OPENAI_IMAGE_CHANNEL_ID, api_key)?;
        self.status_for_channel(OPENAI_TEXT_CHANNEL_ID)
    }

    pub fn save_channel_secret(
        &self,
        channel_id: &str,
        api_key: &str,
    ) -> Result<CredentialStatus, AppError> {
        let secret = api_key.trim();
        if secret.len() < 8 || secret.len() > 512 {
            return Err(AppError::invalid_input("API key length is invalid"));
        }
        self.entry(channel_id)?
            .set_password(secret)
            .map_err(|_| credential_error())?;
        self.status_for_channel(channel_id)
    }

    pub fn delete_openai_key(&self) -> Result<CredentialStatus, AppError> {
        self.delete_channel_secret(OPENAI_TEXT_CHANNEL_ID)?;
        self.delete_channel_secret(OPENAI_IMAGE_CHANNEL_ID)?;
        Ok(CredentialStatus {
            configured: false,
            masked_preview: None,
        })
    }

    pub fn delete_channel_secret(&self, channel_id: &str) -> Result<CredentialStatus, AppError> {
        if matches!(channel_id, OPENAI_TEXT_CHANNEL_ID | OPENAI_IMAGE_CHANNEL_ID) {
            self.migrate_legacy_openai_key()?;
        }
        match self.entry(channel_id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(CredentialStatus {
                configured: false,
                masked_preview: None,
            }),
            Err(_) => Err(AppError::new(
                "CREDENTIAL_STORE_ERROR",
                "errors.credentialStoreFailed",
                None,
            )),
        }
    }

    pub(crate) fn channel_secret(&self, channel_id: &str) -> Result<String, AppError> {
        if matches!(channel_id, OPENAI_TEXT_CHANNEL_ID | OPENAI_IMAGE_CHANNEL_ID) {
            self.migrate_legacy_openai_key()?;
        }
        self.entry(channel_id)?
            .get_password()
            .map_err(map_read_error)
    }

    fn migrate_legacy_openai_key(&self) -> Result<(), AppError> {
        if crate::rehearsal::active() {
            return Ok(());
        }
        let legacy = match self.legacy_openai_entry()?.get_password() {
            Ok(secret) => secret,
            Err(keyring::Error::NoEntry) => return Ok(()),
            Err(_) => return Err(credential_error()),
        };
        for channel_id in [OPENAI_TEXT_CHANNEL_ID, OPENAI_IMAGE_CHANNEL_ID] {
            let entry = self.entry(channel_id)?;
            match entry.get_password() {
                Ok(_) => {}
                Err(keyring::Error::NoEntry) => entry
                    .set_password(&legacy)
                    .map_err(|_| credential_error())?,
                Err(_) => return Err(credential_error()),
            }
        }
        match self.legacy_openai_entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(credential_error()),
        }
    }
}

fn credential_service(root: Option<&std::path::Path>) -> String {
    use sha2::{Digest, Sha256};
    match root {
        Some(root) => format!(
            "{SERVICE}.acceptance.{}",
            Sha256::digest(root.to_string_lossy().to_lowercase().as_bytes())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        ),
        None => SERVICE.to_owned(),
    }
}

pub(crate) fn cloud_session_entry(origin: &str) -> Result<Entry, AppError> {
    let namespace = credential_service(crate::rehearsal::root()?.as_deref());
    Entry::new(&format!("{namespace}.cloud-session"), origin).map_err(|_| credential_error())
}

fn account_name(channel_id: &str) -> String {
    format!("provider:{channel_id}")
}

fn validate_channel_id(channel_id: &str) -> Result<(), AppError> {
    let valid = !channel_id.is_empty()
        && channel_id.len() <= 128
        && channel_id
            .bytes()
            .all(|value| value.is_ascii_alphanumeric() || matches!(value, b'-' | b'_'));
    if valid {
        Ok(())
    } else {
        Err(AppError::invalid_input("Provider channel ID is invalid"))
    }
}

fn credential_error() -> AppError {
    AppError::new(
        "CREDENTIAL_STORE_ERROR",
        "errors.credentialStoreFailed",
        None,
    )
}

fn map_read_error(error: keyring::Error) -> AppError {
    match error {
        keyring::Error::NoEntry => {
            AppError::new("API_KEY_NOT_CONFIGURED", "errors.apiNotConfigured", None)
        }
        _ => AppError::new(
            "CREDENTIAL_STORE_ERROR",
            "errors.credentialStoreFailed",
            None,
        ),
    }
}

fn mask_secret(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".to_owned();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}••••••{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masking_never_returns_the_full_secret() {
        let secret = "credential-mask-test-1234567890";
        let masked = mask_secret(secret);
        assert_ne!(masked, secret);
        assert!(masked.starts_with("cre"));
        assert!(masked.ends_with("7890"));
    }

    #[test]
    fn missing_key_maps_to_not_configured() {
        let error = map_read_error(keyring::Error::NoEntry);
        assert_eq!(error.code, "API_KEY_NOT_CONFIGURED");
        assert_eq!(error.message_key, "errors.apiNotConfigured");
    }

    #[test]
    fn credential_accounts_are_stable_and_channel_scoped() {
        assert_eq!(
            account_name("daseinai-text-main"),
            "provider:daseinai-text-main"
        );
        assert!(validate_channel_id("daseinai_text-01").is_ok());
        assert!(validate_channel_id("../secret").is_err());
    }
}

#[cfg(test)]
mod isolation_tests {
    #[test]
    fn acceptance_credentials_cannot_share_the_production_namespace() {
        use super::*;
        let a = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance");
        let b = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-ux-reorg");
        assert_eq!(credential_service(None), SERVICE);
        assert_ne!(credential_service(Some(a)), SERVICE);
        assert_ne!(credential_service(Some(a)), credential_service(Some(b)));
        assert_eq!(credential_service(Some(a)), credential_service(Some(a)));
    }
}
