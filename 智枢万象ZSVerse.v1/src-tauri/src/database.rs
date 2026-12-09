use crate::error::AppError;
use rusqlite::Connection;
use std::{path::Path, time::Duration};

#[cfg(test)]
pub(crate) const LATEST_SCHEMA_VERSION: i64 = 26;

const MIGRATIONS: &[(i64, &str, &str)] = &[
    (
        1,
        "initial_schema",
        include_str!("../migrations/0001_initial.sql"),
    ),
    (
        2,
        "ai_content_generation",
        include_str!("../migrations/0002_ai_content_generation.sql"),
    ),
    (
        3,
        "multi_provider_and_image_generation",
        include_str!("../migrations/0003_multi_provider_and_image_generation.sql"),
    ),
    (
        4,
        "dasein_responses_image_tool",
        include_str!("../migrations/0004_dasein_responses_image_tool.sql"),
    ),
    (
        5,
        "product_image_workflow",
        include_str!("../migrations/0005_product_image_workflow.sql"),
    ),
    (
        6,
        "product_image_link_state",
        include_str!("../migrations/0006_product_image_link_state.sql"),
    ),
    (
        7,
        "reference_images_and_route_status",
        include_str!("../migrations/0007_reference_images_and_route_status.sql"),
    ),
    (
        8,
        "daily_operations_planner",
        include_str!("../migrations/0008_daily_operations_planner.sql"),
    ),
    (
        9,
        "dynamic_candidate_pool",
        include_str!("../migrations/0009_dynamic_candidate_pool.sql"),
    ),
    (
        10,
        "assisted_publishing",
        include_str!("../migrations/0010_assisted_publishing.sql"),
    ),
    (
        11,
        "publish_result_confirmation",
        include_str!("../migrations/0011_publish_result_confirmation.sql"),
    ),
    (
        12,
        "performance_feedback",
        include_str!("../migrations/0012_performance_feedback.sql"),
    ),
    (
        13,
        "consistency_custom_provider",
        include_str!("../migrations/0013_consistency_custom_provider.sql"),
    ),
    (
        14,
        "unified_acquisition_content",
        include_str!("../migrations/0014_unified_acquisition_content.sql"),
    ),
    (
        15,
        "research_content_workflow",
        include_str!("../migrations/0015_research_content_workflow.sql"),
    ),
    (
        16,
        "unified_acquisition_planning",
        include_str!("../migrations/0016_unified_acquisition_planning.sql"),
    ),
    (
        17,
        "social_publish_workflow",
        include_str!("../migrations/0017_social_publish_workflow.sql"),
    ),
    (
        18,
        "cross_platform_analytics",
        include_str!("../migrations/0018_cross_platform_analytics.sql"),
    ),
    (
        19,
        "content_templates",
        include_str!("../migrations/0019_content_templates.sql"),
    ),
    (
        20,
        "chat_workspace",
        include_str!("../migrations/0020_chat_workspace.sql"),
    ),
    (
        21,
        "template_libraries",
        include_str!("../migrations/0021_template_libraries.sql"),
    ),
    (
        22,
        "research_15_day_window",
        include_str!("../migrations/0022_research_15_day_window.sql"),
    ),
    (
        23,
        "mvp_content_loop",
        include_str!("../migrations/0023_mvp_content_loop.sql"),
    ),
    (
        24,
        "mvp_discovery",
        include_str!("../migrations/0024_mvp_discovery.sql"),
    ),
    (
        25,
        "v12_topic_content",
        include_str!("../migrations/0025_v12_topic_content.sql"),
    ),
    (
        26,
        "v13_templates_assets",
        include_str!("../migrations/0026_v13_templates_assets.sql"),
    ),
];

pub fn open_database(path: &Path) -> Result<Connection, AppError> {
    let mut connection = Connection::open(path)?;
    configure(&connection)?;
    run_migrations(&mut connection)?;
    Ok(connection)
}

fn configure(connection: &Connection) -> Result<(), AppError> {
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.execute_batch(
        "PRAGMA foreign_keys = ON;\nPRAGMA journal_mode = WAL;\nPRAGMA synchronous = NORMAL;",
    )?;
    Ok(())
}

pub fn run_migrations(connection: &mut Connection) -> Result<(), AppError> {
    let initialization = connection.savepoint()?;
    let connection = &initialization;
    connection.execute_batch(
        r#"CREATE TABLE IF NOT EXISTS schema_migrations (
             version INTEGER PRIMARY KEY,
             name TEXT NOT NULL,
             applied_at TEXT NOT NULL
           );"#,
    )?;

    let fresh = schema_version(connection)? == 0;
    for (version, name, sql) in MIGRATIONS {
        let applied = connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE version = ?1)",
            [version],
            |row| row.get::<_, bool>(0),
        )?;
        if !applied {
            connection.execute_batch(sql)?;
            record_migration(connection, *version, name)?;
            connection.pragma_update(None, "user_version", version)?;
        }
    }
    if fresh {
        // Historical SQL remains immutable; legacy defaults never escape a fresh
        // initialization transaction. Existing installations retain their channels.
        connection.execute("DELETE FROM provider_channels", [])?;
        connection.execute("DELETE FROM app_settings WHERE key IN ('default_ai_channel_id', 'default_research_channel_id')", [])?;
    }
    crate::providers::channel::ChannelRepository::new(connection).import_legacy_ai_default()?;
    initialization.commit()?;
    Ok(())
}

fn apply_migration(
    connection: &mut Connection,
    version: i64,
    name: &str,
    sql: &str,
) -> Result<(), AppError> {
    let transaction = connection.savepoint()?;
    transaction.execute_batch(sql)?;
    record_migration(&transaction, version, name)?;
    transaction.pragma_update(None, "user_version", version)?;
    transaction.commit()?;
    Ok(())
}

fn record_migration(transaction: &Connection, version: i64, name: &str) -> Result<(), AppError> {
    transaction.execute(
        r#"INSERT INTO schema_migrations (version, name, applied_at)
           VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
        (version, name),
    )?;
    Ok(())
}

pub fn schema_version(connection: &Connection) -> Result<i64, AppError> {
    // The ledger controls both migrations and the runtime schema indicator.
    Ok(connection.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |row| row.get(0),
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::io::Read;

    #[test]
    fn isolated_historical_backup_copies_migrate_without_mutating_source() {
        // Local substitute for production-copy checks: real files and Backup API, synthetic rows.
        for version in [7, 8, 10, 11, 13, 18, 25] {
            let root =
                test_data_root().join(format!("v114-backup-{version}-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&root).unwrap();
            let source = root.join("synthetic-source.db");
            let mut db = Connection::open(&source).unwrap();
            for (v, name, sql) in MIGRATIONS.iter().filter(|(v, _, _)| *v <= version) {
                apply_migration(&mut db, *v, name, sql).unwrap();
            }
            db.execute("INSERT INTO products(id,sku,title,description,price,status,created_at,updated_at) VALUES('synthetic','synthetic','保留原始商品','离线迁移证据',29.9,'draft','2026-10-29','2026-10-29')",[]).unwrap();
            drop(db);
            let before = sha256_file(&source);
            let original =
                Connection::open_with_flags(&source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .unwrap();
            let copy =
                crate::storage::create_database_backup(&original, &root.join("backup")).unwrap();
            let mut migrated = Connection::open(copy).unwrap();
            configure(&migrated).unwrap();
            run_migrations(&mut migrated).unwrap();
            run_migrations(&mut migrated).unwrap();
            assert_eq!(schema_version(&migrated).unwrap(), LATEST_SCHEMA_VERSION);
            assert_eq!(
                migrated
                    .query_row("SELECT title FROM products WHERE id='synthetic'", [], |r| r
                        .get::<_, String>(0))
                    .unwrap(),
                "保留原始商品"
            );
            assert_eq!(
                migrated
                    .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                    .unwrap(),
                "ok"
            );
            assert_eq!(schema_version(&original).unwrap(), version);
            assert_eq!(sha256_file(&source), before);
        }
    }

    #[test]
    fn v12_additive_migration_preserves_v11_saved_posts_and_old_drafts() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(24) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.execute_batch("INSERT INTO mvp_drafts VALUES('old','APP定制','xiaohongshu','原有标题','原有正文','原有标签','','配图','created','updated'); INSERT INTO mvp_discovery_runs VALUES('old-run','APP定制','xiaohongshu','last_7_days','{\"posts\":[]}','created'); INSERT INTO mvp_discovery_selections VALUES('old-1','old-run',0,'https://www.xiaohongshu.com/explore/1','saved'); INSERT INTO mvp_discovery_selections VALUES('old-2','old-run',1,'https://www.xiaohongshu.com/explore/2','saved')").unwrap();
        run_migrations(&mut db).unwrap();
        run_migrations(&mut db).unwrap();
        let drafts = crate::mvp::list(&db).unwrap();
        assert_eq!(drafts.len(), 1);
        assert_eq!(drafts[0].body, "原有正文");
        assert_eq!(drafts[0].created_at, "created");
        assert!(drafts[0].reference_context.is_empty());
        assert!(drafts[0].title_options.is_empty());
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM mvp_discovery_selections", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            2
        );
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert!(!db
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
    }

    #[test]
    fn v11_isolated_upgrade_preserves_mvp_drafts_and_integrity() {
        let directory = test_data_root().join("v11-migration-validation");
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join(format!("{}.db", uuid::Uuid::new_v4()));
        let mut db = Connection::open(&path).unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(23) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.execute_batch("INSERT INTO mvp_drafts VALUES('retained','APP定制','xianyu','保存标题','保存正文','关键词','卖点','配图','created','updated')").unwrap();
        run_migrations(&mut db).unwrap();
        drop(db);
        let db = open_database(&path).unwrap();
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(crate::mvp::list(&db).unwrap()[0].body, "保存正文");
        assert!(crate::mvp_discovery::list_selections(&db)
            .unwrap()
            .is_empty());
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert!(!db
            .prepare("PRAGMA foreign_key_check")
            .unwrap()
            .exists([])
            .unwrap());
        std::fs::write(directory.join("result.json"), serde_json::to_vec_pretty(&serde_json::json!({"database":path,"fromSchema":23,"toSchema":24,"integrity_check":"ok","foreign_key_check":[],"mvpDraftPreserved":true})).unwrap()).unwrap();
    }

    #[test]
    fn failed_migration_rolls_back_ddl_ledger_and_user_version() {
        let mut db = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(13) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.pragma_update(None, "user_version", 12).unwrap();
        let sql = "CREATE TABLE rc_partial(id INTEGER); INSERT INTO missing_rc_table VALUES(1);";
        assert!(apply_migration(&mut db, 14, "failure", sql).is_err());
        assert_eq!(schema_version(&db).unwrap(), 13);
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            12
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='rc_partial'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        // Also fail after all schema statements, when recording the migration.
        db.execute_batch("CREATE TRIGGER rc_fail_ledger BEFORE INSERT ON schema_migrations BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;").unwrap();
        assert!(apply_migration(
            &mut db,
            14,
            "failure",
            "CREATE TABLE rc_partial(id INTEGER);"
        )
        .is_err());
        assert_eq!(schema_version(&db).unwrap(), 13);
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            12
        );
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM sqlite_master WHERE name='rc_partial'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
        db.execute_batch("DROP TRIGGER rc_fail_ledger").unwrap();
        run_migrations(&mut db).unwrap();
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            LATEST_SCHEMA_VERSION
        );
    }

    #[test]
    fn ledger_is_runtime_truth_and_future_migrations_synchronize_user_version() {
        let mut db = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(13) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.pragma_update(None, "user_version", 12).unwrap();
        assert_eq!(schema_version(&db).unwrap(), 13);
        for (version, name, sql) in MIGRATIONS.iter().skip(13) {
            apply_migration(&mut db, *version, name, sql).unwrap();
            assert_eq!(schema_version(&db).unwrap(), *version);
            assert_eq!(
                db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                    .unwrap(),
                *version
            );
        }
        run_migrations(&mut db).unwrap();
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
    }

    #[test]
    fn migration_sixteen_preserves_b2_drafts_and_sources() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(15) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.execute_batch("INSERT INTO research_sessions(id,topic,target_platform,time_window,language,region,status,created_at) VALUES ('s','Topic','xiaohongshu','last_7_days','en-US','CN','completed','now'); INSERT INTO research_results(id,research_session_id,title,canonical_url,source_domain,retrieved_at,query,source_type,normalized_title,created_at) VALUES ('r','s','Source','https://example.org','example.org','now','query','official','source','now');").unwrap();
        let content=serde_json::json!({"kind":"xiaohongshu","title":"Old","body":"Old body","tags":[],"keywords":[],"cta":null,"coverSuggestion":null,"imageBrief":null,"sourceSessionId":"s","sourceResultIds":["r"]}).to_string();
        db.execute("INSERT INTO research_content_drafts(id,research_session_id,kind,content_json,provider_name,model,created_at,updated_at) VALUES ('draft','s','xiaohongshu',?1,'provider','model','now','now')",[&content]).unwrap();
        db.execute(
            "INSERT INTO research_content_sources VALUES ('draft','r')",
            [],
        )
        .unwrap();
        run_migrations(&mut db).unwrap();
        let record = crate::acquisition::workflow::get(&db, "draft").unwrap();
        assert_eq!(record.draft.body, "Old body");
        assert_eq!(record.draft.source_result_ids, vec!["r"]);
        assert_eq!(
            db.query_row(
                "SELECT content_json FROM research_content_drafts",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            content
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM acquisition_draft_sources", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap(),
            1
        );
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }

    #[test]
    fn migration_seventeen_preserves_social_research_assets_and_channels() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(16) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.execute_batch("INSERT INTO social_posts(id,platform,title,body,source_type,status,created_at,updated_at) VALUES ('post','xiaohongshu','Old title','Old body','trend_research','draft','now','now');
          INSERT INTO research_sessions(id,topic,target_platform,time_window,language,region,status,created_at) VALUES ('session','Beauty','xiaohongshu','last_7_days','en-US','CN','completed','now');
          INSERT INTO research_results(id,research_session_id,title,canonical_url,source_domain,retrieved_at,query,source_type,normalized_title,created_at) VALUES ('result','session','Source','https://example.org','example.org','now','query','official','source','now');
          INSERT INTO social_post_sources VALUES ('post','result','now');
          INSERT INTO assets(id,local_path,original_name,asset_type,mime_type,origin,created_at,updated_at) VALUES ('asset','fixture.png','fixture.png','image','image/png','import','now','now');
          INSERT INTO social_post_assets VALUES ('post','asset');").unwrap();
        let channels: i64 = db
            .query_row("SELECT COUNT(*) FROM provider_channels", [], |r| r.get(0))
            .unwrap();
        run_migrations(&mut db).unwrap();
        run_migrations(&mut db).unwrap();
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            LATEST_SCHEMA_VERSION
        );
        assert_eq!(
            crate::acquisition::service::SocialPostService::get(&db, "post")
                .unwrap()
                .post
                .body,
            "Old body"
        );
        assert_eq!(
            crate::research::repository::ResearchRepository::new(&db)
                .list_social_post_sources("post")
                .unwrap()
                .len(),
            1
        );
        assert_eq!(db.query_row("SELECT role FROM social_post_assets WHERE social_post_id='post' AND asset_id='asset'",[],|r|r.get::<_,String>(0)).unwrap(),"xhs_carousel");
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM provider_channels", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            channels
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM social_publish_events", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }

    #[test]
    fn migration_eighteen_preserves_m6_and_social_publication_history() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(17) {
            apply_migration(&mut db, *version, name, sql).unwrap();
        }
        db.execute_batch("INSERT INTO products(id,sku,category,title,price,status,created_at,updated_at,publish_status,published_at) VALUES ('product','sku','Design','Old product',10,'active','now','now','published','2026-01-01T00:00:00Z');
        INSERT INTO published_metric_snapshots(id,product_id,captured_at,source,views,wants,created_at) VALUES ('metric','product','2026-01-02T00:00:00Z','manual',100,NULL,'now');
        INSERT INTO social_posts(id,platform,title,body,source_type,status,created_at,updated_at,published_at) VALUES ('post','xiaohongshu','Old post','Body','manual_topic','published','now','now','2026-01-01T00:00:00Z');
        INSERT INTO social_publish_events(id,social_post_id,event_type,event_at,metadata_json,created_at) VALUES ('event','post','marked_published','now','{}','now');
        INSERT INTO social_publish_state(social_post_id,published_url) VALUES ('post','https://example.org/post');").unwrap();
        run_migrations(&mut db).unwrap();
        run_migrations(&mut db).unwrap();
        assert_eq!(schema_version(&db).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(
            db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
                .unwrap(),
            LATEST_SCHEMA_VERSION
        );
        assert_eq!(
            db.query_row(
                "SELECT views,wants FROM published_metric_snapshots WHERE id='metric'",
                [],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?))
            )
            .unwrap(),
            (100, None)
        );
        assert_eq!(
            db.query_row(
                "SELECT published_url FROM social_publish_state WHERE social_post_id='post'",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "https://example.org/post"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM social_publish_events", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(db
            .execute("UPDATE published_metric_snapshots SET views=0", [])
            .is_err());
        assert!(db.execute("DELETE FROM social_publish_events", []).is_err());
        assert_eq!(
            db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r
                .get::<_, i64>(
                0
            ))
            .unwrap(),
            0
        );
    }

    #[test]
    fn migrations_create_required_tables_and_defaults() {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        run_migrations(&mut connection).expect("migrations should succeed");
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let model: String = connection
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'operations_model'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(model, "gpt-5.6-terra");
    }

    #[test]
    fn migrations_are_idempotent() {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        run_migrations(&mut connection).unwrap();
        run_migrations(&mut connection).unwrap();
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM schema_migrations", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(count, LATEST_SCHEMA_VERSION);
    }

    #[test]
    fn migration_nineteen_adds_template_library_from_schema_eighteen() {
        let mut connection = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(18) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        assert_eq!(schema_version(&connection).unwrap(), 18);
        let (version, name, sql) = MIGRATIONS[18];
        apply_migration(&mut connection, version, name, sql).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 19);
        let table_count: i64 = connection.query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='content_templates'", [], |row| row.get(0)).unwrap();
        assert_eq!(table_count, 1);
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
    }

    #[test]
    fn migration_thirteen_to_fourteen_preserves_products_and_m5_m6_tables() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(
                r#"CREATE TABLE schema_migrations (
                     version INTEGER PRIMARY KEY,
                     name TEXT NOT NULL,
                     applied_at TEXT NOT NULL
                   );"#,
            )
            .unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(13) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        connection
            .execute(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('legacy-product', 'LEGACY-001', 'test', 'Legacy product', '', 12.5, 'draft',
                           '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')"#,
                [],
            )
            .unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 13);
        let (version, name, sql) = MIGRATIONS[13];
        apply_migration(&mut connection, version, name, sql).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 14);
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let product: (String, f64) = connection
            .query_row(
                "SELECT title, price FROM products WHERE id = 'legacy-product'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(product, ("Legacy product".to_owned(), 12.5));
        for table in [
            "product_image_sets",
            "product_image_items",
            "published_metric_snapshots",
            "performance_recommendations",
            "social_posts",
            "social_post_variants",
            "research_sessions",
            "research_results",
            "trend_clusters",
            "trend_cluster_results",
            "social_post_sources",
        ] {
            let exists: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "missing table after migration: {table}");
        }
    }

    #[test]
    fn schema_fourteen_adds_content_workflow_with_foreign_keys_and_preserves_research() {
        let mut connection = Connection::open_in_memory().unwrap();
        connection.execute_batch("PRAGMA foreign_keys=ON; CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)").unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(14) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        connection.execute_batch("INSERT INTO research_sessions (id,topic,target_platform,time_window,language,region,status,created_at) VALUES ('old-session','Beauty','xiaohongshu','last_7_days','en-US','CN','completed','created')").unwrap();
        let tables_before: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        run_migrations(&mut connection).unwrap();
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let tables_after: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        // Includes v1.1 discovery and v1.3's managed-image and draft-image links.
        assert_eq!(tables_after, tables_before + 20);
        let session = crate::research::repository::ResearchRepository::new(&connection)
            .get_session("old-session")
            .unwrap();
        assert_eq!(session.topic, "Beauty");
        assert!(connection
            .execute(
                "INSERT INTO research_content_sources VALUES ('missing-draft','missing-result')",
                []
            )
            .is_err());
        assert_eq!(
            connection
                .query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            connection
                .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap(),
            0
        );
    }

    #[test]
    #[ignore = "requires A1_PRODUCTION_DB; validates a Backup API copy without changing the source database"]
    fn migrates_production_database_backup_copy_without_changing_source() {
        let source = std::env::var_os("A1_PRODUCTION_DB")
            .map(std::path::PathBuf::from)
            .expect("A1_PRODUCTION_DB must point to the production database");
        let work_dir = crate::database::test_data_root()
            .join(format!("a1-migration-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&work_dir).unwrap();
        let source_sha256 = sha256_file(&source);
        let source_connection =
            Connection::open_with_flags(&source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap();
        let source_schema_version: i64 = source_connection
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        let recorded_version: i64 = source_connection
            .query_row("SELECT MAX(version) FROM schema_migrations", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(recorded_version, 13);
        assert!(
            matches!(source_schema_version, 12 | 13),
            "unexpected source schema"
        );
        println!(
            "Read-only production source: PRAGMA user_version={source_schema_version}, migration ledger={recorded_version}; SHA256: {source_sha256}"
        );
        let backup = crate::storage::create_database_backup(&source_connection, &work_dir).unwrap();
        let before_product_count: i64 = source_connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        let legacy_product: (String, String, String, String) = source_connection
            .query_row(
                "SELECT id, publish_status, service_type, published_url FROM products WHERE published_url LIKE '%1072896855769%' LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        let legacy_product_associations: (i64, i64, i64) = source_connection
            .query_row(
                r#"SELECT
                     (SELECT COUNT(*) FROM publish_history WHERE product_id = ?1),
                     (SELECT COUNT(*) FROM published_metric_snapshots WHERE product_id = ?1),
                     (SELECT COUNT(*) FROM provider_channels)"#,
                [&legacy_product.0],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        drop(source_connection);

        let mut copy_connection = Connection::open(&backup).unwrap();
        run_migrations(&mut copy_connection).unwrap();
        assert_eq!(
            schema_version(&copy_connection).unwrap(),
            LATEST_SCHEMA_VERSION
        );
        let after_product_count: i64 = copy_connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        assert_eq!(after_product_count, before_product_count);
        let migrated_product: (String, String, String, String) = copy_connection
            .query_row(
                "SELECT id, publish_status, service_type, published_url FROM products WHERE published_url LIKE '%1072896855769%' LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(migrated_product, legacy_product);
        let migrated_product_associations: (i64, i64, i64) = copy_connection
            .query_row(
                r#"SELECT
                     (SELECT COUNT(*) FROM publish_history WHERE product_id = ?1),
                     (SELECT COUNT(*) FROM published_metric_snapshots WHERE product_id = ?1),
                     (SELECT COUNT(*) FROM provider_channels)"#,
                [&migrated_product.0],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(migrated_product_associations, legacy_product_associations);
        for table in [
            "social_posts",
            "social_post_variants",
            "product_image_sets",
            "published_metric_snapshots",
            "publish_history",
            "provider_channels",
            "research_sessions",
            "research_results",
            "trend_clusters",
            "trend_cluster_results",
            "social_post_sources",
        ] {
            let exists: bool = copy_connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "missing table in production backup copy: {table}");
        }
        let integrity: String = copy_connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        let foreign_key_errors: i64 = copy_connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(integrity, "ok");
        assert_eq!(foreign_key_errors, 0);
        drop(copy_connection);
        let source_after_connection =
            Connection::open_with_flags(&source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap();
        assert_eq!(
            schema_version(&source_after_connection).unwrap(),
            source_schema_version
        );
        assert_eq!(
            source_after_connection
                .query_row("SELECT COUNT(*) FROM products", [], |row| row
                    .get::<_, i64>(0))
                .unwrap(),
            before_product_count
        );
        assert_eq!(
            source_after_connection
                .query_row("SELECT MAX(version) FROM schema_migrations", [], |row| row
                    .get::<_, i64>(
                    0
                ))
                .unwrap(),
            recorded_version
        );
        assert_eq!(sha256_file(&source), source_sha256);
        drop(source_after_connection);
        std::fs::remove_dir_all(work_dir).unwrap();
    }

    #[test]
    #[ignore = "requires UX_PRODUCTION_DB; validates a schema-18 production copy without changing the source"]
    fn migrates_current_production_schema_copy_without_changing_source() {
        let source = std::env::var_os("UX_PRODUCTION_DB")
            .map(std::path::PathBuf::from)
            .expect("UX_PRODUCTION_DB must point to the production database");
        let work_dir = crate::database::test_data_root().join(format!(
            "0.9-ux-reorg-production-copy-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&work_dir).unwrap();
        let source_hash = sha256_file(&source);
        let source_connection =
            Connection::open_with_flags(&source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                .unwrap();
        assert_eq!(schema_version(&source_connection).unwrap(), 18);
        assert_eq!(
            source_connection
                .query_row("SELECT MAX(version) FROM schema_migrations", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap(),
            18
        );
        let before_products: i64 = source_connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        let backup = crate::storage::create_database_backup(&source_connection, &work_dir).unwrap();
        drop(source_connection);

        let mut copy = Connection::open(&backup).unwrap();
        run_migrations(&mut copy).unwrap();
        assert_eq!(schema_version(&copy).unwrap(), LATEST_SCHEMA_VERSION);
        assert_eq!(
            copy.query_row("SELECT COUNT(*) FROM products", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            before_products
        );
        assert_eq!(
            copy.query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            copy.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap(),
            0
        );
        drop(copy);
        assert_eq!(sha256_file(&source), source_hash);
        std::fs::remove_dir_all(work_dir).unwrap();
    }

    #[test]
    #[ignore = "requires M6_MIGRATION_SOURCE_DB and M6_MIGRATION_BACKUP_DIR; backs up then migrates the production schema 11 database"]
    fn migrates_real_schema_eleven_with_verified_backup_and_m5_state_retained() {
        let source = std::env::var_os("M6_MIGRATION_SOURCE_DB")
            .map(std::path::PathBuf::from)
            .expect("M6_MIGRATION_SOURCE_DB must point to the production schema 11 database");
        let backup_dir = std::env::var_os("M6_MIGRATION_BACKUP_DIR")
            .map(std::path::PathBuf::from)
            .expect("M6_MIGRATION_BACKUP_DIR must be inside DATA_ROOT backups");
        let mut connection = Connection::open(&source).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 11);
        let tables = [
            "products",
            "publish_jobs",
            "publish_history",
            "daily_plans",
            "candidate_concepts",
            "assets",
            "ai_generations",
        ];
        let before = tables
            .iter()
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();
        let m5_before: (String, String, i64) = connection
            .query_row(
                r#"SELECT product.publish_status, product.published_url,
                      (SELECT COUNT(*) FROM publish_history history
                       WHERE history.product_id = product.id AND history.outcome = 'published')
               FROM products product WHERE product.published_url = ?1"#,
                ["https://www.goofish.com/item?id=1072896855769"],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        let backup = crate::storage::create_database_backup(&connection, &backup_dir).unwrap();
        let backup_connection = Connection::open(&backup).unwrap();
        let integrity: String = backup_connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
        assert_eq!(schema_version(&backup_connection).unwrap(), 11);
        drop(backup_connection);
        let backup_sha256 = sha256_file(&backup);

        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                (table.clone(), count)
            })
            .collect::<Vec<_>>();
        assert_eq!(before, after);
        let m5_after: (String, String, i64) = connection
            .query_row(
                r#"SELECT product.publish_status, product.published_url,
                      (SELECT COUNT(*) FROM publish_history history
                       WHERE history.product_id = product.id AND history.outcome = 'published')
               FROM products product WHERE product.published_url = ?1"#,
                ["https://www.goofish.com/item?id=1072896855769"],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(m5_before, m5_after);
        assert_eq!(m5_after.0, "published");
        assert!(m5_after.2 >= 1);
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(foreign_key_errors, 0);
        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
        eprintln!("M6 backup path: {}", backup.display());
        eprintln!("M6 backup SHA-256: {backup_sha256}");
        eprintln!("M6 retained row counts: {after:?}");
        eprintln!("M6 retained M5 state: {m5_after:?}");
    }

    fn sha256_file(path: &Path) -> String {
        let mut file = std::fs::File::open(path).unwrap();
        let mut hasher = Sha256::new();
        let mut buffer = [0_u8; 64 * 1024];
        loop {
            let read = file.read(&mut buffer).unwrap();
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    #[test]
    fn migration_four_updates_only_the_legacy_dasein_image_contract() {
        let mut connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch(
                r#"CREATE TABLE schema_migrations (
                     version INTEGER PRIMARY KEY,
                     name TEXT NOT NULL,
                     applied_at TEXT NOT NULL
                   );"#,
            )
            .unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(3) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        connection
            .execute_batch(
                r#"INSERT INTO provider_channels (
                     id, role, provider_family, display_name, is_default, is_enabled, base_url,
                     text_endpoint_path, image_generation_path, image_edit_path, auth_type,
                     default_model, capabilities_json, config_json, created_at, updated_at
                   ) VALUES
                   ('legacy-dasein', 'image', 'openai_compatible_custom', 'DaseinAI · Image', 0, 1,
                    'https://api.daseinai.xyz', NULL, '/images/generations', NULL, 'bearer',
                    'gpt-image-2',
                    '{"supportsStructuredText":false,"supportsImageGeneration":true,"supportsImageEdits":false,"supportsReferenceImages":false,"supportsStrictJsonSchema":false,"supportsCustomBaseUrl":true,"acceptsB64Json":true,"acceptsUrl":true,"verification":"experimental"}',
                    '{"connectionTestPath":"/v1/models","responseMode":"auto","outputFormat":"png","sizeEnforcement":"off","sendOutputFormat":false}',
                    '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                   ('custom-channel', 'image', 'openai_compatible_custom', 'Other Relay', 0, 1,
                    'https://api.example.com', NULL, '/images/generations', NULL, 'bearer',
                    'gpt-image-2',
                    '{"supportsStructuredText":false,"supportsImageGeneration":true,"supportsImageEdits":false,"supportsReferenceImages":false,"supportsStrictJsonSchema":false,"supportsCustomBaseUrl":true,"acceptsB64Json":true,"acceptsUrl":true,"verification":"experimental"}',
                    '{"connectionTestPath":"/v1/models","responseMode":"auto","outputFormat":"png","sizeEnforcement":"off","sendOutputFormat":false}',
                    '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');"#,
            )
            .unwrap();

        run_migrations(&mut connection).unwrap();

        let migrated: (String, String, String, String) = connection
            .query_row(
                "SELECT base_url, image_generation_path, default_model, config_json FROM provider_channels WHERE id = 'legacy-dasein'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .unwrap();
        assert_eq!(migrated.0, "https://api.daseinai.xyz");
        assert_eq!(migrated.1, "/images/generations");
        assert_eq!(migrated.2, "gpt-image-2");
        assert!(migrated.3.contains("direct_then_responses"));
        assert!(migrated.3.contains("gpt-5.6-terra"));
        let untouched: String = connection
            .query_row(
                "SELECT image_generation_path FROM provider_channels WHERE id = 'custom-channel'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(untouched, "/images/generations");
    }

    #[test]
    #[ignore = "requires M3E_MIGRATION_SOURCE_DB, M3E_MIGRATION_BACKUP_DIR, and M3E_MIGRATION_WORK_DIR"]
    fn migrates_v040_database_copy_without_losing_business_rows() {
        let source = std::env::var_os("M3E_MIGRATION_SOURCE_DB")
            .map(std::path::PathBuf::from)
            .expect("M3E_MIGRATION_SOURCE_DB must point to the schema 1-6 database");
        let backup_dir = std::env::var_os("M3E_MIGRATION_BACKUP_DIR")
            .map(std::path::PathBuf::from)
            .expect("M3E_MIGRATION_BACKUP_DIR must be on the data drive");
        let work_dir = std::env::var_os("M3E_MIGRATION_WORK_DIR")
            .map(std::path::PathBuf::from)
            .expect("M3E_MIGRATION_WORK_DIR must be on the data drive");
        let source_connection = Connection::open(&source).unwrap();
        let source_version = schema_version(&source_connection).unwrap();
        assert!((1..=6).contains(&source_version));
        let backup =
            crate::storage::create_database_backup(&source_connection, &backup_dir).unwrap();
        drop(source_connection);
        std::fs::create_dir_all(&work_dir).unwrap();
        let destination = work_dir.join("xianyu-ai-m3e-migration-validation.db");
        std::fs::copy(&backup, &destination).unwrap();

        let mut connection = Connection::open(&destination).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), source_version);
        let tables = [
            "products",
            "assets",
            "ai_generations",
            "product_image_sets",
            "product_image_items",
        ];
        let before = tables
            .iter()
            .filter(|table| {
                connection
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                        [table],
                        |row| row.get::<_, bool>(0),
                    )
                    .unwrap()
            })
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();

        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .map(|count| (table.clone(), count))
                    .unwrap()
            })
            .collect::<Vec<_>>();
        assert_eq!(before, after);
        for table in [
            "image_generation_references",
            "product_image_set_references",
            "provider_channel_runtime_status",
        ] {
            let exists: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "missing migrated table: {table}");
        }
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(foreign_key_errors, 0);
        eprintln!("M3E consistent backup: {}", backup.display());
        eprintln!("M3E/M5 migration schema: {source_version} -> 10");
        eprintln!("M3E migration row counts: {before:?}");
        drop(connection);
        std::fs::remove_file(destination).unwrap();
    }

    #[test]
    fn migration_eight_upgrades_schema_seven_without_losing_business_rows() {
        let mut connection = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(7) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        connection.execute_batch(
            r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, created_at, updated_at)
               VALUES ('product-before-m4', 'PRE-M4', 'test', 'Existing product', '', 10, 'draft',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
               INSERT INTO ai_generations
                 (id, generation_type, provider, model, status, created_at, updated_at)
               VALUES ('generation-before-m4', 'text', 'test', 'test', 'completed',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));"#,
        ).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 7);
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let product_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        let generation_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM ai_generations", [], |row| row.get(0))
            .unwrap();
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(
            (product_count, generation_count, foreign_key_errors),
            (1, 1, 0)
        );
        for table in [
            "daily_plans",
            "daily_plan_items",
            "daily_plan_item_products",
        ] {
            let exists: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "missing M4 table: {table}");
        }
    }

    #[test]
    fn migration_nine_upgrades_schema_eight_and_preserves_daily_plans() {
        let mut connection = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(8) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        connection.execute_batch(
            r#"INSERT INTO daily_plans
                 (id, plan_date, target_count, status, notes, created_at, updated_at)
               VALUES ('plan-before-m41', '2026-08-12', 1, 'draft', 'keep',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
               INSERT INTO daily_plan_items
                 (id, daily_plan_id, service_type, title_seed, search_intent, target_customer,
                  differentiation_angle, production_readiness, generation_status, source_strategy,
                  concept_hash, sort_order, created_at, updated_at)
               VALUES ('item-before-m41', 'plan-before-m41', 'store_poster', '火锅海报', '火锅开业',
                       '火锅门店', '开业场景', 'ready', 'planned', 'rotation_pool', 'hash-before-m41', 0,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));"#,
        ).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 8);
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let plan_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM daily_plans", [], |row| row.get(0))
            .unwrap();
        let pool_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM candidate_concepts", [], |row| {
                row.get(0)
            })
            .unwrap();
        let warning: bool = connection
            .query_row(
                "SELECT similarity_warning FROM daily_plan_items WHERE id = 'item-before-m41'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!((plan_count, pool_count, warning), (1, 1, false));
    }

    #[test]
    fn migration_ten_preserves_schema_nine_business_data() {
        let mut connection = Connection::open_in_memory().unwrap();
        for (version, name, sql) in MIGRATIONS.iter().take(9) {
            apply_migration(&mut connection, *version, name, sql).unwrap();
        }
        assert_eq!(schema_version(&connection).unwrap(), 9);
        connection
            .execute_batch(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('m5-product', 'M5-001', 'poster', 'Existing product', 'Keep this description', 29.9, 'active',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO assets
                     (id, product_id, local_path, original_name, asset_type, mime_type, origin,
                      size_bytes, created_at, updated_at, metadata_json)
                   VALUES ('m5-asset', 'm5-product', 'D:\data\assets\cover.png', 'cover.png', 'image',
                           'image/png', 'generated', 100, '2026-08-13T00:00:00Z',
                           '2026-08-13T00:00:00Z', '{}');
                   INSERT INTO ai_generations
                     (id, product_id, generation_type, provider, model, status, created_at, updated_at)
                   VALUES ('m5-text', 'm5-product', 'text', 'test', 'test-model', 'completed',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO image_generations
                     (id, provider_name, source_product_id, prompt_text, request_json_sanitized,
                      model, requested_size, quality, output_format, status, asset_id, created_at)
                   VALUES ('m5-image', 'test', 'm5-product', 'prompt', '{}', 'image-model', '1024x1024',
                           'standard', 'png', 'completed', 'm5-asset', '2026-08-13T00:00:00Z');
                   INSERT INTO daily_plans
                     (id, plan_date, target_count, status, notes, created_at, updated_at)
                   VALUES ('m5-plan', '2026-08-13', 1, 'in_progress', '',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO daily_plan_items
                     (id, daily_plan_id, service_type, title_seed, search_intent, target_customer,
                      differentiation_angle, production_readiness, generation_status, source_strategy,
                      concept_hash, sort_order, created_at, updated_at)
                   VALUES ('m5-plan-item', 'm5-plan', 'store_poster', '火锅海报', '火锅开业', '火锅门店',
                           '开业场景', 'ready', 'queued_for_publish', 'manual_added', 'm5-plan-item-hash', 0,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO candidate_concepts
                     (id, service_type, concept, search_intent, target_customer, differentiation_angle,
                      source, normalized_hash, created_at)
                   VALUES ('m5-candidate', 'store_poster', '成都火锅海报', '火锅开业', '火锅门店',
                           '成都风格', 'manual', 'm5-candidate-hash', '2026-08-13T00:00:00Z');
                   INSERT INTO publish_jobs
                     (id, product_id, status, created_at, updated_at, source_type, daily_plan_item_id)
                   VALUES ('m5-job', 'm5-product', 'queued', '2026-08-13T00:00:00Z',
                           '2026-08-13T00:00:00Z', 'daily_plan', 'm5-plan-item');"#,
            )
            .unwrap();

        let tables = [
            "products",
            "daily_plans",
            "daily_plan_items",
            "candidate_concepts",
            "ai_generations",
            "image_generations",
            "assets",
            "publish_jobs",
        ];
        let before = tables
            .iter()
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();

        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                (table.clone(), count)
            })
            .collect::<Vec<_>>();
        assert_eq!(before, after);
        let migrated_job: (String, String) = connection
            .query_row(
                "SELECT status, workflow_status FROM publish_jobs WHERE id = 'm5-job'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert_eq!(migrated_job, ("queued".to_owned(), "queued".to_owned()));
        for table in ["publish_snapshots", "publish_job_events"] {
            let exists: bool = connection
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1)",
                    [table],
                    |row| row.get(0),
                )
                .unwrap();
            assert!(exists, "missing M5 table: {table}");
        }
        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(integrity, "ok");
        assert_eq!(foreign_key_errors, 0);
    }

    #[test]
    #[ignore = "requires M5C_MIGRATION_SOURCE_DB and M5C_MIGRATION_WORK_DIR"]
    fn migrates_real_schema_ten_copy_without_losing_publish_state() {
        let source = std::env::var_os("M5C_MIGRATION_SOURCE_DB")
            .map(std::path::PathBuf::from)
            .expect("M5C_MIGRATION_SOURCE_DB must point to the real schema 10 database");
        let work_dir = std::env::var_os("M5C_MIGRATION_WORK_DIR")
            .map(std::path::PathBuf::from)
            .expect("M5C_MIGRATION_WORK_DIR must be on the data drive");
        std::fs::create_dir_all(&work_dir).unwrap();
        let destination = work_dir.join(format!(
            "xianyu-ai-m5c-migration-{}.db",
            uuid::Uuid::new_v4()
        ));
        let source_connection = Connection::open(&source).unwrap();
        assert_eq!(schema_version(&source_connection).unwrap(), 10);
        source_connection
            .backup("main", &destination, None)
            .unwrap();
        drop(source_connection);

        let mut connection = Connection::open(&destination).unwrap();
        let tables = [
            "products",
            "assets",
            "ai_generations",
            "image_generations",
            "daily_plans",
            "daily_plan_items",
            "publish_jobs",
            "publish_snapshots",
            "publish_job_events",
            "publish_history",
        ];
        let before = tables
            .iter()
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();
        let jobs_before = connection
            .prepare("SELECT id, workflow_status FROM publish_jobs ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();

        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                (table.clone(), count)
            })
            .collect::<Vec<_>>();
        let jobs_after = connection
            .prepare("SELECT id, workflow_status FROM publish_jobs ORDER BY id")
            .unwrap()
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(before, after);
        assert_eq!(jobs_before, jobs_after);
        assert_eq!(
            connection
                .query_row("PRAGMA integrity_check", [], |row| row.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            connection
                .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                    row.get::<_, i64>(0)
                })
                .unwrap(),
            0
        );
        drop(connection);
        std::fs::remove_file(destination).unwrap();
    }

    #[test]
    #[ignore = "requires M41_MIGRATION_SOURCE_DB, M41_MIGRATION_BACKUP_DIR, and M41_MIGRATION_WORK_DIR"]
    fn migrates_real_schema_eight_snapshot_without_losing_business_rows() {
        let source = std::env::var_os("M41_MIGRATION_SOURCE_DB")
            .map(std::path::PathBuf::from)
            .expect("M41_MIGRATION_SOURCE_DB must point to the real schema 8 database");
        let backup_dir = std::env::var_os("M41_MIGRATION_BACKUP_DIR")
            .map(std::path::PathBuf::from)
            .expect("M41_MIGRATION_BACKUP_DIR must be on the data drive");
        let work_dir = std::env::var_os("M41_MIGRATION_WORK_DIR")
            .map(std::path::PathBuf::from)
            .expect("M41_MIGRATION_WORK_DIR must be on the data drive");
        let source_connection = Connection::open(&source).unwrap();
        assert_eq!(schema_version(&source_connection).unwrap(), 8);
        let backup =
            crate::storage::create_database_backup(&source_connection, &backup_dir).unwrap();
        drop(source_connection);
        std::fs::create_dir_all(&work_dir).unwrap();
        let destination = work_dir.join(format!(
            "xianyu-ai-m41-migration-{}.db",
            uuid::Uuid::new_v4()
        ));
        std::fs::copy(&backup, &destination).unwrap();
        let mut connection = Connection::open(&destination).unwrap();
        let tables = [
            "products",
            "assets",
            "ai_generations",
            "image_generations",
            "product_image_sets",
            "product_image_items",
            "daily_plans",
            "daily_plan_items",
            "daily_plan_item_products",
            "publish_jobs",
        ];
        let before = tables
            .iter()
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                (table.clone(), count)
            })
            .collect::<Vec<_>>();
        assert_eq!(before, after);
        let integrity: String = connection
            .query_row("PRAGMA integrity_check", [], |row| row.get(0))
            .unwrap();
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(integrity, "ok");
        assert_eq!(foreign_key_errors, 0);
        eprintln!("M4.1 backup: {}", backup.display());
        eprintln!("M4.1/M5 migration schema: 8 -> 10");
        eprintln!("M4.1 migration row counts: {before:?}");
        drop(connection);
        std::fs::remove_file(destination).unwrap();
    }

    #[test]
    #[ignore = "requires M4_MIGRATION_SOURCE_DB and M4_MIGRATION_WORK_DIR"]
    fn migrates_real_schema_seven_snapshot_without_losing_business_rows() {
        let source = std::env::var_os("M4_MIGRATION_SOURCE_DB")
            .map(std::path::PathBuf::from)
            .expect("M4_MIGRATION_SOURCE_DB must point to a consistent schema 7 backup");
        let work_dir = std::env::var_os("M4_MIGRATION_WORK_DIR")
            .map(std::path::PathBuf::from)
            .expect("M4_MIGRATION_WORK_DIR must be on the data drive");
        std::fs::create_dir_all(&work_dir).unwrap();
        let destination = work_dir.join(format!(
            "xianyu-ai-m4-migration-validation-{}.db",
            uuid::Uuid::new_v4()
        ));
        std::fs::copy(&source, &destination).unwrap();
        let mut connection = Connection::open(&destination).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), 7);
        let tables = [
            "products",
            "assets",
            "ai_generations",
            "product_image_sets",
            "product_image_items",
            "image_generations",
        ];
        let before = tables
            .iter()
            .map(|table| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                ((*table).to_owned(), count)
            })
            .collect::<Vec<_>>();
        run_migrations(&mut connection).unwrap();
        assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
        let after = before
            .iter()
            .map(|(table, _)| {
                let count = connection
                    .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                        row.get::<_, i64>(0)
                    })
                    .unwrap();
                (table.clone(), count)
            })
            .collect::<Vec<_>>();
        assert_eq!(before, after);
        let foreign_key_errors: i64 = connection
            .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(foreign_key_errors, 0);
        eprintln!("M4 migration snapshot: {}", source.display());
        eprintln!("M4/M5 migration schema: 7 -> 10");
        eprintln!("M4 migration row counts: {before:?}");
        drop(connection);
        std::fs::remove_file(destination).unwrap();
    }
}

#[cfg(test)]
pub(crate) fn test_data_root() -> std::path::PathBuf {
    let root = std::env::var_os("XIANYU_TEST_DATA_ROOT")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    std::fs::create_dir_all(&root).unwrap();
    root
}

#[cfg(test)]
mod fresh_flow_tests {
    use super::*;
    use crate::providers::channel::{ChannelRepository, ChannelRole};
    #[test]
    fn fresh_database_has_no_channels_or_defaults_after_reopen() {
        let root = test_data_root().join(format!("fresh-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("fresh.db");
        for _ in 0..2 {
            let connection = open_database(&path).unwrap();
            assert!(ChannelRepository::new(&connection)
                .list()
                .unwrap()
                .is_empty());
            assert!(ChannelRepository::new(&connection)
                .default_for_role(ChannelRole::Text)
                .is_err());
            assert_eq!(connection.query_row("SELECT COUNT(*) FROM app_settings WHERE key IN ('default_ai_channel_id','default_research_channel_id')", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
            assert_eq!(schema_version(&connection).unwrap(), LATEST_SCHEMA_VERSION);
            assert_eq!(
                connection
                    .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
                    .unwrap(),
                "ok"
            );
            assert_eq!(
                connection
                    .query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r
                        .get::<_, i64>(
                        0
                    ))
                    .unwrap(),
                0
            );
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn explicit_channel_survives_reopen_and_deleting_last_clears_default() {
        let mut db = Connection::open_in_memory().unwrap();
        run_migrations(&mut db).unwrap();
        let repo = ChannelRepository::new(&db);
        let channel = repo.create_from_template("daseinai_text").unwrap();
        assert!(channel.is_default);
        assert_ne!(channel.id, "openai-official-text");
        repo.set_default(&channel.id).unwrap();
        run_migrations(&mut db).unwrap();
        let repo = ChannelRepository::new(&db);
        assert_eq!(
            repo.default_for_role(ChannelRole::Text).unwrap().id,
            channel.id
        );
        repo.delete(&channel.id).unwrap();
        assert!(repo.list().unwrap().is_empty());
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM app_settings WHERE key='default_ai_channel_id'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            0
        );
    }
    #[test]
    fn existing_channels_and_defaults_are_not_reset_by_upgrade() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY,name TEXT NOT NULL,applied_at TEXT NOT NULL)").unwrap();
        for (v, n, s) in MIGRATIONS.iter().take(18) {
            apply_migration(&mut db, *v, n, s).unwrap();
        }
        let before: i64 = db
            .query_row("SELECT COUNT(*) FROM provider_channels", [], |r| r.get(0))
            .unwrap();
        run_migrations(&mut db).unwrap();
        assert_eq!(
            ChannelRepository::new(&db).list().unwrap().len() as i64,
            before
        );
        assert!(ChannelRepository::new(&db)
            .default_for_role(ChannelRole::Text)
            .is_ok());
    }
}

#[cfg(test)]
pub(crate) fn configured_test_channels(db: &Connection) {
    use crate::providers::channel::ChannelRepository;
    let repo = ChannelRepository::new(db);
    for (template, id) in [
        ("openai_official_text", "openai-official-text"),
        ("openai_official_image", "openai-official-image"),
    ] {
        if repo.get(id).is_ok() {
            continue;
        }
        let channel = repo.create_from_template(template).unwrap();
        db.execute(
            "UPDATE provider_channels SET id=?1 WHERE id=?2",
            [id, channel.id.as_str()],
        )
        .unwrap();
        repo.set_default(id).unwrap();
    }
}
