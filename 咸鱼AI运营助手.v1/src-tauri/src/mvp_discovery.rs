use crate::{
    discovery::search::{SearchOutput, SearchPost},
    error::AppError,
};
use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Deserialize)]
struct StoredOutput {
    posts: Vec<SearchPost>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedDiscoveryPost {
    pub id: String,
    pub run_id: String,
    pub post: SearchPost,
    pub created_at: String,
    pub post_index: usize,
    pub topic: String,
}

pub fn save_run(
    db: &Connection,
    topic: &str,
    platform: &str,
    time_window: &str,
    output: &SearchOutput,
) -> Result<String, AppError> {
    if !matches!(platform, "xiaohongshu" | "xianyu") || topic.trim().is_empty() {
        return Err(AppError::invalid_input("选题和平台不能为空"));
    }
    let id = Uuid::new_v4().to_string();
    db.execute("INSERT INTO mvp_discovery_runs(id,topic,platform,time_window,output_json,created_at) VALUES(?1,?2,?3,?4,?5,?6)", params![id, topic.trim(), platform, time_window, serde_json::to_string(output).map_err(|_| AppError::invalid_input("搜索结果无法保存"))?, Utc::now().to_rfc3339()])?;
    Ok(id)
}

pub fn save_selection(
    db: &Connection,
    run_id: &str,
    post_indices: &[usize],
) -> Result<Vec<SavedDiscoveryPost>, AppError> {
    if post_indices.is_empty() || post_indices.len() > 1000 {
        return Err(AppError::invalid_input("请选择1到1000条结果"));
    }
    let raw: String = db.query_row(
        "SELECT output_json FROM mvp_discovery_runs WHERE id=?1",
        [run_id],
        |r| r.get(0),
    )?;
    let output: StoredOutput =
        serde_json::from_str(&raw).map_err(|_| AppError::invalid_input("搜索记录无法读取"))?;
    let posts = post_indices
        .iter()
        .map(|index| {
            output
                .posts
                .get(*index)
                .filter(|post| post.url.is_some())
                .map(|post| (*index, post))
                .ok_or_else(|| AppError::invalid_input("选择的搜索结果不存在"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let transaction = db.unchecked_transaction()?;
    let mut identities = list_selections(db)?
        .iter()
        .filter_map(|s| s.post.url.as_deref().and_then(post_identity))
        .collect::<std::collections::HashSet<_>>();
    for (post_index, post) in posts {
        let identity = post
            .url
            .as_deref()
            .and_then(post_identity)
            .ok_or_else(|| AppError::invalid_input("原帖链接无效"))?;
        if !identities.insert(identity) {
            continue;
        }
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        transaction.execute("INSERT INTO mvp_discovery_selections(id,run_id,post_index,url,created_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(url) DO NOTHING", params![id,run_id,post_index as i64,post.url.as_deref().unwrap_or(""),now])?;
    }
    transaction.commit()?;
    list_selections(db)
}

pub fn validated_post_url(value: &str) -> Result<reqwest::Url, AppError> {
    let url =
        reqwest::Url::parse(value).map_err(|_| AppError::invalid_input("暂无有效原文链接"))?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || !matches!(
            url.host_str(),
            Some("www.xiaohongshu.com" | "www.goofish.com" | "ark.xiaohongshu.com")
        )
    {
        return Err(AppError::invalid_input(
            "原文链接必须是可信平台的 HTTPS 地址",
        ));
    }
    Ok(url)
}

pub(crate) fn post_identity(value: &str) -> Option<String> {
    let url = validated_post_url(value).ok()?;
    let parts: Vec<_> = url.path().trim_matches('/').split('/').collect();
    if url.host_str() == Some("www.xiaohongshu.com")
        && parts.len() == 2
        && matches!(parts[0], "explore" | "search_result")
    {
        return Some(format!("xiaohongshu:{}", parts[1]));
    }
    if url.host_str() == Some("www.goofish.com") && url.path() == "/item" {
        if let Some((_, id)) = url.query_pairs().find(|(key, _)| key == "id") {
            return Some(format!("xianyu:{id}"));
        }
    }
    Some(value.to_owned())
}

pub fn selection(db: &Connection, id: &str) -> Result<SavedDiscoveryPost, AppError> {
    list_selections(db)?
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| AppError::invalid_input("选题已移除，请刷新列表"))
}

pub fn enrich(
    db: &Connection,
    id: &str,
    visible: &serde_json::Value,
) -> Result<SavedDiscoveryPost, AppError> {
    let current = selection(db, id)?;
    if visible["state"] != "visible" {
        return Ok(current);
    }
    let original = current.post.url.as_deref().and_then(post_identity);
    if original.is_none() || original != visible["url"].as_str().and_then(post_identity) {
        return Err(AppError::invalid_input(
            "浏览器当前页面与选题不一致，未保存正文",
        ));
    }
    let raw: String = db.query_row(
        "SELECT output_json FROM mvp_discovery_runs WHERE id=?1",
        [&current.run_id],
        |r| r.get(0),
    )?;
    let mut output: serde_json::Value =
        serde_json::from_str(&raw).map_err(|_| AppError::invalid_input("搜索记录无法读取"))?;
    let post = &mut output["posts"][current.post_index];
    let title = visible["title"].as_str().unwrap_or("").trim();
    let body = visible["body"].as_str().unwrap_or("").trim();
    if !title.is_empty() {
        post["title"] = title.into();
    }
    // A repeated heading alone is not evidence of body content.
    if !body.is_empty() && body != title && body != current.post.title {
        post["rawBody"] = body.into();
        post["summary"] = body.chars().take(500).collect::<String>().into();
        post["bodyReadAt"] = Utc::now().to_rfc3339().into();
    }
    if let Some(tags) = visible["tags"].as_array().filter(|tags| !tags.is_empty()) {
        post["visibleTags"] = serde_json::json!(tags
            .iter()
            .filter_map(|tag| tag.as_str())
            .take(50)
            .collect::<Vec<_>>());
    }
    if let Some(label) = visible["publishedLabel"]
        .as_str()
        .filter(|v| !v.trim().is_empty())
    {
        post["publishedLabel"] = label.into();
        if let Some(date) = crate::discovery::search::parse_published_time(label, Utc::now()) {
            post["publishedAt"] = date.into();
            post["timeStatus"] = serde_json::Value::Null;
        }
    }
    db.execute(
        "UPDATE mvp_discovery_runs SET output_json=?1 WHERE id=?2",
        params![output.to_string(), current.run_id],
    )?;
    selection(db, id)
}

pub fn list_selections(db: &Connection) -> Result<Vec<SavedDiscoveryPost>, AppError> {
    let mut stmt = db.prepare("SELECT s.id,s.run_id,s.created_at,r.output_json,s.post_index,r.topic FROM mvp_discovery_selections s JOIN mvp_discovery_runs r ON r.id=s.run_id ORDER BY s.created_at DESC")?;
    let rows = stmt
        .query_map([], |row| {
            let output: String = row.get(3)?;
            let index: usize = row.get::<_, i64>(4)? as usize;
            let parsed: StoredOutput =
                serde_json::from_str(&output).map_err(|_| rusqlite::Error::InvalidQuery)?;
            let post = parsed
                .posts
                .get(index)
                .cloned()
                .ok_or(rusqlite::Error::InvalidQuery)?;
            Ok(SavedDiscoveryPost {
                id: row.get(0)?,
                run_id: row.get(1)?,
                created_at: row.get(2)?,
                post_index: index,
                topic: row.get(5)?,
                post,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

pub fn delete_selection(db: &Connection, id: &str) -> Result<(), AppError> {
    db.execute("DELETE FROM mvp_discovery_selections WHERE id=?1", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests;
