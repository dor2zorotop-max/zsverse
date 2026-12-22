use super::{
    analytics,
    domain::{AnalyticsWindow, MetricSource, MetricsExportResult},
    repository::PerformanceRepository,
    unified_domain::*,
};
use crate::{
    acquisition::{domain::TargetPlatform, library, service::SocialPostService},
    error::AppError,
    paths::AppPaths,
};
use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use std::{collections::BTreeMap, fs, io::Write};

pub(super) fn invalid(key: &str) -> AppError {
    AppError::new("ANALYTICS_INVALID", &format!("d1.errors.{key}"), None)
}

pub fn create_social_snapshot(
    db: &Connection,
    input: SocialMetricInput,
) -> Result<SubjectSnapshot, AppError> {
    let post = SocialPostService::get(db, &input.social_post_id)?.post;
    if post.status != crate::acquisition::domain::SocialPostStatus::Published {
        return Err(invalid("publishedOnly"));
    }
    let time = DateTime::parse_from_rfc3339(&input.captured_at)
        .map_err(|_| invalid("date"))?
        .with_timezone(&Utc);
    let published = post
        .published_at
        .as_deref()
        .and_then(|v| DateTime::parse_from_rfc3339(v).ok())
        .ok_or_else(|| invalid("date"))?;
    if time > Utc::now() || time < published {
        return Err(invalid("date"));
    }
    let m = &input.metrics;
    if m.wants.is_some()
        || [
            m.impressions,
            m.views,
            m.likes,
            m.favorites,
            m.comments,
            m.inquiries,
            m.orders,
        ]
        .into_iter()
        .flatten()
        .any(|n| !(0..=1_000_000_000_000).contains(&n))
        || m.revenue
            .is_some_and(|n| !n.is_finite() || !(0.0..=1_000_000_000_000.0).contains(&n))
        || input
            .notes
            .as_ref()
            .is_some_and(|s| s.chars().count() > 2000)
    {
        return Err(invalid("metrics"));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let captured_at = time.to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    db.execute("INSERT INTO social_metric_snapshots(id,social_post_id,captured_at,impressions,views,likes,favorites,comments,inquiries,orders,revenue,notes,created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",params![id,input.social_post_id,captured_at,m.impressions,m.views,m.likes,m.favorites,m.comments,m.inquiries,m.orders,m.revenue,input.notes,Utc::now().to_rfc3339()])?;
    Ok(SubjectSnapshot {
        id,
        subject: MetricSubject::XiaohongshuPost(input.social_post_id),
        captured_at,
        source: MetricSource::Manual,
        metrics: input.metrics,
        notes: input.notes,
    })
}

pub fn social_snapshots(db: &Connection, id: &str) -> Result<Vec<SubjectSnapshot>, AppError> {
    SocialPostService::get(db, id)?;
    let mut stmt=db.prepare("SELECT id,captured_at,impressions,views,likes,favorites,comments,inquiries,orders,revenue,notes FROM social_metric_snapshots WHERE social_post_id=?1 ORDER BY captured_at DESC,rowid DESC")?;
    let rows = stmt
        .query_map([id], |r| {
            Ok(SubjectSnapshot {
                id: r.get(0)?,
                subject: MetricSubject::XiaohongshuPost(id.into()),
                captured_at: r.get(1)?,
                source: MetricSource::Manual,
                metrics: RawMetrics {
                    impressions: r.get(2)?,
                    views: r.get(3)?,
                    wants: None,
                    likes: r.get(4)?,
                    favorites: r.get(5)?,
                    comments: r.get(6)?,
                    inquiries: r.get(7)?,
                    orders: r.get(8)?,
                    revenue: r.get(9)?,
                },
                notes: r.get(10)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn ratio(n: Option<i64>, d: Option<i64>) -> Option<f64> {
    n.zip(d)
        .filter(|(_, d)| *d > 0)
        .map(|(n, d)| n as f64 / d as f64)
}
pub fn funnel(platform: TargetPlatform, m: &RawMetrics) -> Funnel {
    let (exposure, basis, engagement) = match platform {
        TargetPlatform::Xianyu => (m.views, "views", m.wants),
        TargetPlatform::Xiaohongshu => (
            m.impressions.or(m.views),
            if m.impressions.is_some() {
                "impressions"
            } else {
                "views"
            },
            m.likes
                .zip(m.favorites)
                .zip(m.comments)
                .and_then(|((a, b), c)| a.checked_add(b)?.checked_add(c)),
        ),
    };
    Funnel {
        exposure,
        exposure_basis: exposure.map(|_| basis.into()),
        engagement,
        inquiries: m.inquiries,
        orders: m.orders,
        revenue: m.revenue,
        engagement_rate: ratio(engagement, exposure),
        inquiry_rate: ratio(m.inquiries, exposure),
        conversion_rate: ratio(m.orders, m.inquiries),
    }
}

pub fn in_window(value: &str, window: AnalyticsWindow, now: DateTime<Utc>) -> bool {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .is_some_and(|date| {
            date <= now
                && window
                    .days()
                    .is_none_or(|days| date >= now - Duration::days(days))
        })
}
fn trace(
    db: &Connection,
    subject: &MetricSubject,
) -> Result<(Vec<String>, Vec<String>, Vec<String>), AppError> {
    let mut stmt=db.prepare("SELECT DISTINCT r.id,r.research_session_id FROM research_results r WHERE r.id IN (SELECT research_result_id FROM social_post_sources WHERE social_post_id=?1 AND ?2='xiaohongshu') OR r.id IN (SELECT s.research_result_id FROM acquisition_draft_sources s JOIN acquisition_drafts d ON d.id=s.draft_id WHERE (d.product_id=?1 AND ?2='xianyu') OR (d.social_post_id=?1 AND ?2='xiaohongshu')) ORDER BY r.id")?;
    let rows = stmt
        .query_map(params![subject.id(), subject.platform().as_str()], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let mut sessions = rows.iter().map(|r| r.1.clone()).collect::<Vec<_>>();
    sessions.sort();
    sessions.dedup();
    let mut clusters = Vec::new();
    for (id, _) in &rows {
        let mut stmt = db.prepare(
            "SELECT trend_cluster_id FROM trend_cluster_results WHERE research_result_id=?1",
        )?;
        clusters.extend(
            stmt.query_map([id], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?,
        );
    }
    clusters.sort();
    clusters.dedup();
    Ok((sessions, rows.into_iter().map(|r| r.0).collect(), clusters))
}

pub fn dashboard(db: &Connection, window: AnalyticsWindow) -> Result<UnifiedDashboard, AppError> {
    let now = Utc::now();
    let mut subjects = Vec::new();
    let items = library::list(db)?;
    for row in PerformanceRepository::new(db).published_products(None)? {
        if !in_window(&row.published_at, window, now) {
            continue;
        }
        let subject = MetricSubject::XianyuProduct(row.product_id.clone());
        let snapshots = PerformanceRepository::new(db)
            .list_snapshots(&row.product_id)?
            .into_iter()
            .map(|s| SubjectSnapshot {
                id: s.id,
                subject: subject.clone(),
                captured_at: s.captured_at,
                source: s.source,
                metrics: RawMetrics {
                    views: s.views,
                    wants: s.wants,
                    inquiries: s.inquiries,
                    orders: s.orders,
                    revenue: s.revenue_cumulative,
                    ..Default::default()
                },
                notes: s.notes,
            })
            .collect();
        let meta:Option<(String,Option<String>,Option<String>)>=db.query_row("SELECT topic,content_goal,json_extract(content_json,'$.style') FROM acquisition_drafts WHERE product_id=?1",[&row.product_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional()?;
        let source_type = items
            .iter()
            .find(|i| i.id == row.product_id && i.platform == TargetPlatform::Xianyu)
            .map(|i| i.source_type.as_str())
            .unwrap_or("existing_content")
            .to_string();
        subjects.push(SubjectPerformance {
            subject,
            platform: TargetPlatform::Xianyu,
            title: row.title,
            published_at: row.published_at,
            service_type: row.service_type,
            topic: meta
                .as_ref()
                .map(|m| m.0.clone())
                .filter(|s| !s.is_empty())
                .or(row.concept),
            content_goal: meta.as_ref().and_then(|m| m.1.clone()),
            content_style: meta.and_then(|m| m.2),
            source_type,
            research_sessions: vec![],
            research_results: vec![],
            trend_clusters: vec![],
            snapshots,
            funnel: Default::default(),
            previous_funnel: None,
        });
    }
    for post in SocialPostService::list(db)? {
        if post.status != crate::acquisition::domain::SocialPostStatus::Published {
            continue;
        }
        let Some(published_at) = post.published_at.filter(|v| in_window(v, window, now)) else {
            continue;
        };
        let snapshots = social_snapshots(db, &post.id)?;
        subjects.push(SubjectPerformance {
            subject: MetricSubject::XiaohongshuPost(post.id),
            platform: post.platform,
            title: post.title,
            published_at,
            service_type: None,
            topic: post.topic,
            content_goal: post.content_goal,
            content_style: post.style,
            source_type: post.source_type.as_str().into(),
            research_sessions: vec![],
            research_results: vec![],
            trend_clusters: vec![],
            snapshots,
            funnel: Default::default(),
            previous_funnel: None,
        });
    }
    for row in &mut subjects {
        let published = DateTime::parse_from_rfc3339(&row.published_at).ok();
        row.snapshots.retain(|s| {
            in_window(&s.captured_at, window, now)
                && DateTime::parse_from_rfc3339(&s.captured_at)
                    .ok()
                    .zip(published)
                    .is_some_and(|(s, p)| s >= p)
        });
        row.snapshots.sort_by(|a, b| {
            DateTime::parse_from_rfc3339(&b.captured_at)
                .unwrap()
                .cmp(&DateTime::parse_from_rfc3339(&a.captured_at).unwrap())
        });
        row.funnel = row
            .snapshots
            .first()
            .map(|s| funnel(row.platform, &s.metrics))
            .unwrap_or_default();
        row.previous_funnel = row
            .snapshots
            .get(1)
            .map(|s| funnel(row.platform, &s.metrics));
        (
            row.research_sessions,
            row.research_results,
            row.trend_clusters,
        ) = trace(db, &row.subject)?;
    }
    let groups = groups(&subjects);
    let recommendations = super::feedback::recommendations(db, &subjects, &groups, window)?;
    Ok(UnifiedDashboard {
        window,
        published_count: subjects.len(),
        totals: totals(&subjects.iter().collect::<Vec<_>>()),
        subjects,
        groups,
        recommendations,
    })
}

pub fn totals(rows: &[&SubjectPerformance]) -> FunnelTotals {
    let total = |get: fn(&Funnel) -> Option<f64>| {
        let values = rows.iter().map(|r| get(&r.funnel)).collect::<Vec<_>>();
        KnownTotal {
            value: analytics::sum_known_f64(values.iter().copied()),
            known: values.iter().flatten().count(),
            total: rows.len(),
        }
    };
    FunnelTotals {
        exposure: total(|f| f.exposure.map(|v| v as f64)),
        inquiries: total(|f| f.inquiries.map(|v| v as f64)),
        orders: total(|f| f.orders.map(|v| v as f64)),
        revenue: total(|f| f.revenue),
    }
}
pub fn dimension_keys(row: &SubjectPerformance, dimension: &str) -> Vec<String> {
    let single = match dimension {
        "platform" => Some(row.platform.as_str()),
        "service_type" => row.service_type.as_deref(),
        "topic" => row.topic.as_deref(),
        "content_goal" => row.content_goal.as_deref(),
        "content_style" => row.content_style.as_deref(),
        "source_type" => Some(row.source_type.as_str()),
        _ => None,
    };
    match dimension {
        "research_session" => row.research_sessions.clone(),
        "trend_cluster" => row.trend_clusters.clone(),
        _ => vec![single
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("unknown")
            .into()],
    }
}
pub fn groups(rows: &[SubjectPerformance]) -> Vec<AnalyticsGroup> {
    let mut result = Vec::new();
    for dimension in [
        "platform",
        "service_type",
        "topic",
        "content_goal",
        "content_style",
        "source_type",
        "research_session",
        "trend_cluster",
    ] {
        let mut grouped: BTreeMap<(String, String), Vec<&SubjectPerformance>> = BTreeMap::new();
        for row in rows {
            for key in dimension_keys(row, dimension) {
                grouped
                    .entry((row.platform.as_str().into(), key))
                    .or_default()
                    .push(row);
            }
        }
        for ((_, key), rows) in grouped {
            let rates = rows
                .iter()
                .filter_map(|r| r.funnel.inquiry_rate)
                .collect::<Vec<_>>();
            result.push(AnalyticsGroup {
                dimension: dimension.into(),
                key,
                platform: rows[0].platform,
                published_count: rows.len(),
                totals: totals(&rows),
                known_rate_count: rates.len(),
                mean_inquiry_rate: analytics::mean(&rates),
                confidence: analytics::confidence(rates.len()).into(),
            });
        }
    }
    result
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CsvScope {
    Xianyu,
    Xiaohongshu,
    Summary,
}
pub fn export_csv(
    db: &Connection,
    paths: &AppPaths,
    window: AnalyticsWindow,
    scope: CsvScope,
) -> Result<MetricsExportResult, AppError> {
    if matches!(scope, CsvScope::Xianyu) {
        return super::service::export_csv(db, paths);
    }
    let dashboard = dashboard(db, window)?;
    fs::create_dir_all(paths.exports())?;
    let path = paths
        .exports()
        .join(format!("cross-platform-{}.csv", uuid::Uuid::new_v4()));
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)?;
    file.write_all(b"platform,subject_id,title,published_at,snapshot_id,captured_at,source,impressions,views,xianyu_wants,xiaohongshu_likes,xiaohongshu_favorites,xiaohongshu_comments,inquiries,orders,revenue,exposure,exposure_basis,engagement_rate,inquiry_rate,conversion_rate,service_type,topic,content_goal,content_style,source_type,research_sessions,research_results,trend_clusters,notes\r\n")?;
    let mut row_count = 0;
    for row in &dashboard.subjects {
        if matches!(scope, CsvScope::Xiaohongshu) && row.platform != TargetPlatform::Xiaohongshu {
            continue;
        }
        let snapshots: Vec<Option<&SubjectSnapshot>> = if matches!(scope, CsvScope::Summary) {
            vec![row.snapshots.first()]
        } else {
            row.snapshots.iter().map(Some).collect()
        };
        for snapshot in snapshots {
            let raw = snapshot.map(|s| s.metrics.clone()).unwrap_or_default();
            let f = funnel(row.platform, &raw);
            let num = |n: Option<i64>| n.map(|v| v.to_string()).unwrap_or_default();
            let float = |n: Option<f64>| n.map(|v| v.to_string()).unwrap_or_default();
            let columns = vec![
                row.platform.as_str().into(),
                row.subject.id().into(),
                row.title.clone(),
                row.published_at.clone(),
                snapshot.map(|s| s.id.clone()).unwrap_or_default(),
                snapshot.map(|s| s.captured_at.clone()).unwrap_or_default(),
                snapshot
                    .map(|s| s.source.as_str().into())
                    .unwrap_or_default(),
                num(raw.impressions),
                num(raw.views),
                num(raw.wants),
                num(raw.likes),
                num(raw.favorites),
                num(raw.comments),
                num(raw.inquiries),
                num(raw.orders),
                float(raw.revenue),
                num(f.exposure),
                f.exposure_basis.unwrap_or_default(),
                float(f.engagement_rate),
                float(f.inquiry_rate),
                float(f.conversion_rate),
                row.service_type.clone().unwrap_or_default(),
                row.topic.clone().unwrap_or_default(),
                row.content_goal.clone().unwrap_or_default(),
                row.content_style.clone().unwrap_or_default(),
                row.source_type.clone(),
                row.research_sessions.join("|"),
                row.research_results.join("|"),
                row.trend_clusters.join("|"),
                snapshot.and_then(|s| s.notes.clone()).unwrap_or_default(),
            ];
            let escaped = columns
                .iter()
                .map(|s| {
                    let safe = if s.trim_start().starts_with(['=', '+', '-', '@']) {
                        format!("'{s}")
                    } else {
                        s.clone()
                    };
                    super::service::csv_escape(&safe)
                })
                .collect::<Vec<_>>()
                .join(",");
            writeln!(file, "{escaped}\r")?;
            row_count += 1;
        }
    }
    file.sync_all()?;
    Ok(MetricsExportResult {
        path: path.to_string_lossy().into_owned(),
        row_count,
    })
}
