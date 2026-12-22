use crate::ai::domain::StructuredTextRequest;
use crate::credentials::SecureCredentialService;
use crate::error::AppError;
use crate::providers::channel::ChannelRole;
use crate::providers::AIProviderRegistry;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSession {
    pub id: String,
    pub title: String,
    pub research_enabled: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatAttachment {
    pub id: String,
    pub session_id: String,
    pub message_id: Option<String>,
    pub file_name: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub storage_path: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatSessionDetail {
    pub session: ChatSession,
    pub messages: Vec<ChatMessage>,
    pub attachments: Vec<ChatAttachment>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateChatSessionInput {
    pub title: Option<String>,
    pub research_enabled: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendChatMessageInput {
    pub session_id: String,
    pub content: String,
    pub research_enabled: Option<bool>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddChatAttachmentInput {
    pub session_id: String,
    pub source_path: String,
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn session_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatSession> {
    Ok(ChatSession {
        id: row.get(0)?,
        title: row.get(1)?,
        research_enabled: row.get::<_, i64>(2)? != 0,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
    })
}
fn message_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatMessage> {
    Ok(ChatMessage {
        id: row.get(0)?,
        session_id: row.get(1)?,
        role: row.get(2)?,
        content: row.get(3)?,
        created_at: row.get(4)?,
    })
}
fn attachment_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ChatAttachment> {
    Ok(ChatAttachment {
        id: row.get(0)?,
        session_id: row.get(1)?,
        message_id: row.get(2)?,
        file_name: row.get(3)?,
        mime_type: row.get(4)?,
        size_bytes: row.get(5)?,
        storage_path: row.get(6)?,
        created_at: row.get(7)?,
    })
}

pub fn create_session(
    connection: &Connection,
    input: CreateChatSessionInput,
) -> Result<ChatSessionDetail, AppError> {
    let id = Uuid::new_v4().to_string();
    let timestamp = now();
    let title = input
        .title
        .unwrap_or_else(|| "新的对话".to_owned())
        .trim()
        .to_owned();
    let title = if title.is_empty() {
        "新的对话"
    } else {
        title.as_str()
    };
    connection.execute("INSERT INTO chat_sessions(id,title,research_enabled,created_at,updated_at) VALUES (?1,?2,?3,?4,?4)", params![id, title, input.research_enabled.unwrap_or(false) as i64, timestamp])?;
    get_session(connection, &id)
}

pub fn list_sessions(connection: &Connection) -> Result<Vec<ChatSession>, AppError> {
    let mut statement = connection.prepare("SELECT id,title,research_enabled,created_at,updated_at FROM chat_sessions WHERE archived_at IS NULL AND id NOT LIKE 'image-chat:%' ORDER BY updated_at DESC")?;
    let rows = statement
        .query_map([], session_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn get_session(connection: &Connection, id: &str) -> Result<ChatSessionDetail, AppError> {
    let session = connection.query_row("SELECT id,title,research_enabled,created_at,updated_at FROM chat_sessions WHERE id=?1 AND archived_at IS NULL", [id], session_row).map_err(|_| AppError::new("NOT_FOUND", "errors.chatSessionNotFound", None))?;
    let mut messages_statement = connection.prepare("SELECT id,session_id,role,content,created_at FROM chat_messages WHERE session_id=?1 ORDER BY created_at,id")?;
    let messages = messages_statement
        .query_map([id], message_row)?
        .collect::<Result<Vec<_>, _>>()?;
    let mut attachments_statement = connection.prepare("SELECT id,session_id,message_id,file_name,mime_type,size_bytes,storage_path,created_at FROM chat_attachments WHERE session_id=?1 ORDER BY created_at,id")?;
    let attachments = attachments_statement
        .query_map([id], attachment_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ChatSessionDetail {
        session,
        messages,
        attachments,
    })
}

pub fn rename_session(
    connection: &Connection,
    id: &str,
    title: String,
) -> Result<ChatSession, AppError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(AppError::invalid_input("Chat title is required"));
    }
    let changed = connection.execute(
        "UPDATE chat_sessions SET title=?1,updated_at=?2 WHERE id=?3 AND archived_at IS NULL",
        params![title, now(), id],
    )?;
    if changed == 0 {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    connection
        .query_row(
            "SELECT id,title,research_enabled,created_at,updated_at FROM chat_sessions WHERE id=?1",
            [id],
            session_row,
        )
        .map_err(Into::into)
}

pub fn archive_session(connection: &Connection, id: &str) -> Result<(), AppError> {
    let changed = connection.execute(
        "UPDATE chat_sessions SET archived_at=?1,updated_at=?1 WHERE id=?2 AND archived_at IS NULL",
        params![now(), id],
    )?;
    if changed == 0 {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    Ok(())
}

pub fn restore_session(connection: &Connection, id: &str) -> Result<ChatSession, AppError> {
    let changed = connection.execute(
        "UPDATE chat_sessions SET archived_at=NULL,updated_at=?1 WHERE id=?2 AND archived_at IS NOT NULL",
        params![now(), id],
    )?;
    if changed == 0 {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    connection
        .query_row(
            "SELECT id,title,research_enabled,created_at,updated_at FROM chat_sessions WHERE id=?1",
            [id],
            session_row,
        )
        .map_err(Into::into)
}

pub fn list_archived_sessions(connection: &Connection) -> Result<Vec<ChatSession>, AppError> {
    let mut statement = connection.prepare("SELECT id,title,research_enabled,created_at,updated_at FROM chat_sessions WHERE archived_at IS NOT NULL AND id NOT LIKE 'image-chat:%' ORDER BY updated_at DESC")?;
    let rows = statement
        .query_map([], session_row)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn delete_session(connection: &Connection, id: &str) -> Result<(), AppError> {
    let changed = connection.execute("DELETE FROM chat_sessions WHERE id=?1", [id])?;
    if changed == 0 {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    Ok(())
}

fn generate_reply(
    connection: &Connection,
    credentials: &SecureCredentialService,
    session_id: &str,
    text: &str,
    model: Option<String>,
    research_enabled: Option<bool>,
) -> Result<ChatSessionDetail, AppError> {
    let channel = crate::providers::channel::ChannelRepository::new(connection)
        .default_for_role(ChannelRole::Text)?;
    let api_key = credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::text(&channel, api_key)?;
    let request = StructuredTextRequest {
        model: model
            .filter(|value| !value.trim().is_empty())
            .unwrap_or_else(|| channel.default_model.clone()),
        instructions: "Answer the user's request clearly and concisely. Respect the local operations context. Do not claim actions were performed, do not invent sources or metrics, and do not publish content. Return plain Markdown text.".to_owned(),
        input: text.to_owned(),
        schema_name: "chat_plain_text".to_owned(),
        schema: serde_json::json!({"type":"object","additionalProperties":false,"required":["answer"],"properties":{"answer":{"type":"string"}}}),
        max_output_tokens: 1800,
    };
    let result = tauri::async_runtime::block_on(provider.generate_structured(&request))?;
    let assistant = result
        .output
        .get("answer")
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .trim();
    if assistant.is_empty() {
        return Err(AppError::new(
            "INVALID_STRUCTURED_OUTPUT",
            "errors.aiStructuredOutputInvalid",
            None,
        ));
    }
    connection.execute("INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES (?1,?2,'assistant',?3,?4)", params![Uuid::new_v4().to_string(), session_id, assistant, now()])?;
    connection.execute("UPDATE chat_sessions SET research_enabled=COALESCE(?1,research_enabled),updated_at=?2 WHERE id=?3", params![research_enabled.map(|v| v as i64), now(), session_id])?;
    get_session(connection, session_id)
}

pub fn send_message(
    connection: &Connection,
    credentials: &SecureCredentialService,
    input: SendChatMessageInput,
) -> Result<ChatSessionDetail, AppError> {
    let text = input.content.trim();
    if text.is_empty() {
        return Err(AppError::invalid_input("Message is required"));
    }
    let exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_sessions WHERE id=?1 AND archived_at IS NULL)",
        [input.session_id.as_str()],
        |r| r.get(0),
    )?;
    if !exists {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    let timestamp = now();
    let user_id = Uuid::new_v4().to_string();
    connection.execute("INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES (?1,?2,'user',?3,?4)", params![user_id, input.session_id, text, timestamp])?;
    connection.execute(
        "UPDATE chat_attachments SET message_id=?1 WHERE session_id=?2 AND message_id IS NULL",
        params![user_id, input.session_id],
    )?;
    generate_reply(
        connection,
        credentials,
        &input.session_id,
        text,
        input.model,
        input.research_enabled,
    )
}

pub fn regenerate_last(
    connection: &Connection,
    credentials: &SecureCredentialService,
    session_id: &str,
    model: Option<String>,
    research_enabled: Option<bool>,
) -> Result<ChatSessionDetail, AppError> {
    let text: String = connection.query_row("SELECT content FROM chat_messages WHERE session_id=?1 AND role='user' ORDER BY created_at DESC, id DESC LIMIT 1", [session_id], |row| row.get(0)).map_err(|_| AppError::new("NOT_FOUND", "errors.chatMessageNotFound", None))?;
    generate_reply(
        connection,
        credentials,
        session_id,
        &text,
        model,
        research_enabled,
    )
}

pub fn append_assistant(
    connection: &Connection,
    session_id: &str,
    assistant: &str,
    research_enabled: Option<bool>,
) -> Result<ChatSessionDetail, AppError> {
    if assistant.trim().is_empty() {
        return Err(AppError::new(
            "INVALID_STRUCTURED_OUTPUT",
            "errors.aiStructuredOutputInvalid",
            None,
        ));
    }
    connection.execute(
        "INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES (?1,?2,'assistant',?3,?4)",
        params![Uuid::new_v4().to_string(), session_id, assistant.trim(), now()],
    )?;
    connection.execute(
        "UPDATE chat_sessions SET research_enabled=COALESCE(?1,research_enabled),updated_at=?2 WHERE id=?3",
        params![research_enabled.map(|v| v as i64), now(), session_id],
    )?;
    get_session(connection, session_id)
}

pub fn add_attachment(
    connection: &Connection,
    storage_root: &Path,
    input: AddChatAttachmentInput,
) -> Result<ChatSessionDetail, AppError> {
    let source = Path::new(input.source_path.trim());
    let metadata = source
        .metadata()
        .map_err(|_| AppError::invalid_input("Attachment file cannot be read"))?;
    if !metadata.is_file() || metadata.len() > 20 * 1024 * 1024 {
        return Err(AppError::invalid_input(
            "Attachment must be a file smaller than 20 MB",
        ));
    }
    let file_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("attachment");
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(
        extension.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "txt" | "md" | "pdf"
    ) {
        return Err(AppError::invalid_input("Unsupported attachment type"));
    }
    let exists: bool = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM chat_sessions WHERE id=?1 AND archived_at IS NULL)",
        [&input.session_id],
        |row| row.get(0),
    )?;
    if !exists {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.chatSessionNotFound",
            None,
        ));
    }
    let attachment_id = Uuid::new_v4().to_string();
    let directory = storage_root.join("chat").join("attachments");
    fs::create_dir_all(&directory)?;
    let destination = directory.join(format!("{attachment_id}.{extension}"));
    fs::copy(source, &destination)?;
    let mime_type = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        "md" => "text/markdown",
        _ => "text/plain",
    };
    connection.execute("INSERT INTO chat_attachments(id,session_id,message_id,file_name,mime_type,size_bytes,storage_path,created_at) VALUES (?1,?2,NULL,?3,?4,?5,?6,?7)", params![attachment_id, input.session_id, file_name, mime_type, metadata.len() as i64, destination.to_string_lossy(), now()])?;
    get_session(connection, &input.session_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::run_migrations;

    #[test]
    fn session_round_trip_and_archive() {
        let mut db = Connection::open_in_memory().unwrap();
        run_migrations(&mut db).unwrap();
        let created = create_session(
            &db,
            CreateChatSessionInput {
                title: Some("选题".into()),
                research_enabled: Some(false),
            },
        )
        .unwrap();
        let updated = {
            let user_id = Uuid::new_v4().to_string();
            db.execute("INSERT INTO chat_messages(id,session_id,role,content,created_at) VALUES (?1,?2,'user',?3,?4)", params![user_id, created.session.id, "杭州美妆获客", now()]).unwrap();
            append_assistant(&db, &created.session.id, "测试响应", Some(true)).unwrap()
        };
        assert_eq!(updated.messages.len(), 2);
        assert!(updated.session.research_enabled);
        archive_session(&db, &created.session.id).unwrap();
        assert!(list_sessions(&db).unwrap().is_empty());
        assert_eq!(list_archived_sessions(&db).unwrap().len(), 1);
        let restored = restore_session(&db, &created.session.id).unwrap();
        assert_eq!(restored.id, created.session.id);
        assert_eq!(list_sessions(&db).unwrap().len(), 1);
    }

    #[test]
    fn attachment_is_validated_copied_and_related_to_session() {
        let mut db = Connection::open_in_memory().unwrap();
        run_migrations(&mut db).unwrap();
        let created = create_session(
            &db,
            CreateChatSessionInput {
                title: Some("附件".into()),
                research_enabled: Some(false),
            },
        )
        .unwrap();
        let root =
            crate::database::test_data_root().join(format!("chat-attachment-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        let source = root.join("brief.md");
        fs::write(&source, "# brief").unwrap();
        let detail = add_attachment(
            &db,
            &root,
            AddChatAttachmentInput {
                session_id: created.session.id.clone(),
                source_path: source.to_string_lossy().into_owned(),
            },
        )
        .unwrap();
        assert_eq!(detail.attachments.len(), 1);
        assert_eq!(detail.attachments[0].file_name, "brief.md");
        assert!(Path::new(&detail.attachments[0].storage_path).exists());
        let invalid = root.join("secret.exe");
        fs::write(&invalid, "no").unwrap();
        assert!(add_attachment(
            &db,
            &root,
            AddChatAttachmentInput {
                session_id: created.session.id,
                source_path: invalid.to_string_lossy().into_owned()
            }
        )
        .is_err());
    }
}
