use crate::{
    acquisition::domain::TargetPlatform,
    error::AppError,
    research::{
        domain::{
            Freshness, ResearchResult, ResearchResultDraft, ResearchSession, ResearchSessionStatus,
            ResearchSourceType, ResearchTimeWindow, SocialPostSource, TrendCluster,
            TrendClusterResult, TrendClusterStatus,
        },
        url::normalized_title_domain,
    },
};
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

pub struct ResearchRepository<'a> {
    connection: &'a Connection,
}

impl<'a> ResearchRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create_session(
        &self,
        topic: &str,
        target_platform: TargetPlatform,
        time_window: ResearchTimeWindow,
        language: &str,
        region: &str,
        provider_channel_id: Option<&str>,
    ) -> Result<ResearchSession, AppError> {
        let id = Uuid::new_v4().to_string();
        self.connection.execute(
            r#"INSERT INTO research_sessions
                 (id, topic, target_platform, time_window, language, region, provider_channel_id,
                  status, query_count, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'draft', 0,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                id,
                topic.trim(),
                target_platform.as_str(),
                time_window.as_str(),
                language.trim(),
                region.trim(),
                provider_channel_id
            ],
        )?;
        self.get_session(&id)
    }

    pub fn get_session(&self, id: &str) -> Result<ResearchSession, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, topic, target_platform, time_window, language, region,
                          provider_channel_id, status, query_count, created_at, started_at,
                          completed_at, error_code
                   FROM research_sessions WHERE id = ?1"#,
                [id],
                map_session,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::new("NOT_FOUND", "errors.researchSessionNotFound", None)
                }
                other => other.into(),
            })
    }

    pub fn request(&self, id: &str) -> Result<crate::research::domain::ResearchRequest, AppError> {
        let session = self.get_session(id)?;
        if let Some(value) = crate::repositories::SettingsRepository::new(self.connection)
            .get(&format!("research_request:{id}"))?
        {
            return serde_json::from_str(&value)
                .map_err(|_| AppError::invalid_input("Invalid saved research request"));
        }
        Ok(crate::research::domain::ResearchRequest {
            topic: session.topic,
            target_platform: session.target_platform,
            time_window: session.time_window,
            language: session.language,
            region: session.region,
            max_queries: 3,
            user_intent: None,
        })
    }

    pub fn list_sessions(&self) -> Result<Vec<ResearchSession>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, topic, target_platform, time_window, language, region,
                      provider_channel_id, status, query_count, created_at, started_at,
                      completed_at, error_code
               FROM research_sessions ORDER BY created_at DESC"#,
        )?;
        let sessions = statement
            .query_map([], map_session)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(sessions)
    }

    pub fn start_session(&self, id: &str) -> Result<ResearchSession, AppError> {
        self.get_session(id)?;
        let changed = self.connection.execute(
            "UPDATE research_sessions SET status = 'running', started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), error_code = NULL WHERE id = ?1 AND status = 'draft'",
            [id],
        )?;
        if changed != 1 {
            let session = self.get_session(id)?;
            return Err(if session.status == ResearchSessionStatus::Running {
                AppError::new(
                    "RESEARCH_ALREADY_RUNNING",
                    "research.errors.RESEARCH_ALREADY_RUNNING",
                    None,
                )
            } else {
                AppError::invalid_input("Research session must be draft")
            });
        }
        self.get_session(id)
    }

    pub fn complete_session(&self, id: &str) -> Result<ResearchSession, AppError> {
        self.require_status(id, ResearchSessionStatus::Running)?;
        self.connection.execute(
            r#"UPDATE research_sessions
               SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                   query_count = (SELECT COUNT(DISTINCT query) FROM research_results WHERE research_session_id = ?1)
               WHERE id = ?1"#,
            [id],
        )?;
        self.get_session(id)
    }

    pub fn fail_session(&self, id: &str, error_code: &str) -> Result<ResearchSession, AppError> {
        self.require_status(id, ResearchSessionStatus::Running)?;
        self.connection.execute(
            "UPDATE research_sessions SET status = 'failed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), error_code = ?2 WHERE id = ?1",
            params![id, error_code.trim()],
        )?;
        self.get_session(id)
    }

    pub fn insert_results(
        &self,
        session_id: &str,
        results: &[ResearchResultDraft],
    ) -> Result<Vec<ResearchResult>, AppError> {
        let transaction = if self.connection.is_autocommit() {
            Some(self.connection.unchecked_transaction()?)
        } else {
            None
        };
        let connection = self.connection;
        connection
            .query_row(
                "SELECT id FROM research_sessions WHERE id = ?1",
                [session_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .ok_or_else(|| AppError::new("NOT_FOUND", "errors.researchSessionNotFound", None))?;
        let mut ids = Vec::with_capacity(results.len());
        for result in results {
            let id = Uuid::new_v4().to_string();
            connection.execute(
                r#"INSERT INTO research_results
                     (id, research_session_id, title, canonical_url, source_domain, published_at,
                      retrieved_at, snippet, query, relevance, source_type, normalized_title, created_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12,
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
                params![
                    id,
                    session_id,
                    result.title.trim(),
                    result.canonical_url,
                    result.source_domain.trim().to_ascii_lowercase(),
                    result.published_at,
                    result.retrieved_at,
                    result.snippet,
                    result.query,
                    result.relevance,
                    result.source_type.as_str(),
                    normalized_title_domain(&result.title, &result.source_domain),
                ],
            )?;
            ids.push(id);
        }
        if let Some(transaction) = transaction {
            transaction.commit()?;
        }
        ids.iter().map(|id| self.get_result(id)).collect()
    }

    pub fn list_results(&self, session_id: &str) -> Result<Vec<ResearchResult>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, research_session_id, title, canonical_url, source_domain, published_at,
                      retrieved_at, snippet, query, relevance, source_type, created_at
               FROM research_results WHERE research_session_id = ?1 ORDER BY created_at"#,
        )?;
        let results = statement
            .query_map([session_id], map_result)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(results)
    }

    pub fn create_cluster(
        &self,
        session_id: &str,
        title: &str,
        summary: &str,
        freshness: Option<Freshness>,
        relevance: Option<f64>,
    ) -> Result<TrendCluster, AppError> {
        let id = Uuid::new_v4().to_string();
        self.connection.execute(
            r#"INSERT INTO trend_clusters
                 (id, research_session_id, title, summary, freshness, relevance, status, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'unused', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                id,
                session_id,
                title.trim(),
                summary.trim(),
                freshness.map(|value| value.as_str()),
                relevance
            ],
        )?;
        self.get_cluster(&id)
    }

    pub fn update_cluster_status(
        &self,
        id: &str,
        status: TrendClusterStatus,
    ) -> Result<TrendCluster, AppError> {
        let changed = self.connection.execute(
            "UPDATE trend_clusters SET status = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            params![id, status.as_str()],
        )?;
        if changed == 0 {
            return Err(AppError::new(
                "NOT_FOUND",
                "errors.trendClusterNotFound",
                None,
            ));
        }
        self.get_cluster(id)
    }

    pub fn list_clusters(&self, session_id: Option<&str>) -> Result<Vec<TrendCluster>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, research_session_id, title, summary, freshness, relevance, status,
                      created_at, updated_at
               FROM trend_clusters
               WHERE (?1 IS NULL OR research_session_id = ?1)
               ORDER BY updated_at DESC"#,
        )?;
        let clusters = statement
            .query_map([session_id], map_cluster)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(clusters)
    }

    pub fn link_cluster_result(
        &self,
        trend_cluster_id: &str,
        research_result_id: &str,
    ) -> Result<TrendClusterResult, AppError> {
        let created_at = chrono::Utc::now().to_rfc3339();
        self.connection.execute(
            "INSERT OR IGNORE INTO trend_cluster_results (trend_cluster_id, research_result_id, created_at) VALUES (?1, ?2, ?3)",
            params![trend_cluster_id, research_result_id, created_at],
        )?;
        self.connection
            .query_row(
                "SELECT trend_cluster_id, research_result_id, created_at FROM trend_cluster_results WHERE trend_cluster_id = ?1 AND research_result_id = ?2",
                params![trend_cluster_id, research_result_id],
                |row| {
                    Ok(TrendClusterResult {
                        trend_cluster_id: row.get(0)?,
                        research_result_id: row.get(1)?,
                        created_at: row.get(2)?,
                    })
                },
            )
            .map_err(Into::into)
    }

    pub fn link_social_post_source(
        &self,
        social_post_id: &str,
        research_result_id: &str,
    ) -> Result<SocialPostSource, AppError> {
        let created_at = chrono::Utc::now().to_rfc3339();
        self.connection.execute(
            "INSERT OR IGNORE INTO social_post_sources (social_post_id, research_result_id, created_at) VALUES (?1, ?2, ?3)",
            params![social_post_id, research_result_id, created_at],
        )?;
        self.connection
            .query_row(
                "SELECT social_post_id, research_result_id, created_at FROM social_post_sources WHERE social_post_id = ?1 AND research_result_id = ?2",
                params![social_post_id, research_result_id],
                |row| {
                    Ok(SocialPostSource {
                        social_post_id: row.get(0)?,
                        research_result_id: row.get(1)?,
                        created_at: row.get(2)?,
                    })
                },
            )
            .map_err(Into::into)
    }

    pub fn list_social_post_sources(
        &self,
        social_post_id: &str,
    ) -> Result<Vec<ResearchResult>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT result.id, result.research_session_id, result.title, result.canonical_url,
                      result.source_domain, result.published_at, result.retrieved_at, result.snippet,
                      result.query, result.relevance, result.source_type, result.created_at
               FROM social_post_sources source
               JOIN research_results result ON result.id = source.research_result_id
               WHERE source.social_post_id = ?1 ORDER BY source.created_at"#,
        )?;
        let results = statement
            .query_map([social_post_id], map_result)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(results)
    }

    fn get_result(&self, id: &str) -> Result<ResearchResult, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, research_session_id, title, canonical_url, source_domain, published_at,
                          retrieved_at, snippet, query, relevance, source_type, created_at
                   FROM research_results WHERE id = ?1"#,
                [id],
                map_result,
            )
            .map_err(Into::into)
    }

    fn get_cluster(&self, id: &str) -> Result<TrendCluster, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, research_session_id, title, summary, freshness, relevance, status,
                          created_at, updated_at FROM trend_clusters WHERE id = ?1"#,
                [id],
                map_cluster,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::new("NOT_FOUND", "errors.trendClusterNotFound", None)
                }
                other => other.into(),
            })
    }

    fn require_status(&self, id: &str, expected: ResearchSessionStatus) -> Result<(), AppError> {
        let status = self.get_session(id)?.status;
        if status != expected {
            return Err(AppError::invalid_input(format!(
                "Research session must be {}",
                expected.as_str()
            )));
        }
        Ok(())
    }
}

fn map_session(row: &rusqlite::Row<'_>) -> rusqlite::Result<ResearchSession> {
    Ok(ResearchSession {
        id: row.get(0)?,
        topic: row.get(1)?,
        target_platform: parse_platform(&row.get::<_, String>(2)?)?,
        time_window: parse_time_window(&row.get::<_, String>(3)?)?,
        language: row.get(4)?,
        region: row.get(5)?,
        provider_channel_id: row.get(6)?,
        status: parse_session_status(&row.get::<_, String>(7)?)?,
        query_count: row.get(8)?,
        created_at: row.get(9)?,
        started_at: row.get(10)?,
        completed_at: row.get(11)?,
        error_code: row.get(12)?,
    })
}

fn map_result(row: &rusqlite::Row<'_>) -> rusqlite::Result<ResearchResult> {
    Ok(ResearchResult {
        id: row.get(0)?,
        research_session_id: row.get(1)?,
        title: row.get(2)?,
        canonical_url: row.get(3)?,
        source_domain: row.get(4)?,
        published_at: row.get(5)?,
        retrieved_at: row.get(6)?,
        snippet: row.get(7)?,
        query: row.get(8)?,
        relevance: row.get(9)?,
        source_type: parse_source_type(&row.get::<_, String>(10)?)?,
        created_at: row.get(11)?,
    })
}

fn map_cluster(row: &rusqlite::Row<'_>) -> rusqlite::Result<TrendCluster> {
    Ok(TrendCluster {
        id: row.get(0)?,
        research_session_id: row.get(1)?,
        title: row.get(2)?,
        summary: row.get(3)?,
        freshness: row
            .get::<_, Option<String>>(4)?
            .as_deref()
            .map(parse_freshness)
            .transpose()?,
        relevance: row.get(5)?,
        status: parse_cluster_status(&row.get::<_, String>(6)?)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

fn parse_platform(value: &str) -> rusqlite::Result<TargetPlatform> {
    match value {
        "xianyu" => Ok(TargetPlatform::Xianyu),
        "xiaohongshu" => Ok(TargetPlatform::Xiaohongshu),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_time_window(value: &str) -> rusqlite::Result<ResearchTimeWindow> {
    match value {
        "last_24_hours" => Ok(ResearchTimeWindow::Last24Hours),
        "last_3_days" => Ok(ResearchTimeWindow::Last3Days),
        "last_7_days" => Ok(ResearchTimeWindow::Last7Days),
        "last_15_days" => Ok(ResearchTimeWindow::Last15Days),
        "last_30_days" => Ok(ResearchTimeWindow::Last30Days),
        "last_2_months" => Ok(ResearchTimeWindow::Last2Months),
        "last_3_months" => Ok(ResearchTimeWindow::Last3Months),
        "last_4_months" => Ok(ResearchTimeWindow::Last4Months),
        "last_6_months" => Ok(ResearchTimeWindow::Last6Months),

        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_session_status(value: &str) -> rusqlite::Result<ResearchSessionStatus> {
    match value {
        "draft" => Ok(ResearchSessionStatus::Draft),
        "running" => Ok(ResearchSessionStatus::Running),
        "completed" => Ok(ResearchSessionStatus::Completed),
        "failed" => Ok(ResearchSessionStatus::Failed),
        "cancelled" => Ok(ResearchSessionStatus::Cancelled),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_source_type(value: &str) -> rusqlite::Result<ResearchSourceType> {
    match value {
        "official" => Ok(ResearchSourceType::Official),
        "major_media" => Ok(ResearchSourceType::MajorMedia),
        "professional_site" => Ok(ResearchSourceType::ProfessionalSite),
        "community" => Ok(ResearchSourceType::Community),
        "unknown" => Ok(ResearchSourceType::Unknown),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_freshness(value: &str) -> rusqlite::Result<Freshness> {
    match value {
        "fresh" => Ok(Freshness::Fresh),
        "aging" => Ok(Freshness::Aging),
        "stale" => Ok(Freshness::Stale),
        "unknown" => Ok(Freshness::Unknown),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn parse_cluster_status(value: &str) -> rusqlite::Result<TrendClusterStatus> {
    match value {
        "unused" => Ok(TrendClusterStatus::Unused),
        "saved" => Ok(TrendClusterStatus::Saved),
        "used" => Ok(TrendClusterStatus::Used),
        "ignored" => Ok(TrendClusterStatus::Ignored),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}
