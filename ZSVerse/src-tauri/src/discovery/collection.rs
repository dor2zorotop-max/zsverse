//! Bounded, incremental DOM collection. No hidden API, login bypass or post interaction.
use super::search::SearchPost;
use crate::error::AppError;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionStats {
    pub samples: usize,
    pub max_dom_cards: usize,
    pub card_observations: usize,
    pub extracted_observations: usize,
    pub missing_field_observations: usize,
    pub duplicate_observations: usize,
    pub unique_posts: usize,
    pub scrolls: usize,
    pub stop_reason: String,
}

#[derive(Default)]
pub struct Collection {
    pub rows: Vec<SearchPost>,
    pub stats: CollectionStats,
    index: HashMap<String, usize>,
}
impl Collection {
    pub fn ingest(&mut self, snapshot: &Value) -> Result<(), AppError> {
        let rows: Vec<SearchPost> =
            serde_json::from_value(snapshot["rows"].clone()).map_err(|_| {
                AppError::new(
                    "DISCOVERY_PAGE_CHANGED",
                    "discoverySearch.pageChanged",
                    None,
                )
            })?;
        self.stats.samples += 1;
        let cards = snapshot["cardCount"].as_u64().unwrap_or(rows.len() as u64) as usize;
        self.stats.max_dom_cards = self.stats.max_dom_cards.max(cards);
        self.stats.card_observations += cards;
        self.stats.extracted_observations += rows.len();
        self.stats.missing_field_observations += cards.saturating_sub(rows.len());
        for row in rows {
            let Some(key) = row
                .url
                .as_deref()
                .and_then(super::super::mvp_discovery::post_identity)
            else {
                self.stats.missing_field_observations += 1;
                continue;
            };
            if row.title.trim().is_empty() {
                self.stats.missing_field_observations += 1;
                continue;
            }
            if let Some(&index) = self.index.get(&key) {
                self.stats.duplicate_observations += 1;
                // Preserve richer earlier observations when virtualized cards are recycled.
                let old = &mut self.rows[index];
                if old.summary.is_empty() {
                    old.summary = row.summary;
                }
                if old.raw_body.is_none() {
                    old.raw_body = row.raw_body;
                }
                if old.published_at.is_none() {
                    old.published_at = row.published_at;
                }
                if old.published_label.is_none() {
                    old.published_label = row.published_label;
                }
                old.metrics.likes = old.metrics.likes.max(row.metrics.likes);
                old.metrics.saves = old.metrics.saves.max(row.metrics.saves);
                old.metrics.comments = old.metrics.comments.max(row.metrics.comments);
                old.metrics.views = old.metrics.views.max(row.metrics.views);
                for sort in row.source_sorts {
                    if !old.source_sorts.contains(&sort) {
                        old.source_sorts.push(sort);
                    }
                }
            } else {
                self.index.insert(key, self.rows.len());
                self.rows.push(row);
            }
        }
        self.stats.unique_posts = self.rows.len();
        Ok(())
    }
}

// Each round scrolls once, then observes four asynchronous render states.
// Diagnostics survive an inaccessible/refreshed page; partial rows are never mislabeled success.
pub fn collect(
    first: Value,
    step: impl FnMut(bool) -> Result<Value, AppError>,
    expired: impl FnMut() -> bool,
) -> (Collection, Result<(), AppError>) {
    collect_limited(first, step, expired, 24)
}
pub fn collect_limited(
    first: Value,
    mut step: impl FnMut(bool) -> Result<Value, AppError>,
    mut expired: impl FnMut() -> bool,
    max_scrolls: usize,
) -> (Collection, Result<(), AppError>) {
    let mut collected = Collection::default();
    let mut stagnant = 0;
    let result = (|| {
        collected.ingest(&first)?;
        for _ in 0..max_scrolls {
            if expired() {
                collected.stats.stop_reason = "time_budget".into();
                break;
            }
            let before = collected.rows.len();
            step(true)?;
            collected.stats.scrolls += 1;
            for _ in 0..4 {
                let snapshot = step(false)?;
                if let Some(e) =
                    super::active_browser::state_error(snapshot["state"].as_str().unwrap_or(""))
                {
                    return Err(e);
                }
                collected.ingest(&snapshot)?;
            }
            stagnant = if collected.rows.len() == before {
                stagnant + 1
            } else {
                0
            };
            if stagnant >= 3 {
                collected.stats.stop_reason = "no_new_visible_results".into();
                break;
            }
        }
        if collected.stats.stop_reason.is_empty() {
            collected.stats.stop_reason = "scroll_budget".into();
        }
        Ok(())
    })();
    if let Err(ref e) = result {
        collected.stats.stop_reason = e.code.clone();
    }
    (collected, result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn row(id: &str, date: Option<&str>) -> Value {
        json!({"title":"同名帖子","summary":"真实摘要","url":format!("https://www.xiaohongshu.com/explore/{id}"),"source":"www.xiaohongshu.com","platform":"xiaohongshu","publishedAt":date,"publishedLabel":null,"retrievedAt":"2026-10-23T00:00:00Z","metrics":{}})
    }
    fn page(rows: Vec<Value>) -> Value {
        json!({"state":"results","cardCount":rows.len()+1,"rows":rows})
    }
    #[test]
    fn collects_beyond_old_round_limit_without_native_filters_then_filters_locally() {
        let mut page_id = 0;
        let (c, status) = collect_limited(
            page(vec![row("first", None)]),
            |scroll| {
                if scroll {
                    page_id += 1;
                    return Ok(Value::Null);
                }
                Ok(page(vec![
                    row(&format!("page-{page_id}"), Some("2026-10-22T00:00:00Z")),
                    row("old", Some("2025-01-01T00:00:00Z")),
                ]))
            },
            || false,
            40,
        );
        status.unwrap();
        assert_eq!(c.stats.scrolls, 40);
        assert_eq!(c.rows.len(), 42);
        let (rows, unknown) = super::super::search::filter_posts_with_time_policy(
            c.rows,
            crate::research::domain::ResearchTimeWindow::Last30Days,
            "2026-10-23T00:00:00Z".parse().unwrap(),
            true,
        );
        assert_eq!(unknown, 1);
        assert_eq!(
            rows.iter()
                .filter(|r| r.time_status.as_deref() == Some("within"))
                .count(),
            40
        );
        assert_eq!(
            rows.iter()
                .filter(|r| r.time_status.as_deref() == Some("outside"))
                .count(),
            1
        );
    }
    #[test]
    fn multiple_pages_virtualization_dedup_missing_fields_and_dates() {
        let first = page(vec![row("a", Some("2026-10-22T00:00:00Z"))]);
        let mut sample = 0;
        let (result, status) = collect(
            first,
            |scroll| {
                if scroll {
                    return Ok(Value::Null);
                }
                sample += 1;
                Ok(if sample == 1 {
                    json!({"state":"loading","rows":[]})
                } else if sample < 4 {
                    page(vec![row("b", None)])
                } else {
                    let mut duplicate = row("a", None);
                    duplicate["url"] =
                        json!("https://www.xiaohongshu.com/search_result/a?xsec_token=changed");
                    page(vec![duplicate, row("c", Some("2026-09-01T00:00:00Z"))])
                })
            },
            || false,
        );
        status.unwrap();
        assert_eq!(result.rows.len(), 3);
        assert!(result.stats.duplicate_observations > 0);
        assert!(result.stats.missing_field_observations > 0);
        assert_eq!(result.stats.stop_reason, "no_new_visible_results");
        let (rows, unknown) = super::super::search::filter_posts_with_time_policy(
            result.rows,
            crate::research::domain::ResearchTimeWindow::Last30Days,
            "2026-10-23T00:00:00Z".parse().unwrap(),
            true,
        );
        assert_eq!(unknown, 1);
        assert_eq!(
            rows.iter()
                .map(|r| r.time_status.as_deref().unwrap())
                .collect::<Vec<_>>(),
            vec!["within", "unknown", "outside"]
        );
    }
    #[test]
    fn timeout_access_and_budget_are_bounded_and_diagnostic() {
        for code in ["DISCOVERY_SEARCH_TIMEOUT", "DISCOVERY_PAGE_CHANGED"] {
            let (collected, status) = collect(
                page(vec![row("a", None)]),
                |_| Err(AppError::new(code, "test", None)),
                || false,
            );
            assert_eq!(status.unwrap_err().code, code);
            assert_eq!(collected.stats.stop_reason, code);
        }
        let (c, status) = collect(
            page(vec![row("a", None)]),
            |_| panic!("budget must stop scroll"),
            || true,
        );
        status.unwrap();
        assert_eq!(c.stats.stop_reason, "time_budget");
        let (_, status) = collect(
            page(vec![]),
            |scroll| {
                Ok(if scroll {
                    Value::Null
                } else {
                    json!({"state":"verification_required","rows":[]})
                })
            },
            || false,
        );
        assert_eq!(status.unwrap_err().code, "DISCOVERY_VERIFICATION_REQUIRED");
    }
}
