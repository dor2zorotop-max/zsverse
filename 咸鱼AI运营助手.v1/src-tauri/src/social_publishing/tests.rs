use super::{domain::*, export, service};
use crate::{
    acquisition::{domain::*, library, service::SocialPostService},
    paths::AppPaths,
};
use rusqlite::{params, Connection};
use serde_json::Value;
use std::{fs, path::PathBuf};

fn fixture() -> (Connection, AppPaths, String) {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch("PRAGMA foreign_keys=ON").unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    let paths = AppPaths::new(
        crate::database::test_data_root().join(format!("social-publish-{}", uuid::Uuid::new_v4())),
    );
    fs::create_dir_all(paths.assets()).unwrap();
    let id = post(&db);
    (db, paths, id)
}
fn post(db: &Connection) -> String {
    SocialPostService::create_draft(
        db,
        CreateSocialPostInput {
            platform: TargetPlatform::Xiaohongshu,
            title: "A useful title".into(),
            body: "Human reviewed body".into(),
            cta: None,
            topic: Some("Local businesses".into()),
            content_goal: None,
            style: None,
            source_type: ContentSourceType::ManualTopic,
        },
    )
    .unwrap()
    .post
    .id
}
fn asset(db: &Connection, paths: &AppPaths, id: &str) -> PathBuf {
    let path = paths.assets().join(format!("{id}.png"));
    fs::write(&path, b"fixture image bytes").unwrap();
    db.execute("INSERT INTO assets(id,local_path,original_name,asset_type,mime_type,origin,created_at,updated_at) VALUES (?1,?2,'image.png','image','image/png','import','now','now')", params![id,path.to_string_lossy()]).unwrap();
    path
}
fn read(directory: &str, name: &str) -> String {
    fs::read_to_string(PathBuf::from(directory).join(name)).unwrap()
}

#[test]
fn today_handoff_reads_actual_publication_status_without_auto_queue() {
    use crate::acquisition::planning::{self, AddCandidateInput};
    let (db, _, id) = fixture();
    let candidate = planning::add(
        &db,
        AddCandidateInput {
            platform: TargetPlatform::Xiaohongshu,
            topic: "Manual idea".into(),
            content_goal: None,
            research_session_id: None,
            result_ids: vec![],
        },
    )
    .unwrap();
    let draft = library::social_detail(&db, &id).unwrap().record.draft;
    let record = library::save_social(&db, &id, draft).unwrap();
    db.execute(
        "UPDATE acquisition_drafts SET candidate_id=?1 WHERE id=?2",
        params![candidate.id, record.id],
    )
    .unwrap();
    assert_eq!(
        planning::today(&db).unwrap()[0].social_publish_status,
        Some(SocialPublishStatus::Draft)
    );
    prepare(&db, &id);
    assert_eq!(
        planning::today(&db).unwrap()[0].social_publish_status,
        Some(SocialPublishStatus::Ready)
    );
    service::transition(&db, &id, SocialPublishAction::Queue, true).unwrap();
    assert_eq!(
        planning::today(&db).unwrap()[0].social_publish_status,
        Some(SocialPublishStatus::Queued)
    );
}
fn prepare(db: &Connection, id: &str) {
    service::transition(db, id, SocialPublishAction::Prepare, true).unwrap();
}
fn publish(
    db: &Connection,
    id: &str,
    url: Option<&str>,
    confirmed: bool,
) -> Result<SocialPublishDetail, crate::error::AppError> {
    service::publication(
        db,
        PublicationInput {
            id: id.into(),
            published_at: "2026-10-02T10:30:00+08:00".into(),
            published_url: url.map(str::to_string),
            confirmed,
        },
    )
}

#[test]
fn readiness_requires_selected_title_and_body_but_not_images() {
    let (db, _, id) = fixture();
    assert_eq!(
        service::get(&db, &id).unwrap().status,
        SocialPublishStatus::Draft
    );
    assert!(service::transition(&db, &id, SocialPublishAction::Queue, true).is_err());
    assert!(service::transition(&db, &id, SocialPublishAction::Prepare, false).is_err());
    db.execute("UPDATE social_post_variants SET is_selected=0", [])
        .unwrap();
    assert!(service::validate_ready(&db, &id).is_err());
    db.execute("UPDATE social_post_variants SET is_selected=1", [])
        .unwrap();
    db.execute("UPDATE social_posts SET body=''", []).unwrap();
    assert!(service::validate_ready(&db, &id).is_err());
    db.execute("UPDATE social_posts SET body='Body',status='reviewed'", [])
        .unwrap();
    assert_eq!(
        service::status(&db, &id).unwrap(),
        SocialPublishStatus::Draft
    );
    prepare(&db, &id);
    assert_eq!(
        service::status(&db, &id).unwrap(),
        SocialPublishStatus::Ready
    );
    let queued = service::transition(&db, &id, SocialPublishAction::Queue, true).unwrap();
    assert_eq!(queued.status, SocialPublishStatus::Queued);
    assert_eq!(library::list(&db).unwrap()[0].status, "queued");
    let again = service::transition(&db, &id, SocialPublishAction::Queue, true).unwrap();
    assert_eq!(again.events.len(), queued.events.len());
    service::transition(&db, &id, SocialPublishAction::ReopenDraft, true).unwrap();
    assert_eq!(
        service::status(&db, &id).unwrap(),
        SocialPublishStatus::Draft
    );
}

#[test]
fn export_manual_package_is_local_and_does_not_publish_or_queue() {
    let (db, paths, id) = fixture();
    assert!(export::existing_directory(&db, &paths, &id).is_err());
    let mut draft = library::social_detail(&db, &id).unwrap().record.draft;
    draft.tags = vec!["Beauty".into(), "#Hangzhou".into()];
    library::save_social(&db, &id, draft).unwrap();
    let result = export::export(&db, &paths, &id).unwrap();
    assert_eq!(read(&result.directory, "title.txt"), "A useful title");
    assert_eq!(read(&result.directory, "body.txt"), "Human reviewed body");
    assert_eq!(read(&result.directory, "hashtags.txt"), "#Beauty #Hangzhou");
    assert_eq!(
        serde_json::from_str::<Value>(&read(&result.directory, "sources.json")).unwrap(),
        serde_json::json!([])
    );
    let manifest: Value = serde_json::from_str(&read(&result.directory, "manifest.json")).unwrap();
    assert_eq!(manifest["post_id"], id);
    assert_eq!(manifest["platform"], "xiaohongshu");
    assert_eq!(manifest["asset_count"], 0);
    assert_eq!(manifest["source_count"], 0);
    assert!(manifest["exported_at"].is_string());
    assert!(manifest["app_version"].is_string());
    for dir in ["cover", "images"] {
        assert_eq!(
            fs::read_dir(PathBuf::from(&result.directory).join(dir))
                .unwrap()
                .count(),
            0
        );
    }
    assert_eq!(
        export::existing_directory(&db, &paths, &id).unwrap(),
        result.directory
    );
    let detail = service::get(&db, &id).unwrap();
    assert_eq!(detail.status, SocialPublishStatus::Draft);
    assert!(detail.published_at.is_none());
    assert_eq!(detail.events.len(), 1);
    assert_eq!(detail.events[0].event_type, "exported");
    assert!(!detail.export_outdated);
    assert!(!paths.browser().exists());
}

#[test]
fn research_sources_are_exact_and_never_appended_to_body() {
    use crate::research::{
        domain::{ResearchRequest, ResearchTimeWindow},
        provider::MockResearchProvider,
        repository::ResearchRepository,
        service::ResearchService,
    };
    let (db, paths, id) = fixture();
    let request = ResearchRequest {
        topic: "Beauty".into(),
        target_platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last7Days,
        language: "en-US".into(),
        region: "Hangzhou".into(),
        max_queries: 1,
        user_intent: None,
    };
    let session = ResearchService::create_session(&db, request.clone(), None).unwrap();
    let results = tauri::async_runtime::block_on(ResearchService::execute_with_provider(
        &db,
        &session.id,
        &request,
        &MockResearchProvider::new(),
    ))
    .unwrap();
    let source = &results[0];
    ResearchRepository::new(&db)
        .link_social_post_source(&id, &source.id)
        .unwrap();
    let result = export::export(&db, &paths, &id).unwrap();
    let sources: Value = serde_json::from_str(&read(&result.directory, "sources.json")).unwrap();
    assert_eq!(
        sources,
        serde_json::json!([{"title":source.title,"canonical_url":source.canonical_url,"domain":source.source_domain,"published_at":source.published_at,"retrieved_at":source.retrieved_at}])
    );
    assert_eq!(read(&result.directory, "body.txt"), "Human reviewed body");
}

#[test]
fn explicit_cover_copy_and_reexport_preserve_originals_and_other_posts() {
    let (db, paths, id) = fixture();
    let other = post(&db);
    let other_export = export::export(&db, &paths, &other).unwrap();
    let untouched = read(&other_export.directory, "manifest.json");
    let original = asset(&db, &paths, "a");
    asset(&db, &paths, "b");
    service::set_asset_role(&db, &id, "a", Some(SocialAssetRole::XhsCarousel)).unwrap();
    let first = export::export(&db, &paths, &id).unwrap();
    assert_eq!(
        fs::read_dir(PathBuf::from(&first.directory).join("cover"))
            .unwrap()
            .count(),
        0
    );
    assert_eq!(
        fs::read_dir(PathBuf::from(&first.directory).join("images"))
            .unwrap()
            .count(),
        1
    );
    service::set_asset_role(&db, &id, "a", Some(SocialAssetRole::XhsCover)).unwrap();
    service::set_asset_role(&db, &id, "b", Some(SocialAssetRole::XhsCover)).unwrap();
    let detail = service::get(&db, &id).unwrap();
    assert_eq!(
        detail
            .assets
            .iter()
            .filter(|a| a.role == SocialAssetRole::XhsCover)
            .count(),
        1
    );
    assert!(detail.export_outdated);
    export::export(&db, &paths, &id).unwrap();
    assert_eq!(
        fs::read_dir(PathBuf::from(&first.directory).join("cover"))
            .unwrap()
            .count(),
        1
    );
    service::set_asset_role(&db, &id, "a", None).unwrap();
    service::set_asset_role(&db, &id, "b", None).unwrap();
    let mut draft = library::social_detail(&db, &id).unwrap().record.draft;
    draft.title = "Updated title".into();
    draft.body = "Updated body".into();
    draft.tags = vec!["new".into()];
    library::save_social(&db, &id, draft).unwrap();
    export::export(&db, &paths, &id).unwrap();
    assert_eq!(read(&first.directory, "title.txt"), "Updated title");
    assert_eq!(read(&first.directory, "body.txt"), "Updated body");
    assert_eq!(read(&first.directory, "hashtags.txt"), "#new");
    assert_eq!(
        fs::read_dir(PathBuf::from(&first.directory).join("images"))
            .unwrap()
            .count(),
        0
    );
    assert_eq!(
        fs::read_dir(PathBuf::from(&first.directory).join("cover"))
            .unwrap()
            .count(),
        0
    );
    assert_eq!(fs::read(original).unwrap(), b"fixture image bytes");
    assert_eq!(read(&other_export.directory, "manifest.json"), untouched);
}

#[test]
fn export_failures_restore_previous_package_and_reject_unsafe_paths() {
    let (db, paths, id) = fixture();
    for id in ["../outside", "../../database", "C:\\escape", "not-a-uuid"] {
        assert!(export::export(&db, &paths, id).is_err());
    }
    let initial = export::export(&db, &paths, &id).unwrap();
    let manifest = read(&initial.directory, "manifest.json");
    db.execute_batch("CREATE TRIGGER fail_export BEFORE INSERT ON social_publish_events WHEN NEW.event_type='exported' BEGIN SELECT RAISE(ABORT,'fixture failure'); END;").unwrap();
    assert!(export::export(&db, &paths, &id).is_err());
    assert_eq!(read(&initial.directory, "manifest.json"), manifest);
    db.execute_batch("DROP TRIGGER fail_export").unwrap();
    asset(&db, &paths, "bad");
    let forbidden = paths.root().join("database-secret.png");
    fs::write(&forbidden, b"private").unwrap();
    db.execute(
        "UPDATE assets SET local_path=?1 WHERE id='bad'",
        [forbidden.to_string_lossy().as_ref()],
    )
    .unwrap();
    service::set_asset_role(&db, &id, "bad", Some(SocialAssetRole::XhsCover)).unwrap();
    assert!(export::export(&db, &paths, &id).is_err());
    assert_eq!(read(&initial.directory, "manifest.json"), manifest);
    assert_eq!(fs::read(forbidden).unwrap(), b"private");
}

#[test]
fn publication_requires_confirmation_valid_time_url_and_keeps_append_only_history() {
    let (db, _, id) = fixture();
    assert!(publish(&db, &id, None, true).is_err());
    prepare(&db, &id);
    assert!(publish(&db, &id, None, false).is_err());
    for url in [
        "javascript:alert(1)",
        "not-url",
        "https://user:password@example.org",
    ] {
        assert!(publish(&db, &id, Some(url), true).is_err());
    }
    assert!(service::publication(
        &db,
        PublicationInput {
            id: id.clone(),
            published_at: "yesterday".into(),
            published_url: None,
            confirmed: true
        }
    )
    .is_err());
    let first = publish(&db, &id, None, true).unwrap();
    assert_eq!(
        first.published_at.as_deref(),
        Some("2026-10-02T02:30:00.000Z")
    );
    assert!(first.published_url.is_none());
    let corrected = publish(
        &db,
        &id,
        Some("https://www.xiaohongshu.com/explore/manual"),
        true,
    )
    .unwrap();
    assert_eq!(corrected.status, SocialPublishStatus::Published);
    assert_eq!(library::list(&db).unwrap()[0].status, "published");
    assert_eq!(corrected.events[0].event_type, "publication_corrected");
    assert!(service::set_asset_role(&db, &id, "any", None).is_err());
    assert!(library::link_asset(&db, &id, "any", false).is_err());
    let reverted =
        service::transition(&db, &id, SocialPublishAction::RevertPublication, true).unwrap();
    assert_eq!(reverted.status, SocialPublishStatus::Ready);
    assert!(reverted.published_at.is_none());
    assert!(reverted.published_url.is_none());
    service::transition(&db, &id, SocialPublishAction::Queue, true).unwrap();
    publish(&db, &id, None, true).unwrap();
    assert_eq!(
        service::transition(&db, &id, SocialPublishAction::RevertPublication, true)
            .unwrap()
            .status,
        SocialPublishStatus::Queued
    );
    assert!(db.execute("DELETE FROM social_publish_events", []).is_err());
    assert!(db
        .execute("UPDATE social_publish_events SET event_type='queued'", [])
        .is_err());
}
