use super::*;
use crate::image_generation::domain::{
    ImageOutputFormat, ImageProviderRequest, ImageProviderResult, ImageQuality, ImageRoutePolicy,
};
use crate::providers::{
    channel::{ChannelRepository, ChannelRole, ProviderChannel, UnifiedImageConfig},
    AIProviderRegistry, DaseinResponsesImageProvider, ImageGenerationProvider,
    OpenAICompatibleImageProvider,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageCapability {
    supports_reference_input: bool,
    supports_image_edit: bool,
    available: bool,
    channel_id: String,
    channel_name: String,
    model: String,
    message: String,
    config: Option<UnifiedImageConfig>,
    suggested: bool,
    config_token: String,
}

// Use the unified channel's explicitly configured image model and endpoint only.
// Never resolve a second default provider or guess an image model from a text model.
fn image_channel(mut channel: ProviderChannel) -> Result<ProviderChannel, AppError> {
    if let Some(config) = channel
        .config
        .mvp_image
        .clone()
        .filter(|_| channel.is_enabled)
    {
        let endpoint = super::image_config::validate(&config)?;
        channel.base_url = endpoint.origin().ascii_serialization();
        channel.image_generation_path = Some(endpoint.path().into());
        channel.default_model = config.model.clone();
        channel.config.image_tool_model = Some(config.model);
        channel.config.hosted_host_model = Some(config.host_model);
        channel.config.response_mode = Some("auto".into());
        channel.config.send_output_format = false;
        channel.role = ChannelRole::Image;
        channel.capabilities.supports_image_generation = true;
        return Ok(channel);
    }
    if !channel.is_enabled || !channel.capabilities.supports_image_generation {
        return Err(AppError::new(
            "IMAGE_CAPABILITY_UNAVAILABLE",
            "image.unavailable",
            None,
        ));
    }
    let model = channel
        .config
        .image_tool_model
        .clone()
        .filter(|m| !m.trim().is_empty())
        .or_else(|| (channel.role == ChannelRole::Image).then(|| channel.default_model.clone()))
        .ok_or_else(|| AppError::new("IMAGE_CAPABILITY_UNAVAILABLE", "image.unavailable", None))?;
    channel.role = ChannelRole::Image;
    channel.config.channel_role = Some(ChannelRole::Image);
    channel.default_model = model;
    AIProviderRegistry::validate_image_configuration(&channel, true)?;
    Ok(channel)
}

#[tauri::command]
pub fn mvp_image_capability(state: State<'_, AppState>) -> Result<ImageCapability, AppError> {
    if crate::billing::client::managed_connected() {
        return Ok(ImageCapability {
            supports_reference_input: false,
            supports_image_edit: true,
            available: true,
            channel_id: "managed".into(),
            channel_name: "账户 AI 服务（测试）".into(),
            model: "gpt-image-2".into(),
            message: "服务端管理参数与 Credits；当前为模拟输出".into(),
            config: None,
            suggested: false,
            config_token: "managed".into(),
        });
    }
    if !crate::app_mode::current().personal() {
        return Ok(ImageCapability {
            supports_reference_input: false,
            supports_image_edit: false,
            available: false,
            channel_id: String::new(),
            channel_name: "账户 AI 服务".into(),
            model: String::new(),
            message: "账户 AI 服务尚未连接，请到订阅与 AI 额度查看服务状态。".into(),
            config: None,
            suggested: false,
            config_token: String::new(),
        });
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let resolved = ChannelRepository::new(&c.connection).resolve_default_ai_channel();
    let mut status = ImageCapability {
        supports_reference_input: false,
        supports_image_edit: false,
        available: false,
        channel_id: String::new(),
        channel_name: String::new(),
        model: String::new(),
        message: "当前统一通道尚未配置可用的图片能力，可继续编辑配图提示词和管理本地图片。".into(),
        config: None,
        suggested: false,
        config_token: String::new(),
    };
    let Ok(original) = resolved else {
        status.message = "请先保存统一 AI 通道，然后补充图片参数。".into();
        return Ok(status);
    };
    status.channel_id = original.id.clone();
    status.channel_name = original.display_name.clone();
    status.config_token = super::image_config::signature(&original);
    status.config = original
        .config
        .mvp_image
        .clone()
        .or_else(|| super::image_config::suggestion(&original));
    status.suggested = original.config.mvp_image.is_none() && status.config.is_some();
    if let Some(config) = status.config.as_mut() {
        if let Some(raw) = crate::repositories::SettingsRepository::new(&c.connection)
            .get(&format!("mvp_image_preferences:{}", original.id))?
        {
            let mut preferences: crate::providers::channel::ImagePreferences =
                serde_json::from_str(&raw)
                    .map_err(|_| AppError::invalid_input("图片默认参数无法读取"))?;
            if config.protocol == "responses_image_tool" {
                preferences.count = 1;
            }
            config.preferences = Some(preferences);
        }
    }
    match image_channel(original) {
        Ok(channel) => {
            status.supports_reference_input = supports_references(&channel);
            status.model = channel.default_model;
            status.available = state
                .credentials
                .status_for_channel(&channel.id)?
                .configured;
            status.message = if status.available {
                "图片参数已配置，尚不代表真实生图验证成功。每次生成需单独确认费用。"
            } else {
                "统一通道尚未保存凭据，请在设置中补充；无需创建其他通道。"
            }
            .into();
        }
        Err(error) => {
            status.message = if error.code == "IMAGE_CONFIGURATION_INVALID" {
                "图片参数不完整或协议不支持，请检查下方图片配置。"
            } else {
                "已绑定统一通道，但尚未补充图片参数。保存下方配置后可生成，无需重新输入密钥。"
            }
            .into();
        }
    }
    c.logger.event("INFO", &format!("image_capability {}", serde_json::json!({"protocol":status.config.as_ref().map(|v|&v.protocol),"generateWithReferenceDisabled":!status.supports_reference_input,"editExistingImageDisabled":!status.supports_image_edit})));
    Ok(status)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageAction {
    GenerateFromPrompt,
    RegenerateFromPrompt,
    GenerateWithReference,
    EditExistingImage,
}
fn supports_references(channel: &ProviderChannel) -> bool {
    channel
        .config
        .mvp_image
        .as_ref()
        .is_some_and(|c| c.protocol == "responses_image_tool")
}
fn action(input: &ImageInput) -> ImageAction {
    let Some(o) = &input.options else {
        return ImageAction::GenerateFromPrompt;
    };
    o.action.unwrap_or_else(|| {
        if o.edit || !o.reference_ids.is_empty() && !o.allow_without_references {
            ImageAction::GenerateWithReference
        } else if o.parent_id.is_some() {
            ImageAction::RegenerateFromPrompt
        } else {
            ImageAction::GenerateFromPrompt
        }
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageInput {
    pub draft_id: String,
    pub channel_id: String,
    pub model: String,
    pub prompt: String,
    pub confirmed: bool,
    #[serde(default)]
    pub config_token: String,
    #[serde(default)]
    pub options: Option<ImageOptions>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageOptions {
    #[serde(default)]
    pub action: Option<ImageAction>,
    pub count: u8,
    pub aspect: String,
    #[serde(default)]
    pub quality: Option<PromptImageQuality>,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default)]
    pub reference_ids: Vec<String>,
    #[serde(default)]
    pub reference_paths: Vec<String>,
    #[serde(default)]
    pub allow_without_references: bool,
    #[serde(default)]
    pub edit: bool,
}

// Only the explicitly configured Images text-to-image route accepts this option.
// Keep the broader provider enum unchanged for legacy and Hosted callers.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PromptImageQuality {
    Low,
    Medium,
    High,
}
impl PromptImageQuality {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
        }
    }
}

pub fn managed_quality(options: Option<&ImageOptions>) -> PromptImageQuality {
    match options.and_then(|o| o.quality) {
        Some(PromptImageQuality::Medium) => PromptImageQuality::Medium,
        _ => PromptImageQuality::High,
    }
}

// Product policy applies only to the explicitly configured independent Images route.
// Legacy quality values are accepted for IPC compatibility, but new requests use high.
fn independent_images(input: &ImageInput, channel: &ProviderChannel) -> bool {
    channel
        .config
        .mvp_image
        .as_ref()
        .is_some_and(|c| c.protocol == "images")
        && input.options.as_ref().is_none_or(|o| {
            !o.edit
                && o.reference_ids.is_empty()
                && o.reference_paths.is_empty()
                && !matches!(
                    o.action,
                    Some(ImageAction::GenerateWithReference | ImageAction::EditExistingImage)
                )
        })
}
fn request_quality(
    input: &ImageInput,
    channel: &ProviderChannel,
) -> Result<ImageQuality, AppError> {
    if independent_images(input, channel) {
        return Ok(ImageQuality::High);
    }
    if input.options.as_ref().is_some_and(|o| o.quality.is_some()) {
        return Err(AppError::invalid_input(
            "质量选项仅适用于独立 Images 文字生图",
        ));
    }
    Ok(ImageQuality::Low)
}
// Normalize only the new request before recording its prompt and metadata. Never rewrite history.
pub(super) fn apply_prompt_quality_policy(input: &mut ImageInput, channel: &ProviderChannel) {
    if independent_images(input, channel) {
        if let Some(options) = input.options.as_mut() {
            options.quality = Some(PromptImageQuality::High);
        }
    }
}
pub fn dimensions(aspect: &str) -> Result<&'static str, AppError> {
    match aspect {
        "1:1" => Ok("1024x1024"),
        "3:4" => Ok("1152x1536"),
        "4:3" => Ok("1536x1152"),
        "9:16" => Ok("864x1536"),
        "16:9" => Ok("1536x864"),
        _ => Err(AppError::invalid_input("不支持的图片比例")),
    }
}
fn request(
    input: &ImageInput,
    channel: &ProviderChannel,
) -> Result<ImageProviderRequest, AppError> {
    if !input.confirmed {
        return Err(AppError::new(
            "IMAGE_CONFIRMATION_REQUIRED",
            "image.confirm",
            None,
        ));
    }
    if input.channel_id != channel.id || input.model != channel.default_model {
        return Err(AppError::new(
            "IMAGE_CHANNEL_CHANGED",
            "image.changed",
            None,
        ));
    }
    if !(3..=8000).contains(&input.prompt.trim().chars().count()) {
        return Err(AppError::invalid_input("配图提示词需为 3–8000 字"));
    }
    let count = input.options.as_ref().map_or(1, |o| o.count);
    let aspect = input.options.as_ref().map_or("1:1", |o| o.aspect.as_str());
    if !(1..=6).contains(&count)
        || channel
            .config
            .mvp_image
            .as_ref()
            .is_some_and(|c| c.protocol == "responses_image_tool")
            && count != 1
    {
        return Err(AppError::invalid_input("当前图片接口不支持此数量"));
    }
    Ok(ImageProviderRequest {
        model: if channel
            .config
            .mvp_image
            .as_ref()
            .is_some_and(|c| c.protocol == "responses_image_tool")
        {
            channel.config.hosted_host_model.clone().unwrap_or_default()
        } else {
            channel.default_model.clone()
        },
        prompt: input.prompt.trim().into(),
        size: dimensions(aspect)?.into(),
        quality: request_quality(input, channel)?,
        output_format: ImageOutputFormat::Png,
        count,
        send_output_format: channel.config.send_output_format,
        route_policy: if channel
            .config
            .mvp_image
            .as_ref()
            .is_some_and(|c| c.protocol == "responses_image_tool")
        {
            ImageRoutePolicy::HostedOnly
        } else {
            ImageRoutePolicy::DirectOnly
        },
        references: vec![],
    })
}

fn load_references(
    db: &Connection,
    paths: &AppPaths,
    input: &ImageInput,
    channel: &ProviderChannel,
) -> Result<Vec<crate::image_generation::domain::ImageProviderReference>, AppError> {
    let Some(options) = &input.options else {
        return Ok(vec![]);
    };
    let mut ids = options.reference_ids.clone();
    let mode = action(input);
    if mode == ImageAction::EditExistingImage
        || mode == ImageAction::GenerateWithReference && !supports_references(channel)
    {
        return Err(AppError::new(
            "IMAGE_REFERENCE_UNSUPPORTED",
            "image.references",
            None,
        ));
    }
    // A parent id records history/lock ownership only. Prompt regeneration never loads image bytes.
    if matches!(
        mode,
        ImageAction::GenerateFromPrompt | ImageAction::RegenerateFromPrompt
    ) {
        if options.edit || !ids.is_empty() || !options.reference_paths.is_empty() {
            return Err(AppError::invalid_input("仅按提示词生成不能包含参考图"));
        }
        return Ok(vec![]);
    }
    if ids.is_empty() && options.reference_paths.is_empty() {
        return Err(AppError::invalid_input("请选择参考图片"));
    }
    ids.sort();
    ids.dedup();
    if ids.len() + options.reference_paths.len() > 9 || options.reference_paths.len() > 6 {
        return Err(AppError::new(
            "IMAGE_REFERENCE_LIMIT",
            "image.references",
            None,
        ));
    }
    let supported = channel
        .config
        .mvp_image
        .as_ref()
        .is_some_and(|c| c.protocol == "responses_image_tool");
    if options.edit
        && (!supported
            || options
                .parent_id
                .as_ref()
                .is_none_or(|id| !ids.contains(id)))
    {
        return Err(AppError::new(
            "IMAGE_REFERENCE_UNSUPPORTED",
            "image.references",
            None,
        ));
    }
    let mut refs = vec![];
    let mut total = 0;
    let mut files = ids
        .iter()
        .map(|id| managed_path(db, paths, id))
        .collect::<Result<Vec<_>, _>>()?;
    for source in &options.reference_paths {
        let path = std::path::PathBuf::from(source);
        if !path.is_absolute() {
            return Err(AppError::invalid_input("请选择本地图片"));
        }
        files.push(path);
    }
    for path in files {
        validate_image(&path)?;
        if supported {
            let bytes = fs::read(&path)?;
            total += bytes.len();
            if total > 30 * 1024 * 1024 {
                return Err(AppError::new(
                    "IMAGE_REFERENCE_LIMIT",
                    "image.references",
                    None,
                ));
            }
            let mime = match image::guess_format(&bytes) {
                Ok(image::ImageFormat::Png) => "image/png",
                Ok(image::ImageFormat::Jpeg) => "image/jpeg",
                Ok(image::ImageFormat::WebP) => "image/webp",
                _ => return Err(AppError::new("IMAGE_CORRUPT", "image.corrupt", None)),
            };
            refs.push(crate::image_generation::domain::ImageProviderReference {
                mime_type: mime.into(),
                bytes,
            });
        } else if !options.allow_without_references {
            return Err(AppError::new(
                "IMAGE_REFERENCE_UNSUPPORTED",
                "image.references",
                None,
            ));
        }
    }
    Ok(refs)
}

async fn generate_once(
    provider: &dyn ImageGenerationProvider,
    request: &ImageProviderRequest,
) -> Result<ImageProviderResult, AppError> {
    // No retry, alternate model, hosted fallback, or alternate provider.
    tokio::time::timeout(
        std::time::Duration::from_secs(600),
        provider.generate(request),
    )
    .await
    .map_err(|_| AppError::new("IMAGE_GENERATION_TIMEOUT", "image.timeout", None))?
}

fn validate_count(result: &ImageProviderResult, count: u8) -> Result<(), AppError> {
    if result.images.len() != count as usize {
        return Err(AppError::new(
            "IMAGE_COUNT_MISMATCH",
            "image.invalid",
            Some(format!(
                "requested={count}, received={}",
                result.images.len()
            )),
        ));
    }
    Ok(())
}

fn validate_aspect(result: &ImageProviderResult, size: &str) -> Result<(), AppError> {
    let (width, height) = size
        .split_once('x')
        .ok_or_else(|| AppError::invalid_input("图片尺寸无效"))?;
    let width: u64 = width
        .parse()
        .map_err(|_| AppError::invalid_input("图片尺寸无效"))?;
    let height: u64 = height
        .parse()
        .map_err(|_| AppError::invalid_input("图片尺寸无效"))?;
    for output in &result.images {
        let (w, h) = image::ImageReader::new(Cursor::new(&output.bytes))
            .with_guessed_format()
            .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?
            .into_dimensions()
            .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
        // Permit one pixel of rounding, never repair a wrong ratio by resizing/cropping.
        if (u64::from(w) * height).abs_diff(u64::from(h) * width) > width.max(height) {
            return Err(AppError::new(
                "IMAGE_ASPECT_MISMATCH",
                "image.aspect",
                Some(format!("requested={size}, received={w}x{h}")),
            ));
        }
        if u64::from(w) < width || u64::from(h) < height {
            return Err(AppError::new(
                "IMAGE_RESOLUTION_MISMATCH",
                "image.resolution",
                Some(format!("requested={size}, received={w}x{h}")),
            ));
        }
    }
    Ok(())
}

fn persist(
    db: &Connection,
    paths: &AppPaths,
    draft_id: &str,
    result: ImageProviderResult,
    metadata: super::workflow::ImageMetadata,
) -> Result<Vec<LibraryImage>, AppError> {
    persist_for_turn(db, paths, draft_id, result, metadata, None)
}
pub(super) fn persist_for_turn(
    db: &Connection,
    paths: &AppPaths,
    draft_id: &str,
    result: ImageProviderResult,
    mut metadata: super::workflow::ImageMetadata,
    turn: Option<&str>,
) -> Result<Vec<LibraryImage>, AppError> {
    if turn.is_some() && draft_id.is_empty() {
        metadata.reference_only = true;
    }
    if result.images.is_empty() || result.images.len() > 6 {
        return Err(AppError::new(
            "IMAGE_INVALID_RESPONSE",
            "image.invalid",
            None,
        ));
    }
    let tx = db.unchecked_transaction()?;
    let response_metadata: serde_json::Value =
        serde_json::from_str(&result.response_json_sanitized).unwrap_or_default();
    let mut written = vec![];
    let mut saved_ids = vec![];
    let saved = (|| -> Result<(), AppError> {
        for output in result.images {
            if output.bytes.len() > 10 * 1024 * 1024 {
                return Err(AppError::new("IMAGE_SIZE_LIMIT", "image.size", None));
            }
            let (ext, mime) = match image::guess_format(&output.bytes) {
                Ok(image::ImageFormat::Png) => ("png", "image/png"),
                Ok(image::ImageFormat::Jpeg) => ("jpg", "image/jpeg"),
                Ok(image::ImageFormat::WebP) => ("webp", "image/webp"),
                _ => return Err(AppError::new("IMAGE_CORRUPT", "image.corrupt", None)),
            };
            let id = Uuid::new_v4().to_string();
            let name = format!("AI-{}.{}", id, ext);
            let path = paths.assets().join(&name);
            fs::write(&path, &output.bytes)?;
            written.push(path.clone());
            let decoded = validate_image(&path)?;
            let returned_sha = crate::providers::vision::sha256(&output.bytes);
            let saved_bytes = fs::read(&path)?;
            let saved_sha = crate::providers::vision::sha256(&saved_bytes);
            if returned_sha != saved_sha {
                return Err(AppError::new("IMAGE_SAVE_MISMATCH", "image.save", None));
            }
            // Generated history is immutable: even identical bytes get a new asset, never relabel an imported original.
            tx.execute("INSERT INTO assets(id,local_path,original_name,asset_type,mime_type,origin,size_bytes,created_at,updated_at,metadata_json) VALUES(?1,?2,?3,'image',?4,'generated',?5,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'),'{}')",params![id,path.to_string_lossy(),name,mime,output.bytes.len() as i64])?;
            tx.execute("INSERT INTO mvp_library_assets(asset_id) VALUES(?1)", [&id])?;
            super::workflow::set_metadata(&tx, &id, &metadata)?;
            let diagnostic = serde_json::json!({"width":decoded.width(),"height":decoded.height(),"format":ext,"returnedBytes":output.bytes.len(),"savedBytes":saved_bytes.len(),"returnedSha256":returned_sha,"savedSha256":saved_sha,"transformed":false,"previewSource":"original_asset","thumbnailMaxPixels":320,"request":response_metadata.get("requestDiagnostic")});
            tx.execute("UPDATE assets SET metadata_json=json_set(metadata_json,'$.imageDiagnostic',json(?1)) WHERE id=?2",params![diagnostic.to_string(),id])?;
            saved_ids.push(id.clone());
            if !draft_id.is_empty() {
                link(&tx, &id, draft_id, true)?;
            }
        }
        if let Some(turn) = turn {
            super::image_chat::finish(&tx, turn, "success", &saved_ids, None)?;
        }
        Ok(())
    })();
    let committed = saved.and_then(|()| tx.commit().map_err(AppError::from));
    if let Err(error) = committed {
        for path in written {
            let _ = fs::remove_file(path);
        }
        return Err(error);
    }
    if let Ok(logger) = crate::logging::AppLogger::new(paths.logs()) {
        for id in &saved_ids {
            let diagnostic = db.query_row(
                "SELECT json_extract(metadata_json,'$.imageDiagnostic') FROM assets WHERE id=?1",
                [id],
                |r| r.get::<_, String>(0),
            );
            if let Ok(diagnostic) = diagnostic {
                logger.event("INFO", &format!("image_asset_saved id={id} {diagnostic}"));
            }
        }
    }
    images(db)
}

#[tauri::command]
pub async fn mvp_generate_image(
    input: ImageInput,
    state: State<'_, AppState>,
) -> Result<Vec<LibraryImage>, AppError> {
    execute_image(input, &state, None).await
}
pub async fn execute_image(
    input: ImageInput,
    state: &AppState,
    turn: Option<&str>,
) -> Result<Vec<LibraryImage>, AppError> {
    if !input.confirmed {
        return Err(AppError::new(
            "IMAGE_CONFIRMATION_REQUIRED",
            "image.confirm",
            None,
        ));
    }
    if input.config_token == "managed" || crate::billing::client::managed_connected() {
        return execute_managed_image(input, state, turn).await;
    }
    let (channel, request, secret, root, _task_guard) = {
        let guard = state.runtime.lock();
        let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        if !input.draft_id.is_empty() && !db_has_draft(&c.connection, &input.draft_id)? {
            return Err(AppError::invalid_input("请先保存草稿"));
        }
        if let Some(parent) = input.options.as_ref().and_then(|o| o.parent_id.as_ref()) {
            super::managed_path(&c.connection, &c.paths, parent)?;
        }
        let task_guard = ImageTaskGuard {
            lock: Some(mvp::GenerationGuard::acquire(
                &turn
                    .map(|id| format!("image:{}:turn:{id}", c.paths.root().display()))
                    .unwrap_or_else(|| task_lock_key(c.paths.root(), &input)),
            )?),
            logger: crate::logging::AppLogger::new(c.paths.logs()).ok(),
            task_id: Uuid::new_v4().to_string(),
        };
        let original = ChannelRepository::new(&c.connection).resolve_default_ai_channel()?;
        if input.config_token != super::image_config::signature(&original) {
            return Err(AppError::new(
                "IMAGE_CHANNEL_CHANGED",
                "image.changed",
                None,
            ));
        }
        let channel = image_channel(original)?;
        let mut request = request(&input, &channel)?;
        request.references = load_references(&c.connection, &c.paths, &input, &channel).map_err(|e| {
            c.logger.event("WARN", &format!("image_capability_rejected {}", serde_json::json!({"taskId":task_guard.task_id,"action":action(&input),"code":e.code,"capabilityDisabled":true})));
            e
        })?;
        let secret = state.credentials.channel_secret(&channel.id)?;
        (
            channel,
            request,
            secret,
            c.paths.root().to_path_buf(),
            task_guard,
        )
    };
    let provider = provider(&channel, secret)?;
    let task_id = _task_guard.task_id.clone();
    let logger = crate::logging::AppLogger::new(AppPaths::new(&root).logs()).ok();
    if let Some(logger) = &logger {
        logger.event("INFO", &format!("image_request {}", serde_json::json!({"taskId":task_id,"provider":channel.provider_family,"endpoint":format!("{}{}",channel.base_url,channel.image_generation_path.as_deref().unwrap_or("")),"model":channel.default_model,"protocol":channel.config.mvp_image.as_ref().map(|v|&v.protocol),"method":"POST","contentType":"application/json","authScheme":match channel.auth_type { crate::providers::channel::AuthType::Bearer => "bearer", crate::providers::channel::AuthType::ApiKeyHeader => "custom_header" },"promptEncoding":"UTF-8","promptBytes":request.prompt.len(),"promptCharacters":request.prompt.chars().count(),"count":request.count,"size":request.size,"quality":request.quality.as_str(),"responseFormatSent":false,"outputFormatSent":request.send_output_format && request.output_format.as_str() != "auto","action":action(&input),"capabilityDisabled":false,"requestFields":if supports_references(&channel) { vec!["model","store","instructions","input","tools","stream"].into_iter().map(String::from).collect::<Vec<_>>() } else { crate::providers::image_request_body(&request).as_object().unwrap().keys().cloned().collect::<Vec<_>>() },"referenceCount":request.references.len()})));
    }
    let mut result = generate_once(provider.as_ref(), &request)
        .await
        .map_err(|e| {
            image_diagnostic(logger.as_ref(), &task_id, "provider", &e);
            e
        })?;
    if let Some(logger) = &logger {
        logger.event(
            "INFO",
            &format!("image_response {}", result.response_json_sanitized),
        );
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if c.paths.root() != root {
        return Err(AppError::runtime_required());
    }
    // This acceptance gate belongs to the conversation workbench. Preserve the
    // legacy draft-generation contract outside this targeted fix.
    if let Err(e) = validate_count(&result, request.count).and_then(|()| {
        if turn.is_some() {
            validate_aspect(&result, &request.size)
        } else {
            Ok(())
        }
    }) {
        image_diagnostic(logger.as_ref(), &task_id, "output_parameters", &e);
        return Err(e);
    }
    let mut response_metadata: serde_json::Value =
        serde_json::from_str(&result.response_json_sanitized)
            .unwrap_or_else(|_| serde_json::json!({}));
    response_metadata["requestDiagnostic"] = serde_json::json!({"size":request.size,"quality":request.quality.as_str(),"n":request.count,"outputFormatSent":request.send_output_format,"outputFormat":if request.send_output_format {Some(request.output_format.as_str())}else{None},"actualCount":result.images.len()});
    result.response_json_sanitized = response_metadata.to_string();
    persist_for_turn(
        &c.connection,
        &c.paths,
        &input.draft_id,
        result,
        super::workflow::ImageMetadata {
            source: "ai".into(),
            purpose: "reference".into(),
            prompt: input.prompt,
            reference_only: false,
            parent_id: input.options.and_then(|o| o.parent_id),
            aspect: Some(
                match request.size.as_str() {
                    "1152x1536" => "3:4",
                    "1536x1152" => "4:3",
                    "864x1536" => "9:16",
                    "1536x864" => "16:9",
                    _ => "1:1",
                }
                .into(),
            ),
        },
        turn,
    )
    .inspect(|_| {
        if let Some(logger) = &logger {
            logger.event(
                "INFO",
                &format!("image_saved taskId={task_id} count={}", request.count),
            );
        }
    })
    .map_err(|error| {
        image_diagnostic(
            logger.as_ref(),
            &task_id,
            "local_validation_or_save",
            &error,
        );
        if matches!(error.code.as_str(), "IO_ERROR" | "DATABASE_ERROR") {
            AppError::new("IMAGE_SAVE_FAILED", "image.saveFailed", None)
        } else {
            error
        }
    })
}

fn image_diagnostic(
    logger: Option<&crate::logging::AppLogger>,
    task_id: &str,
    stage: &str,
    error: &AppError,
) {
    if let Some(logger) = logger {
        // Keep allowlisted, bounded and redacted error fields; never images, credentials or arbitrary response fields.
        let parsed: serde_json::Value = error
            .diagnostic
            .as_deref()
            .and_then(|s| serde_json::from_str(s).ok())
            .unwrap_or_default();
        logger.event("WARN", &format!("image_failure {}", serde_json::json!({"taskId":task_id,"stage":stage,"code":error.code,"httpStatus":error.http_status,"responseStage":parsed.get("stage"),"contentType":parsed.get("contentType"),"upstreamMessage":parsed.get("upstreamMessage"),"providerError":error.provider_error,"responseBodySanitized":parsed.get("responseBodySanitized"),"bodyPolicy":parsed.get("bodyPolicy"),"countMismatch":if error.code=="IMAGE_COUNT_MISMATCH" {error.detail.as_deref()} else {None}})));
    }
}

// Drop on every return path, including provider failure, validation and save errors.
struct ImageTaskGuard {
    lock: Option<mvp::GenerationGuard>,
    logger: Option<crate::logging::AppLogger>,
    task_id: String,
}
impl Drop for ImageTaskGuard {
    fn drop(&mut self) {
        drop(self.lock.take());
        if let Some(logger) = &self.logger {
            logger.event(
                "INFO",
                &format!(
                    "image_task_released {}",
                    serde_json::json!({"taskId":self.task_id,"lockReleased":true})
                ),
            );
        }
    }
}

fn task_lock_key(root: &std::path::Path, input: &ImageInput) -> String {
    let target = match input.options.as_ref().and_then(|o| o.parent_id.as_deref()) {
        Some(id) => format!("target:{id}"),
        None => format!("draft:{}", input.draft_id),
    };
    format!("image:{}:{target}", root.display())
}

fn provider(
    channel: &ProviderChannel,
    secret: String,
) -> Result<Box<dyn ImageGenerationProvider>, AppError> {
    match channel
        .config
        .mvp_image
        .as_ref()
        .map(|c| c.protocol.as_str())
    {
        Some("images") => Ok(Box::new(OpenAICompatibleImageProvider::new(
            channel.clone(),
            secret,
        )?)),
        Some("responses_image_tool") => Ok(Box::new(DaseinResponsesImageProvider::new(
            channel.clone(),
            secret,
        )?)),
        _ => AIProviderRegistry::image(channel, secret),
    }
}
fn db_has_draft(db: &Connection, id: &str) -> Result<bool, AppError> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM mvp_drafts WHERE id=?1)",
        [id],
        |r| r.get(0),
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encoded_result(width: u32, height: u32, format: image::ImageFormat) -> ImageProviderResult {
        let img = image::RgbImage::from_fn(width, height, |x, y| {
            image::Rgb([(x % 256) as u8, (y % 256) as u8, 72])
        });
        let mut bytes = Cursor::new(vec![]);
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut bytes, format)
            .unwrap();
        ImageProviderResult {
            images: vec![crate::image_generation::domain::ImageProviderOutput {
                bytes: bytes.into_inner(),
                delivery: crate::image_generation::domain::ImageDelivery::Base64,
            }],
            response_json_sanitized: "{}".into(),
        }
    }

    #[test]
    fn png_jpeg_webp_originals_keep_exact_bytes_through_save_preview_download() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("original-formats-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let export =
            crate::database::test_data_root().join(format!("original-exports-{}", Uuid::new_v4()));
        fs::create_dir_all(&export).unwrap();
        for (format, mime, ext) in [
            (image::ImageFormat::Png, "image/png", "png"),
            (image::ImageFormat::Jpeg, "image/jpeg", "jpg"),
            (image::ImageFormat::WebP, "image/webp", "webp"),
        ] {
            let result = encoded_result(240, 320, format);
            validate_aspect(&result, "240x320").unwrap();
            let bytes = result.images[0].bytes.clone();
            let before = images(&db).unwrap();
            let after = persist(&db, &paths, "", result, Default::default()).unwrap();
            let asset = after
                .iter()
                .find(|a| !before.iter().any(|b| a.id == b.id))
                .unwrap();
            assert_eq!(
                fs::read(managed_path(&db, &paths, &asset.id).unwrap()).unwrap(),
                bytes
            );
            let preview = super::super::preview(&db, &paths, &asset.id, false).unwrap();
            assert!(preview.starts_with(&format!("data:{mime};base64,")));
            assert_eq!(
                STANDARD.decode(preview.split_once(',').unwrap().1).unwrap(),
                bytes
            );
            let file = export.join(format!("original.{ext}"));
            super::super::download::single(&db, &paths, &asset.id, &file).unwrap();
            assert_eq!(fs::read(file).unwrap(), bytes);
            assert_eq!(image::load_from_memory(&bytes).unwrap().width(), 240);
        }
        assert_eq!(images(&db).unwrap().len(), 3);
    }

    #[test]
    fn rejects_wrong_ratio_and_lower_resolution_without_upscaling_or_retry() {
        let wrong = encoded_result(1024, 1024, image::ImageFormat::Png);
        assert_eq!(
            validate_aspect(&wrong, "1152x1536").unwrap_err().code,
            "IMAGE_ASPECT_MISMATCH"
        );
        let small = encoded_result(240, 320, image::ImageFormat::Png);
        assert_eq!(
            validate_aspect(&small, "1152x1536").unwrap_err().code,
            "IMAGE_RESOLUTION_MISMATCH"
        );
        validate_aspect(&small, "240x320").unwrap();
    }

    #[test]
    fn quality_defaults_and_scope_reject_invalid_or_non_images_options() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("quality-scope-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let mut channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        let raw = serde_json::json!({"draftId":"", "channelId":channel.id, "model":channel.default_model, "prompt":"test product", "confirmed":true, "options":{"count":1,"aspect":"3:4"}});
        let mut input: ImageInput = serde_json::from_value(raw.clone()).unwrap();
        assert_eq!(
            request(&input, &channel).unwrap().quality,
            ImageQuality::Low
        );
        for (valid, expected) in [
            ("low", PromptImageQuality::Low),
            ("medium", PromptImageQuality::Medium),
            ("high", PromptImageQuality::High),
        ] {
            let mut value = raw.clone();
            value["options"]["quality"] = serde_json::json!(valid);
            let parsed = serde_json::from_value::<ImageInput>(value).unwrap();
            assert_eq!(parsed.options.unwrap().quality, Some(expected));
        }
        for invalid in ["auto", "HIGH", "unknown", "ultra"] {
            let mut value = raw.clone();
            value["options"]["quality"] = serde_json::json!(invalid);
            assert!(serde_json::from_value::<ImageInput>(value).is_err());
        }
        input.options.as_mut().unwrap().quality = Some(PromptImageQuality::High);
        assert!(request(&input, &channel).is_err());
        channel.config.mvp_image = Some(UnifiedImageConfig {
            endpoint: "https://example.invalid/images/generations".into(),
            model: channel.default_model.clone(),
            protocol: "images".into(),
            host_model: String::new(),
            preferences: None,
        });
        assert_eq!(
            request(&input, &channel).unwrap().quality,
            ImageQuality::High
        );
        input.options.as_mut().unwrap().quality = None;
        assert_eq!(
            request(&input, &channel).unwrap().quality,
            ImageQuality::High
        );
        let mut no_options: ImageInput = serde_json::from_value(raw.clone()).unwrap();
        no_options.options = None;
        assert_eq!(
            request(&no_options, &channel).unwrap().quality,
            ImageQuality::High
        );
        for (choice, expected) in [
            (PromptImageQuality::Low, "high"),
            (PromptImageQuality::High, "high"),
        ] {
            input.options.as_mut().unwrap().quality = Some(choice);
            let req = request(&input, &channel).unwrap();
            let body = crate::providers::image_request_body(&req);
            assert_eq!(body["quality"], expected);
            assert_eq!(body["n"], 1);
            assert_eq!(body["size"], "1152x1536");
            assert_eq!(1152 * 4, 1536 * 3);
        }
        for action in [
            ImageAction::GenerateWithReference,
            ImageAction::EditExistingImage,
        ] {
            input.options.as_mut().unwrap().action = Some(action);
            assert!(request(&input, &channel).is_err());
        }
        input.options.as_mut().unwrap().action = Some(ImageAction::GenerateFromPrompt);
        input.options.as_mut().unwrap().edit = true;
        assert!(request(&input, &channel).is_err());
        input.options.as_mut().unwrap().edit = false;
        channel.config.mvp_image.as_mut().unwrap().protocol = "responses_image_tool".into();
        assert!(request(&input, &channel).is_err());
        input.options.as_mut().unwrap().quality = None;
        assert_eq!(
            request(&input, &channel).unwrap().quality,
            ImageQuality::Low
        );
    }

    #[test]
    fn high_policy_preserves_old_low_metadata_and_all_aspects_on_resend() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("high-policy-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let mut channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        channel.config.mvp_image = Some(UnifiedImageConfig {
            endpoint: "https://example.invalid/images/generations".into(),
            model: channel.default_model.clone(),
            protocol: "images".into(),
            host_model: String::new(),
            preferences: None,
        });
        let chat = super::super::image_chat::create(&db).unwrap();
        let mut send: super::super::image_chat::SendInput = serde_json::from_value(serde_json::json!({
            "sessionId":chat.id,"intent":"text","text":"生成商品图","requestId":"old-low",
            "generation":{"draftId":"","channelId":channel.id,"model":channel.default_model,
            "prompt":"生成商品图","confirmed":true,"options":{"count":2,"aspect":"1:1","quality":"low"}}
        })).unwrap();
        // Seed an immutable pre-policy message; prepare itself does not rewrite old data.
        let (turn, _) = super::super::image_chat::prepare(&db, &paths, &send).unwrap();
        super::super::image_chat::finish(&db, &turn, "cancelled", &[], None).unwrap();
        let old = super::super::image_chat::detail(&db, &chat.id).unwrap();
        let original = serde_json::to_value(&old.messages).unwrap();
        send.replaces_message_id = Some(old.messages[0].id.clone());
        for (aspect, size) in [
            ("1:1", "1024x1024"),
            ("3:4", "1152x1536"),
            ("4:3", "1536x1152"),
            ("9:16", "864x1536"),
            ("16:9", "1536x864"),
        ] {
            send.request_id = format!("new-{aspect}");
            let input = send.generation.as_mut().unwrap();
            input.options.as_mut().unwrap().aspect = aspect.into();
            input.options.as_mut().unwrap().quality = Some(PromptImageQuality::Low);
            apply_prompt_quality_policy(input, &channel);
            let body = crate::providers::image_request_body(&request(input, &channel).unwrap());
            assert_eq!(body["quality"], "high");
            assert_eq!(body["size"], size);
            assert_eq!(body["n"], 2);
            let (turn, prompt) = super::super::image_chat::prepare(&db, &paths, &send).unwrap();
            assert!(prompt.contains("质量high"));
            super::super::image_chat::finish(&db, &turn, "cancelled", &[], None).unwrap();
        }
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        let restored = super::super::image_chat::detail(&db, &chat.id).unwrap();
        assert_eq!(
            serde_json::to_value(&restored.messages[..2]).unwrap(),
            original
        );
        for message in &restored.messages[2..] {
            assert_eq!(message.request_metadata["requestedQuality"], "high");
        }
        assert_eq!(restored.messages.len(), 12);
    }

    #[test]
    fn new_and_existing_chat_use_same_generation_parameters_and_persist_aspect() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("chat-aspect-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        let old = super::super::image_chat::create(&db).unwrap();
        let new = super::super::image_chat::create(&db).unwrap();
        let mut previous = None;
        for (session, aspect) in [(&old.id, "1:1"), (&old.id, "3:4"), (&new.id, "3:4")] {
            let input:super::super::image_chat::SendInput=serde_json::from_value(serde_json::json!({"sessionId":session,"intent":"text","text":"生成两张独立产品图，横竖比3:4","generation":{"draftId":"","channelId":channel.id,"model":channel.default_model,"confirmed":true,"prompt":"产品图","options":{"count":2,"aspect":aspect}}})).unwrap();
            let (turn, prompt) = super::super::image_chat::prepare(&db, &paths, &input).unwrap();
            let mut generation = input.generation.unwrap();
            generation.prompt = prompt;
            let req = request(&generation, &channel).unwrap();
            if aspect == "3:4" {
                assert_eq!(req.size, "1152x1536");
                assert_eq!(req.count, 2);
                assert!(req
                    .prompt
                    .ends_with("2张独立图片，宽高比3:4，尺寸1152x1536。"));
                let parameters = (
                    req.model.clone(),
                    req.size.clone(),
                    req.quality,
                    req.count,
                    req.send_output_format,
                );
                if let Some(p) = previous {
                    assert_eq!(p, parameters);
                }
                previous = Some(parameters);
            }
            super::super::image_chat::finish(&db, &turn, "cancelled", &[], None).unwrap();
        }
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        for id in [&old.id, &new.id] {
            let chat = super::super::image_chat::detail(&db, id).unwrap();
            assert_eq!(
                chat.messages.last().unwrap().request_metadata["requestedAspect"],
                "3:4"
            );
        }
    }

    fn images_http_quality_history_original_preview_export_and_restart(
        count: u8,
        quality: Option<PromptImageQuality>,
    ) {
        use std::io::{Read, Write};
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("count-quality-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let chat = super::super::image_chat::create(&db).unwrap();
        let mut channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        channel.base_url = format!("http://{}", listener.local_addr().unwrap());
        channel.image_generation_path = Some("/images/generations".into());
        channel.default_model = "gpt-image-2".into();
        channel.config.mvp_image = Some(UnifiedImageConfig {
            endpoint: format!("{}/images/generations", channel.base_url),
            model: "gpt-image-2".into(),
            protocol: "images".into(),
            host_model: String::new(),
            preferences: None,
        });
        let prompt = if count == 1 {
            "生成一张写实商业时尚人物写真，画面中只有一位明确成年、约28岁的女性模特，腰部以上构图，竖版3:4构图。"
        } else {
            "帮我生成电商产品图，比例3:4"
        };
        let mut send:super::super::image_chat::SendInput=serde_json::from_value(serde_json::json!({"sessionId":chat.id,"intent":"text","text":prompt,"generation":{"draftId":"","channelId":channel.id,"model":"gpt-image-2","prompt":prompt,"confirmed":true,"options":{"count":count,"aspect":"3:4","quality":quality}}})).unwrap();
        apply_prompt_quality_policy(send.generation.as_mut().unwrap(), &channel);
        let (turn, final_prompt) = super::super::image_chat::prepare(&db, &paths, &send).unwrap();
        let mut input = send.generation.unwrap();
        input.prompt = final_prompt.clone();
        let req = request(&input, &channel).unwrap();
        assert_eq!(req.count, count);
        let expected_quality = "high";
        let mut outputs = vec![];
        for color in [[255, 0, 0], [0, 0, 255]].into_iter().take(count as usize) {
            let img = image::RgbImage::from_pixel(1152, 1536, image::Rgb(color));
            let mut bytes = Cursor::new(vec![]);
            img.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
            outputs.push(bytes.into_inner());
        }
        let body=serde_json::json!({"data":outputs.iter().map(|b|serde_json::json!({"b64_json":STANDARD.encode(b)})).collect::<Vec<_>>()}).to_string();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(10)))
                .unwrap();
            let mut bytes = vec![];
            let mut buf = [0; 4096];
            let payload = loop {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
                if let Some(end) = bytes.windows(4).position(|b| b == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&bytes[..end]);
                    let len: usize = headers
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse().unwrap())
                        })
                        .unwrap();
                    if bytes.len() >= end + 4 + len {
                        break serde_json::from_slice::<serde_json::Value>(
                            &bytes[end + 4..end + 4 + len],
                        )
                        .unwrap();
                    }
                }
            };
            assert_eq!(payload["n"], count);
            assert_eq!(payload["prompt"], final_prompt);
            assert_eq!(payload["size"], "1152x1536");
            assert_eq!(payload["quality"], expected_quality);
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
        });
        let provider = OpenAICompatibleImageProvider::new(channel, "mock-only".into()).unwrap();
        let result = tauri::async_runtime::block_on(generate_once(&provider, &req)).unwrap();
        server.join().unwrap();
        validate_count(&result, count).unwrap();
        validate_aspect(&result, &req.size).unwrap();
        persist_for_turn(
            &db,
            &paths,
            "",
            result,
            super::super::workflow::ImageMetadata::default(),
            Some(&turn),
        )
        .unwrap();
        let history = super::super::image_chat::detail(&db, &chat.id).unwrap();
        let ids = &history.messages[1].image_ids;
        assert_eq!(ids.len(), count as usize);
        if count == 2 {
            assert_ne!(ids[0], ids[1]);
        }
        assert_eq!(
            history.messages[1].request_metadata["requestedCount"],
            count
        );
        let export = crate::database::test_data_root().join(format!("exports-{}", Uuid::new_v4()));
        fs::create_dir_all(&export).unwrap();
        for (n, id) in ids.iter().enumerate() {
            let saved = fs::read(managed_path(&db, &paths, id).unwrap()).unwrap();
            assert_eq!(saved, outputs[n]);
            let original_preview = super::super::preview(&db, &paths, id, false).unwrap();
            assert_eq!(
                STANDARD
                    .decode(original_preview.split(',').nth(1).unwrap())
                    .unwrap(),
                outputs[n]
            );
            let thumbnail = super::super::preview(&db, &paths, id, true).unwrap();
            let thumbnail = STANDARD
                .decode(thumbnail.split(',').nth(1).unwrap())
                .unwrap();
            assert_eq!(image::load_from_memory(&thumbnail).unwrap().height(), 320);
            let destination = export.join(format!("{n}.png"));
            super::super::download::single(&db, &paths, id, &destination).unwrap();
            assert_eq!(fs::read(destination).unwrap(), outputs[n]);
            let diagnostic:String=db.query_row("SELECT json_extract(metadata_json,'$.imageDiagnostic') FROM assets WHERE id=?1",[id],|r|r.get(0)).unwrap();
            let v: serde_json::Value = serde_json::from_str(&diagnostic).unwrap();
            assert_eq!(v["width"], 1152);
            assert_eq!(v["returnedSha256"], v["savedSha256"]);
        }
        let short = ImageProviderResult {
            images: vec![crate::image_generation::domain::ImageProviderOutput {
                bytes: outputs[0].clone(),
                delivery: crate::image_generation::domain::ImageDelivery::Base64,
            }],
            response_json_sanitized: "{}".into(),
        };
        assert_eq!(
            validate_count(&short, 2).unwrap_err().detail.as_deref(),
            Some("requested=2, received=1")
        );
        assert_eq!(images(&db).unwrap().len(), count as usize);
        assert_eq!(
            history.messages[0].request_metadata["requestedQuality"],
            serde_json::json!("high")
        );
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        let restored = super::super::image_chat::detail(&db, &chat.id).unwrap();
        assert_eq!(
            restored.messages[0].request_metadata["requestedQuality"],
            serde_json::json!("high")
        );
        assert_eq!(
            super::super::image_chat::detail(&db, &chat.id)
                .unwrap()
                .messages[1]
                .image_ids
                .len(),
            count as usize
        );
    }

    #[test]
    fn two_images_http_count_history_original_preview_export_and_restart() {
        images_http_quality_history_original_preview_export_and_restart(2, None);
    }

    #[test]
    fn high_quality_single_image_command_http_original_preview_export_and_restart() {
        images_http_quality_history_original_preview_export_and_restart(
            1,
            Some(PromptImageQuality::High),
        );
    }

    #[test]
    fn legacy_low_request_uses_high_http_original_preview_export_and_restart() {
        images_http_quality_history_original_preview_export_and_restart(
            1,
            Some(PromptImageQuality::Low),
        );
    }

    #[test]
    fn workbench_references_are_real_bytes_optional_storage_and_capability_guarded() {
        let root = crate::database::test_data_root().join(format!("workbench-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let source = root.join("reference.png");
        image::DynamicImage::new_rgb8(3, 4).save(&source).unwrap();
        let original = fs::read(&source).unwrap();
        assert!(reference_file_preview(source.to_string_lossy().into())
            .unwrap()
            .starts_with("data:image/png;base64,"));
        let mut channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        channel.config.mvp_image = Some(UnifiedImageConfig {
            endpoint: "https://example.invalid/responses".into(),
            model: "image".into(),
            protocol: "responses_image_tool".into(),
            host_model: "host".into(),
            preferences: None,
        });
        let mut input: ImageInput = serde_json::from_value(serde_json::json!({"draftId":"","channelId":channel.id,"model":channel.default_model,"prompt":"test product photo","confirmed":true,"options":{"action":"generate_with_reference","count":1,"aspect":"1:1","referencePaths":[source]}})).unwrap();
        let references = load_references(&db, &paths, &input, &channel).unwrap();
        assert_eq!(references[0].bytes, original);
        assert!(images(&db).unwrap().is_empty());
        input.options.as_mut().unwrap().action = Some(ImageAction::GenerateFromPrompt);
        assert!(load_references(&db, &paths, &input, &channel).is_err());
        input.options.as_mut().unwrap().action = Some(ImageAction::GenerateWithReference);
        channel.config.mvp_image.as_mut().unwrap().protocol = "images".into();
        assert_eq!(
            load_references(&db, &paths, &input, &channel)
                .unwrap_err()
                .code,
            "IMAGE_REFERENCE_UNSUPPORTED"
        );
        channel.config.mvp_image.as_mut().unwrap().protocol = "responses_image_tool".into();
        input.options.as_mut().unwrap().reference_paths = vec![source.to_string_lossy().into(); 7];
        assert_eq!(
            load_references(&db, &paths, &input, &channel)
                .unwrap_err()
                .code,
            "IMAGE_REFERENCE_LIMIT"
        );
        let saved = persist(
            &db,
            &paths,
            "",
            ImageProviderResult {
                images: vec![crate::image_generation::domain::ImageProviderOutput {
                    bytes: original.clone(),
                    delivery: crate::image_generation::domain::ImageDelivery::Base64,
                }],
                response_json_sanitized: "{}".into(),
            },
            super::super::workflow::ImageMetadata {
                source: "ai".into(),
                prompt: "test product photo".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved.len(), 1);
        assert!(saved[0].draft_ids.is_empty());
        let draft = to_draft(&db, &save(&db, super::super::tests::template()).unwrap().id).unwrap();
        link(&db, &saved[0].id, &draft.id, true).unwrap();
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        let reopened = images(&db).unwrap();
        assert_eq!(reopened[0].draft_ids, vec![draft.id]);
        assert_eq!(fs::read(source).unwrap(), original);
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
    }
    use std::sync::atomic::{AtomicUsize, Ordering};
    #[test]
    fn prompt_regeneration_uses_same_http_contract_and_preserves_original_after_restart() {
        use std::io::{Read, Write};
        let root =
            crate::database::test_data_root().join(format!("prompt-parity-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let draft = to_draft(&db, &save(&db, super::super::tests::template()).unwrap().id).unwrap();
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let body = serde_json::json!({"data":[{"b64_json":STANDARD.encode(png.into_inner())}]})
            .to_string();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let mut requests = vec![];
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                    .unwrap();
                let mut bytes = vec![];
                let payload = loop {
                    let mut chunk = [0; 4096];
                    let n = stream.read(&mut chunk).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&bytes);
                    if let Some((headers, data)) = text.split_once("\r\n\r\n") {
                        let length: usize = headers
                            .lines()
                            .find_map(|line| {
                                line.to_lowercase()
                                    .strip_prefix("content-length:")
                                    .map(|v| v.trim().parse().unwrap())
                            })
                            .unwrap();
                        if data.len() >= length {
                            break serde_json::from_str::<serde_json::Value>(&data[..length])
                                .unwrap();
                        }
                    }
                };
                requests.push(payload);
                write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            }
            requests
        });
        let mut channel = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        channel.base_url = format!("http://{address}");
        channel.image_generation_path = Some("/images/generations".into());
        channel.default_model = "gpt-image-2".into();
        channel.config.send_output_format = false;
        let mut input: ImageInput = serde_json::from_value(serde_json::json!({"draftId":draft.id,"channelId":channel.id,"model":"gpt-image-2","prompt":"first neutral product photo","confirmed":true,"options":{"action":"generate_from_prompt","count":1,"aspect":"9:16"}})).unwrap();
        let provider =
            OpenAICompatibleImageProvider::new(channel.clone(), "mock-only".into()).unwrap();
        let first_request = request(&input, &channel).unwrap();
        let first_result =
            tauri::async_runtime::block_on(generate_once(&provider, &first_request)).unwrap();
        let first = persist(
            &db,
            &paths,
            &draft.id,
            first_result,
            super::super::workflow::ImageMetadata {
                source: "ai".into(),
                prompt: input.prompt.clone(),
                aspect: Some("9:16".into()),
                ..Default::default()
            },
        )
        .unwrap()
        .remove(0);
        input.prompt = "把这张照片的红色衣服改为白色蕾丝吊带裙".into();
        input.options.as_mut().unwrap().parent_id = Some(first.id.clone());
        input.options.as_mut().unwrap().action = Some(ImageAction::RegenerateFromPrompt);
        assert!(load_references(&db, &paths, &input, &channel)
            .unwrap()
            .is_empty());
        let second_request = request(&input, &channel).unwrap();
        let second_result =
            tauri::async_runtime::block_on(generate_once(&provider, &second_request)).unwrap();
        persist(
            &db,
            &paths,
            &draft.id,
            second_result,
            super::super::workflow::ImageMetadata {
                source: "ai".into(),
                prompt: input.prompt.clone(),
                parent_id: Some(first.id.clone()),
                aspect: Some("9:16".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let mut bodies = server.join().unwrap();
        assert_ne!(bodies[0]["prompt"], bodies[1]["prompt"]);
        assert_eq!(bodies[1]["prompt"], input.prompt);
        assert_eq!(bodies[1]["size"], "864x1536");
        assert_eq!(bodies[1]["n"], 1);
        for body in &mut bodies {
            assert_eq!(
                body.as_object()
                    .unwrap()
                    .keys()
                    .cloned()
                    .collect::<Vec<_>>(),
                vec!["model", "n", "prompt", "quality", "size"]
            );
            body.as_object_mut().unwrap().remove("prompt");
        }
        assert_eq!(bodies[0], bodies[1]);
        for mode in [
            ImageAction::GenerateWithReference,
            ImageAction::EditExistingImage,
        ] {
            input.options.as_mut().unwrap().action = Some(mode);
            assert_eq!(
                load_references(&db, &paths, &input, &channel)
                    .unwrap_err()
                    .code,
                "IMAGE_REFERENCE_UNSUPPORTED"
            );
        }
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        let history = images(&db).unwrap();
        assert_eq!(history.len(), 2);
        assert!(history.iter().all(|i| i.draft_ids == vec![draft.id.clone()]
            && i.metadata.aspect.as_deref() == Some("9:16")
            && !i.missing));
        assert!(history
            .iter()
            .any(|i| i.id == first.id && i.metadata.parent_id.is_none()));
        assert!(history
            .iter()
            .any(|i| i.id != first.id && i.metadata.parent_id.as_deref() == Some(&first.id)));
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn target_locks_are_independent_across_images_and_drafts_and_release_on_error() {
        let root = std::path::Path::new("D:/isolated-lock-test");
        let mut input = ImageInput {
            draft_id: "A".into(),
            channel_id: "same-channel".into(),
            model: "model".into(),
            prompt: "prompt".into(),
            confirmed: true,
            config_token: String::new(),
            options: None,
        };
        let a = mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).unwrap();
        assert!(mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).is_err());
        input.draft_id = "B".into();
        let b = mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).unwrap();
        input.options = Some(ImageOptions {
            action: None,
            count: 1,
            aspect: "1:1".into(),
            quality: None,
            parent_id: Some("image-A".into()),
            reference_ids: vec![],
            reference_paths: vec![],
            allow_without_references: true,
            edit: false,
        });
        let image_a = mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).unwrap();
        input.draft_id = "A".into();
        input.channel_id = "other-channel".into();
        assert!(mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).is_err());
        input.options.as_mut().unwrap().parent_id = Some("image-B".into());
        let image_b = mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).unwrap();
        drop(image_a);
        input.options.as_mut().unwrap().parent_id = Some("image-A".into());
        let retry = mvp::GenerationGuard::acquire(&task_lock_key(root, &input)).unwrap();
        drop((a, b, image_b, retry));
    }
    #[test]
    fn corrupted_and_truncated_images_roll_back_files_and_database_and_local_write_failure_is_distinct(
    ) {
        let root = crate::database::test_data_root().join(format!("v161-save-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let mut png = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let valid = png.into_inner();
        let result = |bytes: Vec<Vec<u8>>| ImageProviderResult {
            images: bytes
                .into_iter()
                .map(
                    |bytes| crate::image_generation::domain::ImageProviderOutput {
                        bytes,
                        delivery: crate::image_generation::domain::ImageDelivery::Base64,
                    },
                )
                .collect(),
            response_json_sanitized: String::new(),
        };
        for bad in [b"invalid image".to_vec(), valid[..24].to_vec()] {
            assert_eq!(
                persist(
                    &db,
                    &paths,
                    "",
                    result(vec![valid.clone(), bad]),
                    Default::default()
                )
                .unwrap_err()
                .code,
                "IMAGE_CORRUPT"
            );
            assert!(images(&db).unwrap().is_empty());
            assert_eq!(fs::read_dir(paths.assets()).unwrap().count(), 0);
        }
        let invalid_paths = AppPaths::new(root.join("missing-parent"));
        assert_eq!(
            persist(
                &db,
                &invalid_paths,
                "",
                result(vec![valid]),
                Default::default()
            )
            .unwrap_err()
            .code,
            "IO_ERROR"
        );
        assert!(images(&db).unwrap().is_empty());
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn unified_image_requires_explicit_model_and_confirmation_without_switching_channel() {
        let mut db = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let channel = ChannelRepository::new(&db)
            .create_from_template("openai_official_image")
            .unwrap();
        let mut unified = channel.clone();
        unified.role = ChannelRole::Text;
        unified.config.image_tool_model = None;
        assert!(image_channel(unified.clone()).is_err());
        unified.config.image_tool_model = Some(channel.default_model.clone());
        let resolved = image_channel(unified).unwrap();
        assert_eq!(resolved.id, channel.id);
        let mut input = ImageInput {
            options: None,
            config_token: String::new(),
            draft_id: "draft".into(),
            channel_id: resolved.id.clone(),
            model: resolved.default_model.clone(),
            prompt: "配图的真实主题".into(),
            confirmed: false,
        };
        assert_eq!(
            request(&input, &resolved).unwrap_err().code,
            "IMAGE_CONFIRMATION_REQUIRED"
        );
        input.confirmed = true;
        let r = request(&input, &resolved).unwrap();
        assert_eq!(r.count, 1);
        assert_eq!(r.route_policy, ImageRoutePolicy::DirectOnly);
        assert!(r.references.is_empty());
        input.channel_id = "other-channel".into();
        assert_eq!(
            request(&input, &resolved).unwrap_err().code,
            "IMAGE_CHANNEL_CHANGED"
        );
        let mut disabled = resolved;
        disabled.capabilities.supports_image_generation = false;
        assert!(image_channel(disabled).is_err());
    }
    struct Failed(AtomicUsize);
    #[async_trait::async_trait]
    impl ImageGenerationProvider for Failed {
        async fn generate(
            &self,
            r: &ImageProviderRequest,
        ) -> Result<ImageProviderResult, AppError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            assert_eq!(r.count, 1);
            assert_eq!(r.route_policy, ImageRoutePolicy::DirectOnly);
            assert!(r.references.is_empty());
            Err(AppError::new(
                "UPSTREAM_ACCESS_FORBIDDEN",
                "image.upstream",
                None,
            ))
        }
    }
    #[test]
    fn image_failure_is_single_attempt_and_never_changes_draft() {
        let root =
            crate::database::test_data_root().join(format!("v13-image-request-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let t = save(&db, super::super::tests::template()).unwrap();
        let draft = to_draft(&db, &t.id).unwrap();
        let r = ImageProviderRequest {
            model: "explicit-image-model".into(),
            prompt: "a neutral blue background".into(),
            size: "1024x1024".into(),
            quality: ImageQuality::Low,
            output_format: ImageOutputFormat::Png,
            count: 1,
            send_output_format: false,
            route_policy: ImageRoutePolicy::DirectOnly,
            references: vec![],
        };
        let failed = Failed(AtomicUsize::new(0));
        assert_eq!(
            tauri::async_runtime::block_on(generate_once(&failed, &r))
                .unwrap_err()
                .code,
            "UPSTREAM_ACCESS_FORBIDDEN"
        );
        assert_eq!(failed.0.load(Ordering::SeqCst), 1);
        assert_eq!(mvp::list(&db).unwrap()[0].body, draft.body);
        let mut bytes = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(2, 2)
            .write_to(&mut bytes, image::ImageFormat::Png)
            .unwrap();
        let result = ImageProviderResult {
            images: vec![crate::image_generation::domain::ImageProviderOutput {
                bytes: bytes.into_inner(),
                delivery: crate::image_generation::domain::ImageDelivery::Base64,
            }],
            response_json_sanitized: String::new(),
        };
        let saved = persist(
            &db,
            &paths,
            &draft.id,
            result,
            super::super::workflow::ImageMetadata {
                source: "ai".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(saved[0].draft_ids, vec![draft.id]);
        drop(db);
        fs::remove_dir_all(root).unwrap();
    }
}

async fn execute_managed_image(
    input: ImageInput,
    state: &AppState,
    turn: Option<&str>,
) -> Result<Vec<LibraryImage>, AppError> {
    use crate::image_generation::domain::{ImageDelivery, ImageProviderOutput};
    use base64::Engine;
    let editing = action(&input) == ImageAction::EditExistingImage
        || input.options.as_ref().is_some_and(|o| o.edit);
    let reference = if editing {
        let options = input
            .options
            .as_ref()
            .ok_or_else(|| AppError::invalid_input("编辑需要参考图片"))?;
        let mut ids = options.reference_ids.clone();
        if ids.is_empty() && options.reference_paths.is_empty() {
            if let Some(id) = &options.parent_id {
                ids.push(id.clone());
            }
        }
        if ids.len() + options.reference_paths.len() != 1 {
            return Err(AppError::invalid_input("编辑需要且仅接受一张参考图片"));
        }
        let guard = state.runtime.lock();
        let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let path = if let Some(id) = ids.first() {
            managed_path(&c.connection, &c.paths, id)?
        } else {
            let path = std::path::PathBuf::from(&options.reference_paths[0]);
            validate_image(&path)?;
            path
        };
        if fs::metadata(&path)?.len() > crate::providers::vision::MAX_BYTES as u64 {
            return Err(AppError::invalid_input("参考图过大"));
        }
        Some(crate::providers::vision::image(fs::read(path)?)?)
    } else {
        if input
            .options
            .as_ref()
            .is_some_and(|o| !o.reference_ids.is_empty() || !o.reference_paths.is_empty())
        {
            return Err(AppError::invalid_input(
                "参考图生图尚未配置，请选择编辑图片模式",
            ));
        }
        None
    };
    let count = input.options.as_ref().map(|o| o.count).unwrap_or(1);
    if !(1..=4).contains(&count) {
        return Err(AppError::invalid_input("图片数量须为1至4"));
    }
    let aspect = input
        .options
        .as_ref()
        .map(|o| o.aspect.as_str())
        .unwrap_or("1:1");
    let size = dimensions(aspect)?;
    let root = {
        let guard = state.runtime.lock();
        guard
            .as_ref()
            .ok_or_else(AppError::runtime_required)?
            .paths
            .root()
            .to_path_buf()
    };
    let key = turn
        .map(str::to_owned)
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    if editing && count != 1 {
        return Err(AppError::invalid_input("图片编辑每次仅处理一张"));
    }
    let mut payload = serde_json::json!({"origin":"workbench","prompt":input.prompt,"model":"gpt-image-2","quality":managed_quality(input.options.as_ref()),"n":count,"size":size,"aspect":aspect});
    if let Some(image) = &reference {
        payload["referenceBase64"] =
            serde_json::json!(super::vision_chat::managed_reference(image)?);
    }
    let result = crate::billing::client::managed_execute(
        if editing {
            "image_edit"
        } else {
            "image_generation"
        },
        &key,
        payload,
    )
    .await?;
    let mut images = Vec::new();
    for image in result["images"]
        .as_array()
        .ok_or_else(|| AppError::invalid_input("服务端未返回图片"))?
    {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(
                image["base64"]
                    .as_str()
                    .ok_or_else(|| AppError::invalid_input("原图缺失"))?,
            )
            .map_err(|_| AppError::invalid_input("原图解码失败"))?;
        if crate::providers::vision::sha256(&bytes) != image["sha256"].as_str().unwrap_or("") {
            return Err(AppError::invalid_input("原图校验不一致"));
        }
        if let Some(original) = &reference {
            super::edit_chat::validate_change(&original.bytes, &bytes)?;
        }
        images.push(ImageProviderOutput {
            bytes,
            delivery: ImageDelivery::Base64,
        });
    }
    let image_result=ImageProviderResult{images,response_json_sanitized:serde_json::json!({"billing":result["billing"],"simulated":result["simulated"],"requestDiagnostic":result["requestedParameters"]}).to_string()};
    validate_count(&image_result, count)?;
    validate_aspect(&image_result, size)?;
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if c.paths.root() != root {
        return Err(AppError::runtime_required());
    }
    persist_for_turn(
        &c.connection,
        &c.paths,
        &input.draft_id,
        image_result,
        super::workflow::ImageMetadata {
            source: if result["simulated"] == true {
                "mock"
            } else {
                "ai"
            }
            .into(),
            purpose: "reference".into(),
            prompt: if result["simulated"] == true {
                format!("【模拟输出，非真实 AI】{}", input.prompt)
            } else {
                input.prompt.clone()
            },
            parent_id: input.options.as_ref().and_then(|o| o.parent_id.clone()),
            aspect: Some(aspect.into()),
            reference_only: false,
        },
        turn,
    )
}
