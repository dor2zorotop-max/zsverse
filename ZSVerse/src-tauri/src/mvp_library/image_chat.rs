//! Versioned image-chat messages reuse existing chat tables. Asset IDs are references,
//! never owned files: deleting a conversation cannot delete library images.
use super::*;
use serde_json::{json, Value};

use rusqlite::OptionalExtension;
const PREFIX: &str = "image-chat:";
const STUDIO_PREFIX: &str = "image-chat:studio:";
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    #[serde(default = "message_version")]
    pub version: u8,
    pub id: String,
    pub role: String,
    pub created_at: String,
    pub text: String,
    pub status: String,
    pub image_ids: Vec<String>,
    pub selected_image_id: Option<String>,
    pub intent: String,
    pub error: Option<Value>,
    pub context: Option<String>,
    #[serde(default)]
    pub constraints: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vision_sha256: Option<String>,
    #[serde(flatten)]
    pub request_metadata: serde_json::Map<String, Value>,
}
fn message_version() -> u8 {
    1
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub updated_at: String,
    pub messages: Vec<Message>,
}
fn valid_id(id: &str) -> Result<(), AppError> {
    if !id.starts_with(PREFIX) {
        return Err(AppError::invalid_input("图片对话不存在"));
    }
    Ok(())
}
pub fn detail(db: &Connection, id: &str) -> Result<Conversation, AppError> {
    valid_id(id)?;
    let (title, updated_at) = db.query_row(
        "SELECT title,updated_at FROM chat_sessions WHERE id=?1",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let mut stmt =
        db.prepare("SELECT content FROM chat_messages WHERE session_id=?1 ORDER BY rowid")?;
    let raw = stmt
        .query_map([id], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let messages = raw
        .into_iter()
        .map(|s| {
            serde_json::from_str(&s).map_err(|_| AppError::invalid_input("图片对话记录无法读取"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Conversation {
        id: id.into(),
        title,
        updated_at,
        messages,
    })
}
fn write_message(db: &Connection, session: &str, message: &Message) -> Result<(), AppError> {
    db.execute(
        "INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES(?1,?2,?3,?4,?5)",
        params![
            message.id,
            session,
            message.role,
            json!(message).to_string(),
            message.created_at
        ],
    )?;
    Ok(())
}
pub fn finish(
    db: &Connection,
    turn: &str,
    status: &str,
    ids: &[String],
    error: Option<Value>,
) -> Result<(), AppError> {
    let (session, raw): (String, String) = db.query_row(
        "SELECT session_id,content FROM chat_messages WHERE id=?1",
        [turn],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    valid_id(&session)?;
    let mut msg: Message =
        serde_json::from_str(&raw).map_err(|_| AppError::invalid_input("图片任务无法读取"))?;
    if msg.role != "assistant" || msg.status != "running" {
        return Err(AppError::invalid_input("图片任务已结束"));
    }
    msg.status = status.into();
    msg.image_ids = ids.to_vec();
    msg.error = error;
    db.execute(
        "UPDATE chat_messages SET content=?1 WHERE id=?2",
        params![json!(msg).to_string(), turn],
    )?;
    db.execute(
        "UPDATE chat_sessions SET updated_at=?1 WHERE id=?2",
        params![now(), session],
    )?;
    Ok(())
}
pub fn recover(db: &Connection) -> Result<(), AppError> {
    let mut stmt=db.prepare("SELECT id FROM chat_messages WHERE session_id LIKE 'image-chat:%' AND json_valid(content) AND json_extract(content,'$.status')='running'")?;
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for id in ids {
        finish(db, &id, "interrupted", &[], None)?;
    }
    Ok(())
}
#[tauri::command]
pub fn image_chat_list(
    state: State<'_, AppState>,
    image_studio: Option<bool>,
) -> Result<Vec<Conversation>, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    list_workspace(&c.connection, image_studio.unwrap_or_default())
}

fn list_workspace(db: &Connection, studio: bool) -> Result<Vec<Conversation>, AppError> {
    let mut stmt = db.prepare(
        "SELECT id FROM chat_sessions WHERE id LIKE 'image-chat:%'
         AND (id LIKE ?1) = ?2 ORDER BY updated_at DESC,id",
    )?;
    let ids = stmt
        .query_map(params![format!("{STUDIO_PREFIX}%"), studio], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    ids.iter().map(|id| detail(db, id)).collect()
}

pub fn create(db: &Connection) -> Result<Conversation, AppError> {
    create_workspace(db, PREFIX)
}

fn create_workspace(db: &Connection, prefix: &str) -> Result<Conversation, AppError> {
    let id = format!("{prefix}{}", Uuid::new_v4());
    db.execute("INSERT INTO chat_sessions(id,title,research_enabled,created_at,updated_at) VALUES(?1,'',0,?2,?2)",params![id,now()])?;
    detail(db, &id)
}
#[tauri::command]
pub fn image_chat_create(
    state: State<'_, AppState>,
    image_studio: Option<bool>,
) -> Result<Conversation, AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if image_studio == Some(true) {
        // One persistent canvas per database, even on concurrent first opens.
        let latest: Option<String> = c.connection.query_row(
            "SELECT id FROM chat_sessions WHERE id LIKE ?1 ORDER BY updated_at DESC,id LIMIT 1",
            [format!("{STUDIO_PREFIX}%")],
            |row| row.get(0),
        ).optional()?;
        return match latest {
            Some(id) => detail(&c.connection, &id),
            None => create_workspace(&c.connection, STUDIO_PREFIX),
        };
    }
    create(&c.connection)
}
#[tauri::command]
pub fn image_chat_rename(
    id: String,
    title: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    valid_id(&id)?;
    if title.trim().is_empty() || title.chars().count() > 80 {
        return Err(AppError::invalid_input("对话名称需为1至80字"));
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::chat::rename_session(&c.connection, &id, title)?;
    Ok(())
}
pub fn delete(db: &Connection, id: &str) -> Result<(), AppError> {
    let chat = detail(db, id)?;
    if chat.messages.iter().any(|m| m.status == "running") {
        return Err(AppError::new("MVP_GENERATION_BUSY", "image.busy", None));
    }
    // Foreign keys remove messages only. No asset ownership or file deletion here.
    db.execute("DELETE FROM chat_sessions WHERE id=?1", [id])?;
    Ok(())
}
#[tauri::command]
pub fn image_chat_delete(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    delete(&c.connection, &id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendInput {
    #[serde(default)]
    pub request_id: String,
    #[serde(default)]
    pub replaces_message_id: Option<String>,
    #[serde(default)]
    pub attachment_paths: Vec<String>,
    #[serde(default)]
    pub pasted_image: Option<String>,
    #[serde(default)]
    pub attachment_ids: Vec<Uuid>,
    pub session_id: String,
    pub text: String,
    pub intent: String,
    #[serde(default)]
    pub image_ids: Vec<String>,
    #[serde(default)]
    pub selected_image_id: Option<String>,
    #[serde(default)]
    pub constraints: String,
    pub generation: Option<generation::ImageInput>,
    #[serde(default)]
    pub vision: Option<super::vision_chat::Approval>,
}
// Bounded, deterministic text context. These are user statements, not visual observations.
pub fn context(chat: &Conversation, text: &str, constraints: &str) -> String {
    let mut blocks = vec![
        "根据以下用户文字创作独立图片。未读取任何图片视觉内容，不承诺与历史图片视觉一致。"
            .to_string(),
    ];
    if !constraints.trim().is_empty() {
        blocks.push(format!("用户明确约束：{}", constraints.trim()));
    }
    if chat.id.starts_with(STUDIO_PREFIX) {
        blocks.push(format!("本次要求：{}", text.trim()));
        return blocks.join("\n\n");
    }
    let users: Vec<_> = chat
        .messages
        .iter()
        .filter(|m| m.role == "user" && m.intent == "text")
        .collect();
    if let Some(first) = users.first() {
        blocks.push(format!(
            "最初描述：{}",
            first.text.chars().take(1000).collect::<String>()
        ));
    }
    for msg in users.iter().rev().take(4).rev() {
        blocks.push(format!(
            "最近描述：{}",
            msg.text.chars().take(700).collect::<String>()
        ));
    }
    blocks.push(format!("本次要求：{}", text.trim()));
    blocks.join("\n\n")
}
fn final_prompt(chat: &Conversation, input: &SendInput) -> Result<String, AppError> {
    let mut prompt = if matches!(input.intent.as_str(), "vision" | "chat") {
        super::vision_chat::context(chat, input)
    } else {
        context(chat, &input.text, &input.constraints)
    };
    if input.intent == "text" {
        if let Some(options) = input.generation.as_ref().and_then(|g| g.options.as_ref()) {
            let size = generation::dimensions(&options.aspect)?;
            if let Some(quality) = options.quality {
                prompt.push_str(&format!("\n\n本次输出参数（优先于历史描述中的质量、数量和比例）：质量{}，{}张独立图片，宽高比{}，尺寸{}。", quality.as_str(), options.count, options.aspect, size));
            } else {
                prompt.push_str(&format!("\n\n本次输出参数（优先于历史描述中的数量和比例）：{}张独立图片，宽高比{}，尺寸{}。", options.count, options.aspect, size));
            }
        }
    }
    if prompt.chars().count() > 8000 {
        return Err(AppError::invalid_input("对话上下文过长，请缩短本次描述"));
    }
    Ok(prompt)
}

// Resolve local references without importing images or writing chat turns during previews.
fn check_chat_attachments(input: &SendInput, cloud_chat: bool) -> Result<(), AppError> {
    if input.pasted_image.is_some()
        && (!matches!(input.intent.as_str(), "vision" | "edit")
            || !input.attachment_paths.is_empty()
            || !input.attachment_ids.is_empty()
            || !input.image_ids.is_empty()
            || input.selected_image_id.is_some())
    {
        return Err(AppError::invalid_input("请仅上传一张图片"));
    }
    let ids = &input.attachment_ids;
    if ids.is_empty() {
        return Ok(());
    }
    if !cloud_chat || input.intent != "chat" || !input.attachment_paths.is_empty()
        || !input.image_ids.is_empty() || input.selected_image_id.is_some()
    {
        return Err(AppError::invalid_input("请使用云端聊天发送附件"));
    }
    if ids.len() > 15 || ids.iter().enumerate().any(|(i, id)| ids[..i].contains(id)) {
        return Err(AppError::invalid_input("每次最多添加 15 个附件，请勿重复添加"));
    }
    Ok(())
}

fn decode_paste(data: &str) -> Result<crate::providers::vision::VisionInput, AppError> {
    use crate::providers::vision;
    if data.len() > vision::MAX_BYTES.div_ceil(3) * 4 {
        return Err(AppError::invalid_input("参考图过大"));
    }
    let bytes = STANDARD.decode(data).map_err(|_| vision::failure("VISION_IMAGE_INVALID"))?;
    vision::image(bytes)
}

fn import_paste(db: &Connection, paths: &AppPaths, data: &str) -> Result<Vec<String>, AppError> {
    use std::io::Write;
    let image = decode_paste(data)?;
    let extension = match image.mime.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => return Err(AppError::invalid_input("不支持的图片格式")),
    };
    // The normal import owns the managed copy. Only stage bytes during the send.
    let path = paths.assets().join(format!("paste-{}.{}", Uuid::new_v4(), extension));
    let mut file = fs::File::create_new(&path)?;
    let written = file.write_all(&image.bytes);
    drop(file);
    let imported = written.map_err(AppError::from).and_then(|_| {
        import_selected(db, paths, &path.to_string_lossy(), true)
    });
    fs::remove_file(path)?;
    Ok(imported?.into_iter().map(|image| image.id).collect())
}

fn chat_payload(prompt: String, ids: &[Uuid]) -> serde_json::Value {
    let mut payload = json!({"origin":"workbench","prompt":prompt});
    if !ids.is_empty() {
        payload["attachmentIds"] = json!(ids);
    }
    payload
}

pub fn quote_payload(
    db: &Connection, paths: &AppPaths, operation: &str, local: serde_json::Value,
) -> Result<serde_json::Value, AppError> {
    let invalid = |_| AppError::invalid_input("报价参数无效");
    if operation == "copywriting" {
        let refs = local.get("imageReferences").cloned().unwrap_or_else(|| json!([]));
        let refs: Vec<super::workflow::ImageReference> = serde_json::from_value(refs).map_err(invalid)?;
        let input = serde_json::from_value(local).map_err(invalid)?;
        return super::vision_chat::copy_payload(db, paths, &input, &refs);
    }
    let mut input: SendInput = serde_json::from_value(local).map_err(invalid)?;
    check_chat_attachments(&input, operation == "text_chat")?;
    if input.pasted_image.is_some()
        && !matches!((operation, input.intent.as_str()), ("vision", "vision") | ("image_edit", "edit"))
    {
        return Err(AppError::invalid_input("图片类型与报价不符"));
    }
    let chat = if input.session_id.is_empty() {
        Conversation { id: String::new(), title: String::new(), updated_at: String::new(), messages: vec![] }
    } else {
        detail(db, &input.session_id)?
    };
    if operation == "text_chat" {
        return Ok(chat_payload(final_prompt(&chat, &input)?, &input.attachment_ids));
    }
    let mut payload = json!({"origin":"workbench"});
    if matches!(operation, "image_edit" | "vision") {
        let image = match (input.pasted_image.as_deref(), input.attachment_paths.as_slice()) {
            (Some(data), []) => decode_paste(data)?,
            (None, []) => super::vision_chat::resolve(db, paths, &mut input)?,
            (None, [path]) => {
                let path = std::path::Path::new(path);
                validate_image(path)?;
                if fs::metadata(path)?.len() > crate::providers::vision::MAX_BYTES as u64 {
                    return Err(AppError::invalid_input("参考图过大"));
                }
                crate::providers::vision::image(fs::read(path)?)?
            }
            _ => return Err(AppError::invalid_input("请仅上传一张图片")),
        };
        payload["referenceBase64"] = json!(super::vision_chat::managed_reference(&image)?);
    }
    payload["prompt"] = if operation == "image_edit" {
        json!(input.text)
    } else {
        json!(final_prompt(&chat, &input)?)
    };
    if matches!(operation, "image_edit" | "image_generation") {
        let opts = input.generation.as_ref().and_then(|g| g.options.as_ref())
            .ok_or_else(|| AppError::invalid_input("缺少尺寸参数"))?;
        payload["quality"] = json!(generation::managed_quality(Some(opts)));
        payload["size"] = json!(generation::dimensions(&opts.aspect)?);
        payload["n"] = json!(opts.count);
        if operation == "image_generation" {
            payload["model"] = json!("gpt-image-2");
            payload["aspect"] = json!(opts.aspect);
        }
    }
    Ok(payload)
}

pub fn prepare(
    db: &Connection,
    paths: &AppPaths,
    input: &SendInput,
) -> Result<(String, String), AppError> {
    let chat = detail(db, &input.session_id)?;
    if input.replaces_message_id.as_ref().is_some_and(|id| {
        !chat
            .messages
            .iter()
            .any(|m| &m.id == id && m.role == "user")
    }) {
        return Err(AppError::invalid_input("待编辑消息不属于当前对话"));
    }
    if chat.messages.iter().any(|m| m.status == "running") {
        return Err(AppError::new("MVP_GENERATION_BUSY", "image.busy", None));
    }
    if input.text.chars().count() > 3000
        || input.constraints.chars().count() > 1000
        || input.image_ids.len() > 6
        || !matches!(
            input.intent.as_str(),
            "text" | "local" | "reference" | "edit" | "vision" | "chat"
        )
    {
        return Err(AppError::invalid_input("消息或图片数量超出限制"));
    }
    if input.text.trim().is_empty() && input.image_ids.is_empty() {
        return Err(AppError::invalid_input("请输入内容或上传图片"));
    }
    for id in &input.image_ids {
        validate_image(&managed_path(db, paths, id)?)?;
    }
    if let Some(id) = &input.selected_image_id {
        if !chat.messages.iter().any(|m| m.image_ids.contains(id)) {
            return Err(AppError::invalid_input("所选图片不属于当前对话"));
        }
        validate_image(&managed_path(db, paths, id)?)?;
    }
    let prompt = final_prompt(&chat, input)?;
    let tx = db.unchecked_transaction()?;
    let user = Message {
        version: 1,
        id: Uuid::new_v4().to_string(),
        role: "user".into(),
        created_at: now(),
        text: input.text.trim().into(),
        status: "saved".into(),
        image_ids: input.image_ids.clone(),
        selected_image_id: input.selected_image_id.clone(),
        intent: input.intent.clone(),
        error: None,
        context: None,
        constraints: input.constraints.clone(),
        vision_sha256: None,
        request_metadata: serde_json::from_value(json!({"requestId":input.request_id,"replacesMessageId":input.replaces_message_id,"requestedCount":input.generation.as_ref().and_then(|g|g.options.as_ref()).map(|o|o.count),"requestedAspect":input.generation.as_ref().and_then(|g|g.options.as_ref()).map(|o|&o.aspect),"requestedQuality":input.generation.as_ref().and_then(|g|g.options.as_ref()).and_then(|o|o.quality)})).unwrap(),
    };
    write_message(&tx, &chat.id, &user)?;
    let reply = Message {
        version: 1,
        id: Uuid::new_v4().to_string(),
        role: "assistant".into(),
        created_at: now(),
        text: String::new(),
        status: if input.intent == "local" {
            "local"
        } else {
            "running"
        }
        .into(),
        image_ids: vec![],
        selected_image_id: input.selected_image_id.clone(),
        intent: input.intent.clone(),
        error: None,
        context: Some(prompt.clone()),
        constraints: input.constraints.clone(),
        vision_sha256: None,
        request_metadata: serde_json::from_value(json!({"requestId":input.request_id,"replyTo":user.id,"requestedCount":input.generation.as_ref().and_then(|g|g.options.as_ref()).map(|o|o.count),"requestedAspect":input.generation.as_ref().and_then(|g|g.options.as_ref()).map(|o|&o.aspect),"requestedQuality":input.generation.as_ref().and_then(|g|g.options.as_ref()).and_then(|o|o.quality)})).unwrap(),
    };
    write_message(&tx, &chat.id, &reply)?;
    let title = if chat.title.is_empty() {
        if user.text.is_empty() {
            "图片灵感".into()
        } else {
            user.text.chars().take(22).collect::<String>()
        }
    } else {
        chat.title
    };
    tx.execute(
        "UPDATE chat_sessions SET title=?1,updated_at=?2 WHERE id=?3",
        params![title, now(), chat.id],
    )?;
    tx.commit()?;
    Ok((reply.id, prompt))
}
#[tauri::command]
pub async fn image_chat_send(
    mut input: SendInput,
    quote_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Conversation, AppError> {
    if input.intent != "local"
        && !matches!(input.intent.as_str(), "vision" | "chat" | "edit")
        && input.generation.as_ref().is_none_or(|g| !g.confirmed)
    {
        return Err(AppError::new(
            "IMAGE_CONFIRMATION_REQUIRED",
            "image.confirm",
            None,
        ));
    }
    let managed_route = crate::billing::client::managed_connected()
        || input
            .vision
            .as_ref()
            .is_some_and(|v| v.config_token == "managed")
        || input
            .generation
            .as_ref()
            .is_some_and(|g| g.config_token == "managed");
    check_chat_attachments(&input, managed_route)?;
    let (turn, prompt, root, lease, visual) = {
        let guard = state.runtime.lock();
        let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        if input.request_id.is_empty() {
            input.request_id = Uuid::new_v4().to_string();
        }
        if let Some(data) = input.pasted_image.as_deref() {
            input.image_ids = import_paste(&c.connection, &c.paths, data)?;
        } else if !input.attachment_paths.is_empty() {
            if input.attachment_paths.len() != 1
                || !input.image_ids.is_empty()
                || input.selected_image_id.is_some()
            {
                return Err(AppError::invalid_input("请仅上传一张图片"));
            }
            if !matches!(input.intent.as_str(), "vision" | "edit") {
                return Err(AppError::invalid_input("此模式不接受上传图片"));
            }
            input.image_ids = import_selected(&c.connection, &c.paths, &input.attachment_paths[0], true)?
                .into_iter()
                .map(|i| i.id)
                .collect();
        }
        let managed = managed_route;
        if managed && input.intent == "reference" {
            return Err(AppError::invalid_input(
                "账户服务暂未开放图片问答和编辑，不会自动切换接口",
            ));
        }
        let visual = if managed && matches!(input.intent.as_str(), "vision" | "edit") {
            if input
                .vision
                .as_ref()
                .is_none_or(|v| !v.confirmed || v.config_token != "managed")
            {
                return Err(crate::providers::vision::failure(
                    "VISION_CONFIRMATION_REQUIRED",
                ));
            }
            Some((
                Some(super::vision_chat::resolve(
                    &c.connection,
                    &c.paths,
                    &mut input,
                )?),
                String::new(),
            ))
        } else if !managed && matches!(input.intent.as_str(), "vision" | "chat" | "edit") {
            let channel = super::vision_chat::authorize(&c.connection, &input)?;
            let image = if input.intent == "chat" {
                None
            } else {
                Some(super::vision_chat::resolve(
                    &c.connection,
                    &c.paths,
                    &mut input,
                )?)
            };
            let secret = state.credentials.channel_secret(&channel)?;
            Some((image, secret))
        } else {
            None
        };
        if input.intent == "text" && !managed {
            if let Some(generation) = input.generation.as_mut() {
                let channel = crate::providers::channel::ChannelRepository::new(&c.connection)
                    .resolve_default_ai_channel()?;
                generation::apply_prompt_quality_policy(generation, &channel);
            }
        }
        if managed && input.intent == "text" {
            if let Some(options) = input.generation.as_mut().and_then(|g| g.options.as_mut()) {
                options.quality = Some(generation::managed_quality(Some(options)));
            }
        }
        let (turn, prompt) = prepare(&c.connection, &c.paths, &input)?;
        let key = format!(
            "image-chat:{}:{}",
            c.paths.root().display(),
            input.session_id
        );
        let lease =
            match super::chat_tasks::Lease::start(key, input.request_id.clone(), turn.clone()) {
                Ok(l) => l,
                Err(e) => {
                    finish(&c.connection, &turn, "cancelled", &[], None)?;
                    return Err(e);
                }
            };
        if let Some((Some(image), _)) = &visual {
            if let Err(error) = super::vision_chat::record_hash(&c.connection, &turn, &image.sha256)
            {
                if !lease.signal.cancelled() {
                    c.logger.event("WARN",&format!("chat_failure {}",json!({"requestId":input.request_id,"code":error.code,"httpStatus":error.http_status,"providerError":error.provider_error,"upstreamRequestId":error.request_id,"diagnostic":error.diagnostic})));
                    finish(&c.connection, &turn, "error", &[], Some(json!(error)))?;
                }
                return Err(error);
            }
        }
        c.logger.event("INFO",&format!("chat_request_started {}",json!({"taskId":input.request_id,"intent":input.intent,"sessionId":input.session_id,"turnId":turn,"imageSha256":visual.as_ref().and_then(|v|v.0.as_ref()).map(|i|&i.sha256),"imageBytes":visual.as_ref().and_then(|v|v.0.as_ref()).map(|i|i.bytes.len()),"model":if input.intent=="text" {input.generation.as_ref().map(|g|g.model.as_str()).unwrap_or("")} else if input.intent=="edit"{"gpt-image-2"}else{"gpt-5.5"},"retries":0})));
        (turn, prompt, c.paths.root().to_path_buf(), lease, visual)
    };
    if input.intent != "local" {
        let execute = async {
                if managed_route && input.intent == "chat" {
                    let result = crate::billing::client::managed_execute(
                        "text_chat",
                        &input.request_id,
                        chat_payload(prompt, &input.attachment_ids),
                    )
                    .await?;
                    let guard = state.runtime.lock();
                    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                    if c.paths.root() != root {
                        return Err(AppError::runtime_required());
                    }
                    return super::vision_chat::complete(
                        &c.connection,
                        &turn,
                        result["text"]
                            .as_str()
                            .ok_or_else(|| AppError::invalid_input("服务端文本缺失"))?,
                        &[],
                    )
                    .map(|_| vec![]);
                }
                if let Some((image, secret)) = visual {
                    if managed_route {
                        let image = image.as_ref().ok_or_else(|| AppError::invalid_input("参考图缺失"))?;
                        if input.intent == "edit" {
                            return super::edit_chat::execute_managed(&state, &root, &turn, &input, image).await;
                        }
                        let result = crate::billing::client::managed_execute("vision", &input.request_id,
                            json!({"origin":"workbench","prompt":prompt,"referenceBase64":super::vision_chat::managed_reference(image)?})).await?;
                        let guard = state.runtime.lock();
                        let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                        if c.paths.root() != root { return Err(AppError::runtime_required()); }
                        return super::vision_chat::complete(&c.connection, &turn,
                            result["text"].as_str().ok_or_else(|| AppError::invalid_input("服务端文本缺失"))?, &input.image_ids).map(|_| vec![]);
                    }
                    let response = if input.intent == "edit" {
                        return super::edit_chat::execute(
                            &state,
                            &root,
                            &turn,
                            &input,
                            &secret,
                            image.as_ref().unwrap(),
                        )
                        .await;
                    } else if let Some(image) = &image {
                        crate::providers::vision::ask(&secret, &prompt, image).await
                    } else {
                        crate::providers::vision::chat(&secret, &prompt).await
                    };
                    match response {
                        Ok(text) => {
                            let guard = state.runtime.lock();
                            let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                            if c.paths.root() != root {
                                return Err(AppError::runtime_required());
                            }
                            super::vision_chat::complete(
                                &c.connection,
                                &turn,
                                &text,
                                &input.image_ids,
                            )
                            .map(|_| vec![])
                        }
                        Err(e) => Err(e),
                    }
                } else if input.intent != "text" {
                    // Extension boundary: a protocol flag is not proof of verified provider/account support.
                    Err(AppError::new(
                        "IMAGE_REFERENCE_UNVERIFIED",
                        "image.unverified",
                        Some("当前通道尚未验证图片输入权限，未发送请求。".into()),
                    ))
                } else {
                    let mut generation = input.generation.take().unwrap();
                    generation.draft_id.clear();
                    generation.prompt = prompt;
                    if let Some(o) = generation.options.as_mut() {
                        o.action = Some(generation::ImageAction::GenerateFromPrompt);
                        o.parent_id = None;
                        o.reference_ids.clear();
                        o.reference_paths.clear();
                        o.edit = false;
                        o.allow_without_references = true;
                    }
                    generation::execute_image(generation, &state, Some(&turn)).await
                }
            };
        // Keep managed POST alive until the server returns the original id, even on early stop.
        let result = if managed_route {
            Some(crate::billing::client::CHAT_REQUEST
                .scope((quote_id, lease.signal.clone()), execute).await)
        } else {
            lease.signal.run(execute).await
        };
        if let Some(Err(error)) = result {
            let guard = state.runtime.lock();
            let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            if c.paths.root() != root {
                return Err(AppError::runtime_required());
            }
            if !lease.signal.cancelled() {
                c.logger.event("WARN",&format!("chat_failure {}",json!({"requestId":input.request_id,"code":error.code,"httpStatus":error.http_status,"providerError":error.provider_error,"upstreamRequestId":error.request_id,"diagnostic":error.diagnostic})));
                finish(&c.connection, &turn, "error", &[], Some(json!(error)))?;
            }
        }
    }
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if c.paths.root() != root {
        return Err(AppError::runtime_required());
    }
    detail(&c.connection, &input.session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup() -> (AppPaths, Connection) {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("image-chat-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        (paths, db)
    }
    fn input(id: &str, text: &str) -> SendInput {
        SendInput {
            session_id: id.into(),
            text: text.into(),
            intent: "text".into(),
            image_ids: vec![],
            selected_image_id: None,
            constraints: "白色背景，保留明确描述的产品外形".into(),
            generation: None,
            vision: None,
            request_id: String::new(),
            replaces_message_id: None,
            attachment_paths: vec![],
            pasted_image: None,
            attachment_ids: vec![],
        }
    }
    #[test]
    fn pasted_and_picked_images_match_quotes_and_imported_bytes() {
        let (paths, db) = setup();
        let chat = create(&db).unwrap();
        let file = paths.root().join("test.png");
        image::RgbImage::new(24, 24).save(&file).unwrap();
        let bytes = fs::read(&file).unwrap();
        let encoded = STANDARD.encode(&bytes);
        for (intent, operation) in [("vision", "vision"), ("edit", "image_edit")] {
            let mut local = json!({
                "sessionId":chat.id, "intent":intent, "text":"test",
                "generation":{"channelId":"fixture","model":"fixture","prompt":"test",
                    "confirmed":true,"draftId":"","configToken":"managed",
                    "options":{"action":"generate_from_prompt","count":1,"aspect":"1:1",
                        "quality":"medium","referenceIds":[],"referencePaths":[],
                        "allowWithoutReferences":true,"edit":true}}
            });
            let mut picked = local.clone();
            picked["attachmentPaths"] = json!([file]);
            local["pastedImage"] = json!(encoded);
            let quote = quote_payload(&db, &paths, operation, local.clone()).unwrap();
            assert_eq!(quote["referenceBase64"], encoded);
            assert_eq!(quote, quote_payload(&db, &paths, operation, picked).unwrap());
            assert!(quote_payload(&db, &paths, "text_chat", local.clone()).is_err());
            local["attachmentPaths"] = json!([file]);
            assert!(quote_payload(&db, &paths, operation, local).is_err());
        }
        assert!(images(&db).unwrap().is_empty());
        assert!(decode_paste("broken").is_err());
        let mut send = input(&chat.id, "test");
        send.intent = "vision".into();
        send.pasted_image = Some(encoded.clone());
        send.image_ids = import_paste(&db, &paths, &encoded).unwrap();
        let image = super::super::vision_chat::resolve(&db, &paths, &mut send).unwrap();
        assert_eq!(image.bytes, bytes);
        assert_eq!(import_paste(&db, &paths, &encoded).unwrap(), send.image_ids);
        assert_eq!(fs::read_dir(paths.assets()).unwrap().count(), 1);
    }
    #[test]
    fn chat_attachments_keep_order_and_match_submission() {
        let (paths, db) = setup();
        let ids: Vec<_> = (0..15).map(|_| Uuid::new_v4()).collect();
        let mut local = json!({"sessionId":"","text":"read","intent":"chat"});
        let quote = |value| quote_payload(&db, &paths, "text_chat", value);
        let plain = quote(local.clone()).unwrap();
        assert!(plain.get("attachmentIds").is_none());
        local["attachmentIds"] = json!(ids);
        let result = quote(local.clone()).unwrap();
        assert_eq!(result["attachmentIds"], local["attachmentIds"]);
        assert_eq!(result, chat_payload(plain["prompt"].as_str().unwrap().into(), &ids));
        local["attachmentIds"].as_array_mut().unwrap().push(json!(Uuid::new_v4()));
        assert!(quote(local.clone()).is_err());
        local["attachmentIds"] = json!([ids[0], ids[0]]);
        assert!(quote(local).is_err());
    }
    #[test]
    fn quote_matches_studio_prompt_without_writing_turns() {
        let (paths, db) = setup();
        let studio = create_workspace(&db, STUDIO_PREFIX).unwrap();
        for quality in ["medium", "high"] {
        for aspect in ["1:1", "3:4", "4:3", "9:16", "16:9"] {
            let local = json!({
                "sessionId":studio.id, "text":"蓝色杯子", "intent":"text", "constraints":"白色背景",
                "generation":{
                    "channelId":"fixture","model":"fixture","prompt":"蓝色杯子","confirmed":true,
                    "draftId":"","configToken":"managed",
                    "options":{"action":"generate_from_prompt","count":1,"aspect":aspect,
                               "quality":quality,"referenceIds":[],"referencePaths":[],
                               "allowWithoutReferences":true,"edit":false}
                }
            });
            let before = detail(&db, &studio.id).unwrap().messages.len();
            let quote = quote_payload(&db, &paths, "image_generation", local.clone()).unwrap();
            assert_eq!(detail(&db, &studio.id).unwrap().messages.len(), before);
            let (turn, prompt) = prepare(&db, &paths, &serde_json::from_value(local).unwrap()).unwrap();
            assert_eq!(quote["prompt"], prompt);
            assert_eq!(quote["size"], generation::dimensions(aspect).unwrap());
            assert_eq!(quote["quality"], quality);
            finish(&db, &turn, "success", &[], None).unwrap();
        }
        }
    }

    #[test]
    fn studio_history_isolated_and_prompt_independent() {
        let (paths, db) = setup();
        let assistant = create(&db).unwrap();
        let studio = create_workspace(&db, STUDIO_PREFIX).unwrap();
        let (turn, _) = prepare(&db, &paths, &input(&studio.id, "雪山")).unwrap();
        finish(&db, &turn, "success", &[], None).unwrap();
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        let previous = list_workspace(&db, true).unwrap();
        assert_eq!(previous.len(), 1);
        assert_eq!(previous[0].messages[0].text, "雪山");
        let chats = list_workspace(&db, false).unwrap();
        assert_eq!(chats.len(), 1);
        assert_eq!(chats[0].id, assistant.id);
        let (_, prompt) = prepare(&db, &paths, &input(&studio.id, "沙漠")).unwrap();
        assert!(prompt.contains("沙漠"));
        assert!(!prompt.contains("雪山"));
    }

    #[test]
    fn independent_chats_bounded_text_context_and_restart() {
        let (paths, db) = setup();
        let a = create(&db).unwrap();
        let b = create(&db).unwrap();
        let (turn, _) = prepare(&db, &paths, &input(&a.id, "黑色高跟鞋")).unwrap();
        finish(&db, &turn, "success", &[], None).unwrap();
        let (second, prompt) = prepare(&db, &paths, &input(&a.id, "文字描述改为红色鞋")).unwrap();
        assert!(prompt.contains("黑色高跟鞋"));
        assert!(prompt.contains("红色鞋"));
        assert!(prompt.contains("不承诺"));
        assert_eq!(detail(&db, &a.id).unwrap().messages.len(), 4);
        assert!(detail(&db, &b.id).unwrap().messages.is_empty());
        let (_, other) = prepare(&db, &paths, &input(&b.id, "独立的山川图")).unwrap();
        assert!(!other.contains("高跟鞋"));
        assert_eq!(
            prepare(&db, &paths, &input(&a.id, "重复点击"))
                .unwrap_err()
                .code,
            "MVP_GENERATION_BUSY"
        );
        assert!(delete(&db, &a.id).is_err());
        finish(
            &db,
            &second,
            "error",
            &[],
            Some(json!({"code":"IMAGE_BAD_REQUEST","providerError":{"message":"图片权限未启用"}})),
        )
        .unwrap();
        assert_eq!(
            detail(&db, &b.id).unwrap().messages.last().unwrap().status,
            "running"
        );
        assert!(crate::chat::list_sessions(&db).unwrap().is_empty());
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        recover(&db).unwrap();
        assert_eq!(
            detail(&db, &a.id).unwrap().messages.last().unwrap().status,
            "error"
        );
        assert_eq!(
            detail(&db, &b.id).unwrap().messages.last().unwrap().status,
            "interrupted"
        );
        assert_eq!(detail(&db, &a.id).unwrap().title, "黑色高跟鞋");
        assert_eq!(
            detail(&db, &a.id).unwrap().messages[0].constraints,
            "白色背景，保留明确描述的产品外形"
        );
        assert_eq!(detail(&db, &a.id).unwrap().messages[0].version, 1);
        let mut chat = detail(&db, &a.id).unwrap();
        for _ in 0..100 {
            let mut m = chat.messages[0].clone();
            m.text = "a".repeat(3000);
            chat.messages.push(m);
        }
        assert!(
            context(&chat, &"b".repeat(3000), &"c".repeat(1000))
                .chars()
                .count()
                < 8000
        );
    }
    #[test]
    fn assets_and_success_message_commit_together_and_chat_delete_preserves_files() {
        let (paths, db) = setup();
        let a = create(&db).unwrap();
        let b = create(&db).unwrap();
        let source = paths.root().join("original.png");
        image::DynamicImage::new_rgb8(4, 5).save(&source).unwrap();
        let bytes = fs::read(&source).unwrap();
        let imported = import(&db, &paths, source.to_str().unwrap())
            .unwrap()
            .remove(0);
        let mut local = input(&a.id, "");
        local.intent = "local".into();
        local.image_ids = vec![imported.id.clone()];
        prepare(&db, &paths, &local).unwrap();
        let mut foreign = input(&b.id, "用另一对话的图片");
        foreign.selected_image_id = Some(imported.id.clone());
        assert!(prepare(&db, &paths, &foreign).is_err());
        assert!(detail(&db, &b.id).unwrap().messages.is_empty());
        let (turn, _) = prepare(&db, &paths, &input(&a.id, "独立的红色产品图")).unwrap();
        let result = crate::image_generation::domain::ImageProviderResult {
            images: vec![crate::image_generation::domain::ImageProviderOutput {
                bytes: bytes.clone(),
                delivery: crate::image_generation::domain::ImageDelivery::Base64,
            }],
            response_json_sanitized: "{}".into(),
        };
        generation::persist_for_turn(
            &db,
            &paths,
            "",
            result,
            workflow::ImageMetadata {
                source: "ai".into(),
                ..Default::default()
            },
            Some(&turn),
        )
        .unwrap();
        let chat = detail(&db, &a.id).unwrap();
        let msg = chat.messages.last().unwrap();
        assert_eq!(msg.status, "success");
        assert_eq!(msg.image_ids.len(), 1);
        assert_ne!(msg.image_ids[0], imported.id);
        let new_id = msg.image_ids[0].clone();
        let path = managed_path(&db, &paths, &new_id).unwrap();
        assert_eq!(fs::read(&path).unwrap(), bytes);
        delete(&db, &a.id).unwrap();
        assert_eq!(images(&db).unwrap().len(), 2);
        assert!(path.is_file());
        assert_eq!(fs::read(source).unwrap(), bytes);
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        assert_eq!(images(&db).unwrap().len(), 2);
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
    fn invalid_response_never_commits_images_or_success_and_releases_one_failed_turn() {
        let (paths, db) = setup();
        let a = create(&db).unwrap();
        let b = create(&db).unwrap();
        let (turn, _) = prepare(&db, &paths, &input(&a.id, "a")).unwrap();
        let (other, _) = prepare(&db, &paths, &input(&b.id, "b")).unwrap();
        let result = crate::image_generation::domain::ImageProviderResult {
            images: vec![crate::image_generation::domain::ImageProviderOutput {
                bytes: vec![1, 2, 3],
                delivery: crate::image_generation::domain::ImageDelivery::Base64,
            }],
            response_json_sanitized: "{}".into(),
        };
        assert!(generation::persist_for_turn(
            &db,
            &paths,
            "",
            result,
            Default::default(),
            Some(&turn)
        )
        .is_err());
        assert!(images(&db).unwrap().is_empty());
        finish(
            &db,
            &turn,
            "error",
            &[],
            Some(json!({"code":"IMAGE_CORRUPT"})),
        )
        .unwrap();
        assert_eq!(
            detail(&db, &b.id).unwrap().messages.last().unwrap().id,
            other
        );
        assert_eq!(
            detail(&db, &b.id).unwrap().messages.last().unwrap().status,
            "running"
        );
        assert!(prepare(&db, &paths, &input(&a.id, "new after failure")).is_ok());
    }
}
