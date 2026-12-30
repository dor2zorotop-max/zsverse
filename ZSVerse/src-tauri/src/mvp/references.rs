use super::*;
use crate::discovery::search::SearchPost;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reference {
    pub run_id: String,
    pub post_index: usize,
    pub selection_id: Option<String>,
    pub post: SearchPost,
}

pub fn parse(value: &str) -> Result<Vec<Reference>, AppError> {
    if value.len() > 150_000 {
        return Err(AppError::invalid_input("参考内容过长"));
    }
    let refs: Vec<Reference> =
        serde_json::from_str(value).map_err(|_| AppError::invalid_input("参考选题无法读取"))?;
    if !(1..=3).contains(&refs.len()) {
        return Err(AppError::invalid_input("请选择1到3条参考选题"));
    }
    Ok(refs)
}

// Resolve the immutable search snapshot locally. UI-provided body text never
// substitutes for collected content. Runs survive removal from saved selections.
pub fn resolve(db: &Connection, value: &str) -> Result<String, AppError> {
    let mut refs = parse(value)?;
    let mut seen = std::collections::HashSet::new();
    for reference in &mut refs {
        let raw: String = db.query_row(
            "SELECT output_json FROM mvp_discovery_runs WHERE id=?1",
            [&reference.run_id],
            |r| r.get(0),
        )?;
        let output: serde_json::Value =
            serde_json::from_str(&raw).map_err(|_| AppError::invalid_input("搜索记录无法读取"))?;
        reference.post = serde_json::from_value(
            output["posts"]
                .get(reference.post_index)
                .cloned()
                .ok_or_else(|| AppError::invalid_input("参考选题不存在"))?,
        )
        .map_err(|_| AppError::invalid_input("参考选题无法读取"))?;
        if !seen.insert(reference.post.url.clone()) {
            return Err(AppError::invalid_input("不能重复选择同一篇参考"));
        }
        reference.selection_id = db
            .query_row(
                "SELECT id FROM mvp_discovery_selections WHERE run_id=?1 AND post_index=?2",
                params![reference.run_id, reference.post_index as i64],
                |r| r.get(0),
            )
            .optional()?;
    }
    serde_json::to_string(&refs).map_err(|_| AppError::invalid_input("参考选题无法读取"))
}

pub fn prompt(value: &str) -> Result<serde_json::Value, AppError> {
    Ok(json!(parse(value)?.iter().map(|reference| {
        let post = &reference.post;
        json!({"title":post.title,"tags":post.visible_tags,"summary":if post.summary == post.title { "" } else { &post.summary },"body":post.raw_body,"bodyAvailable":post.raw_body.as_deref().is_some_and(|body|!body.trim().is_empty()),"source":post.source,"url":post.url,"platform":post.platform,"publishedAt":post.published_at,"publishedLabel":post.published_label,"retrievedAt":post.retrieved_at})
    }).collect::<Vec<_>>()))
}
