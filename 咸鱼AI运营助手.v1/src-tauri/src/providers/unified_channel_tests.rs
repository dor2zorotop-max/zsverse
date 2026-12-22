use super::channel::*;
use crate::{
    database, repositories::SettingsRepository, research::provider::ResearchProviderRegistry,
};
use rusqlite::Connection;

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    database::run_migrations(&mut db).unwrap();
    db
}

#[test]
fn unified_empty_and_disabled_channels_have_no_channel_error() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    assert_eq!(
        repo.resolve_default_ai_channel().unwrap_err().code,
        "AI_CHANNEL_NOT_CONFIGURED"
    );
    repo.create_from_template("daseinai_text").unwrap();
    db.execute("UPDATE provider_channels SET is_enabled=0", [])
        .unwrap();
    assert_eq!(
        repo.resolve_default_ai_channel().unwrap_err().code,
        "AI_CHANNEL_NOT_CONFIGURED"
    );
}

#[test]
fn unified_first_channel_is_default_without_frontend_intervention() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    let channel = repo.create_from_template("daseinai_text").unwrap();
    assert!(channel.is_default);
    assert_eq!(repo.resolve_default_ai_channel().unwrap().id, channel.id);
    assert_eq!(
        SettingsRepository::new(&db)
            .get("default_ai_channel_id")
            .unwrap(),
        Some(channel.id.clone())
    );
    repo.create_from_template("openai_official_text").unwrap();
    assert_eq!(repo.resolve_default_ai_channel().unwrap().id, channel.id);
}

#[test]
fn unified_missing_default_does_not_consult_legacy_runtime_defaults() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    let channel = repo.create_from_template("daseinai_text").unwrap();
    SettingsRepository::new(&db)
        .set("default_research_channel_id", &channel.id)
        .unwrap();
    db.execute(
        "DELETE FROM app_settings WHERE key='default_ai_channel_id'",
        [],
    )
    .unwrap();
    assert_eq!(
        repo.resolve_default_ai_channel().unwrap_err().code,
        "AI_DEFAULT_CHANNEL_REQUIRED"
    );
    assert_eq!(
        ResearchProviderRegistry::resolve_default_channel(&db)
            .unwrap_err()
            .code,
        "AI_DEFAULT_CHANNEL_REQUIRED"
    );
    assert!(!repo.get(&channel.id).unwrap().is_default);
}

#[test]
fn unified_unsupported_research_is_not_a_missing_channel() {
    let db = db();
    ChannelRepository::new(&db)
        .create_from_template("openai_compatible_text")
        .unwrap();
    assert_eq!(
        ResearchProviderRegistry::resolve_default_channel(&db)
            .unwrap_err()
            .code,
        "RESEARCH_CAPABILITY_NOT_ENABLED"
    );
}

#[test]
fn unified_connection_success_does_not_fabricate_capability_verification() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    let channel = repo.create_from_template("daseinai_text").unwrap();
    repo.record_runtime_success(
        &channel.id,
        "connection",
        Some(200),
        Some("test-connection"),
    )
    .unwrap();
    let resolved = repo.resolve_default_ai_channel().unwrap();
    assert_eq!(resolved.runtime_status[0].route, "connection");
    assert_eq!(
        resolved.capabilities.research_capability_status,
        ResearchCapabilityStatus::Configured
    );
    assert!(!resolved.capabilities.supports_image_generation);
    assert!(resolved.runtime_status.iter().all(|s| s.route != "text"));
}

#[test]
fn unified_verified_text_and_research_survive_image_failure_and_stale_research_default() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    let channel = repo.create_from_template("daseinai_text").unwrap();
    let image = repo.create_from_template("daseinai_image").unwrap();
    repo.record_runtime_success(&channel.id, "text", Some(200), Some("test-text"))
        .unwrap();
    repo.record_research_verification(
        &channel.id,
        ResearchCapabilityStatus::Verified,
        Some(200),
        None,
        Some("test-research"),
    )
    .unwrap();
    repo.record_image_verification(
        &image.id,
        false,
        "direct",
        Some(502),
        Some("UPSTREAM_ACCESS_FORBIDDEN"),
        Some("test-image"),
    )
    .unwrap();
    SettingsRepository::new(&db)
        .set("default_research_channel_id", "stale-deleted")
        .unwrap();
    let resolved = ResearchProviderRegistry::resolve_default_channel(&db).unwrap();
    assert_eq!(resolved.id, channel.id);
    assert_eq!(
        resolved.capabilities.research_capability_status,
        ResearchCapabilityStatus::Verified
    );
    assert!(resolved
        .runtime_status
        .iter()
        .any(|s| s.route == "text" && s.last_success_at.is_some()));
    assert_eq!(
        repo.get(&image.id)
            .unwrap()
            .capabilities
            .last_test_status
            .as_deref(),
        Some("failed")
    );
}

#[test]
fn unified_default_and_verification_survive_real_database_reopen() {
    let root = database::test_data_root().join(format!("unified-channel-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("reopen.db");
    let id;
    {
        let db = database::open_database(&path).unwrap();
        let repo = ChannelRepository::new(&db);
        id = repo.create_from_template("daseinai_text").unwrap().id;
        repo.record_runtime_success(&id, "connection", Some(200), Some("test-restart"))
            .unwrap();
        repo.record_research_verification(
            &id,
            ResearchCapabilityStatus::Verified,
            Some(200),
            None,
            None,
        )
        .unwrap();
    }
    {
        let db = database::open_database(&path).unwrap();
        let channel = ChannelRepository::new(&db)
            .resolve_default_ai_channel()
            .unwrap();
        assert_eq!(channel.id, id);
        assert_eq!(
            channel.capabilities.research_capability_status,
            ResearchCapabilityStatus::Verified
        );
        assert!(channel
            .runtime_status
            .iter()
            .any(|s| s.last_request_id.as_deref() == Some("test-restart")));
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
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn unified_legacy_default_import_is_explicit_and_preserves_identity() {
    let mut db = db();
    let channel = ChannelRepository::new(&db)
        .create_from_template("daseinai_text")
        .unwrap();
    db.execute(
        "DELETE FROM app_settings WHERE key IN ('default_ai_channel_id', 'unified_ai_contract_v1')",
        [],
    )
    .unwrap();
    database::run_migrations(&mut db).unwrap();
    assert_eq!(
        ChannelRepository::new(&db)
            .resolve_default_ai_channel()
            .unwrap()
            .id,
        channel.id
    );
}
