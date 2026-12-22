use crate::{
    acquisition::domain::{
        ContentSourceType, SocialPost, SocialPostDetail, SocialPostStatus, SocialPostVariant,
        SocialPostVariantType, TargetPlatform,
    },
    error::AppError,
};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

pub struct SocialPostRepository<'a> {
    connection: &'a Connection,
}

impl<'a> SocialPostRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create(
        &self,
        platform: TargetPlatform,
        title: &str,
        body: &str,
        cta: Option<&str>,
        topic: Option<&str>,
        content_goal: Option<&str>,
        style: Option<&str>,
        source_type: ContentSourceType,
    ) -> Result<SocialPostDetail, AppError> {
        let id = Uuid::new_v4().to_string();
        let variant_id = Uuid::new_v4().to_string();
        let transaction = if self.connection.is_autocommit() {
            Some(self.connection.unchecked_transaction()?)
        } else {
            None
        };
        self.connection.execute(
            r#"INSERT INTO social_posts
                 (id, platform, title, body, cta, topic, content_goal, style, source_type, status,
                  created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                id,
                platform.as_str(),
                title,
                body,
                cta,
                topic,
                content_goal,
                style,
                source_type.as_str()
            ],
        )?;
        self.connection.execute(
            r#"INSERT INTO social_post_variants
                 (id, social_post_id, variant_type, content, sort_order, is_selected, created_at)
               VALUES (?1, ?2, ?3, ?4, 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![variant_id, id, SocialPostVariantType::Title.as_str(), title],
        )?;
        if let Some(transaction) = transaction {
            transaction.commit()?;
        }
        self.get(&id)
    }

    pub fn get(&self, id: &str) -> Result<SocialPostDetail, AppError> {
        let post = self
            .connection
            .query_row(
                r#"SELECT id, platform, title, body, cta, topic, content_goal, style,
                      source_type, status, created_at, updated_at, published_at
               FROM social_posts WHERE id = ?1"#,
                [id],
                map_post,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::new("NOT_FOUND", "errors.socialPostNotFound", None)
                }
                other => other.into(),
            })?;
        let variants = self.list_variants(id)?;
        Ok(SocialPostDetail { post, variants })
    }

    pub fn list(&self) -> Result<Vec<SocialPost>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, platform, title, body, cta, topic, content_goal, style,
                      source_type, status, created_at, updated_at, published_at
               FROM social_posts ORDER BY updated_at DESC"#,
        )?;
        let posts = statement
            .query_map([], map_post)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(posts)
    }

    pub fn update_draft(
        &self,
        id: &str,
        title: &str,
        body: &str,
        cta: Option<&str>,
        topic: Option<&str>,
        content_goal: Option<&str>,
        style: Option<&str>,
        source_type: ContentSourceType,
    ) -> Result<SocialPostDetail, AppError> {
        let transaction = if self.connection.is_autocommit() {
            Some(self.connection.unchecked_transaction()?)
        } else {
            None
        };
        let status: Option<String> = self
            .connection
            .query_row(
                "SELECT status FROM social_posts WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .optional()?;
        match status.as_deref() {
            None => {
                return Err(AppError::new(
                    "NOT_FOUND",
                    "errors.socialPostNotFound",
                    None,
                ))
            }
            Some("draft") => {}
            Some(_) => {
                return Err(AppError::invalid_input(
                    "Only draft social posts can be edited",
                ))
            }
        }
        self.connection.execute(
            r#"UPDATE social_posts
               SET title = ?2, body = ?3, cta = ?4, topic = ?5, content_goal = ?6,
                   style = ?7, source_type = ?8, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                id,
                title,
                body,
                cta,
                topic,
                content_goal,
                style,
                source_type.as_str()
            ],
        )?;
        self.connection.execute(
            r#"UPDATE social_post_variants SET content = ?2
               WHERE social_post_id = ?1 AND variant_type = 'title' AND is_selected = 1"#,
            params![id, title],
        )?;
        if let Some(transaction) = transaction {
            transaction.commit()?;
        }
        self.get(id)
    }

    pub fn list_variants(&self, social_post_id: &str) -> Result<Vec<SocialPostVariant>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, social_post_id, variant_type, content, sort_order, is_selected, created_at
               FROM social_post_variants WHERE social_post_id = ?1 ORDER BY sort_order, created_at"#,
        )?;
        let variants = statement
            .query_map([social_post_id], map_variant)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(variants)
    }

    pub fn add_title_variant(
        &self,
        social_post_id: &str,
        content: &str,
    ) -> Result<SocialPostDetail, AppError> {
        let transaction = self.connection.unchecked_transaction()?;
        let status: Option<String> = transaction
            .query_row(
                "SELECT status FROM social_posts WHERE id = ?1",
                [social_post_id],
                |row| row.get(0),
            )
            .optional()?;
        match status.as_deref() {
            None => {
                return Err(AppError::new(
                    "NOT_FOUND",
                    "errors.socialPostNotFound",
                    None,
                ))
            }
            Some("draft") => {}
            Some(_) => {
                return Err(AppError::invalid_input(
                    "Only draft social posts can be edited",
                ))
            }
        }
        let next_order: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM social_post_variants WHERE social_post_id = ?1 AND variant_type = 'title'",
            [social_post_id],
            |row| row.get(0),
        )?;
        transaction.execute(
            r#"INSERT INTO social_post_variants
                 (id, social_post_id, variant_type, content, sort_order, is_selected, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                Uuid::new_v4().to_string(),
                social_post_id,
                SocialPostVariantType::Title.as_str(),
                content,
                next_order
            ],
        )?;
        transaction.commit()?;
        self.get(social_post_id)
    }

    pub fn select_title_variant(
        &self,
        social_post_id: &str,
        variant_id: &str,
    ) -> Result<SocialPostDetail, AppError> {
        let transaction = self.connection.unchecked_transaction()?;
        let status: Option<String> = transaction
            .query_row(
                "SELECT status FROM social_posts WHERE id = ?1",
                [social_post_id],
                |row| row.get(0),
            )
            .optional()?;
        match status.as_deref() {
            None => {
                return Err(AppError::new(
                    "NOT_FOUND",
                    "errors.socialPostNotFound",
                    None,
                ))
            }
            Some("draft") => {}
            Some(_) => {
                return Err(AppError::invalid_input(
                    "Only draft social posts can be edited",
                ))
            }
        }
        let content: Option<String> = transaction
            .query_row(
                "SELECT content FROM social_post_variants WHERE id = ?1 AND social_post_id = ?2 AND variant_type = 'title'",
                params![variant_id, social_post_id],
                |row| row.get(0),
            )
            .optional()?;
        let content = content
            .ok_or_else(|| AppError::new("NOT_FOUND", "errors.socialPostVariantNotFound", None))?;
        transaction.execute(
            "UPDATE social_post_variants SET is_selected = 0 WHERE social_post_id = ?1 AND variant_type = 'title'",
            [social_post_id],
        )?;
        transaction.execute(
            "UPDATE social_post_variants SET is_selected = 1 WHERE id = ?1",
            [variant_id],
        )?;
        transaction.execute(
            "UPDATE social_posts SET title = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            params![social_post_id, content],
        )?;
        transaction.commit()?;
        self.get(social_post_id)
    }
}

fn map_post(row: &rusqlite::Row<'_>) -> rusqlite::Result<SocialPost> {
    Ok(SocialPost {
        id: row.get(0)?,
        platform: parse_platform(&row.get::<_, String>(1)?)?,
        title: row.get(2)?,
        body: row.get(3)?,
        cta: row.get(4)?,
        topic: row.get(5)?,
        content_goal: row.get(6)?,
        style: row.get(7)?,
        source_type: parse_source_type(&row.get::<_, String>(8)?)?,
        status: parse_status(&row.get::<_, String>(9)?)?,
        created_at: row.get(10)?,
        updated_at: row.get(11)?,
        published_at: row.get(12)?,
    })
}

fn map_variant(row: &rusqlite::Row<'_>) -> rusqlite::Result<SocialPostVariant> {
    Ok(SocialPostVariant {
        id: row.get(0)?,
        social_post_id: row.get(1)?,
        variant_type: match row.get::<_, String>(2)?.as_str() {
            "title" => SocialPostVariantType::Title,
            _ => return Err(rusqlite::Error::InvalidQuery),
        },
        content: row.get(3)?,
        sort_order: row.get(4)?,
        is_selected: row.get::<_, i64>(5)? == 1,
        created_at: row.get(6)?,
    })
}

fn parse_platform(value: &str) -> rusqlite::Result<TargetPlatform> {
    match value {
        "xianyu" => Ok(TargetPlatform::Xianyu),
        "xiaohongshu" => Ok(TargetPlatform::Xiaohongshu),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_source_type(value: &str) -> rusqlite::Result<ContentSourceType> {
    match value {
        "daily_plan" => Ok(ContentSourceType::DailyPlan),
        "manual_topic" => Ok(ContentSourceType::ManualTopic),
        "trend_research" => Ok(ContentSourceType::TrendResearch),
        "performance_feedback" => Ok(ContentSourceType::PerformanceFeedback),
        "ai_expansion" => Ok(ContentSourceType::AiExpansion),
        "existing_content" => Ok(ContentSourceType::ExistingContent),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_status(value: &str) -> rusqlite::Result<SocialPostStatus> {
    match value {
        "draft" => Ok(SocialPostStatus::Draft),
        "reviewed" => Ok(SocialPostStatus::Reviewed),
        "ready" => Ok(SocialPostStatus::Ready),
        "published" => Ok(SocialPostStatus::Published),
        "archived" => Ok(SocialPostStatus::Archived),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        acquisition::{
            domain::{ContentSourceType, TargetPlatform},
            service::SocialPostService,
        },
        database::run_migrations,
    };

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
    }

    #[test]
    fn social_post_create_read_and_update() {
        let connection = connection();
        let detail = SocialPostService::create_draft(
            &connection,
            crate::acquisition::domain::CreateSocialPostInput {
                platform: TargetPlatform::Xiaohongshu,
                title: "Initial title".to_owned(),
                body: "A body that is long enough for validation".to_owned(),
                cta: Some("Contact me".to_owned()),
                topic: Some("Topic".to_owned()),
                content_goal: Some("Inquiry".to_owned()),
                style: Some("Practical".to_owned()),
                source_type: ContentSourceType::ManualTopic,
            },
        )
        .unwrap();
        assert_eq!(detail.post.status, SocialPostStatus::Draft);
        assert_eq!(detail.post.platform, TargetPlatform::Xiaohongshu);
        assert_eq!(detail.variants.len(), 1);
        assert!(detail.variants[0].is_selected);

        let updated = SocialPostService::save_draft(
            &connection,
            crate::acquisition::domain::UpdateSocialPostInput {
                id: detail.post.id.clone(),
                title: "Updated title".to_owned(),
                body: "Updated body that remains long enough".to_owned(),
                cta: None,
                topic: None,
                content_goal: None,
                style: None,
                source_type: ContentSourceType::PerformanceFeedback,
            },
        )
        .unwrap();
        assert_eq!(updated.post.title, "Updated title");
        assert_eq!(
            updated.post.source_type,
            ContentSourceType::PerformanceFeedback
        );
        assert_eq!(updated.variants[0].content, "Updated title");
    }

    #[test]
    fn title_variants_keep_one_selected() {
        let connection = connection();
        let detail = SocialPostService::create_draft(
            &connection,
            crate::acquisition::domain::CreateSocialPostInput {
                platform: TargetPlatform::Xiaohongshu,
                title: "Title A".to_owned(),
                body: "A body that is long enough for validation".to_owned(),
                cta: None,
                topic: None,
                content_goal: None,
                style: None,
                source_type: ContentSourceType::DailyPlan,
            },
        )
        .unwrap();
        let post_id = detail.post.id.clone();
        let with_variant =
            SocialPostService::add_title_variant(&connection, &post_id, "Title B").unwrap();
        let second_id = with_variant
            .variants
            .iter()
            .find(|variant| variant.content == "Title B")
            .unwrap()
            .id
            .clone();
        let selected =
            SocialPostService::select_title_variant(&connection, &post_id, &second_id).unwrap();
        assert_eq!(selected.post.title, "Title B");
        assert_eq!(
            selected
                .variants
                .iter()
                .filter(|variant| variant.is_selected)
                .count(),
            1
        );
        assert!(
            selected
                .variants
                .iter()
                .find(|variant| variant.id == second_id)
                .unwrap()
                .is_selected
        );
    }
}
