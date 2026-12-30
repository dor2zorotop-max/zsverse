use super::domain::{validate_text, ContentSourceType, TargetPlatform};
use crate::{
    error::AppError,
    research::{domain::ResearchSessionStatus, repository::ResearchRepository},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcquisitionCandidate {
    pub id: String,
    pub daily_plan_id: String,
    pub platform: TargetPlatform,
    pub topic: String,
    pub service_type: Option<String>,
    pub source_type: ContentSourceType,
    pub research_session_id: Option<String>,
    pub result_ids: Vec<String>,
    pub content_goal: Option<String>,
    pub draft_id: Option<String>,
    pub product_id: Option<String>,
    pub social_post_id: Option<String>,
    pub feedback_recommendation_id: Option<String>,
    pub is_exploration: bool,
    pub social_publish_status: Option<crate::social_publishing::domain::SocialPublishStatus>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AddCandidateInput {
    pub platform: TargetPlatform,
    pub topic: String,
    pub content_goal: Option<String>,
    pub research_session_id: Option<String>,
    #[serde(default)]
    pub result_ids: Vec<String>,
}

pub fn add(
    connection: &Connection,
    input: AddCandidateInput,
) -> Result<AcquisitionCandidate, AppError> {
    validate_text(&input.topic, "topic", true, 500)?;
    validate_text(
        input.content_goal.as_deref().unwrap_or_default(),
        "contentGoal",
        false,
        500,
    )?;
    if let Some(session_id) = &input.research_session_id {
        let research = ResearchRepository::new(connection);
        let session = research.get_session(session_id)?;
        let results = research.list_results(session_id)?;
        let unique: std::collections::HashSet<_> = input.result_ids.iter().collect();
        if session.status != ResearchSessionStatus::Completed
            || unique.is_empty()
            || unique.len() > 20
            || unique.len() != input.result_ids.len()
            || !unique.iter().all(|id| results.iter().any(|r| &r.id == *id))
        {
            return Err(AppError::invalid_input(
                "Invalid candidate research sources",
            ));
        }
    } else if !input.result_ids.is_empty() {
        return Err(AppError::invalid_input(
            "Sources require a research session",
        ));
    }
    let transaction = if connection.is_autocommit() {
        Some(connection.unchecked_transaction()?)
    } else {
        None
    };
    let tx = connection;
    let id = uuid::Uuid::new_v4().to_string();
    let plan_id = uuid::Uuid::new_v4().to_string();
    tx.execute("INSERT OR IGNORE INTO daily_plans(id,plan_date,target_count,status,notes,created_at,updated_at) VALUES (?1,date('now','localtime'),1,'draft','',strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'))", [&plan_id])?;
    let plan_id: String = tx.query_row(
        "SELECT id FROM daily_plans WHERE plan_date=date('now','localtime')",
        [],
        |r| r.get(0),
    )?;
    let count: i64 = tx.query_row("SELECT (SELECT COUNT(*) FROM daily_plan_items WHERE daily_plan_id=?1)+(SELECT COUNT(*) FROM acquisition_plan_candidates WHERE daily_plan_id=?1)", [&plan_id], |r|r.get(0))?;
    if count >= 30 {
        return Err(AppError::invalid_input("Daily plan limit is 30"));
    }
    let source = if input.research_session_id.is_some() {
        ContentSourceType::TrendResearch
    } else {
        ContentSourceType::ManualTopic
    };
    tx.execute("INSERT INTO acquisition_plan_candidates(id,daily_plan_id,platform,topic,source_type,research_session_id,content_goal,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,strftime('%Y-%m-%dT%H:%M:%fZ','now'))", params![id,plan_id,input.platform.as_str(),input.topic.trim(),source.as_str(),input.research_session_id,input.content_goal])?;
    for result in &input.result_ids {
        tx.execute(
            "INSERT INTO acquisition_candidate_sources VALUES (?1,?2)",
            params![id, result],
        )?;
    }
    if let Some(transaction) = transaction {
        transaction.commit()?;
    }
    get(connection, &id)
}

pub fn get(connection: &Connection, id: &str) -> Result<AcquisitionCandidate, AppError> {
    let mut candidate = connection.query_row("SELECT id,daily_plan_id,platform,topic,service_type,source_type,research_session_id,content_goal,(SELECT id FROM acquisition_drafts WHERE candidate_id=c.id ORDER BY created_at DESC LIMIT 1),COALESCE(c.product_id,(SELECT product_id FROM acquisition_drafts WHERE candidate_id=c.id AND product_id IS NOT NULL ORDER BY created_at DESC LIMIT 1)),(SELECT social_post_id FROM acquisition_drafts WHERE candidate_id=c.id AND social_post_id IS NOT NULL ORDER BY created_at DESC LIMIT 1) FROM acquisition_plan_candidates c WHERE id=?1", [id], |r| {
        let platform: String=r.get(2)?;
        let source: String=r.get(5)?;
        let parse=|v: String| serde_json::from_value(serde_json::Value::String(v)).map_err(|e|rusqlite::Error::FromSqlConversionFailure(2,rusqlite::types::Type::Text,Box::new(e)));
        Ok(AcquisitionCandidate { id:r.get(0)?,daily_plan_id:r.get(1)?,platform:parse(platform)?,topic:r.get(3)?,service_type:r.get(4)?,source_type:serde_json::from_value(serde_json::Value::String(source)).map_err(|e|rusqlite::Error::FromSqlConversionFailure(5,rusqlite::types::Type::Text,Box::new(e)))?,research_session_id:r.get(6)?,content_goal:r.get(7)?,result_ids:vec![],draft_id:r.get(8)?,product_id:r.get(9)?,social_post_id:r.get(10)?,social_publish_status:None,feedback_recommendation_id:None,is_exploration:false })
    })?;
    (candidate.feedback_recommendation_id,candidate.is_exploration)=connection.query_row("SELECT feedback_recommendation_id,is_exploration FROM acquisition_plan_candidates WHERE id=?1",[id],|r|Ok((r.get(0)?,r.get(1)?)))?;
    let mut stmt=connection.prepare("SELECT research_result_id FROM acquisition_candidate_sources WHERE candidate_id=?1 ORDER BY research_result_id")?;
    candidate.result_ids = stmt
        .query_map([id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    if let Some(id) = candidate.social_post_id.as_deref() {
        candidate.social_publish_status =
            Some(crate::social_publishing::service::status(connection, id)?);
    }
    Ok(candidate)
}

pub fn today(connection: &Connection) -> Result<Vec<AcquisitionCandidate>, AppError> {
    let mut stmt=connection.prepare("SELECT c.id FROM acquisition_plan_candidates c JOIN daily_plans p ON p.id=c.daily_plan_id WHERE p.plan_date=date('now','localtime') ORDER BY c.created_at,c.id")?;
    let ids = stmt
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    ids.iter().map(|id| get(connection, id)).collect()
}

pub fn link_product(connection: &Connection, id: &str, product_id: &str) -> Result<(), AppError> {
    let candidate = get(connection, id)?;
    if candidate.platform != TargetPlatform::Xianyu || candidate.research_session_id.is_some() {
        return Err(AppError::invalid_input(
            "Candidate must be a manual Xianyu topic",
        ));
    }
    if candidate
        .product_id
        .as_deref()
        .is_some_and(|p| p != product_id)
    {
        return Err(AppError::invalid_input("Candidate already has a product"));
    }
    connection.execute(
        "UPDATE acquisition_plan_candidates SET product_id=?2 WHERE id=?1",
        params![id, product_id],
    )?;
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditCandidateInput {
    pub id: String,
    pub topic: String,
    pub content_goal: Option<String>,
}
pub fn edit(
    connection: &Connection,
    input: EditCandidateInput,
) -> Result<AcquisitionCandidate, AppError> {
    validate_text(&input.topic, "topic", true, 500)?;
    validate_text(
        input.content_goal.as_deref().unwrap_or_default(),
        "contentGoal",
        false,
        500,
    )?;
    get(connection, &input.id)?;
    connection.execute(
        "UPDATE acquisition_plan_candidates SET topic=?2,content_goal=?3 WHERE id=?1",
        params![input.id, input.topic.trim(), input.content_goal],
    )?;
    get(connection, &input.id)
}
#[cfg(test)]
mod fresh_tests {
    #[test]
    fn manual_candidate_add_edit_needs_no_ai_configuration() {
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let candidate = super::add(
            &db,
            super::AddCandidateInput {
                platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
                topic: "APP定制".into(),
                content_goal: None,
                research_session_id: None,
                result_ids: vec![],
            },
        )
        .unwrap();
        let edited = super::edit(
            &db,
            super::EditCandidateInput {
                id: candidate.id,
                topic: "旅行".into(),
                content_goal: Some("分享".into()),
            },
        )
        .unwrap();
        assert_eq!(super::today(&db).unwrap()[0].topic, edited.topic);
        assert!(crate::providers::channel::ChannelRepository::new(&db)
            .list()
            .unwrap()
            .is_empty());
    }
}
