use super::{domain::AnalyticsWindow, feedback, unified::*, unified_domain::*};
use crate::{
    acquisition::{domain::*, planning, service::SocialPostService},
    paths::AppPaths,
};
use chrono::{Duration, Utc};
use rusqlite::{params, Connection};

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    db
}
fn post(db: &Connection, topic: &str, days: i64, published: bool) -> String {
    let id = SocialPostService::create_draft(
        db,
        CreateSocialPostInput {
            platform: TargetPlatform::Xiaohongshu,
            title: format!("{topic} title"),
            body: "Body".into(),
            cta: None,
            topic: Some(topic.into()),
            content_goal: Some("inquiry".into()),
            style: Some("tutorial".into()),
            source_type: ContentSourceType::ManualTopic,
        },
    )
    .unwrap()
    .post
    .id;
    if published {
        db.execute(
            "UPDATE social_posts SET status='published',published_at=?2 WHERE id=?1",
            params![id, (Utc::now() - Duration::days(days)).to_rfc3339()],
        )
        .unwrap();
    }
    id
}
fn input(id: &str, hours: i64, metrics: RawMetrics) -> SocialMetricInput {
    SocialMetricInput {
        social_post_id: id.into(),
        captured_at: (Utc::now() - Duration::hours(hours)).to_rfc3339(),
        metrics,
        notes: Some("manual fixture".into()),
    }
}
fn sample() -> RawMetrics {
    RawMetrics {
        impressions: Some(1000),
        likes: Some(50),
        favorites: Some(20),
        comments: Some(5),
        inquiries: Some(3),
        orders: Some(1),
        revenue: Some(500.0),
        ..Default::default()
    }
}

#[test]
fn manual_snapshots_are_immutable_nullable_and_keep_all_platform_fields() {
    let db = db();
    let id = post(&db, "Beauty", 4, true);
    let first = create_social_snapshot(&db, input(&id, 2, sample())).unwrap();
    let f = funnel(TargetPlatform::Xiaohongshu, &first.metrics);
    assert_eq!(f.exposure, Some(1000));
    assert_eq!(f.engagement, Some(75));
    assert_eq!(f.engagement_rate, Some(0.075));
    assert_eq!(f.inquiry_rate, Some(0.003));
    assert_eq!(f.conversion_rate, Some(1.0 / 3.0));
    assert_eq!(f.revenue, Some(500.0));
    create_social_snapshot(
        &db,
        input(
            &id,
            1,
            RawMetrics {
                views: Some(1500),
                likes: Some(0),
                revenue: Some(600.0),
                ..Default::default()
            },
        ),
    )
    .unwrap();
    let snapshots = social_snapshots(&db, &id).unwrap();
    assert_eq!(snapshots.len(), 2);
    assert_eq!(snapshots[1].id, first.id);
    assert_eq!(snapshots[0].metrics.likes, Some(0));
    assert_eq!(snapshots[0].metrics.inquiries, None);
    let d = dashboard(&db, AnalyticsWindow::Days7).unwrap();
    assert_eq!(d.subjects[0].snapshots.len(), 2);
    assert_eq!(d.subjects[0].funnel.exposure, Some(1500));
    assert_eq!(
        d.subjects[0].funnel.exposure_basis.as_deref(),
        Some("views")
    );
    assert!(d.subjects[0].funnel.engagement.is_none());
    assert_eq!(d.totals.revenue.value, Some(600.0));
    assert_eq!(d.totals.inquiries.value, None);
    assert!(db
        .execute("UPDATE social_metric_snapshots SET likes=7", [])
        .is_err());
    assert!(db
        .execute("DELETE FROM social_metric_snapshots", [])
        .is_err());
    assert!(db
        .execute("UPDATE social_metric_snapshots SET source='xianyu_web'", [])
        .is_err());
}

#[test]
fn unpublished_invalid_future_and_prepublication_snapshots_are_rejected() {
    let db = db();
    let id = post(&db, "Draft", 4, false);
    assert!(create_social_snapshot(&db, input(&id, 1, sample())).is_err());
    for status in ["ready", "reviewed", "archived"] {
        db.execute(
            "UPDATE social_posts SET status=?1 WHERE id=?2",
            params![status, id],
        )
        .unwrap();
        assert!(create_social_snapshot(&db, input(&id, 1, sample())).is_err());
    }
    let id = post(&db, "Published", 4, true);
    for hours in [-1, 1000] {
        assert!(create_social_snapshot(&db, input(&id, hours, sample())).is_err());
    }
    let mut bad = input(&id, 1, sample());
    bad.captured_at = "yesterday".into();
    assert!(create_social_snapshot(&db, bad).is_err());
    for raw in [
        RawMetrics {
            likes: Some(-1),
            ..Default::default()
        },
        RawMetrics {
            wants: Some(1),
            ..Default::default()
        },
        RawMetrics {
            revenue: Some(f64::INFINITY),
            ..Default::default()
        },
    ] {
        assert!(create_social_snapshot(&db, input(&id, 1, raw)).is_err());
    }
    let empty = create_social_snapshot(&db, input(&id, 1, RawMetrics::default())).unwrap();
    assert!(empty.metrics.views.is_none());
}

#[test]
fn funnel_keeps_platform_semantics_and_unknown_denominators() {
    let x = funnel(
        TargetPlatform::Xianyu,
        &RawMetrics {
            views: Some(100),
            wants: Some(20),
            likes: Some(900),
            inquiries: Some(0),
            orders: Some(0),
            revenue: Some(25.0),
            ..Default::default()
        },
    );
    assert_eq!(x.engagement, Some(20));
    assert_eq!(x.engagement_rate, Some(0.2));
    assert_eq!(x.inquiry_rate, Some(0.0));
    assert_eq!(x.conversion_rate, None);
    for exposure in [None, Some(0)] {
        let f = funnel(
            TargetPlatform::Xiaohongshu,
            &RawMetrics {
                impressions: exposure,
                likes: Some(0),
                favorites: Some(0),
                comments: Some(0),
                inquiries: Some(2),
                revenue: Some(20.0),
                ..Default::default()
            },
        );
        assert!(f.engagement_rate.is_none());
        assert!(f.inquiry_rate.is_none());
        assert_eq!(f.revenue, Some(20.0));
    }
    let f = funnel(
        TargetPlatform::Xiaohongshu,
        &RawMetrics {
            impressions: Some(0),
            views: Some(100),
            ..Default::default()
        },
    );
    assert_eq!(f.exposure, Some(0)); // Known zero does not trigger fallback.
}

fn xianyu(db: &Connection) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    db.execute("INSERT INTO products(id,sku,category,title,price,status,created_at,updated_at,service_type,publish_status,published_at) VALUES (?1,?1,'Design','Xianyu title',10,'active','now','now','store_poster','published',?2)",params![id,(Utc::now()-Duration::days(2)).to_rfc3339()]).unwrap();
    super::service::create_manual_snapshot(
        db,
        super::domain::CreateMetricSnapshotInput {
            product_id: id.clone(),
            captured_at: Some((Utc::now() - Duration::hours(1)).to_rfc3339()),
            views: Some(200),
            wants: Some(4),
            inquiries: Some(2),
            valid_inquiries: None,
            orders: None,
            revenue_cumulative: Some(30.0),
            listing_status: None,
            notes: None,
        },
    )
    .unwrap();
    id
}
#[test]
fn aggregation_counts_known_items_per_field_and_groups_by_platform() {
    let db = db();
    xianyu(&db);
    let id = post(&db, "Beauty", 2, true);
    create_social_snapshot(&db, input(&id, 1, sample())).unwrap();
    post(&db, "Unknown", 2, true);
    let d = dashboard(&db, AnalyticsWindow::Days7).unwrap();
    assert_eq!(d.published_count, 3);
    assert_eq!(d.totals.exposure.value, Some(1200.0));
    assert_eq!(d.totals.exposure.known, 2);
    assert_eq!(d.totals.exposure.total, 3);
    assert_eq!(d.totals.orders.known, 1);
    assert_eq!(d.totals.revenue.value, Some(530.0));
    assert!(d
        .groups
        .iter()
        .any(|g| g.dimension == "service_type" && g.key == "store_poster"));
    for (dimension, key) in [
        ("topic", "Beauty"),
        ("content_goal", "inquiry"),
        ("content_style", "tutorial"),
        ("source_type", "manual_topic"),
    ] {
        assert!(d
            .groups
            .iter()
            .any(|g| g.dimension == dimension && g.key == key));
    }
    assert_eq!(
        d.groups
            .iter()
            .filter(|g| g.dimension == "platform")
            .count(),
        2
    );
    assert_eq!(
        d.subjects
            .iter()
            .find(|r| r.platform == TargetPlatform::Xianyu)
            .unwrap()
            .snapshots[0]
            .metrics
            .likes,
        None
    );
}

#[test]
fn all_windows_filter_publication_and_capture_times_explicitly() {
    let db = db();
    for days in [2, 20, 60, 120] {
        let id = post(&db, "A topic", days, true);
        create_social_snapshot(&db, input(&id, 1, sample())).unwrap();
    }
    for (window, count) in [
        (AnalyticsWindow::Days7, 1),
        (AnalyticsWindow::Days30, 2),
        (AnalyticsWindow::Days90, 3),
        (AnalyticsWindow::All, 4),
    ] {
        assert_eq!(dashboard(&db, window).unwrap().published_count, count);
    }
    let now = Utc::now();
    assert!(!in_window("invalid", AnalyticsWindow::All, now));
    assert!(!in_window(
        &(now + Duration::days(1)).to_rfc3339(),
        AnalyticsWindow::All,
        now
    ));
    assert!(!in_window(
        &(now - Duration::days(8)).to_rfc3339(),
        AnalyticsWindow::Days7,
        now
    ));
}

#[test]
fn research_and_cluster_trace_reach_metrics_without_changing_scores() {
    let db = db();
    let id = post(&db, "Research beauty", 2, true);
    create_social_snapshot(&db, input(&id, 1, sample())).unwrap();
    db.execute_batch("INSERT INTO research_sessions(id,topic,target_platform,time_window,language,region,status,created_at) VALUES ('session','Beauty','xiaohongshu','last_7_days','en-US','CN','completed','now');
    INSERT INTO research_results(id,research_session_id,title,canonical_url,source_domain,retrieved_at,query,source_type,normalized_title,created_at) VALUES ('result','session','Source','https://example.org','example.org','now','query','official','source','now');
    INSERT INTO trend_clusters(id,research_session_id,title,summary,status,created_at,updated_at) VALUES ('cluster','session','Beauty','Summary','unused','now','now');
    INSERT INTO trend_cluster_results VALUES ('cluster','result','now');").unwrap();
    db.execute(
        "INSERT INTO social_post_sources VALUES (?1,'result','now')",
        [&id],
    )
    .unwrap();
    db.execute(
        "UPDATE social_posts SET source_type='trend_research' WHERE id=?1",
        [&id],
    )
    .unwrap();
    let d = dashboard(&db, AnalyticsWindow::All).unwrap();
    let row = &d.subjects[0];
    assert_eq!(row.research_sessions, vec!["session"]);
    assert_eq!(row.research_results, vec!["result"]);
    assert_eq!(row.trend_clusters, vec!["cluster"]);
    assert_eq!(row.funnel.inquiry_rate, Some(0.003));
    for dim in ["research_session", "trend_cluster", "source_type"] {
        assert!(d.groups.iter().any(|g| g.dimension == dim));
    }
}

fn feedback_fixture() -> Connection {
    let db = db();
    for (topic, count, first, last) in [("APP", 5, 20, 50), ("PDF", 6, 1, 1), ("Travel", 1, 1, 1)] {
        for _ in 0..count {
            let id = post(&db, topic, 4, true);
            create_social_snapshot(
                &db,
                input(
                    &id,
                    2,
                    RawMetrics {
                        impressions: Some(500),
                        inquiries: Some(first),
                        ..Default::default()
                    },
                ),
            )
            .unwrap();
            create_social_snapshot(
                &db,
                input(
                    &id,
                    1,
                    RawMetrics {
                        impressions: Some(1000),
                        inquiries: Some(last),
                        ..Default::default()
                    },
                ),
            )
            .unwrap();
        }
    }
    db
}
#[test]
fn recommendations_explain_evidence_and_never_modify_today_on_read() {
    let db = feedback_fixture();
    let d = dashboard(&db, AnalyticsWindow::Days7).unwrap();
    let r = d
        .recommendations
        .iter()
        .find(|r| r.dimension == "topic" && r.key == "APP")
        .unwrap();
    assert_eq!(r.action, "increase");
    assert_eq!(r.known_rate_count, 5);
    assert_eq!(r.stable_count, 5);
    assert_eq!(r.confidence, "preliminary");
    assert_eq!(r.platform_median, Some(0.001));
    let low = d
        .recommendations
        .iter()
        .find(|r| r.dimension == "topic" && r.key == "Travel")
        .unwrap();
    assert_eq!(low.action, "observe");
    assert_eq!(low.confidence, "insufficient_data");
    assert!(planning::today(&db).unwrap().is_empty());
    assert_eq!(
        db.query_row(
            "SELECT COUNT(*) FROM performance_recommendations",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
    for (size, value) in [
        (2, "insufficient_data"),
        (3, "low_confidence"),
        (4, "low_confidence"),
        (5, "preliminary"),
    ] {
        assert_eq!(super::analytics::confidence(size), value);
    }
}

#[test]
fn preview_confirmation_staleness_locks_exploration_and_duplicate_apply() {
    use crate::daily_operations::{domain::GeneratePlanInput, service::generate_plan};
    let db = feedback_fixture();
    let plan = generate_plan(
        &db,
        GeneratePlanInput {
            store_poster_count: 1,
            pdf_count: 0,
            portrait_count: 0,
            theme_preferences: String::new(),
        },
    )
    .unwrap();
    db.execute(
        "UPDATE daily_plan_items SET locked=1 WHERE daily_plan_id=?1",
        [&plan.id],
    )
    .unwrap();
    let before = db
        .query_row("SELECT title_seed FROM daily_plan_items LIMIT 1", [], |r| {
            r.get::<_, String>(0)
        })
        .unwrap();
    let d = dashboard(&db, AnalyticsWindow::Days7).unwrap();
    let r = d
        .recommendations
        .iter()
        .find(|r| r.dimension == "topic" && r.key == "APP")
        .unwrap();
    let p = feedback::preview(&db, &r.id, AnalyticsWindow::Days7).unwrap();
    assert_eq!(p.locked_skipped, 1);
    assert_eq!(p.remove_count, 0);
    assert_eq!(p.additions.len(), 2);
    assert!(p.additions[1].exploration);
    let apply_input = |token: String, confirmed| ApplyFeedbackInput {
        recommendation_id: r.id.clone(),
        window: AnalyticsWindow::Days7,
        preview_token: token,
        confirmed,
    };
    assert!(feedback::apply(&db, apply_input(p.token.clone(), false)).is_err());
    planning::add(
        &db,
        planning::AddCandidateInput {
            platform: TargetPlatform::Xiaohongshu,
            topic: "Existing idea".into(),
            content_goal: None,
            research_session_id: None,
            result_ids: vec![],
        },
    )
    .unwrap();
    assert!(feedback::apply(&db, apply_input(p.token, true)).is_err());
    let p = feedback::preview(&db, &r.id, AnalyticsWindow::Days7).unwrap();
    let added = feedback::apply(&db, apply_input(p.token.clone(), true)).unwrap();
    assert_eq!(added.len(), 2);
    assert_eq!(added[0].source_type, ContentSourceType::PerformanceFeedback);
    assert!(added[1].is_exploration);
    assert_eq!(
        added[0].feedback_recommendation_id.as_deref(),
        Some(r.id.as_str())
    );
    assert!(feedback::apply(&db, apply_input(p.token, true)).is_err());
    assert_eq!(
        db.query_row("SELECT title_seed FROM daily_plan_items LIMIT 1", [], |r| r
            .get::<_, String>(0))
            .unwrap(),
        before
    );
    assert_eq!(
        db.query_row("SELECT locked FROM daily_plan_items LIMIT 1", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert!(super::repository::PerformanceRepository::new(&db)
        .list_recommendations()
        .unwrap()
        .is_empty());
}

#[test]
fn csv_preserves_raw_columns_unknown_blanks_and_existing_xianyu_export() {
    let db = db();
    xianyu(&db);
    let id = post(&db, "Beauty", 2, true);
    create_social_snapshot(
        &db,
        input(
            &id,
            1,
            RawMetrics {
                likes: Some(0),
                revenue: Some(500.0),
                ..Default::default()
            },
        ),
    )
    .unwrap();
    let paths = AppPaths::new(
        crate::database::test_data_root().join(format!("analytics-{}", uuid::Uuid::new_v4())),
    );
    let social = export_csv(&db, &paths, AnalyticsWindow::All, CsvScope::Xiaohongshu).unwrap();
    let text = std::fs::read_to_string(social.path).unwrap();
    assert_eq!(social.row_count, 1);
    let lines = text.lines().collect::<Vec<_>>();
    let columns = lines[0].split(',').collect::<Vec<_>>();
    let values = lines[1].split(',').collect::<Vec<_>>();
    for key in [
        "views",
        "impressions",
        "xianyu_wants",
        "inquiries",
        "orders",
    ] {
        assert_eq!(values[columns.iter().position(|v| *v == key).unwrap()], "");
    }
    assert_eq!(
        values[columns
            .iter()
            .position(|v| *v == "xiaohongshu_likes")
            .unwrap()],
        "0"
    );
    assert_eq!(
        export_csv(&db, &paths, AnalyticsWindow::All, CsvScope::Summary)
            .unwrap()
            .row_count,
        2
    );
    let old = export_csv(&db, &paths, AnalyticsWindow::All, CsvScope::Xianyu).unwrap();
    assert!(std::fs::read_to_string(old.path)
        .unwrap()
        .starts_with("snapshot_id,product_id,publish_job_id"));
}
