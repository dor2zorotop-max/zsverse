use super::*;
use crate::providers::channel::{ChannelRepository, ProviderChannel, UnifiedImageConfig};
use sha2::{Digest, Sha256};

pub fn validate(config: &UnifiedImageConfig) -> Result<reqwest::Url, AppError> {
    if let Some(p) = &config.preferences {
        super::generation::dimensions(&p.aspect)?;
        if !(1..=6).contains(&p.count) || config.protocol == "responses_image_tool" && p.count != 1
        {
            return Err(invalid());
        }
    }
    let url = reqwest::Url::parse(&config.endpoint).map_err(|_| invalid())?;
    #[cfg(test)]
    let local = url.scheme() == "http" && url.host_str() == Some("127.0.0.1");
    #[cfg(not(test))]
    let local = false;
    if (url.scheme() != "https" && !local)
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() == "/"
    {
        return Err(invalid());
    }
    if !matches!(config.protocol.as_str(), "images" | "responses_image_tool") {
        return Err(invalid());
    }
    if config.model.trim().is_empty()
        || config.model.len() > 200
        || config.model.chars().any(char::is_whitespace)
    {
        return Err(invalid());
    }
    if config.protocol == "responses_image_tool"
        && (config.host_model.trim().is_empty()
            || config.host_model.len() > 200
            || config.host_model.chars().any(char::is_whitespace))
    {
        return Err(invalid());
    }
    Ok(url)
}
fn invalid() -> AppError {
    AppError::new("IMAGE_CONFIGURATION_INVALID", "image.configuration", None)
}

pub fn signature(channel: &ProviderChannel) -> String {
    let safe = serde_json::json!({"id":channel.id,"image":channel.config.mvp_image,"base":channel.base_url,"path":channel.image_generation_path,"model":channel.default_model});
    Sha256::digest(safe.to_string().as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn suggestion(channel: &ProviderChannel) -> Option<UnifiedImageConfig> {
    let host = reqwest::Url::parse(&channel.base_url)
        .ok()?
        .host_str()?
        .to_owned();
    // Historical native adapter evidence: docs/M3C_IMAGE_API_PARITY.md.
    // A suggestion is NOT applied or treated as verified until the user saves it.
    if matches!(
        host.as_str(),
        "www.daseinai.xyz" | "api.daseinai.xyz" | "daseinai.xyz"
    ) {
        Some(UnifiedImageConfig {
            preferences: None,
            endpoint: "https://api.daseinai.xyz/images/generations".into(),
            model: "gpt-image-2".into(),
            protocol: "images".into(),
            host_model: String::new(),
        })
    } else {
        None
    }
}

pub fn save_image_config(
    db: &Connection,
    channel_id: &str,
    mut input: UnifiedImageConfig,
) -> Result<(), AppError> {
    validate(&input)?;
    let channel = ChannelRepository::new(db).resolve_default_ai_channel()?;
    if channel.id != channel_id {
        return Err(AppError::new(
            "IMAGE_CHANNEL_CHANGED",
            "image.changed",
            None,
        ));
    }
    let tx = db.unchecked_transaction()?;
    // Older accepted builds deny unknown channel fields. Keep preferences in the
    // existing settings table so they can still read the unified channel unchanged.
    if let Some(preferences) = input.preferences.take() {
        crate::repositories::SettingsRepository::new(&tx).set(
            &format!("mvp_image_preferences:{channel_id}"),
            &serde_json::to_string(&preferences).map_err(|_| invalid())?,
        )?;
    }
    tx.execute("UPDATE provider_channels SET config_json=json_set(config_json,'$.mvpImage',json(?1)), capabilities_json=json_set(capabilities_json,'$.supportsImageGeneration',json('true')) WHERE id=?2",params![serde_json::to_string(&input).map_err(|_|invalid())?,channel_id])?;
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub fn mvp_save_image_config(
    channel_id: String,
    input: UnifiedImageConfig,
    state: State<'_, AppState>,
) -> Result<super::generation::ImageCapability, AppError> {
    {
        let guard = state.runtime.lock();
        let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        save_image_config(&c.connection, &channel_id, input)?;
    }
    super::generation::mvp_image_capability(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_endpoints_and_supported_protocols_require_explicit_valid_configuration() {
        let base = UnifiedImageConfig {
            preferences: None,
            endpoint: "https://api.example.com/custom/images".into(),
            model: "real-image-model".into(),
            protocol: "images".into(),
            host_model: String::new(),
        };
        assert!(validate(&base).is_ok());
        for endpoint in [
            "https://key:secret@example.com/images",
            "https://example.com/images?key=secret",
            "https://example.com/",
            "file:///D:/image",
            "http://remote.example/images",
        ] {
            let mut c = base.clone();
            c.endpoint = endpoint.into();
            assert!(validate(&c).is_err());
        }
        let mut c = base.clone();
        c.protocol = "chat_completions".into();
        assert!(validate(&c).is_err());
        c.protocol = "responses_image_tool".into();
        assert!(validate(&c).is_err());
        c.host_model = "explicit-host".into();
        assert!(validate(&c).is_ok());
        c.model = "".into();
        assert!(validate(&c).is_err());
    }
}
