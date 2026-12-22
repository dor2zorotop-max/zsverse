use super::{
    analytics,
    domain::AnalyticsWindow,
    unified::{self, invalid},
    unified_domain::*,
};
use crate::{
    acquisition::planning::{self, AddCandidateInput},
    error::AppError,
};
use rusqlite::{params, Connection};
use serde_json::json;
use sha2::{Digest, Sha256};

fn digest(value: &impl serde::Serialize) -> String {
    Sha256::digest(serde_json::to_vec(value).expect("serializable analytics data"))
        .iter()
        .map(|v| format!("{v:02x}"))
        .collect()
}
pub fn recommendations(
    db: &Connection,
    rows: &[SubjectPerformance],
    groups: &[AnalyticsGroup],
    window: AnalyticsWindow,
) -> Result<Vec<FeedbackRecommendation>, AppError> {
    let mut result = Vec::new();
    for group in groups.iter().filter(|g| {
        matches!(
            g.dimension.as_str(),
            "platform"
                | "service_type"
                | "topic"
                | "content_goal"
                | "content_style"
                | "source_type"
        ) && g.key != "unknown"
    }) {
        let members = rows
            .iter()
            .filter(|r| {
                r.platform == group.platform
                    && unified::dimension_keys(r, &group.dimension).contains(&group.key)
            })
            .collect::<Vec<_>>();
        let rates = rows
            .iter()
            .filter(|r| r.platform == group.platform)
            .filter_map(|r| r.funnel.inquiry_rate)
            .collect::<Vec<_>>();
        let median = analytics::median(&rates);
        // A stable sample requires two known observations; decreasing counters or
        // a changed exposure basis cannot establish a reliable trend.
        let stable = members
            .iter()
            .filter(|r| {
                if !distinct_observations(r) {
                    return false;
                }
                r.previous_funnel.as_ref().is_some_and(|p| {
                    p.exposure_basis == r.funnel.exposure_basis
                        && p.exposure
                            .zip(r.funnel.exposure)
                            .is_some_and(|(a, b)| b >= a)
                        && p.inquiries
                            .zip(r.funnel.inquiries)
                            .is_some_and(|(a, b)| b >= a)
                        && p.inquiry_rate
                            .zip(r.funnel.inquiry_rate)
                            .is_some_and(|(a, b)| b >= a)
                })
            })
            .count();
        let low = members
            .iter()
            .filter(|r| {
                if !distinct_observations(r) {
                    return false;
                }
                r.previous_funnel.as_ref().is_some_and(|p| {
                    p.exposure_basis == r.funnel.exposure_basis
                        && p.inquiry_rate
                            .zip(r.funnel.inquiry_rate)
                            .zip(median)
                            .is_some_and(|((a, b), m)| a < m && b < m)
                })
            })
            .count();
        let (action, reason) = if group.known_rate_count < 5 {
            ("observe", "smallSample")
        } else if stable >= 3
            && group
                .mean_inquiry_rate
                .zip(median)
                .is_some_and(|(v, m)| v > m)
        {
            ("increase", "aboveMedianStable")
        } else if low >= 3
            && group
                .mean_inquiry_rate
                .zip(median)
                .is_some_and(|(v, m)| v < m)
        {
            ("adjust", "belowMedianRepeated")
        } else {
            ("observe", "needStableEvidence")
        };
        let topic = members
            .iter()
            .filter_map(|r| r.topic.as_ref())
            .find(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| members[0].title.clone())
            .chars()
            .take(450)
            .collect();
        let mut recommendation = FeedbackRecommendation {
            id: String::new(),
            platform: group.platform,
            dimension: group.dimension.clone(),
            key: group.key.clone(),
            topic,
            action: action.into(),
            reason: reason.into(),
            window,
            published_count: group.published_count,
            known_rate_count: group.known_rate_count,
            stable_count: stable,
            confidence: group.confidence.clone(),
            mean_inquiry_rate: group.mean_inquiry_rate,
            platform_median: median,
            totals: group.totals.clone(),
        };
        // Snapshot ids bind an explanation to its actual evidence, not source count.
        let evidence_ids = members
            .iter()
            .map(|r| {
                (
                    r.subject.clone(),
                    r.snapshots.iter().map(|s| &s.id).collect::<Vec<_>>(),
                )
            })
            .collect::<Vec<_>>();
        recommendation.id = format!("cross-{}", digest(&(&recommendation, evidence_ids)));
        let applied: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM performance_recommendations WHERE id=?1)",
            [&recommendation.id],
            |r| r.get(0),
        )?;
        if !applied {
            result.push(recommendation);
        }
    }
    Ok(result)
}

fn distinct_observations(row: &SubjectPerformance) -> bool {
    row.snapshots
        .first()
        .zip(row.snapshots.get(1))
        .is_some_and(|(a, b)| {
            chrono::DateTime::parse_from_rfc3339(&a.captured_at)
                .ok()
                .zip(chrono::DateTime::parse_from_rfc3339(&b.captured_at).ok())
                .is_some_and(|(a, b)| a > b)
        })
}

fn plan_state(db: &Connection) -> Result<serde_json::Value, AppError> {
    let mut stmt=db.prepare("SELECT i.id,i.locked,i.generation_status,i.updated_at FROM daily_plan_items i JOIN daily_plans p ON p.id=i.daily_plan_id WHERE p.plan_date=date('now','localtime') ORDER BY i.id")?;
    let items = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, bool>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut stmt=db.prepare("SELECT c.id,c.platform,c.topic,c.is_exploration FROM acquisition_plan_candidates c JOIN daily_plans p ON p.id=c.daily_plan_id WHERE p.plan_date=date('now','localtime') ORDER BY c.id")?;
    let candidates = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, bool>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let day: String = db.query_row("SELECT date('now','localtime')", [], |r| r.get(0))?;
    Ok(json!({"day":day,"items":items,"candidates":candidates}))
}
pub fn preview(
    db: &Connection,
    id: &str,
    window: AnalyticsWindow,
) -> Result<FeedbackPreview, AppError> {
    let dashboard = unified::dashboard(db, window)?;
    let recommendation = dashboard
        .recommendations
        .into_iter()
        .find(|r| r.id == id)
        .ok_or_else(|| invalid("stale"))?;
    let state = plan_state(db)?;
    let items = state["items"].as_array().unwrap();
    let candidates = state["candidates"].as_array().unwrap();
    let existing_count = items.len() + candidates.len();
    let locked_skipped = items.iter().filter(|i| i[1] == true).count();
    let mut additions = Vec::new();
    let duplicate = candidates
        .iter()
        .any(|c| c[1] == recommendation.platform.as_str() && c[2] == recommendation.topic);
    // Only add reviewed ideas. No existing item, lock, or production ratio is overwritten.
    if recommendation.action != "observe" && !duplicate && existing_count < 30 {
        additions.push(FeedbackAddition {
            platform: recommendation.platform,
            topic: recommendation.topic.clone(),
            exploration: recommendation.action == "adjust",
        });
        let exploration = candidates.iter().filter(|c| c[3] == true).count()
            + usize::from(recommendation.action == "adjust");
        if recommendation.action == "increase"
            && existing_count + 1 < 30
            && (exploration as f64) / ((existing_count + 1) as f64) < 0.15
        {
            // Reuse a real under-sampled topic from this platform, never invent research.
            if let Some(topic) = dashboard
                .groups
                .iter()
                .filter(|g| {
                    g.platform == recommendation.platform
                        && g.dimension == "topic"
                        && g.key != "unknown"
                        && g.key != recommendation.topic
                        && g.known_rate_count < 5
                })
                .map(|g| &g.key)
                .find(|key| {
                    !candidates
                        .iter()
                        .any(|c| c[1] == recommendation.platform.as_str() && c[2] == key.as_str())
                })
            {
                additions.push(FeedbackAddition {
                    platform: recommendation.platform,
                    topic: topic.clone(),
                    exploration: true,
                });
            }
        }
    }
    let token = digest(&(&recommendation, &additions, &state));
    Ok(FeedbackPreview {
        recommendation,
        additions,
        remove_count: 0,
        locked_skipped,
        existing_count,
        exploration_target_percent: 15,
        token,
    })
}
pub fn apply(
    db: &Connection,
    input: ApplyFeedbackInput,
) -> Result<Vec<planning::AcquisitionCandidate>, AppError> {
    if !input.confirmed {
        return Err(invalid("confirmation"));
    }
    let tx = db.unchecked_transaction()?;
    let proposal = preview(&tx, &input.recommendation_id, input.window)?;
    if proposal.token != input.preview_token || proposal.additions.is_empty() {
        return Err(invalid("stale"));
    }
    let now = chrono::Utc::now().to_rfc3339();
    tx.execute("INSERT INTO performance_recommendations(id,kind,status,evidence_json,recommendation_json,created_at,applied_at) VALUES (?1,'cross_platform_v1','applied',?2,?3,?4,?4)",params![proposal.recommendation.id,serde_json::to_string(&proposal.recommendation).map_err(|_|invalid("stale"))?,serde_json::to_string(&proposal.additions).map_err(|_|invalid("stale"))?,now])?;
    let mut ids = Vec::new();
    for addition in proposal.additions {
        let item = planning::add(
            &tx,
            AddCandidateInput {
                platform: addition.platform,
                topic: addition.topic,
                content_goal: None,
                research_session_id: None,
                result_ids: vec![],
            },
        )?;
        tx.execute("UPDATE acquisition_plan_candidates SET source_type='performance_feedback',feedback_recommendation_id=?2,is_exploration=?3 WHERE id=?1",params![item.id,proposal.recommendation.id,addition.exploration])?;
        ids.push(item.id);
    }
    tx.commit()?;
    ids.iter().map(|id| planning::get(db, id)).collect()
}
