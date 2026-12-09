use crate::{
    acquisition::{
        domain::{CreateSocialPostInput, SocialPost, SocialPostDetail, UpdateSocialPostInput},
        repository::SocialPostRepository,
    },
    error::AppError,
};
use rusqlite::Connection;

pub struct SocialPostService;

impl SocialPostService {
    pub fn create_draft(
        connection: &Connection,
        input: CreateSocialPostInput,
    ) -> Result<SocialPostDetail, AppError> {
        input.validate()?;
        SocialPostRepository::new(connection).create(
            input.platform,
            input.title.trim(),
            input.body.trim(),
            trim_optional(input.cta.as_deref()),
            trim_optional(input.topic.as_deref()),
            trim_optional(input.content_goal.as_deref()),
            trim_optional(input.style.as_deref()),
            input.source_type,
        )
    }

    pub fn save_draft(
        connection: &Connection,
        input: UpdateSocialPostInput,
    ) -> Result<SocialPostDetail, AppError> {
        input.validate()?;
        SocialPostRepository::new(connection).update_draft(
            &input.id,
            input.title.trim(),
            input.body.trim(),
            trim_optional(input.cta.as_deref()),
            trim_optional(input.topic.as_deref()),
            trim_optional(input.content_goal.as_deref()),
            trim_optional(input.style.as_deref()),
            input.source_type,
        )
    }

    pub fn add_title_variant(
        connection: &Connection,
        post_id: &str,
        content: &str,
    ) -> Result<SocialPostDetail, AppError> {
        crate::acquisition::domain::validate_text(content, "content", true, 240)?;
        SocialPostRepository::new(connection).add_title_variant(post_id, content.trim())
    }

    pub fn select_title_variant(
        connection: &Connection,
        post_id: &str,
        variant_id: &str,
    ) -> Result<SocialPostDetail, AppError> {
        SocialPostRepository::new(connection).select_title_variant(post_id, variant_id)
    }

    pub fn list(connection: &Connection) -> Result<Vec<SocialPost>, AppError> {
        SocialPostRepository::new(connection).list()
    }

    pub fn get(connection: &Connection, id: &str) -> Result<SocialPostDetail, AppError> {
        SocialPostRepository::new(connection).get(id)
    }
}

fn trim_optional(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}
