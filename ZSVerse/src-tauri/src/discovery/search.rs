use crate::{
    acquisition::domain::TargetPlatform, error::AppError, research::domain::ResearchTimeWindow,
};
use chrono::{DateTime, Datelike, Duration, FixedOffset, NaiveDate, TimeZone, Utc};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum Source {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "xiaohongshu-qianfan")]
    Qianfan,
    #[serde(rename = "xiaohongshu-public")]
    Xiaohongshu,
    #[serde(rename = "xianyu-public")]
    Xianyu,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscoveryRequest {
    pub source: Source,
    pub topic: String,
    pub platform: TargetPlatform,
    pub time_window: ResearchTimeWindow,
    pub category: String,
}
impl DiscoveryRequest {
    pub fn validate(&self) -> Result<(), AppError> {
        if !(1..=500).contains(&self.topic.trim().chars().count()) {
            return Err(AppError::new(
                "DISCOVERY_TOPIC_INVALID",
                "discoverySearch.topicInvalid",
                None,
            ));
        }
        if self.category.chars().count() > 500 {
            return Err(AppError::new(
                "DISCOVERY_CATEGORY_INVALID",
                "discoverySearch.categoryInvalid",
                None,
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicMetrics {
    pub views: Option<u64>,
    pub likes: Option<u64>,
    pub comments: Option<u64>,
    pub saves: Option<u64>,
}
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPost {
    pub title: String,
    pub summary: String,
    pub url: Option<String>,
    pub source: String,
    pub platform: TargetPlatform,
    pub published_at: Option<String>,
    pub retrieved_at: String,
    pub metrics: PublicMetrics,
    #[serde(default)]
    pub published_label: Option<String>,
    #[serde(default)]
    pub raw_body: Option<String>,
    #[serde(default)]
    pub time_status: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub visible_tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub source_sorts: Vec<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchOutput {
    pub diagnostics: serde_json::Value,
    pub posts: Vec<SearchPost>,
    pub notices: Vec<String>,
    pub selected_source: Source,
    pub research_fallback: bool,
    pub source_error: Option<AppError>,
    pub excluded_unknown_time: usize,
}

pub trait BrowserSearch {
    fn diagnostics(&self) -> serde_json::Value {
        serde_json::Value::Null
    }
    fn qianfan_available(&self) -> bool;
    fn search(
        &mut self,
        source: Source,
        request: &DiscoveryRequest,
        emit: &mut dyn FnMut(&str),
    ) -> Result<Vec<SearchPost>, AppError>;
}

// Qianfan's observed capability is commerce keyword discovery, not arbitrary
// public-post search. Do not route a general news question to its account data.
pub fn qianfan_suitable(request: &DiscoveryRequest) -> bool {
    ["商品热搜词", "商品机会", "买点洞察"]
        .iter()
        .any(|term| request.topic.contains(term))
}
pub fn source_order(request: &DiscoveryRequest, qianfan_available: bool) -> Vec<Source> {
    match request.source {
        Source::Auto if request.platform == TargetPlatform::Xiaohongshu => {
            if qianfan_available && qianfan_suitable(request) {
                vec![Source::Qianfan, Source::Xiaohongshu]
            } else {
                vec![Source::Xiaohongshu]
            }
        }
        Source::Auto => vec![Source::Xianyu],
        source => vec![source],
    }
}

pub fn execute(
    request: &DiscoveryRequest,
    research_available: bool,
    browser: &mut dyn BrowserSearch,
    emit: &mut dyn FnMut(&str),
) -> Result<SearchOutput, AppError> {
    execute_with_time_policy(request, research_available, browser, emit, false)
}

pub fn execute_with_time_policy(
    request: &DiscoveryRequest,
    research_available: bool,
    browser: &mut dyn BrowserSearch,
    emit: &mut dyn FnMut(&str),
    include_unknown_time: bool,
) -> Result<SearchOutput, AppError> {
    emit("understanding_topic");
    request.validate()?;
    emit("planning_queries");
    let order = source_order(request, browser.qianfan_available());
    let mut last_error = None;
    let search_time = Utc::now();
    for (index, source) in order.iter().enumerate() {
        emit("searching");
        match browser.search(*source, request, emit) {
            Ok(rows) => {
                if rows.is_empty() && index + 1 < order.len() {
                    continue;
                }
                emit("collecting_sources");
                emit("deduplicating");
                let (posts, unknown, filter_diagnostics) = filter_with_diagnostics(
                    rows,
                    request.time_window,
                    search_time,
                    include_unknown_time,
                );
                emit("analysing");
                let mut notices = vec!["discoverySearch.localTimeFilter".into()];
                if request.category == "rising" {
                    notices.push("discoverySearch.noGrowthMetrics".into());
                } else if request.category != "all" {
                    notices.push("discoverySearch.categoryRelated".into());
                }
                if unknown > 0 {
                    notices.push(
                        if include_unknown_time {
                            "discoverySearch.unknownIncluded"
                        } else {
                            "discoverySearch.unknownExcluded"
                        }
                        .into(),
                    );
                }
                emit("completed");
                return Ok(SearchOutput {
                    diagnostics: serde_json::json!({"browser":browser.diagnostics(),"filter":filter_diagnostics}),
                    posts,
                    notices,
                    selected_source: *source,
                    research_fallback: false,
                    source_error: None,
                    excluded_unknown_time: if include_unknown_time { 0 } else { unknown },
                });
            }
            Err(error) => {
                if error.code == "DISCOVERY_VERIFICATION_REQUIRED" {
                    return Err(error);
                }
                last_error = Some(error);
            }
        }
    }
    if request.source == Source::Auto && research_available {
        emit("awaiting_fallback");
        return Ok(SearchOutput {
            diagnostics: browser.diagnostics(),
            posts: vec![],
            notices: vec!["discoverySearch.fallback".into()],
            selected_source: *order.last().unwrap(),
            research_fallback: true,
            source_error: last_error,
            excluded_unknown_time: 0,
        });
    }
    Err(last_error.unwrap_or_else(|| {
        AppError::new("DISCOVERY_NO_SOURCES", "discoverySearch.noSources", None)
    }))
}

pub fn filter_posts(
    rows: Vec<SearchPost>,
    window: ResearchTimeWindow,
    now: DateTime<Utc>,
) -> (Vec<SearchPost>, usize) {
    filter_posts_with_time_policy(rows, window, now, false)
}

pub fn filter_posts_with_time_policy(
    rows: Vec<SearchPost>,
    window: ResearchTimeWindow,
    now: DateTime<Utc>,
    include_unknown_time: bool,
) -> (Vec<SearchPost>, usize) {
    let (posts, unknown, _) = filter_with_diagnostics(rows, window, now, include_unknown_time);
    (posts, unknown)
}
fn filter_with_diagnostics(
    rows: Vec<SearchPost>,
    window: ResearchTimeWindow,
    now: DateTime<Utc>,
    include_unknown_time: bool,
) -> (Vec<SearchPost>, usize, serde_json::Value) {
    let input_count = rows.len();
    let mut seen = std::collections::HashSet::new();
    let mut unknown = 0;
    let mut missing = 0;
    let mut duplicates = 0;
    let mut within = 0;
    let mut outside = 0;
    let mut posts: Vec<SearchPost> = rows
        .into_iter()
        .filter_map(|mut post| {
            let identity = post
                .url
                .as_deref()
                .and_then(crate::mvp_discovery::post_identity);
            if identity.is_none() || post.title.trim().is_empty() {
                missing += 1;
                return None;
            }
            if !seen.insert(identity.unwrap()) {
                duplicates += 1;
                return None;
            }
            post.published_at = post
                .published_at
                .and_then(|v| parse_published_time(&v, now))
                .or_else(|| {
                    post.published_label
                        .as_deref()
                        .and_then(|v| parse_published_time(v, now))
                });
            let time = post
                .published_at
                .as_deref()
                .and_then(|v| DateTime::parse_from_rfc3339(v).ok());
            let status = if let Some(time) = time {
                if time < window.start(now) || time > now {
                    "outside"
                } else {
                    "within"
                }
            } else if definitely_old_label(
                post.published_label.as_deref().unwrap_or(""),
                now,
                window.start(now),
            ) {
                "outside"
            } else {
                "unknown"
            };
            post.time_status = Some(status.into());
            match status {
                "unknown" => unknown += 1,
                "within" => within += 1,
                _ => outside += 1,
            }

            // The MVP retains the complete result for separate disclosures and saving.
            // The legacy strict caller receives only confirmed in-window posts.
            if !include_unknown_time && status != "within" {
                return None;
            }
            Some(post)
        })
        .collect();
    if posts.iter().any(|p| !p.source_sorts.is_empty()) {
        // Only compare observed metrics; null contributes no claimed interaction value.
        let score = |p: &SearchPost| {
            p.metrics
                .likes
                .unwrap_or(0)
                .saturating_add(p.metrics.saves.unwrap_or(0))
                .saturating_add(p.metrics.comments.unwrap_or(0))
        };
        posts.sort_by(|a, b| {
            let rank = |p: &SearchPost| match p.time_status.as_deref() {
                Some("within") => 0,
                Some("unknown") => 1,
                _ => 2,
            };
            rank(a).cmp(&rank(b)).then_with(|| score(b).cmp(&score(a)))
        });
    }
    (
        posts,
        unknown,
        serde_json::json!({"inputRows":input_count,"missingFields":missing,"duplicates":duplicates,"deduplicated":seen.len(),"within":within,"outside":outside,"unknown":unknown,"returned":if include_unknown_time {seen.len()} else {within}}),
    )
}

pub fn parse_published_time(value: &str, now: DateTime<Utc>) -> Option<String> {
    let value = value
        .trim()
        .trim_start_matches("发布于")
        .trim_start_matches("发表于")
        .trim();
    if let Ok(date) = DateTime::parse_from_rfc3339(value) {
        return Some(date.to_rfc3339());
    }
    // Platform location suffixes are not part of the publication date.
    let value = value.split_whitespace().next()?;
    for (suffix, seconds) in [("分钟前", 60), ("小时前", 3600), ("天前", 86400)] {
        if let Some(number) = value
            .strip_suffix(suffix)
            .and_then(|v| v.trim().parse::<i64>().ok())
            .filter(|v| (0..=366).contains(v))
        {
            return Some((now - Duration::seconds(number * seconds)).to_rfc3339());
        }
    }
    let zone = FixedOffset::east_opt(8 * 3600)?;
    let today = now.with_timezone(&zone).date_naive();
    let date = if value == "今天" {
        Some(today)
    } else if value == "昨天" {
        today.pred_opt()
    } else {
        // A month/day without a year is ambiguous around New Year; leave unknown.
        NaiveDate::parse_from_str(value, "%Y-%m-%d")
            .ok()
            .or_else(|| NaiveDate::parse_from_str(value, "%Y年%m月%d日").ok())
    }?;
    Some(
        zone.from_local_datetime(&date.and_hms_opt(0, 0, 0)?)
            .single()?
            .to_rfc3339(),
    )
}

// A missing year must never be invented. We can still prove a label is old
// if even its latest possible past occurrence ends before the requested window.
fn definitely_old_label(value: &str, now: DateTime<Utc>, cutoff: DateTime<Utc>) -> bool {
    let value = value.trim().trim_start_matches("发布于").trim();
    let value = value.split_whitespace().next().unwrap_or("");
    let normalized = value
        .replace('月', "-")
        .replace('日', "")
        .replace("发布", "");
    let parts: Vec<_> = normalized.trim_end_matches('-').split('-').collect();
    if !(1..=2).contains(&parts.len()) || !value.contains(['月', '-']) {
        return false;
    }
    let Some(month) = parts[0]
        .parse::<u32>()
        .ok()
        .filter(|v| (1..=12).contains(v))
    else {
        return false;
    };
    let day = if parts.len() == 2 {
        parts[1].parse::<u32>().ok()
    } else {
        None
    };
    if parts.len() == 2 && day.is_none() {
        return false;
    }
    let zone = FixedOffset::east_opt(8 * 3600).unwrap();
    let today = now.with_timezone(&zone).date_naive();
    for year in (today.year() - 8..=today.year()).rev() {
        let end = if let Some(day) = day {
            NaiveDate::from_ymd_opt(year, month, day).and_then(|d| d.succ_opt())
        } else if month == 12 {
            NaiveDate::from_ymd_opt(year + 1, 1, 1)
        } else {
            NaiveDate::from_ymd_opt(year, month + 1, 1)
        };
        let Some(end) = end else {
            continue;
        };
        let start = if let Some(day) = day {
            NaiveDate::from_ymd_opt(year, month, day)
        } else {
            NaiveDate::from_ymd_opt(year, month, 1)
        };
        if start.is_some_and(|d| d <= today) {
            let end = zone
                .from_local_datetime(&end.and_hms_opt(0, 0, 0).unwrap())
                .single()
                .unwrap();
            return end <= cutoff;
        }
    }
    false
}

#[cfg(test)]
mod tests;
