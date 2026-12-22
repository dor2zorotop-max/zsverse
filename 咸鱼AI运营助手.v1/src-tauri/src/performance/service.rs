use super::{
    analytics,
    domain::{
        AnalyticsWindow, ApplyRecommendationInput, CreateMetricSnapshotInput, MetricsExportResult,
        PerformanceDashboard, PerformanceOverview, PerformanceRecommendation,
        PlannerRatioRecommendation, PublishedProductPerformance, RecommendationEvidence, ScoreGoal,
    },
    repository::PerformanceRepository,
};
use crate::{
    browser::{MetricsCollectionService, XIANYU_METRICS_ADAPTER_VERSION},
    daily_operations::{domain::DailyStrategy, repository::DailyPlanRepository},
    error::AppError,
    paths::AppPaths,
};
use chrono::{DateTime, Duration, Utc};
use rusqlite::Connection;
use std::{fs, io::Write};

pub fn create_manual_snapshot(
    connection: &Connection,
    input: CreateMetricSnapshotInput,
) -> Result<super::domain::PublishedMetricSnapshot, AppError> {
    PerformanceRepository::new(connection).create_manual_snapshot(input)
}

pub fn dashboard(
    connection: &Connection,
    window: AnalyticsWindow,
    score_goal: ScoreGoal,
) -> Result<PerformanceDashboard, AppError> {
    let repository = PerformanceRepository::new(connection);
    let now = Utc::now();
    let cutoff = window
        .days()
        .map(|days| (now - Duration::days(days)).to_rfc3339());
    let seven_day_cutoff = now - Duration::days(7);
    let rows = repository.published_products(None)?;
    let mut products = Vec::with_capacity(rows.len());
    let mut seven_day_view_growth = Vec::with_capacity(rows.len());
    for row in rows {
        let all_snapshots = repository.list_snapshots(&row.product_id)?;
        seven_day_view_growth.push(view_growth_since(&all_snapshots, seven_day_cutoff, now));
        let snapshots = all_snapshots
            .into_iter()
            .filter(|snapshot| {
                cutoff
                    .as_deref()
                    .is_none_or(|cutoff| snapshot.captured_at.as_str() >= cutoff)
            })
            .collect::<Vec<_>>();
        let latest = snapshots.first().cloned();
        let previous = snapshots.get(1);
        let derived = analytics::derive(&row.published_at, previous, latest.as_ref());
        let theme_key = theme_key(
            row.search_intent.as_deref(),
            row.concept.as_deref(),
            row.differentiation_angle.as_deref(),
        );
        products.push(PublishedProductPerformance {
            product_id: row.product_id,
            title: row.title,
            service_type: row.service_type,
            search_intent: row.search_intent,
            concept: row.concept,
            differentiation_angle: row.differentiation_angle,
            theme_key,
            published_at: row.published_at,
            published_url: row.published_url,
            latest,
            snapshot_count: snapshots.len(),
            derived,
            performance_score: None,
        });
    }
    analytics::assign_scores(&mut products, score_goal);
    let service_types = analytics::aggregate_by(&products, |item| item.service_type.as_deref());
    let themes = analytics::aggregate_by(&products, |item| item.theme_key.as_deref());
    maybe_create_planner_recommendation(connection, window, &service_types)?;
    let recommendations = repository.list_recommendations()?;
    let overview = overview(&products, seven_day_view_growth.into_iter());
    Ok(PerformanceDashboard {
        window,
        score_goal,
        score_weights: analytics::weights(score_goal),
        overview,
        products,
        service_types,
        themes,
        recommendations,
    })
}

pub fn apply_recommendation(
    connection: &Connection,
    input: ApplyRecommendationInput,
) -> Result<PerformanceRecommendation, AppError> {
    if !input.confirmed {
        return Err(AppError::new(
            "RECOMMENDATION_CONFIRMATION_REQUIRED",
            "m6.errors.recommendationConfirmationRequired",
            None,
        ));
    }
    let transaction = connection.unchecked_transaction()?;
    let repository = PerformanceRepository::new(&transaction);
    let recommendation = repository.get_recommendation(&input.recommendation_id)?;
    if recommendation.status != "pending" {
        return Err(AppError::new(
            "RECOMMENDATION_NOT_PENDING",
            "m6.errors.recommendationNotPending",
            None,
        ));
    }
    let current = DailyPlanRepository::new(&transaction).strategy()?;
    let suggested = &recommendation.recommendation;
    let next = DailyStrategy {
        target_count: suggested.target_count,
        store_poster_ratio: suggested.store_poster_ratio,
        pdf_ratio: suggested.pdf_ratio,
        portrait_ratio: suggested.portrait_ratio,
        ..current
    };
    DailyPlanRepository::new(&transaction).save_strategy(&next)?;
    repository.mark_recommendation_applied(&input.recommendation_id)?;
    transaction.commit()?;
    PerformanceRepository::new(connection).get_recommendation(&input.recommendation_id)
}

pub fn dismiss_recommendation(
    connection: &Connection,
    id: &str,
) -> Result<PerformanceRecommendation, AppError> {
    PerformanceRepository::new(connection).dismiss_recommendation(id)
}

pub fn export_csv(
    connection: &Connection,
    paths: &AppPaths,
) -> Result<MetricsExportResult, AppError> {
    let repository = PerformanceRepository::new(connection);
    fs::create_dir_all(paths.exports())?;
    let path = unique_export_path(paths);
    let mut file = fs::File::create(&path)?;
    file.write_all(b"snapshot_id,product_id,publish_job_id,item_id,captured_at,source,adapter_version,views,wants,inquiries,valid_inquiries,orders,revenue_cumulative,listing_status,notes,anomaly_fields\r\n")?;
    let mut row_count = 0;
    for product in repository.published_products(None)? {
        for snapshot in repository.list_snapshots(&product.product_id)? {
            let columns = [
                snapshot.id,
                snapshot.product_id,
                snapshot.publish_job_id.unwrap_or_default(),
                snapshot.item_id.unwrap_or_default(),
                snapshot.captured_at,
                snapshot.source.as_str().to_owned(),
                snapshot.adapter_version.unwrap_or_default(),
                snapshot
                    .views
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .wants
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .inquiries
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .valid_inquiries
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .orders
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .revenue_cumulative
                    .map(|value| value.to_string())
                    .unwrap_or_default(),
                snapshot
                    .listing_status
                    .map(|value| value.as_str().to_owned())
                    .unwrap_or_default(),
                snapshot.notes.unwrap_or_default(),
                snapshot.anomaly_fields.join("|"),
            ];
            file.write_all(
                columns
                    .iter()
                    .map(|column| csv_escape(column))
                    .collect::<Vec<_>>()
                    .join(",")
                    .as_bytes(),
            )?;
            file.write_all(b"\r\n")?;
            row_count += 1;
        }
    }
    file.flush()?;
    Ok(MetricsExportResult {
        path: path.to_string_lossy().into_owned(),
        row_count,
    })
}

pub fn sync_metrics(
    connection: &Connection,
    browser: &impl MetricsCollectionService,
    product_ids: Vec<String>,
) -> Result<Vec<super::domain::SyncMetricItemResult>, AppError> {
    if product_ids.is_empty() || product_ids.len() > 10 {
        return Err(AppError::new(
            "METRICS_SYNC_SELECTION_INVALID",
            "m6.errors.metricsSyncSelectionInvalid",
            None,
        ));
    }
    let mut deduplicated = Vec::new();
    for id in product_ids {
        let id = id.trim().to_owned();
        if !id.is_empty() && !deduplicated.contains(&id) {
            deduplicated.push(id);
        }
    }
    if deduplicated.is_empty() {
        return Err(AppError::new(
            "METRICS_SYNC_SELECTION_INVALID",
            "m6.errors.metricsSyncSelectionInvalid",
            None,
        ));
    }
    let repository = PerformanceRepository::new(connection);
    let mut results = Vec::with_capacity(deduplicated.len());
    for product_id in deduplicated {
        let result = (|| {
            let published_url = repository.published_url(&product_id)?;
            let evidence = browser.read_own_item_metrics(&published_url)?;
            repository.create_web_snapshot(
                CreateMetricSnapshotInput {
                    product_id: product_id.clone(),
                    captured_at: None,
                    views: evidence.views,
                    wants: None,
                    inquiries: None,
                    valid_inquiries: None,
                    orders: None,
                    revenue_cumulative: None,
                    listing_status: Some(evidence.listing_status),
                    notes: evidence.views_signal,
                },
                XIANYU_METRICS_ADAPTER_VERSION,
            )
        })();
        let item = match result {
            Ok(snapshot) => super::domain::SyncMetricItemResult {
                product_id,
                status: "success".to_owned(),
                snapshot: Some(snapshot),
                error_code: None,
                error_message_key: None,
            },
            Err(error) => super::domain::SyncMetricItemResult {
                product_id,
                status: "failed".to_owned(),
                snapshot: None,
                error_code: Some(error.code),
                error_message_key: Some(error.message_key),
            },
        };
        let stop = item.error_code.as_deref() == Some("SECURITY_VERIFICATION_REQUIRED");
        results.push(item);
        if stop {
            break;
        }
    }
    Ok(results)
}

fn overview(
    products: &[PublishedProductPerformance],
    seven_day_view_growth: impl Iterator<Item = Option<i64>>,
) -> PerformanceOverview {
    let known_views = analytics::sum_known_i64(
        products
            .iter()
            .map(|item| item.latest.as_ref().and_then(|value| value.views)),
    );
    let known_wants = analytics::sum_known_i64(
        products
            .iter()
            .map(|item| item.latest.as_ref().and_then(|value| value.wants)),
    );
    let known_inquiries = analytics::sum_known_i64(
        products
            .iter()
            .map(|item| item.latest.as_ref().and_then(|value| value.inquiries)),
    );
    let known_orders = analytics::sum_known_i64(
        products
            .iter()
            .map(|item| item.latest.as_ref().and_then(|value| value.orders)),
    );
    let known_revenue = analytics::sum_known_f64(products.iter().map(|item| {
        item.latest
            .as_ref()
            .and_then(|value| value.revenue_cumulative)
    }));
    let seven_days_ago = Utc::now() - Duration::days(7);
    PerformanceOverview {
        published_count: products.len(),
        active_count: products
            .iter()
            .filter(|item| {
                item.latest
                    .as_ref()
                    .and_then(|value| value.listing_status)
                    .is_some_and(|status| status == super::domain::ListingStatus::Active)
            })
            .count(),
        known_views,
        known_wants,
        known_inquiries,
        known_orders,
        known_revenue,
        published_last_7_days: products
            .iter()
            .filter(|item| {
                parse_time(&item.published_at).is_some_and(|time| time >= seven_days_ago)
            })
            .count(),
        view_growth_last_7_days: analytics::sum_known_i64(seven_day_view_growth),
        missing_inquiries_count: products
            .iter()
            .filter(|item| {
                item.latest
                    .as_ref()
                    .is_none_or(|value| value.inquiries.is_none())
            })
            .count(),
    }
}

fn view_growth_since(
    snapshots: &[super::domain::PublishedMetricSnapshot],
    cutoff: DateTime<Utc>,
    now: DateTime<Utc>,
) -> Option<i64> {
    let known = snapshots
        .iter()
        .filter_map(|snapshot| {
            let captured_at = parse_time(&snapshot.captured_at)?;
            (captured_at >= cutoff && captured_at <= now).then_some((captured_at, snapshot.views?))
        })
        .collect::<Vec<_>>();
    let latest = known.iter().max_by_key(|(captured_at, _)| *captured_at)?.1;
    let earliest = known.iter().min_by_key(|(captured_at, _)| *captured_at)?.1;
    (known.len() >= 2 && latest >= earliest).then_some(latest - earliest)
}

fn maybe_create_planner_recommendation(
    connection: &Connection,
    window: AnalyticsWindow,
    aggregates: &[super::domain::PerformanceAggregate],
) -> Result<(), AppError> {
    let mut eligible = aggregates
        .iter()
        .filter(|item| item.known_metric_count >= 5 && item.mean_views_per_day.is_some())
        .collect::<Vec<_>>();
    if eligible.len() < 2 {
        return Ok(());
    }
    eligible.sort_by(|left, right| {
        right
            .mean_views_per_day
            .unwrap_or_default()
            .total_cmp(&left.mean_views_per_day.unwrap_or_default())
    });
    let best = eligible[0];
    let worst = eligible[eligible.len() - 1];
    if best.key == worst.key || best.mean_views_per_day <= worst.mean_views_per_day {
        return Ok(());
    }
    let current = DailyPlanRepository::new(connection).strategy()?;
    let mut ratios = [
        current.store_poster_ratio,
        current.pdf_ratio,
        current.portrait_ratio,
    ];
    let Some(best_index) = service_index(&best.key) else {
        return Ok(());
    };
    let Some(worst_index) = service_index(&worst.key) else {
        return Ok(());
    };
    if ratios[worst_index] < 10 || ratios[best_index] > 90 {
        return Ok(());
    }
    ratios[best_index] += 10;
    ratios[worst_index] -= 10;
    let evidence = RecommendationEvidence {
        window,
        metric: "mean_views_per_day".to_owned(),
        sample_size: best.known_metric_count + worst.known_metric_count,
        comparison: format!(
            "{} n={} mean_views_per_day={:.2}; {} n={} mean_views_per_day={:.2}",
            best.key,
            best.known_metric_count,
            best.mean_views_per_day.unwrap_or_default(),
            worst.key,
            worst.known_metric_count,
            worst.mean_views_per_day.unwrap_or_default()
        ),
    };
    let recommendation = PlannerRatioRecommendation {
        target_count: current.target_count,
        store_poster_ratio: ratios[0],
        pdf_ratio: ratios[1],
        portrait_ratio: ratios[2],
        reason: "planner_ratio_shift".to_owned(),
        increase_service_type: Some(best.key.clone()),
        decrease_service_type: Some(worst.key.clone()),
    };
    PerformanceRepository::new(connection).create_recommendation(
        "planner_ratio",
        &evidence,
        &recommendation,
    )?;
    Ok(())
}

fn service_index(value: &str) -> Option<usize> {
    match value {
        "store_poster" => Some(0),
        "pdf_image_editing" => Some(1),
        "ai_portrait" => Some(2),
        _ => None,
    }
}

fn theme_key(
    search_intent: Option<&str>,
    concept: Option<&str>,
    differentiation_angle: Option<&str>,
) -> Option<String> {
    let parts = [search_intent, concept, differentiation_angle]
        .into_iter()
        .flatten()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .collect::<Vec<_>>();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

fn parse_time(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|value| value.with_timezone(&Utc))
}

fn unique_export_path(paths: &AppPaths) -> std::path::PathBuf {
    let stem = format!(
        "published-metrics-{}",
        chrono::Local::now().format("%Y%m%d-%H%M%S")
    );
    let candidate = paths.exports().join(format!("{stem}.csv"));
    if !candidate.exists() {
        return candidate;
    }
    paths
        .exports()
        .join(format!("{stem}-{}.csv", uuid::Uuid::new_v4()))
}

pub(super) fn csv_escape(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        browser::{metrics_adapter::MetricsPageEvidence, BrowserAutomationService},
        database::run_migrations,
        performance::domain::{ListingStatus, MetricSource},
    };
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct ReadOnlyBrowser;

    impl MetricsCollectionService for ReadOnlyBrowser {
        fn read_own_item_metrics(
            &self,
            _published_url: &str,
        ) -> Result<MetricsPageEvidence, AppError> {
            Ok(MetricsPageEvidence {
                page_url: "https://www.goofish.com/item".to_owned(),
                item_id: Some("1000000000000".to_owned()),
                trusted_item_page: true,
                own_item_page: true,
                seller_controls: true,
                security_challenge: false,
                page_unavailable: false,
                listing_status: ListingStatus::Active,
                views: Some(88),
                views_signal: Some("visible_text_views".to_owned()),
            })
        }
    }

    struct SecurityStopBrowser {
        calls: AtomicUsize,
    }

    impl MetricsCollectionService for SecurityStopBrowser {
        fn read_own_item_metrics(
            &self,
            _published_url: &str,
        ) -> Result<MetricsPageEvidence, AppError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            Err(AppError::new(
                "SECURITY_VERIFICATION_REQUIRED",
                "m6.errors.securityVerificationRequired",
                None,
            ))
        }
    }

    fn recommendation_database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
    }

    #[test]
    fn planner_setting_changes_only_after_explicit_confirmation() {
        let connection = recommendation_database();
        let repository = PerformanceRepository::new(&connection);
        let recommendation = repository
            .create_recommendation(
                "planner_ratio",
                &RecommendationEvidence {
                    window: AnalyticsWindow::Days14,
                    metric: "mean_views_per_day".to_owned(),
                    sample_size: 10,
                    comparison: "store_poster > ai_portrait".to_owned(),
                },
                &PlannerRatioRecommendation {
                    target_count: 10,
                    store_poster_ratio: 50,
                    pdf_ratio: 30,
                    portrait_ratio: 20,
                    reason: "evidence".to_owned(),
                    increase_service_type: Some("store_poster".to_owned()),
                    decrease_service_type: Some("ai_portrait".to_owned()),
                },
            )
            .unwrap();
        let original = DailyPlanRepository::new(&connection).strategy().unwrap();
        let denied = apply_recommendation(
            &connection,
            ApplyRecommendationInput {
                recommendation_id: recommendation.id.clone(),
                confirmed: false,
            },
        );
        assert!(denied.is_err());
        assert_eq!(
            DailyPlanRepository::new(&connection)
                .strategy()
                .unwrap()
                .store_poster_ratio,
            original.store_poster_ratio
        );
        let applied = apply_recommendation(
            &connection,
            ApplyRecommendationInput {
                recommendation_id: recommendation.id,
                confirmed: true,
            },
        )
        .unwrap();
        assert_eq!(applied.status, "applied");
        assert_eq!(
            DailyPlanRepository::new(&connection)
                .strategy()
                .unwrap()
                .store_poster_ratio,
            50
        );
    }

    #[test]
    fn recommendation_can_be_dismissed_without_planner_change() {
        let connection = recommendation_database();
        let repository = PerformanceRepository::new(&connection);
        let recommendation = repository
            .create_recommendation(
                "planner_ratio",
                &RecommendationEvidence {
                    window: AnalyticsWindow::Days14,
                    metric: "views".to_owned(),
                    sample_size: 5,
                    comparison: "test".to_owned(),
                },
                &PlannerRatioRecommendation {
                    target_count: 10,
                    store_poster_ratio: 50,
                    pdf_ratio: 30,
                    portrait_ratio: 20,
                    reason: "test".to_owned(),
                    increase_service_type: None,
                    decrease_service_type: None,
                },
            )
            .unwrap();
        let dismissed = dismiss_recommendation(&connection, &recommendation.id).unwrap();
        assert_eq!(dismissed.status, "dismissed");
        assert_eq!(
            DailyPlanRepository::new(&connection)
                .strategy()
                .unwrap()
                .store_poster_ratio,
            40
        );
    }

    #[test]
    fn csv_uses_empty_fields_for_unknown_metrics() {
        let connection = recommendation_database();
        connection
            .execute_batch(
                r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, publish_status,
                  published_at, created_at, updated_at)
               VALUES ('p1', 'SKU', 'test', 'Published', '', 1, 'active', 'published',
                       '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z');"#,
            )
            .unwrap();
        PerformanceRepository::new(&connection)
            .create_manual_snapshot(CreateMetricSnapshotInput {
                product_id: "p1".to_owned(),
                captured_at: Some("2026-08-13T00:00:00Z".to_owned()),
                views: Some(0),
                wants: None,
                inquiries: None,
                valid_inquiries: None,
                orders: None,
                revenue_cumulative: None,
                listing_status: Some(ListingStatus::Active),
                notes: Some("contains,comma".to_owned()),
            })
            .unwrap();
        let directory =
            crate::database::test_data_root().join(format!("m6-export-{}", uuid::Uuid::new_v4()));
        let paths = AppPaths::new(&directory);
        let result = export_csv(&connection, &paths).unwrap();
        let csv = fs::read_to_string(&result.path).unwrap();
        assert!(csv.contains(",0,,,,,,active,"));
        assert!(csv.contains("\"contains,comma\""));
        fs::remove_dir_all(directory).unwrap();
        let _ = MetricSource::Manual;
    }

    #[test]
    fn read_only_sync_persists_only_stable_visible_metrics() {
        let connection = recommendation_database();
        connection
            .execute_batch(
                r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, publish_status,
                  published_at, published_url, created_at, updated_at)
               VALUES ('p1', 'SKU', 'test', 'Published', '', 1, 'active', 'published',
                       '2026-08-12T00:00:00Z', 'https://www.goofish.com/item?id=1000000000000',
                       '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z');"#,
            )
            .unwrap();
        let result = sync_metrics(&connection, &ReadOnlyBrowser, vec!["p1".to_owned()]).unwrap();
        let snapshot = result[0].snapshot.as_ref().unwrap();
        assert_eq!(snapshot.views, Some(88));
        assert_eq!(snapshot.wants, None);
        assert_eq!(snapshot.inquiries, None);
        assert_eq!(snapshot.source, MetricSource::XianyuWeb);
        assert_eq!(
            snapshot.adapter_version.as_deref(),
            Some(XIANYU_METRICS_ADAPTER_VERSION)
        );
    }

    #[test]
    fn theme_key_links_planner_semantics_instead_of_product_title() {
        assert_eq!(
            theme_key(
                Some("hotpot opening"),
                Some("launch poster"),
                Some("fast delivery")
            ),
            Some("hotpot opening · launch poster · fast delivery".to_owned())
        );
        assert_eq!(theme_key(None, None, None), None);
    }

    #[test]
    fn seven_day_growth_uses_only_known_snapshots_inside_fixed_window() {
        let now = DateTime::parse_from_rfc3339("2026-08-13T12:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let snapshot =
            |captured_at: &str, views: Option<i64>| super::super::domain::PublishedMetricSnapshot {
                id: uuid::Uuid::new_v4().to_string(),
                product_id: "p1".to_owned(),
                publish_job_id: None,
                item_id: None,
                captured_at: captured_at.to_owned(),
                source: MetricSource::Manual,
                adapter_version: None,
                views,
                wants: None,
                inquiries: None,
                valid_inquiries: None,
                orders: None,
                revenue_cumulative: None,
                listing_status: None,
                notes: None,
                anomaly_fields: Vec::new(),
                created_at: captured_at.to_owned(),
            };
        let snapshots = vec![
            snapshot("2026-08-13T00:00:00Z", Some(35)),
            snapshot("2026-08-10T00:00:00Z", None),
            snapshot("2026-08-07T12:00:00Z", Some(20)),
            snapshot("2026-08-06T11:59:59Z", Some(10)),
        ];

        assert_eq!(
            view_growth_since(&snapshots, now - Duration::days(7), now),
            Some(15)
        );
        assert_eq!(
            view_growth_since(&snapshots[..1], now - Duration::days(7), now),
            None
        );
        let decreasing = vec![
            snapshot("2026-08-13T00:00:00Z", Some(15)),
            snapshot("2026-08-07T12:00:00Z", Some(20)),
        ];
        assert_eq!(
            view_growth_since(&decreasing, now - Duration::days(7), now),
            None
        );
    }

    #[test]
    fn security_challenge_stops_remaining_batch_navigation() {
        let connection = recommendation_database();
        connection
            .execute_batch(
                r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, publish_status,
                  published_at, published_url, created_at, updated_at)
               VALUES
                 ('p1', 'S1', 'test', 'One', '', 1, 'active', 'published',
                  '2026-08-12T00:00:00Z', 'https://www.goofish.com/item?id=1000000000001',
                  '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z'),
                 ('p2', 'S2', 'test', 'Two', '', 1, 'active', 'published',
                  '2026-08-12T00:00:00Z', 'https://www.goofish.com/item?id=1000000000002',
                  '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z');"#,
            )
            .unwrap();
        let browser = SecurityStopBrowser {
            calls: AtomicUsize::new(0),
        };
        let results = sync_metrics(
            &connection,
            &browser,
            vec!["p1".to_owned(), "p2".to_owned()],
        )
        .unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(browser.calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            results[0].error_code.as_deref(),
            Some("SECURITY_VERIFICATION_REQUIRED")
        );
    }

    #[test]
    #[ignore = "opens the saved own-item URL in dedicated Edge and appends one production read-only metrics snapshot"]
    fn controlled_real_metrics_sync_persists_after_database_reopen() {
        let data_root = std::env::var_os("M6_REAL_DATA_ROOT")
            .map(std::path::PathBuf::from)
            .expect("M6_REAL_DATA_ROOT is required");
        let item_id = std::env::var("M6_REAL_ITEM_ID").expect("M6_REAL_ITEM_ID is required");
        assert!(item_id.chars().all(|character| character.is_ascii_digit()));
        let paths = AppPaths::new(data_root);
        let connection = rusqlite::Connection::open(paths.database()).unwrap();
        let product_id = connection
            .query_row(
                "SELECT id FROM products WHERE publish_status = 'published' AND published_url = ?1",
                [format!("https://www.goofish.com/item?id={item_id}")],
                |row| row.get::<_, String>(0),
            )
            .unwrap();
        let browser = crate::browser::LocalEdgeBrowserService::default();
        let status = browser.status(&paths);
        if !status.connected {
            assert!(
                !status.process_running,
                "dedicated Edge must be reconnectable"
            );
            let launched = browser.launch(&paths).unwrap();
            assert!(launched.connected);
        }

        let results = sync_metrics(&connection, &browser, vec![product_id.clone()]).unwrap();
        let snapshot = results
            .first()
            .and_then(|result| result.snapshot.as_ref())
            .expect("the real read-only sync must append one snapshot");
        assert_eq!(snapshot.item_id.as_deref(), Some(item_id.as_str()));
        assert_eq!(snapshot.source, MetricSource::XianyuWeb);
        eprintln!(
            "M6 real read-only snapshot: id={}, item_id={}, views={:?}, wants={:?}, inquiries={:?}, orders={:?}, listing_status={:?}",
            snapshot.id,
            item_id,
            snapshot.views,
            snapshot.wants,
            snapshot.inquiries,
            snapshot.orders,
            snapshot.listing_status
        );
        let snapshot_id = snapshot.id.clone();
        drop(connection);

        let reopened = rusqlite::Connection::open(paths.database()).unwrap();
        let persisted = PerformanceRepository::new(&reopened)
            .list_snapshots(&product_id)
            .unwrap()
            .into_iter()
            .find(|snapshot| snapshot.id == snapshot_id)
            .expect("the real snapshot must survive database reopen");
        assert_eq!(persisted.source, MetricSource::XianyuWeb);
        assert_eq!(persisted.item_id.as_deref(), Some(item_id.as_str()));
    }
}
