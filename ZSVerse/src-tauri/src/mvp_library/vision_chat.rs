//! Vision Q&A is independent of image generation, using the explicitly verified route.
use super::image_chat::{Conversation, SendInput};
use super::*;
use crate::providers::{
    channel::{ChannelRepository, ProviderChannel},
    vision,
};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Approval {
    pub confirmed: bool,
    pub config_token: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capability {
    pub available: bool,
    pub model: &'static str,
    pub endpoint: &'static str,
    pub config_token: String,
}
fn channel_supported(channel: &ProviderChannel) -> bool {
    // Never send another provider's secret to the verified Dasein endpoint.
    let host = reqwest::Url::parse(&channel.base_url)
        .ok()
        .and_then(|u| u.host_str().map(String::from));
    channel.is_enabled
        && matches!(
            host.as_deref(),
            Some("www.daseinai.xyz" | "api.daseinai.xyz" | "daseinai.xyz")
        )
        && channel.config.mvp_image.as_ref().is_some_and(|c| {
            c.endpoint == "https://api.daseinai.xyz/images/generations"
                && c.model == "gpt-image-2"
                && c.protocol == "images"
        })
        && matches!(
            channel.auth_type,
            crate::providers::channel::AuthType::Bearer
        )
}
fn token(channel: &ProviderChannel) -> String {
    vision::sha256(
        format!(
            "{}:{}:{}:{}:{}",
            channel.id,
            channel.updated_at,
            channel.base_url,
            vision::ENDPOINT,
            vision::MODEL
        )
        .as_bytes(),
    )
}
#[tauri::command]
pub fn image_chat_vision_capability(state: State<'_, AppState>) -> Result<Capability, AppError> {
    if crate::billing::client::managed_connected() {
        return Ok(Capability {
            available: true,
            model: "账户服务（测试）",
            endpoint: "server-managed",
            config_token: "managed".into(),
        });
    }
    if !crate::app_mode::current().personal() {
        return Ok(Capability {
            available: false,
            model: "账户 AI 服务",
            endpoint: "",
            config_token: String::new(),
        });
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let channel = ChannelRepository::new(&c.connection).resolve_default_ai_channel()?;
    Ok(Capability {
        available: channel_supported(&channel)
            && state
                .credentials
                .status_for_channel(&channel.id)?
                .configured,
        model: vision::MODEL,
        endpoint: vision::ENDPOINT,
        config_token: token(&channel),
    })
}
pub fn authorize(db: &Connection, input: &SendInput) -> Result<String, AppError> {
    let channel = ChannelRepository::new(db).resolve_default_ai_channel()?;
    if !channel_supported(&channel) {
        return Err(vision::failure("VISION_UNAVAILABLE"));
    }
    if input
        .vision
        .as_ref()
        .is_none_or(|v| !v.confirmed || v.config_token != token(&channel))
    {
        return Err(vision::failure("VISION_CONFIRMATION_REQUIRED"));
    }
    Ok(channel.id)
}
pub fn resolve(
    db: &Connection,
    paths: &AppPaths,
    input: &mut SendInput,
) -> Result<vision::VisionInput, AppError> {
    let chat = image_chat::detail(db, &input.session_id)?;
    if input.text.trim().is_empty() {
        return Err(vision::failure("VISION_QUESTION_REQUIRED"));
    }
    let id = if let Some(selected) = &input.selected_image_id {
        if !chat.messages.iter().any(|m| m.image_ids.contains(selected)) {
            return Err(vision::failure("VISION_IMAGE_FOREIGN"));
        }
        if !input.image_ids.is_empty() && input.image_ids != vec![selected.clone()] {
            return Err(vision::failure("VISION_IMAGE_LIMIT"));
        }
        selected.clone()
    } else if !input.image_ids.is_empty() {
        if input.image_ids.len() != 1 {
            return Err(vision::failure("VISION_IMAGE_LIMIT"));
        }
        input.image_ids[0].clone()
    } else {
        chat.messages
            .iter()
            .rev()
            .find(|m| {
                !m.image_ids.is_empty()
                    && matches!(m.status.as_str(), "success" | "saved" | "local")
            })
            .and_then(|m| m.image_ids.last())
            .cloned()
            .ok_or_else(|| vision::failure("VISION_IMAGE_REQUIRED"))?
    };
    if !chat.messages.iter().any(|m| m.image_ids.contains(&id)) {
        // A newly imported attachment can join this chat, but an arbitrary ID from another chat cannot.
        let other:bool=db.query_row("SELECT EXISTS(SELECT 1 FROM chat_messages m,json_each(m.content,'$.imageIds') a WHERE m.session_id LIKE 'image-chat:%' AND m.session_id<>?1 AND json_valid(m.content) AND a.value=?2)",params![chat.id,id],|r|r.get(0))?;
        if other && input.attachment_paths.is_empty() && input.pasted_image.is_none() {
            return Err(vision::failure("VISION_IMAGE_FOREIGN"));
        }
    }
    let image = read_asset(db, paths, &id)?;
    for msg in &chat.messages {
        if msg.image_ids.contains(&id)
            && msg
                .vision_sha256
                .as_ref()
                .is_some_and(|h| h != &image.sha256)
        {
            return Err(vision::failure("VISION_IMAGE_CHANGED"));
        }
    }
    input.image_ids = vec![id];
    Ok(image)
}
fn read_asset(db: &Connection, paths: &AppPaths, id: &str) -> Result<vision::VisionInput, AppError> {
    let path = managed_path(db, paths, id).map_err(|_| vision::failure("VISION_IMAGE_INVALID"))?;
    let file = fs::File::open(&path).map_err(|_| vision::failure("VISION_IMAGE_INVALID"))?;
    if file.metadata()?.len() > vision::MAX_BYTES as u64 {
        return Err(vision::failure("VISION_IMAGE_LIMIT"));
    }
    use std::io::Read;
    let mut bytes = vec![];
    file.take((vision::MAX_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    let image = vision::image(bytes)?;
    // Historical assets may not have a hash yet; establish one only in the new message metadata.
    let expected: Option<String> = db.query_row(
        "SELECT json_extract(metadata_json,'$.visionSha256') FROM assets WHERE id=?1",
        [id],
        |r| r.get(0),
    )?;
    if expected.as_ref().is_some_and(|h| h != &image.sha256) {
        return Err(vision::failure("VISION_IMAGE_CHANGED"));
    }
    Ok(image)
}

pub(crate) struct PreparedCopyAttachment {
    pub asset_id: String,
    pub bytes: Vec<u8>,
    pub mime: String,
    pub sha256: String,
}

pub(crate) struct PreparedCopyPayload {
    pub payload: serde_json::Value,
    pub images: Vec<PreparedCopyAttachment>,
}

/// Phase 1 (under runtime lock): validate input and read local bytes with ZERO network I/O.
pub(crate) fn prepare_copy_payload(
    db: &Connection,
    paths: &AppPaths,
    input: &mvp::GenerateInput,
    images: &[super::workflow::ImageReference],
) -> Result<PreparedCopyPayload, AppError> {
    mvp::validate(input)?;
    let prompt = match &input.reference_context {
        Some(value) => serde_json::json!({
            "topic": input.topic.trim(),
            "referenceText": mvp::references::resolve(db, value)?,
        }).to_string(),
        None => input.topic.trim().to_owned(),
    };
    let payload = serde_json::json!({
        "origin": "workbench", "prompt": prompt, "count": input.count,
        "platform": input.platform, "style": input.style,
    });
    let mut prepared_images = Vec::new();
    if !images.is_empty() {
        if !input.confirmed {
            return Err(AppError::invalid_input("请先确认发送参考图片"));
        }
        if images.len() > 15 {
            return Err(AppError::invalid_input("最多使用 15 个参考文件"));
        }
        const MAX_TOTAL_BYTES: usize = 32 * 1024 * 1024;
        let mut total_bytes: usize = 0;
        for reference in images {
            let image = read_asset(db, paths, &reference.id)?;
            total_bytes = total_bytes.saturating_add(image.bytes.len());
            if total_bytes > MAX_TOTAL_BYTES {
                return Err(AppError::invalid_input("附件总大小不能超过 32 MiB"));
            }
            prepared_images.push(PreparedCopyAttachment {
                asset_id: reference.id.clone(),
                bytes: image.bytes,
                mime: image.mime,
                sha256: image.sha256,
            });
        }
    }
    Ok(PreparedCopyPayload {
        payload,
        images: prepared_images,
    })
}

/// Phase 2 (OUTSIDE runtime lock): upload attachments in order and attach `attachmentIds` without mixing `referenceBase64`.
pub(crate) fn finalize_copy_payload(
    mut prepared: PreparedCopyPayload,
) -> Result<serde_json::Value, AppError> {
    if prepared.images.is_empty() {
        return Ok(prepared.payload);
    }
    if crate::billing::client::is_cloud_session() {
        let mut attachment_ids = Vec::with_capacity(prepared.images.len());
        for item in &prepared.images {
            let id = crate::billing::client::upload_attachment_for_asset(
                &item.asset_id,
                &item.bytes,
                &item.mime,
            )?;
            attachment_ids.push(id);
        }
        prepared.payload["attachmentIds"] = serde_json::json!(attachment_ids);
        return Ok(prepared.payload);
    }
    if prepared.images.len() == 1 {
        let item = &prepared.images[0];
        let image = vision::VisionInput {
            bytes: item.bytes.clone(),
            mime: item.mime.clone(),
            sha256: item.sha256.clone(),
        };
        prepared.payload["referenceBase64"] = managed_reference(&image)?.into();
        return Ok(prepared.payload);
    }
    Err(AppError::invalid_input("请先连接云端账户以发送多张参考图"))
}

pub(crate) fn copy_payload(
    db: &Connection,
    paths: &AppPaths,
    input: &mvp::GenerateInput,
    images: &[super::workflow::ImageReference],
) -> Result<serde_json::Value, AppError> {
    let prepared = prepare_copy_payload(db, paths, input, images)?;
    finalize_copy_payload(prepared)
}

pub fn context(chat: &Conversation, input: &SendInput) -> String {
    let mut blocks = vec![if input.intent == "chat" {
        "回答用户的问题。本轮没有附带图片，不声称看到了图片。".into()
    } else {
        "根据本次实际附带的图片回答用户问题。历史回答仅供对话参考，以当前图片为准。修改颜色等假设只作文字讨论，不声称已编辑图片。不确定的细节请明确说明。".into()
    }];
    blocks.push(format!("用户约束：{}", input.constraints));
    for m in chat
        .messages
        .iter()
        .filter(|m| {
            matches!(m.intent.as_str(), "vision" | "chat")
                && (m.role == "user" || m.status == "success")
                && (input.intent == "chat"
                    || m.image_ids.iter().any(|id| input.image_ids.contains(id)))
        })
        .rev()
        .take(6)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
    {
        blocks.push(format!(
            "历史{}：{}",
            if m.role == "user" { "问题" } else { "回答" },
            m.text.chars().take(650).collect::<String>()
        ));
    }
    blocks.push(format!("本次问题：{}", input.text));
    blocks.join("\n")
}
pub fn record_hash(db: &Connection, turn: &str, hash: &str) -> Result<(), AppError> {
    db.execute(
        "UPDATE chat_messages SET content=json_set(content,'$.visionSha256',?1) WHERE id=?2",
        params![hash, turn],
    )?;
    Ok(())
}
pub fn complete(db: &Connection, turn: &str, text: &str, ids: &[String]) -> Result<(), AppError> {
    if text.trim().is_empty() {
        return Err(vision::failure("VISION_INVALID_RESPONSE"));
    }
    let tx = db.unchecked_transaction()?;
    image_chat::finish(&tx, turn, "success", ids, None)?;
    tx.execute(
        "UPDATE chat_messages SET content=json_set(content,'$.text',?1) WHERE id=?2",
        params![text, turn],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn setup() -> (AppPaths, Connection) {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("vision-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        (paths, db)
    }
    fn input(session: &str, ids: Vec<String>) -> SendInput {
        serde_json::from_value(json!({"sessionId":session,"text":"描述颜色","intent":"vision","imageIds":ids,"constraints":"不要猜测无法看清的细节"})).unwrap()
    }
    fn asset(db: &Connection, paths: &AppPaths, name: &str) -> String {
        let p = paths.root().join(name);
        image::DynamicImage::new_rgb8(4, 5).save(&p).unwrap();
        import(db, paths, p.to_str().unwrap()).unwrap()[0]
            .id
            .clone()
    }
    #[test]
    fn managed_copy_requires_confirmed_single_asset_and_transmits_pixels() {
        use base64::Engine;
        let (paths, db) = setup();
        let mut input = mvp::GenerateInput {
            topic: "  商品  ".into(), platform: "xianyu".into(), count: 2,
            style: "专业".into(), reference_context: None, confirmed: false,
        };
        let mut picture = super::super::workflow::ImageReference {
            id: asset(&db, &paths, "local-only.png"), purpose: "product".into(),
        };
        let payload = copy_payload(&db, &paths, &input, &[]).unwrap();
        assert!(payload.get("referenceBase64").is_none());
        assert!(copy_payload(&db, &paths, &input, &[picture.clone()]).is_err());
        input.confirmed = true;
        assert!(copy_payload(&db, &paths, &input, &[picture.clone(), picture.clone()]).is_err());
        let payload = copy_payload(&db, &paths, &input, std::slice::from_ref(&picture)).unwrap();
        assert_eq!(payload["prompt"], "商品");
        assert_eq!(payload["platform"], "xianyu");
        assert_eq!(payload["count"], 2);
        assert!(!payload.to_string().contains("local-only"));
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(payload["referenceBase64"].as_str().unwrap()).unwrap();
        assert_eq!(bytes, fs::read(paths.root().join("local-only.png")).unwrap());
        picture.id = "missing".into();
        assert!(copy_payload(&db, &paths, &input, &[picture]).is_err());
    }

    #[test]
    fn three_real_local_http_turns_resend_image_persist_answers_and_restart() {
        let (paths, db) = setup();
        let a = image_chat::create(&db).unwrap();
        let b = image_chat::create(&db).unwrap();
        let id = asset(&db, &paths, "safe.png");
        let original = fs::read(managed_path(&db, &paths, &id).unwrap()).unwrap();
        let initial_assets = images(&db).unwrap().len();
        for n in 0..3 {
            let mut i = input(&a.id, if n == 0 { vec![id.clone()] } else { vec![] });
            i.text = format!("第{n}轮问题");
            let pic = resolve(&db, &paths, &mut i).unwrap();
            assert_eq!(pic.bytes, original);
            assert_eq!(i.image_ids, vec![id.clone()]);
            let (turn, prompt) = image_chat::prepare(&db, &paths, &i).unwrap();
            record_hash(&db, &turn, &pic.sha256).unwrap();
            if n > 0 {
                assert!(prompt.contains("本地测试回答0"));
            }
            let answer = format!("本地测试回答{n}，不是线上结果");
            let (endpoint, h) = vision::tests::server(
                200,
                json!({"status":"completed","output_text":answer}).to_string(),
                std::time::Duration::ZERO,
            );
            let actual =
                tauri::async_runtime::block_on(vision::ask_mock(&endpoint, &prompt, &pic)).unwrap();
            let wire = h.join().unwrap();
            let encoded = wire["input"][0]["content"][1]["image_url"]
                .as_str()
                .unwrap()
                .split(',')
                .nth(1)
                .unwrap();
            assert_eq!(STANDARD.decode(encoded).unwrap(), original);
            assert!(wire.get("tools").is_none());
            complete(&db, &turn, &actual, &i.image_ids).unwrap();
            assert_eq!(
                image_chat::detail(&db, &a.id)
                    .unwrap()
                    .messages
                    .last()
                    .unwrap()
                    .text,
                answer
            );
        }
        assert!(image_chat::detail(&db, &b.id).unwrap().messages.is_empty());
        let mut foreign = input(&b.id, vec![id.clone()]);
        assert_eq!(
            resolve(&db, &paths, &mut foreign).unwrap_err().code,
            "VISION_IMAGE_FOREIGN"
        );
        foreign.image_ids.clear();
        foreign.selected_image_id = Some(id.clone());
        assert!(resolve(&db, &paths, &mut foreign).is_err());
        assert_eq!(images(&db).unwrap().len(), initial_assets);
        assert_eq!(
            fs::read(managed_path(&db, &paths, &id).unwrap()).unwrap(),
            original
        );
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        image_chat::recover(&db).unwrap();
        let chat = image_chat::detail(&db, &a.id).unwrap();
        assert_eq!(chat.messages.len(), 6);
        assert!(chat.messages.last().unwrap().text.contains("回答2"));
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert!(db
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .query([])
            .unwrap()
            .next()
            .unwrap()
            .is_none());
    }
    #[test]
    fn explicit_selection_missing_corrupt_changed_and_oversize_inputs() {
        let (paths, db) = setup();
        let a = image_chat::create(&db).unwrap();
        let id = asset(&db, &paths, "first.png");
        let mut i = input(&a.id, vec![id.clone()]);
        let pic = resolve(&db, &paths, &mut i).unwrap();
        let (t, _) = image_chat::prepare(&db, &paths, &i).unwrap();
        record_hash(&db, &t, &pic.sha256).unwrap();
        complete(&db, &t, "Mock answer", &i.image_ids).unwrap();
        let p = paths.root().join("second.png");
        image::DynamicImage::new_rgb8(6, 7).save(&p).unwrap();
        let id2 = import(&db, &paths, p.to_str().unwrap()).unwrap()[0]
            .id
            .clone();
        let mut j = input(&a.id, vec![id2]);
        let second = resolve(&db, &paths, &mut j).unwrap();
        let (t, _) = image_chat::prepare(&db, &paths, &j).unwrap();
        complete(&db, &t, "Other Mock answer", &j.image_ids).unwrap();
        let mut next = input(&a.id, vec![]);
        assert_eq!(resolve(&db, &paths, &mut next).unwrap().bytes, second.bytes);
        let mut chosen = input(&a.id, vec![]);
        chosen.selected_image_id = Some(id.clone());
        assert_eq!(resolve(&db, &paths, &mut chosen).unwrap().bytes, pic.bytes);
        let path = managed_path(&db, &paths, &id).unwrap();
        fs::write(&path, &second.bytes).unwrap();
        assert_eq!(
            resolve(&db, &paths, &mut chosen).unwrap_err().code,
            "VISION_IMAGE_CHANGED"
        );
        fs::write(&path, b"not an image").unwrap();
        assert_eq!(
            resolve(&db, &paths, &mut chosen).unwrap_err().code,
            "VISION_IMAGE_INVALID"
        );
        fs::write(&path, vec![0; vision::MAX_BYTES + 1]).unwrap();
        assert_eq!(
            resolve(&db, &paths, &mut chosen).unwrap_err().code,
            "VISION_IMAGE_LIMIT"
        );
        fs::remove_file(&path).unwrap();
        assert_eq!(
            resolve(&db, &paths, &mut chosen).unwrap_err().code,
            "VISION_IMAGE_INVALID"
        );
    }
    #[test]
    fn failed_request_releases_its_lock_preserves_other_turn_and_recovery() {
        let (paths, db) = setup();
        let a = image_chat::create(&db).unwrap();
        let b = image_chat::create(&db).unwrap();
        let id = asset(&db, &paths, "one.png");
        let mut i = input(&a.id, vec![id]);
        let pic = resolve(&db, &paths, &mut i).unwrap();
        let key = format!("image-chat:{}:{}", paths.root().display(), a.id);
        let lock = mvp::GenerationGuard::acquire(&key).unwrap();
        assert!(mvp::GenerationGuard::acquire(&key).is_err());
        let otherlock = mvp::GenerationGuard::acquire(&format!(
            "image-chat:{}:{}",
            paths.root().display(),
            b.id
        ))
        .unwrap();
        let (turn, prompt) = image_chat::prepare(&db, &paths, &i).unwrap();
        let mut bi = input(&b.id, vec![]);
        bi.intent = "text".into();
        let (other, _) = image_chat::prepare(&db, &paths, &bi).unwrap();
        let (endpoint, h) = vision::tests::server(
            403,
            json!({"error":{"message":"Mock denied","type":"permission_error"}}).to_string(),
            std::time::Duration::ZERO,
        );
        let e =
            tauri::async_runtime::block_on(vision::ask_mock(&endpoint, &prompt, &pic)).unwrap_err();
        h.join().unwrap();
        image_chat::finish(&db, &turn, "error", &[], Some(json!(e))).unwrap();
        drop(lock);
        assert!(mvp::GenerationGuard::acquire(&key).is_ok());
        assert_eq!(
            image_chat::detail(&db, &b.id)
                .unwrap()
                .messages
                .last()
                .unwrap()
                .status,
            "running"
        );
        assert_eq!(
            image_chat::detail(&db, &a.id)
                .unwrap()
                .messages
                .last()
                .unwrap()
                .error
                .as_ref()
                .unwrap()["httpStatus"],
            403
        );
        assert!(complete(&db, &turn, "late answer", &i.image_ids).is_err());
        drop(otherlock);
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        image_chat::recover(&db).unwrap();
        assert_eq!(
            image_chat::detail(&db, &b.id)
                .unwrap()
                .messages
                .last()
                .unwrap()
                .id,
            other
        );
        assert_eq!(
            image_chat::detail(&db, &b.id)
                .unwrap()
                .messages
                .last()
                .unwrap()
                .status,
            "interrupted"
        );
        assert_eq!(images(&db).unwrap().len(), 1);
    }
    #[test]
    fn explicit_reupload_same_deduplicated_asset_keeps_session_context_separate() {
        let (paths, db) = setup();
        let a = image_chat::create(&db).unwrap();
        let b = image_chat::create(&db).unwrap();
        let unrelated = paths.root().join("unrelated.png");
        image::DynamicImage::new_rgb8(7, 8)
            .save(&unrelated)
            .unwrap();
        import(&db, &paths, unrelated.to_str().unwrap()).unwrap();
        let source = paths.root().join("same.png");
        image::DynamicImage::new_rgb8(4, 5).save(&source).unwrap();
        let selected = import_selected(&db, &paths, source.to_str().unwrap(), true).unwrap();
        assert_eq!(selected.len(), 1);
        let id = selected[0].id.clone();
        assert_eq!(images(&db).unwrap().len(), 2);
        let mut first = input(&a.id, vec![id.clone()]);
        resolve(&db, &paths, &mut first).unwrap();
        let (t, _) = image_chat::prepare(&db, &paths, &first).unwrap();
        complete(&db, &t, "A-private-answer", &first.image_ids).unwrap();
        let mut second = input(&b.id, vec![id.clone()]);
        assert!(resolve(&db, &paths, &mut second).is_err());
        second.attachment_paths =
            vec![paths.root().join("same.png").to_string_lossy().into_owned()];
        let imported = import_selected(&db, &paths, &second.attachment_paths[0], true).unwrap();
        assert_eq!(imported.len(), 1);
        assert_eq!(imported[0].id, id);
        resolve(&db, &paths, &mut second).unwrap();
        let (t, prompt) = image_chat::prepare(&db, &paths, &second).unwrap();
        assert!(!prompt.contains("A-private-answer"));
        complete(&db, &t, "B-answer", &second.image_ids).unwrap();
        let mut follow = input(&b.id, vec![]);
        assert!(resolve(&db, &paths, &mut follow).is_ok());
        assert_eq!(follow.image_ids, vec![id]);
        assert!(!context(&image_chat::detail(&db, &b.id).unwrap(), &follow)
            .contains("A-private-answer"));
    }
    #[test]
    fn capability_is_not_inferred_from_openai_compatibility() {
        let (_, db) = setup();
        let mut c = ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        c.config.mvp_image = Some(crate::providers::channel::UnifiedImageConfig {
            endpoint: "https://api.daseinai.xyz/images/generations".into(),
            model: "gpt-image-2".into(),
            protocol: "images".into(),
            host_model: String::new(),
            preferences: None,
        });
        c.is_enabled = true;
        assert!(channel_supported(&c));
        let before = token(&c);
        c.base_url = "https://other.example".into();
        assert!(!channel_supported(&c));
        assert_ne!(before, token(&c));
    }
}

// Wire input conversion only; the original local asset is never changed.
pub fn managed_reference(input: &vision::VisionInput) -> Result<String, AppError> {
    use base64::Engine;
    let mut reader =
        image::ImageReader::new(std::io::Cursor::new(&input.bytes)).with_guessed_format()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(80 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader
        .decode()
        .map_err(|_| vision::failure("VISION_IMAGE_LIMIT"))?;
    let bytes = if input.mime == "image/png" {
        input.bytes.clone()
    } else {
        let mut output = std::io::Cursor::new(Vec::new());
        decoded
            .write_to(&mut output, image::ImageFormat::Png)
            .map_err(|_| vision::failure("VISION_IMAGE_INVALID"))?;
        output.into_inner()
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    if encoded.len() > 6 * 1024 * 1024 {
        return Err(vision::failure("VISION_IMAGE_LIMIT"));
    }
    Ok(encoded)
}
