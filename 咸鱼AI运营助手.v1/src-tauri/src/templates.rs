use crate::error::AppError;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateLibrary {
    pub id: String,
    pub name: String,
    pub sort_order: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateLibraryInput {
    pub id: Option<String>,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentTemplate {
    pub id: String,
    pub title: String,
    pub platform: String,
    pub body: String,
    pub library_id: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentTemplateInput {
    pub id: Option<String>,
    pub title: String,
    pub platform: String,
    pub body: String,
    pub library_id: Option<String>,
}

fn validate(input: &ContentTemplateInput) -> Result<(), AppError> {
    if input.title.trim().is_empty() {
        return Err(AppError::invalid_input("Template title is required"));
    }
    if !matches!(
        input.platform.as_str(),
        "xiaohongshu" | "xianyu" | "private_circle"
    ) {
        return Err(AppError::invalid_input("Unsupported template platform"));
    }
    Ok(())
}

fn map(row: &rusqlite::Row<'_>) -> rusqlite::Result<ContentTemplate> {
    Ok(ContentTemplate {
        id: row.get(0)?,
        title: row.get(1)?,
        platform: row.get(2)?,
        body: row.get(3)?,
        library_id: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

pub fn list(connection: &Connection) -> Result<Vec<ContentTemplate>, AppError> {
    let mut statement = connection.prepare("SELECT id,title,platform,body,library_id,created_at,updated_at FROM content_templates ORDER BY updated_at DESC")?;
    let rows = statement
        .query_map([], map)?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save(
    connection: &Connection,
    input: ContentTemplateInput,
) -> Result<ContentTemplate, AppError> {
    validate(&input)?;
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    let library_id = input
        .library_id
        .or_else(|| Some("default-library".to_owned()));
    connection.execute("INSERT INTO content_templates(id,title,platform,body,library_id,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET title=excluded.title,platform=excluded.platform,body=excluded.body,library_id=excluded.library_id,updated_at=excluded.updated_at", params![id, input.title.trim(), input.platform, input.body, library_id])?;
    connection.query_row("SELECT id,title,platform,body,library_id,created_at,updated_at FROM content_templates WHERE id=?1", [id], map).map_err(Into::into)
}

pub fn delete(connection: &Connection, id: &str) -> Result<(), AppError> {
    let count = connection.execute("DELETE FROM content_templates WHERE id=?1", [id])?;
    if count == 0 {
        return Err(AppError::new("NOT_FOUND", "errors.templateNotFound", None));
    }
    Ok(())
}

pub fn list_libraries(connection: &Connection) -> Result<Vec<TemplateLibrary>, AppError> {
    let mut statement = connection.prepare("SELECT id,name,sort_order,created_at,updated_at FROM template_libraries ORDER BY sort_order,name")?;
    let rows = statement
        .query_map([], |row| {
            Ok(TemplateLibrary {
                id: row.get(0)?,
                name: row.get(1)?,
                sort_order: row.get(2)?,
                created_at: row.get(3)?,
                updated_at: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn save_library(
    connection: &Connection,
    input: TemplateLibraryInput,
) -> Result<TemplateLibrary, AppError> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err(AppError::invalid_input("Library name is required"));
    }
    let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
    connection.execute("INSERT INTO template_libraries(id,name,sort_order,created_at,updated_at) VALUES (?1,?2,COALESCE((SELECT MAX(sort_order)+1 FROM template_libraries),0),strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(id) DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at", params![id,name])?;
    connection
        .query_row(
            "SELECT id,name,sort_order,created_at,updated_at FROM template_libraries WHERE id=?1",
            [id],
            |row| {
                Ok(TemplateLibrary {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    sort_order: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            },
        )
        .map_err(Into::into)
}

pub fn delete_library(connection: &Connection, id: &str) -> Result<(), AppError> {
    if id == "default-library" {
        return Err(AppError::invalid_input("Default library cannot be deleted"));
    }
    let changed = connection.execute("DELETE FROM template_libraries WHERE id=?1", [id])?;
    if changed == 0 {
        return Err(AppError::new(
            "NOT_FOUND",
            "errors.templateLibraryNotFound",
            None,
        ));
    }
    Ok(())
}

pub fn copy(
    connection: &Connection,
    id: &str,
    target_library_id: Option<String>,
) -> Result<ContentTemplate, AppError> {
    let source = connection
        .query_row(
            "SELECT title,platform,body,library_id FROM content_templates WHERE id=?1",
            [id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, Option<String>>(3)?,
                ))
            },
        )
        .map_err(|_| AppError::new("NOT_FOUND", "errors.templateNotFound", None))?;
    save(
        connection,
        ContentTemplateInput {
            id: None,
            title: format!("{}（副本）", source.0),
            platform: source.1,
            body: source.2,
            library_id: target_library_id.or(source.3),
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn template_input_rejects_unknown_platform() {
        let error = validate(&ContentTemplateInput {
            id: None,
            title: "x".into(),
            platform: "unknown".into(),
            body: String::new(),
            library_id: None,
        })
        .unwrap_err();
        assert_eq!(error.code, "INVALID_INPUT");
    }
}
