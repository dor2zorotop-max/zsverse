use super::*;
use crate::{
    ai::domain::{valid_test_package, StructuredTextResult, TokenUsage},
    research::{
        domain::{ResearchRequest, ResearchTimeWindow},
        provider::MockResearchProvider,
        service::ResearchService,
    },
};
use async_trait::async_trait;
use std::sync::atomic::{AtomicUsize, Ordering};

#[test]
fn mixed_plan_preserves_m4_and_manual_topics_without_research() {
    use crate::acquisition::planning::{self, AddCandidateInput};
    use crate::daily_operations::{
        domain::GeneratePlanInput, repository::DailyPlanRepository, service::generate_plan,
    };
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    crate::database::configured_test_channels(&db);
    let plan = generate_plan(
        &db,
        GeneratePlanInput {
            store_poster_count: 2,
            pdf_count: 1,
            portrait_count: 1,
            theme_preferences: String::new(),
        },
    )
    .unwrap();
    let original = serde_json::to_value(&plan.items).unwrap();
    for topic in ["APP development", "Mini-program development"] {
        let item = planning::add(
            &db,
            AddCandidateInput {
                platform: TargetPlatform::Xiaohongshu,
                topic: topic.into(),
                content_goal: Some("Acquire customers".into()),
                research_session_id: None,
                result_ids: vec![],
            },
        )
        .unwrap();
        assert_eq!(item.daily_plan_id, plan.id);
        assert_eq!(item.source_type, ContentSourceType::ManualTopic);
        assert_eq!(item.service_type, None);
    }
    let extra = planning::today(&db).unwrap();
    let reloaded = DailyPlanRepository::new(&db).today().unwrap().unwrap();
    assert_eq!(serde_json::to_value(&reloaded.items).unwrap(), original);
    assert_eq!(reloaded.items.len() + extra.len(), 6);
    assert!(generate_plan(
        &db,
        GeneratePlanInput {
            store_poster_count: 30,
            pdf_count: 0,
            portrait_count: 0,
            theme_preferences: String::new()
        }
    )
    .is_err());
    assert_eq!(
        DailyPlanRepository::new(&db)
            .today()
            .unwrap()
            .unwrap()
            .items
            .len(),
        4
    );
}

#[test]
fn research_candidate_keeps_trace_through_social_materialization() {
    use crate::acquisition::{
        library,
        planning::{self, AddCandidateInput},
    };
    let (db, plan, draft) = fixture(AcquisitionDraftKind::Xiaohongshu);
    let item = planning::add(
        &db,
        AddCandidateInput {
            platform: TargetPlatform::Xiaohongshu,
            topic: "Specific tutorial idea".into(),
            content_goal: Some("Helpful tutorial".into()),
            research_session_id: plan.input.session_id.clone(),
            result_ids: plan.input.result_ids.clone(),
        },
    )
    .unwrap();
    let mut input = plan.input.clone();
    input.candidate_id = Some(item.id.clone());
    let linked = prepare(&db, input).unwrap();
    let record = persist(&db, &linked, draft).unwrap();
    let saved = save(&db, save_input(&record)).unwrap();
    let detail = library::social_detail(&db, saved.social_post_id.as_deref().unwrap()).unwrap();
    assert_eq!(
        detail.detail.post.topic.as_deref(),
        Some("Specific tutorial idea")
    );
    assert_eq!(detail.sources.len(), item.result_ids.len());
    assert_eq!(detail.detail.variants.len(), 3);
    assert_eq!(
        detail
            .detail
            .variants
            .iter()
            .filter(|v| v.is_selected)
            .count(),
        1
    );
    assert_eq!(
        planning::get(&db, &item.id).unwrap().draft_id,
        Some(record.id)
    );
    assert!(!detail.detail.post.body.contains("https://"));
    let edited = library::save_social(
        &db,
        &detail.detail.post.id,
        AcquisitionContentDraft {
            body: "Edited without citations".into(),
            ..detail.record.draft
        },
    )
    .unwrap();
    assert_eq!(edited.draft.source_result_ids, plan.input.result_ids);
    assert!(planning::add(
        &db,
        AddCandidateInput {
            platform: TargetPlatform::Xiaohongshu,
            topic: "Forged".into(),
            content_goal: None,
            research_session_id: plan.input.session_id,
            result_ids: vec!["other-session-result".into()]
        }
    )
    .is_err());
}

#[test]
fn manual_generation_shares_text_workflow_without_any_research_session() {
    let (db, mut plan, mut draft) = fixture(AcquisitionDraftKind::Xiaohongshu);
    // Remove the test research session, results and channel dependencies altogether.
    db.execute_batch("DELETE FROM research_results; DELETE FROM research_sessions; DELETE FROM provider_channels WHERE role='research'").unwrap();
    plan.input.session_id = None;
    plan.input.result_ids.clear();
    plan.input.topic = Some("APP development".into());
    plan.input.content_goal = Some("target customers: local stores".into());
    let plan = prepare(&db, plan.input).unwrap();
    draft.source_session_id = None;
    draft.source_result_ids.clear();
    let mock = MockText {
        output: serde_json::to_value(&draft).unwrap(),
        calls: AtomicUsize::new(0),
    };
    let generated = tauri::async_runtime::block_on(generate(&mock, &plan)).unwrap();
    let record = persist(&db, &plan, generated).unwrap();
    assert!(SocialPostService::list(&db).unwrap().is_empty());
    let saved = save(&db, save_input(&record)).unwrap();
    let post = SocialPostService::get(&db, saved.social_post_id.as_deref().unwrap()).unwrap();
    assert_eq!(post.post.source_type, ContentSourceType::ManualTopic);
    assert_eq!(post.post.topic.as_deref(), Some("APP development"));
    assert!(
        crate::acquisition::library::social_detail(&db, &post.post.id)
            .unwrap()
            .sources
            .is_empty()
    );
    for table in ["assets", "publish_jobs"] {
        assert_eq!(
            db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
    assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
}

#[test]
fn library_aggregates_separate_tables_and_links_shared_assets() {
    use crate::acquisition::library;
    let (db, plan, draft) = fixture(AcquisitionDraftKind::Xiaohongshu);
    let record = persist(&db, &plan, draft).unwrap();
    let saved = save(&db, save_input(&record)).unwrap();
    let post_id = saved.social_post_id.unwrap();
    ProductRepository::new(&db)
        .save(ProductInput {
            id: None,
            sku: "LEGACY".into(),
            category: "Posters".into(),
            title: "Legacy Product".into(),
            description: "Keep this".into(),
            price: 10.,
            status: "active".into(),
        })
        .unwrap();
    let items = library::list(&db).unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(
        items
            .iter()
            .filter(|i| i.platform == TargetPlatform::Xianyu)
            .count(),
        1
    );
    assert_eq!(
        items
            .iter()
            .filter(|i| i.platform == TargetPlatform::Xiaohongshu)
            .count(),
        1
    );
    db.execute_batch("INSERT INTO assets(id,local_path,original_name,asset_type,mime_type,origin,created_at,updated_at) VALUES ('shared','test-only.png','shared.png','image','image/png','imported','now','now')").unwrap();
    library::link_asset(&db, &post_id, "shared", true).unwrap();
    assert_eq!(
        library::social_detail(&db, &post_id).unwrap().asset_ids,
        vec!["shared"]
    );
    assert!(library::link_asset(&db, &post_id, "missing", true).is_err());
    library::link_asset(&db, &post_id, "shared", false).unwrap();
    assert!(library::social_detail(&db, &post_id)
        .unwrap()
        .asset_ids
        .is_empty());
    assert_eq!(crate::repositories::list_assets(&db).unwrap().len(), 1);
}

struct MockText {
    output: Value,
    calls: AtomicUsize,
}
#[async_trait]
impl TextProvider for MockText {
    async fn test_connection(&self) -> Result<crate::models::ProviderTestResult, AppError> {
        panic!("No network")
    }
    async fn test_text(&self, _: &str) -> Result<crate::models::ProviderTestResult, AppError> {
        panic!("No network")
    }
    async fn generate_structured(
        &self,
        request: &StructuredTextRequest,
    ) -> Result<StructuredTextResult, AppError> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        assert_eq!(request.schema["additionalProperties"], false);
        assert_eq!(
            request.schema["properties"]["imageBrief"]["additionalProperties"],
            false
        );
        assert!(request.input.contains("target customers"));
        Ok(StructuredTextResult {
            output: self.output.clone(),
            usage: TokenUsage::default(),
            request_id: None,
        })
    }
}

fn fixture(kind: AcquisitionDraftKind) -> (Connection, ContentPlan, AcquisitionContentDraft) {
    let mut connection = Connection::open_in_memory().unwrap();
    connection.execute_batch("PRAGMA foreign_keys=ON").unwrap();
    crate::database::run_migrations(&mut connection).unwrap();
    crate::database::configured_test_channels(&connection);
    let request = ResearchRequest {
        topic: "Beauty".into(),
        target_platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last7Days,
        language: "en-US".into(),
        region: "Hangzhou".into(),
        max_queries: 1,
        user_intent: Some("target customers: local stores".into()),
    };
    let session = ResearchService::create_session(&connection, request.clone(), None).unwrap();
    let results = tauri::async_runtime::block_on(ResearchService::execute_with_provider(
        &connection,
        &session.id,
        &request,
        &MockResearchProvider::new(),
    ))
    .unwrap();
    let channel = ChannelRepository::new(&connection)
        .default_for_role(ChannelRole::Text)
        .unwrap();
    let input = GenerateResearchContentInput {
        session_id: Some(session.id),
        topic: None,
        content_goal: None,
        candidate_id: None,
        result_ids: results.iter().map(|r| r.id.clone()).collect(),
        content_kind: kind,
        confirmed_cost: true,
        source_product_id: None,
        expected_channel_id: Some(channel.id),
        expected_model: Some(channel.default_model),
    };
    let draft = AcquisitionContentDraft {
        titles: vec![
            "A sourced idea".into(),
            "Alternative B".into(),
            "Alternative C".into(),
        ],
        hook: "Useful hook".into(),
        cover_title: "Cover".into(),
        kind,
        title: "A sourced idea".into(),
        body: "Human reviewed content".into(),
        tags: vec!["beauty".into()],
        keywords: vec!["design".into()],
        cta: Some("Ask through the platform".into()),
        cover_suggestion: Some("A product still life".into()),
        image_brief: Some(valid_test_package().image_brief),
        source_session_id: input.session_id.clone(),
        source_result_ids: input.result_ids.clone(),
    };
    let plan = prepare(&connection, input).unwrap();
    (connection, plan, draft)
}

#[test]
fn mock_generation_persists_three_kinds_and_never_creates_business_objects_automatically() {
    for kind in [
        AcquisitionDraftKind::Xiaohongshu,
        AcquisitionDraftKind::Xianyu,
        AcquisitionDraftKind::PrivateCircle,
    ] {
        let (connection, plan, expected) = fixture(kind);
        let before = ResearchRepository::new(&connection)
            .list_results(plan.input.session_id.as_deref().unwrap())
            .unwrap();
        let mock = MockText {
            output: serde_json::to_value(&expected).unwrap(),
            calls: AtomicUsize::new(0),
        };
        let draft = tauri::async_runtime::block_on(generate(&mock, &plan)).unwrap();
        let record = persist(&connection, &plan, draft).unwrap();
        assert_eq!(
            list(&connection, plan.input.session_id.as_deref().unwrap()).unwrap()[0].draft,
            expected
        );
        assert!(record.product_id.is_none() && record.social_post_id.is_none());
        assert!(SocialPostService::list(&connection).unwrap().is_empty());
        assert!(ProductRepository::new(&connection)
            .list()
            .unwrap()
            .is_empty());
        assert_eq!(
            before,
            ResearchRepository::new(&connection)
                .list_results(plan.input.session_id.as_deref().unwrap())
                .unwrap()
        );
        assert_eq!(mock.calls.load(Ordering::SeqCst), 1);
    }
}

#[test]
fn confirmation_guard_and_invalid_model_output_are_enforced() {
    let (_, mut plan, draft) = fixture(AcquisitionDraftKind::Xiaohongshu);
    let mut mock = MockText {
        output: serde_json::to_value(&draft).unwrap(),
        calls: AtomicUsize::new(0),
    };
    plan.input.confirmed_cost = false;
    assert!(tauri::async_runtime::block_on(generate(&mock, &plan)).is_err());
    assert_eq!(mock.calls.load(Ordering::SeqCst), 0);
    plan.input.confirmed_cost = true;
    for invalid in [
        json!({}),
        json!({"sourceResultIds":["forged"]}),
        json!({"sourceSessionId":"forged"}),
        json!({"imageBrief":null}),
        json!({"title":""}),
        json!({"sourceUrl":"https://invented.invalid"}),
        json!({"tags":[]}),
    ] {
        mock.output = serde_json::to_value(&draft).unwrap();
        if invalid.as_object().unwrap().is_empty() {
            mock.output = invalid;
        } else {
            for (key, value) in invalid.as_object().unwrap() {
                mock.output[key] = value.clone();
            }
        }
        assert!(tauri::async_runtime::block_on(generate(&mock, &plan)).is_err());
    }
}

#[test]
fn source_selection_session_state_and_changed_channel_are_checked_before_calling_text() {
    let (connection, plan, _) = fixture(AcquisitionDraftKind::Xianyu);
    for ids in [
        vec![],
        vec!["unknown".into()],
        vec![
            plan.input.result_ids[0].clone(),
            plan.input.result_ids[0].clone(),
        ],
    ] {
        let mut input = plan.input.clone();
        input.result_ids = ids;
        assert!(prepare(&connection, input).is_err());
    }
    let mut input = plan.input.clone();
    input.expected_channel_id = Some("research-channel".into());
    assert!(prepare(&connection, input).is_err());
    for status in ["draft", "failed", "running", "cancelled"] {
        connection
            .execute(
                "UPDATE research_sessions SET status=?2 WHERE id=?1",
                params![plan.input.session_id, status],
            )
            .unwrap();
        assert!(prepare(&connection, plan.input.clone()).is_err());
    }
}

fn save_input(record: &ResearchContentRecord) -> SaveResearchContentInput {
    SaveResearchContentInput {
        id: record.id.clone(),
        draft: record.draft.clone(),
        materialize: true,
        sku: Some("RESEARCH-1".into()),
        price: Some(25.0),
    }
}

#[test]
fn reviewed_social_post_is_saved_atomically_with_real_sources_and_is_idempotent() {
    let (connection, plan, draft) = fixture(AcquisitionDraftKind::Xiaohongshu);
    let record = persist(&connection, &plan, draft).unwrap();
    connection.execute_batch("CREATE TRIGGER fail_source BEFORE INSERT ON social_post_sources BEGIN SELECT RAISE(ABORT, 'mock failure'); END").unwrap();
    assert!(save(&connection, save_input(&record)).is_err());
    assert!(SocialPostService::list(&connection).unwrap().is_empty());
    assert!(get(&connection, &record.id)
        .unwrap()
        .social_post_id
        .is_none());
    connection
        .execute_batch("DROP TRIGGER fail_source")
        .unwrap();
    let saved = save(&connection, save_input(&record)).unwrap();
    let id = saved.social_post_id.as_ref().unwrap();
    let post = SocialPostService::get(&connection, id).unwrap();
    assert_eq!(post.post.status, SocialPostStatus::Draft);
    assert_eq!(post.post.source_type, ContentSourceType::TrendResearch);
    assert_eq!(
        ResearchRepository::new(&connection)
            .list_social_post_sources(id)
            .unwrap()
            .len(),
        plan.input.result_ids.len()
    );
    let mut edited = save_input(&saved);
    edited.draft.title = "Edited title".into();
    let updated = save(&connection, edited).unwrap();
    assert_eq!(updated.social_post_id, saved.social_post_id);
    assert_eq!(SocialPostService::list(&connection).unwrap().len(), 1);
    assert_eq!(
        SocialPostService::get(&connection, id).unwrap().post.title,
        "Edited title"
    );
    let mut forged = save_input(&saved);
    forged.draft.source_result_ids = vec!["forged".into()];
    assert!(save(&connection, forged).is_err());
}

#[test]
fn xianyu_creates_a_new_product_draft_and_private_circle_stays_a_content_draft() {
    let (connection, mut plan, draft) = fixture(AcquisitionDraftKind::Xianyu);
    let source = ProductRepository::new(&connection)
        .save(ProductInput {
            id: None,
            sku: "EXISTING".into(),
            category: "design".into(),
            title: "Original".into(),
            description: "original".into(),
            price: 100.0,
            status: "active".into(),
        })
        .unwrap();
    plan.input.source_product_id = Some(source.id.clone());
    let plan = prepare(&connection, plan.input).unwrap();
    assert!(plan.request.input.contains("Original"));
    let record = persist(&connection, &plan, draft).unwrap();
    let saved = save(&connection, save_input(&record)).unwrap();
    assert_ne!(saved.product_id, Some(source.id.clone()));
    let product = ProductRepository::new(&connection)
        .get(saved.product_id.as_ref().unwrap())
        .unwrap();
    assert_eq!(product.status, "draft");
    assert_eq!(product.publish_status, "unpublished");
    assert_eq!(
        ProductRepository::new(&connection)
            .get(&source.id)
            .unwrap()
            .title,
        "Original"
    );
    let again = save(&connection, save_input(&saved)).unwrap();
    assert_eq!(saved.product_id, again.product_id);
    let (connection, plan, draft) = fixture(AcquisitionDraftKind::PrivateCircle);
    let record = persist(&connection, &plan, draft).unwrap();
    let saved = save(&connection, save_input(&record)).unwrap();
    assert!(saved.product_id.is_none() && saved.social_post_id.is_none());
    assert_eq!(
        list(&connection, plan.input.session_id.as_deref().unwrap())
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn all_text_families_use_their_own_default_without_touching_research_or_image_defaults() {
    let (connection, plan, _) = fixture(AcquisitionDraftKind::Xianyu);
    let repo = ChannelRepository::new(&connection);
    let image = repo.default_for_role(ChannelRole::Image).unwrap().id;
    let research = repo
        .create_from_template("openai_official_research")
        .unwrap();
    for template in [
        "openai_official_text",
        "daseinai_text",
        "openai_compatible_text",
    ] {
        let channel = repo.create_from_template(template).unwrap();
        repo.set_default(&channel.id).unwrap();
        let mut input = plan.input.clone();
        input.confirmed_cost = false;
        let next = prepare(&connection, input).unwrap();
        assert_eq!(next.channel.id, channel.id);
        assert_eq!(next.channel.role, ChannelRole::Text);
        assert_ne!(next.channel.id, research.id);
        assert_ne!(next.channel.id, image);
        assert_eq!(repo.default_for_role(ChannelRole::Image).unwrap().id, image);
    }
}
