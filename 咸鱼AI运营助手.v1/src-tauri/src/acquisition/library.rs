use super::{domain::*, service::SocialPostService, workflow};
use crate::{
    error::AppError,
    repositories::ProductRepository,
    research::{domain::ResearchResult, repository::ResearchRepository},
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialContentDetail {
    pub detail: SocialPostDetail,
    pub record: ResearchContentRecord,
    pub sources: Vec<ResearchResult>,
    pub asset_ids: Vec<String>,
}

pub fn social_detail(connection: &Connection, id: &str) -> Result<SocialContentDetail, AppError> {
    let detail = SocialPostService::get(connection, id)?;
    let sources = ResearchRepository::new(connection).list_social_post_sources(id)?;
    let draft_id: Option<String> = connection
        .query_row(
            "SELECT id FROM acquisition_drafts WHERE social_post_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    let mut record = if let Some(draft_id) = draft_id {
        workflow::get(connection, &draft_id)?
    } else {
        ResearchContentRecord {
            id: id.into(),
            draft: AcquisitionContentDraft {
                kind: AcquisitionDraftKind::Xiaohongshu,
                title: detail.post.title.clone(),
                body: detail.post.body.clone(),
                cta: detail.post.cta.clone(),
                tags: vec![],
                keywords: vec![],
                cover_suggestion: None,
                image_brief: None,
                source_session_id: sources.first().map(|s| s.research_session_id.clone()),
                source_result_ids: sources.iter().map(|s| s.id.clone()).collect(),
                titles: vec![],
                hook: String::new(),
                cover_title: String::new(),
            },
            source_product_id: None,
            product_id: None,
            social_post_id: Some(id.into()),
            provider_name: String::new(),
            model: String::new(),
            created_at: detail.post.created_at.clone(),
            updated_at: detail.post.updated_at.clone(),
        }
    };
    // SocialPost is authoritative for its editable core fields, including title selection.
    record.draft.title = detail.post.title.clone();
    record.draft.body = detail.post.body.clone();
    record.draft.cta = detail.post.cta.clone();
    record.draft.titles = detail.variants.iter().map(|v| v.content.clone()).collect();
    let mut stmt = connection.prepare(
        "SELECT asset_id FROM social_post_assets WHERE social_post_id=?1 ORDER BY asset_id",
    )?;
    let asset_ids = stmt
        .query_map([id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(SocialContentDetail {
        detail,
        record,
        sources,
        asset_ids,
    })
}

pub fn save_social(
    connection: &Connection,
    id: &str,
    draft: AcquisitionContentDraft,
) -> Result<ResearchContentRecord, AppError> {
    let current = social_detail(connection, id)?;
    draft.validate(
        AcquisitionDraftKind::Xiaohongshu,
        current.record.draft.source_session_id.as_deref(),
    )?;
    if draft.source_result_ids != current.record.draft.source_result_ids {
        return Err(AppError::invalid_input("Sources cannot be changed"));
    }
    let tx = connection.unchecked_transaction()?;
    let record = current.record;
    tx.execute("INSERT OR IGNORE INTO acquisition_drafts(id,research_session_id,kind,content_json,social_post_id,provider_name,model,created_at,updated_at,topic,content_goal) VALUES (?1,?2,'xiaohongshu',?3,?4,'','',?5,?5,?6,?7)",params![record.id,record.draft.source_session_id,serde_json::to_string(&record.draft).map_err(|_|AppError::invalid_input("Invalid draft"))?,id,record.created_at,current.detail.post.topic.unwrap_or_default(),current.detail.post.content_goal])?;
    for source in &record.draft.source_result_ids {
        tx.execute(
            "INSERT OR IGNORE INTO acquisition_draft_sources VALUES (?1,?2)",
            params![record.id, source],
        )?;
    }
    let result = workflow::save(
        &tx,
        SaveResearchContentInput {
            id: record.id,
            draft,
            materialize: true,
            sku: None,
            price: None,
        },
    )?;
    tx.commit()?;
    Ok(result)
}

pub fn link_asset(
    connection: &Connection,
    post_id: &str,
    asset_id: &str,
    linked: bool,
) -> Result<(), AppError> {
    let post = SocialPostService::get(connection, post_id)?.post;
    if matches!(
        post.status,
        SocialPostStatus::Published | SocialPostStatus::Archived
    ) {
        return Err(AppError::new(
            "SOCIAL_PUBLISH_INVALID",
            "c2.errors.state",
            None,
        ));
    }
    if linked {
        connection.execute(
            "INSERT OR IGNORE INTO social_post_assets(social_post_id,asset_id) VALUES (?1,?2)",
            params![post_id, asset_id],
        )?;
    } else {
        connection.execute(
            "DELETE FROM social_post_assets WHERE social_post_id=?1 AND asset_id=?2",
            params![post_id, asset_id],
        )?;
    }
    Ok(())
}

pub fn list(connection: &Connection) -> Result<Vec<AcquisitionContentItem>, AppError> {
    let mut items: Vec<_> = ProductRepository::new(connection)
        .list()?
        .into_iter()
        .map(AcquisitionContentItem::from)
        .chain(
            SocialPostService::list(connection)?
                .into_iter()
                .map(AcquisitionContentItem::from),
        )
        .collect();
    for item in &mut items {
        if item.content_kind == AcquisitionContentKind::SocialPost {
            item.status = crate::social_publishing::service::status(connection, &item.id)?
                .as_str()
                .into();
        }
        if item.content_kind == AcquisitionContentKind::Product {
            let research: bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM acquisition_drafts WHERE product_id=?1 AND research_session_id IS NOT NULL)",[&item.id],|r|r.get(0))?;
            let daily: bool = connection.query_row(
                "SELECT EXISTS(SELECT 1 FROM daily_plan_item_products WHERE product_id=?1)",
                [&item.id],
                |r| r.get(0),
            )?;
            let manual: bool = connection.query_row(
                "SELECT EXISTS(SELECT 1 FROM acquisition_plan_candidates WHERE product_id=?1)",
                [&item.id],
                |r| r.get(0),
            )?;
            if manual {
                item.source_type = ContentSourceType::ManualTopic;
            }
            let feedback:bool=connection.query_row("SELECT EXISTS(SELECT 1 FROM acquisition_plan_candidates WHERE product_id=?1 AND source_type='performance_feedback') OR EXISTS(SELECT 1 FROM acquisition_drafts d JOIN acquisition_plan_candidates c ON c.id=d.candidate_id WHERE d.product_id=?1 AND c.source_type='performance_feedback')",[&item.id],|r|r.get(0))?;
            if feedback {
                item.source_type = ContentSourceType::PerformanceFeedback;
            }
            if research {
                item.source_type = ContentSourceType::TrendResearch;
            } else if daily && !feedback {
                item.source_type = ContentSourceType::DailyPlan;
            }
        }
    }
    items.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(items)
}
