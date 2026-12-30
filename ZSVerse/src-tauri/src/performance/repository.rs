use super::domain::{
    CreateMetricSnapshotInput, ListingStatus, MetricSource, PerformanceRecommendation,
    PlannerRatioRecommendation, PublishedMetricSnapshot, RecommendationEvidence,
};
use crate::error::AppError;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

pub struct PerformanceRepository<'a> {
    connection: &'a Connection,
}

#[derive(Debug, Clone)]
pub struct PublishedProductRow {
    pub product_id: String,
    pub title: String,
    pub service_type: Option<String>,
    pub search_intent: Option<String>,
    pub concept: Option<String>,
    pub differentiation_angle: Option<String>,
    pub published_at: String,
    pub published_url: Option<String>,
}

impl<'a> PerformanceRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create_manual_snapshot(
        &self,
        input: CreateMetricSnapshotInput,
    ) -> Result<PublishedMetricSnapshot, AppError> {
        self.create_snapshot(input, MetricSource::Manual, None)
    }

    pub fn create_web_snapshot(
        &self,
        input: CreateMetricSnapshotInput,
        adapter_version: &str,
    ) -> Result<PublishedMetricSnapshot, AppError> {
        self.create_snapshot(input, MetricSource::XianyuWeb, Some(adapter_version))
    }

    pub fn published_url(&self, product_id: &str) -> Result<String, AppError> {
        self.connection
            .query_row(
                r#"SELECT published_url FROM products
                   WHERE id = ?1 AND publish_status = 'published' AND published_url IS NOT NULL"#,
                [product_id],
                |row| row.get(0),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "PUBLISHED_PRODUCT_NOT_FOUND",
                    "m6.errors.publishedProductNotFound",
                    None,
                ),
                other => other.into(),
            })
    }

    fn create_snapshot(
        &self,
        input: CreateMetricSnapshotInput,
        source: MetricSource,
        adapter_version: Option<&str>,
    ) -> Result<PublishedMetricSnapshot, AppError> {
        validate_input(&input)?;
        let (publish_job_id, published_url) = self
            .connection
            .query_row(
                r#"SELECT job.id, COALESCE(job.published_url, product.published_url)
                   FROM products product
                   LEFT JOIN publish_jobs job ON job.id = (
                     SELECT id FROM publish_jobs
                     WHERE product_id = product.id AND workflow_status = 'published_confirmed'
                     ORDER BY confirmed_at DESC, created_at DESC LIMIT 1
                   )
                   WHERE product.id = ?1 AND product.publish_status = 'published'"#,
                [&input.product_id],
                |row| {
                    Ok((
                        row.get::<_, Option<String>>(0)?,
                        row.get::<_, Option<String>>(1)?,
                    ))
                },
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "PUBLISHED_PRODUCT_NOT_FOUND",
                    "m6.errors.publishedProductNotFound",
                    None,
                ),
                other => other.into(),
            })?;
        let previous = self.latest_snapshot(&input.product_id)?;
        let anomaly_fields = anomaly_fields(previous.as_ref(), &input);
        let anomaly_json = serde_json::to_string(&anomaly_fields).map_err(json_error)?;
        let id = Uuid::new_v4().to_string();
        let captured_at = input
            .captured_at
            .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
        let notes = input
            .notes
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let item_id = published_url.as_deref().and_then(goofish_item_id);
        self.connection.execute(
            r#"INSERT INTO published_metric_snapshots
                 (id, product_id, publish_job_id, item_id, captured_at, source, adapter_version,
                  views, wants, inquiries, valid_inquiries, orders, revenue_cumulative,
                  listing_status, notes, anomaly_fields_json, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
                       ?15, ?16, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                id,
                input.product_id,
                publish_job_id,
                item_id,
                captured_at,
                source.as_str(),
                adapter_version,
                input.views,
                input.wants,
                input.inquiries,
                input.valid_inquiries,
                input.orders,
                input.revenue_cumulative,
                input.listing_status.map(ListingStatus::as_str),
                notes,
                anomaly_json,
            ],
        )?;
        self.get_snapshot(&id)
    }

    pub fn get_snapshot(&self, id: &str) -> Result<PublishedMetricSnapshot, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, product_id, publish_job_id, item_id, captured_at, source,
                          adapter_version, views, wants, inquiries, valid_inquiries, orders,
                          revenue_cumulative, listing_status, notes, anomaly_fields_json, created_at
                   FROM published_metric_snapshots WHERE id = ?1"#,
                [id],
                map_snapshot,
            )
            .map_err(Into::into)
    }

    pub fn list_snapshots(
        &self,
        product_id: &str,
    ) -> Result<Vec<PublishedMetricSnapshot>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, product_id, publish_job_id, item_id, captured_at, source,
                      adapter_version, views, wants, inquiries, valid_inquiries, orders,
                      revenue_cumulative, listing_status, notes, anomaly_fields_json, created_at
               FROM published_metric_snapshots
               WHERE product_id = ?1 ORDER BY captured_at DESC, created_at DESC"#,
        )?;
        let snapshots = statement
            .query_map([product_id], map_snapshot)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(snapshots)
    }

    pub fn latest_snapshot(
        &self,
        product_id: &str,
    ) -> Result<Option<PublishedMetricSnapshot>, AppError> {
        Ok(self.list_snapshots(product_id)?.into_iter().next())
    }

    pub fn published_products(
        &self,
        minimum_published_at: Option<&str>,
    ) -> Result<Vec<PublishedProductRow>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT product.id, product.title,
                      product.service_type,
                      plan.search_intent, plan.title_seed,
                      plan.differentiation_angle, product.published_at, product.published_url
               FROM products product
               LEFT JOIN daily_plan_item_products link ON link.product_id = product.id
               LEFT JOIN daily_plan_items plan ON plan.id = link.daily_plan_item_id
               WHERE product.publish_status = 'published' AND product.published_at IS NOT NULL
                 AND (?1 IS NULL OR product.published_at >= ?1)
               ORDER BY product.published_at DESC"#,
        )?;
        let products = statement
            .query_map([minimum_published_at], |row| {
                Ok(PublishedProductRow {
                    product_id: row.get(0)?,
                    title: row.get(1)?,
                    service_type: row.get(2)?,
                    search_intent: row.get(3)?,
                    concept: row.get(4)?,
                    differentiation_angle: row.get(5)?,
                    published_at: row.get(6)?,
                    published_url: row.get(7)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(products)
    }

    pub fn create_recommendation(
        &self,
        kind: &str,
        evidence: &RecommendationEvidence,
        recommendation: &PlannerRatioRecommendation,
    ) -> Result<PerformanceRecommendation, AppError> {
        let evidence_json = serde_json::to_string(evidence).map_err(json_error)?;
        let recommendation_json = serde_json::to_string(recommendation).map_err(json_error)?;
        if let Some(existing) = self
            .connection
            .query_row(
                r#"SELECT id FROM performance_recommendations
                   WHERE kind = ?1 AND status = 'pending' AND recommendation_json = ?2
                   ORDER BY created_at DESC LIMIT 1"#,
                params![kind, recommendation_json],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        {
            return self.get_recommendation(&existing);
        }
        let id = Uuid::new_v4().to_string();
        self.connection.execute(
            r#"INSERT INTO performance_recommendations
                 (id, kind, status, evidence_json, recommendation_json, created_at)
               VALUES (?1, ?2, 'pending', ?3, ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![id, kind, evidence_json, recommendation_json],
        )?;
        self.get_recommendation(&id)
    }

    pub fn list_recommendations(&self) -> Result<Vec<PerformanceRecommendation>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, kind, status, evidence_json, recommendation_json,
                      created_at, applied_at, dismissed_at
               FROM performance_recommendations WHERE kind <> 'cross_platform_v1' ORDER BY created_at DESC"#,
        )?;
        let recommendations = statement
            .query_map([], map_recommendation)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(recommendations)
    }

    pub fn get_recommendation(&self, id: &str) -> Result<PerformanceRecommendation, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, kind, status, evidence_json, recommendation_json,
                          created_at, applied_at, dismissed_at
                   FROM performance_recommendations WHERE id = ?1 AND kind <> 'cross_platform_v1'"#,
                [id],
                map_recommendation,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "RECOMMENDATION_NOT_FOUND",
                    "m6.errors.recommendationNotFound",
                    None,
                ),
                other => other.into(),
            })
    }

    pub fn mark_recommendation_applied(&self, id: &str) -> Result<(), AppError> {
        let changed = self.connection.execute(
            r#"UPDATE performance_recommendations
               SET status = 'applied', applied_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1 AND status = 'pending'"#,
            [id],
        )?;
        if changed == 0 {
            return Err(AppError::new(
                "RECOMMENDATION_NOT_PENDING",
                "m6.errors.recommendationNotPending",
                None,
            ));
        }
        Ok(())
    }

    pub fn dismiss_recommendation(&self, id: &str) -> Result<PerformanceRecommendation, AppError> {
        let changed = self.connection.execute(
            r#"UPDATE performance_recommendations
               SET status = 'dismissed', dismissed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1 AND status = 'pending'"#,
            [id],
        )?;
        if changed == 0 {
            return Err(AppError::new(
                "RECOMMENDATION_NOT_PENDING",
                "m6.errors.recommendationNotPending",
                None,
            ));
        }
        self.get_recommendation(id)
    }
}

fn map_snapshot(row: &rusqlite::Row<'_>) -> rusqlite::Result<PublishedMetricSnapshot> {
    let source = parse_source(&row.get::<_, String>(5)?)?;
    let listing_status = row
        .get::<_, Option<String>>(13)?
        .map(|value| parse_listing_status(&value))
        .transpose()?;
    let anomaly_fields = serde_json::from_str(&row.get::<_, String>(15)?).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(15, rusqlite::types::Type::Text, Box::new(error))
    })?;
    Ok(PublishedMetricSnapshot {
        id: row.get(0)?,
        product_id: row.get(1)?,
        publish_job_id: row.get(2)?,
        item_id: row.get(3)?,
        captured_at: row.get(4)?,
        source,
        adapter_version: row.get(6)?,
        views: row.get(7)?,
        wants: row.get(8)?,
        inquiries: row.get(9)?,
        valid_inquiries: row.get(10)?,
        orders: row.get(11)?,
        revenue_cumulative: row.get(12)?,
        listing_status,
        notes: row.get(14)?,
        anomaly_fields,
        created_at: row.get(16)?,
    })
}

fn map_recommendation(row: &rusqlite::Row<'_>) -> rusqlite::Result<PerformanceRecommendation> {
    let evidence = serde_json::from_str(&row.get::<_, String>(3)?)
        .map_err(|error| json_sql_error(3, error))?;
    let recommendation = serde_json::from_str(&row.get::<_, String>(4)?)
        .map_err(|error| json_sql_error(4, error))?;
    Ok(PerformanceRecommendation {
        id: row.get(0)?,
        kind: row.get(1)?,
        status: row.get(2)?,
        evidence,
        recommendation,
        created_at: row.get(5)?,
        applied_at: row.get(6)?,
        dismissed_at: row.get(7)?,
    })
}

fn validate_input(input: &CreateMetricSnapshotInput) -> Result<(), AppError> {
    for (name, value) in [
        ("views", input.views),
        ("wants", input.wants),
        ("inquiries", input.inquiries),
        ("validInquiries", input.valid_inquiries),
        ("orders", input.orders),
    ] {
        if value.is_some_and(|value| value < 0) {
            return Err(AppError::invalid_input(format!(
                "{name} must be zero or greater"
            )));
        }
    }
    if input
        .revenue_cumulative
        .is_some_and(|value| !value.is_finite() || value < 0.0)
    {
        return Err(AppError::invalid_input(
            "revenueCumulative must be a finite non-negative number",
        ));
    }
    if let Some(captured_at) = input.captured_at.as_deref() {
        chrono::DateTime::parse_from_rfc3339(captured_at)
            .map_err(|_| AppError::invalid_input("capturedAt must be RFC 3339"))?;
    }
    Ok(())
}

fn anomaly_fields(
    previous: Option<&PublishedMetricSnapshot>,
    input: &CreateMetricSnapshotInput,
) -> Vec<String> {
    let Some(previous) = previous else {
        return Vec::new();
    };
    let mut fields = Vec::new();
    for (name, old, new) in [
        ("views", previous.views, input.views),
        ("wants", previous.wants, input.wants),
        ("inquiries", previous.inquiries, input.inquiries),
        (
            "valid_inquiries",
            previous.valid_inquiries,
            input.valid_inquiries,
        ),
        ("orders", previous.orders, input.orders),
    ] {
        if matches!((old, new), (Some(old), Some(new)) if new < old) {
            fields.push(name.to_owned());
        }
    }
    if matches!(
        (previous.revenue_cumulative, input.revenue_cumulative),
        (Some(old), Some(new)) if new < old
    ) {
        fields.push("revenue_cumulative".to_owned());
    }
    fields
}

fn goofish_item_id(url: &str) -> Option<String> {
    let query = url.split_once('?')?.1.split('#').next()?;
    query.split('&').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        (key == "id"
            && !value.is_empty()
            && value.chars().all(|character| character.is_ascii_digit()))
        .then(|| value.to_owned())
    })
}

fn parse_source(value: &str) -> rusqlite::Result<MetricSource> {
    match value {
        "manual" => Ok(MetricSource::Manual),
        "xianyu_web" => Ok(MetricSource::XianyuWeb),
        "import" => Ok(MetricSource::Import),
        _ => Err(invalid_enum(5, value)),
    }
}

fn parse_listing_status(value: &str) -> rusqlite::Result<ListingStatus> {
    match value {
        "active" => Ok(ListingStatus::Active),
        "sold" => Ok(ListingStatus::Sold),
        "delisted" => Ok(ListingStatus::Delisted),
        "deleted" => Ok(ListingStatus::Deleted),
        "unknown" => Ok(ListingStatus::Unknown),
        _ => Err(invalid_enum(13, value)),
    }
}

fn invalid_enum(index: usize, value: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        index,
        rusqlite::types::Type::Text,
        format!("invalid enum value: {value}").into(),
    )
}

fn json_sql_error(index: usize, error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(index, rusqlite::types::Type::Text, Box::new(error))
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "PERFORMANCE_DATA_INVALID",
        "m6.errors.performanceDataInvalid",
        Some(error.to_string()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::run_migrations;

    fn database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
            .execute_batch(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, publish_status,
                      published_at, published_url, created_at, updated_at)
                   VALUES ('p1', 'SKU', 'test', 'Published', '', 49, 'active', 'published',
                           '2026-08-12T00:00:00Z', 'https://www.goofish.com/item?id=1072896855769',
                           '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z');"#,
            )
            .unwrap();
        connection
    }

    fn input(views: Option<i64>) -> CreateMetricSnapshotInput {
        CreateMetricSnapshotInput {
            product_id: "p1".to_owned(),
            captured_at: Some("2026-08-13T00:00:00Z".to_owned()),
            views,
            wants: None,
            inquiries: None,
            valid_inquiries: None,
            orders: Some(0),
            revenue_cumulative: None,
            listing_status: Some(ListingStatus::Active),
            notes: None,
        }
    }

    #[test]
    fn manual_snapshot_preserves_unknown_and_zero() {
        let connection = database();
        let snapshot = PerformanceRepository::new(&connection)
            .create_manual_snapshot(input(None))
            .unwrap();
        assert_eq!(snapshot.views, None);
        assert_eq!(snapshot.orders, Some(0));
        assert_eq!(snapshot.item_id.as_deref(), Some("1072896855769"));
    }

    #[test]
    fn history_is_append_only_and_decreases_are_flagged() {
        let connection = database();
        let repository = PerformanceRepository::new(&connection);
        let first = repository.create_manual_snapshot(input(Some(20))).unwrap();
        let mut second_input = input(Some(10));
        second_input.captured_at = Some("2026-08-14T00:00:00Z".to_owned());
        let second = repository.create_manual_snapshot(second_input).unwrap();
        assert_eq!(repository.list_snapshots("p1").unwrap().len(), 2);
        assert_eq!(second.anomaly_fields, vec!["views"]);
        assert!(connection
            .execute(
                "UPDATE published_metric_snapshots SET views = 30 WHERE id = ?1",
                [first.id]
            )
            .is_err());
        assert!(connection
            .execute(
                "DELETE FROM published_metric_snapshots WHERE id = ?1",
                [second.id]
            )
            .is_err());
    }

    #[test]
    fn snapshots_survive_database_reopen() {
        let directory = crate::database::test_data_root().join(format!("m6-db-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("test.db");
        {
            let mut connection = Connection::open(&path).unwrap();
            run_migrations(&mut connection).unwrap();
            connection.execute_batch(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, publish_status,
                      published_at, created_at, updated_at)
                   VALUES ('p1', 'SKU', 'test', 'Published', '', 49, 'active', 'published',
                           '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z');"#,
            ).unwrap();
            PerformanceRepository::new(&connection)
                .create_manual_snapshot(input(Some(12)))
                .unwrap();
        }
        let connection = Connection::open(&path).unwrap();
        assert_eq!(
            PerformanceRepository::new(&connection)
                .list_snapshots("p1")
                .unwrap()
                .len(),
            1
        );
        drop(connection);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
