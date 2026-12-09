use super::*;
use crate::{
    acquisition::domain::TargetPlatform,
    discovery::search::{PublicMetrics, Source},
    research::domain::ResearchTimeWindow,
};

fn output() -> SearchOutput {
    SearchOutput {
        diagnostics: serde_json::Value::Null,
        posts: (0..2)
            .map(|i| SearchPost {
                title: format!("测试帖子{i}"),
                summary: "测试内容".into(),
                url: Some(format!("https://www.xiaohongshu.com/explore/test{i}")),
                source: "www.xiaohongshu.com".into(),
                platform: TargetPlatform::Xiaohongshu,
                published_at: None,
                published_label: None,
                raw_body: None,
                time_status: None,
                visible_tags: vec![],
                source_sorts: vec![],
                retrieved_at: Utc::now().to_rfc3339(),
                metrics: PublicMetrics::default(),
            })
            .collect(),
        notices: vec![],
        selected_source: Source::Xiaohongshu,
        research_fallback: false,
        source_error: None,
        excluded_unknown_time: 0,
    }
}

#[test]
fn selections_survive_restart_deduplicate_and_reject_unreturned_indices_atomically() {
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance\tests")
        .join(Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("test.db");
    let db = crate::database::open_database(&path).unwrap();
    let mut result = output();
    result.posts[0].raw_body = Some("真实读取正文".into());
    result.posts[0].published_at = Some("2026-10-08T00:00:00+08:00".into());
    result.posts[0].published_label = Some("2026-10-08".into());
    let run = save_run(&db, "APP定制", "xiaohongshu", "last_7_days", &result).unwrap();
    assert!(save_selection(&db, &run, &[0, 999]).is_err());
    assert!(list_selections(&db).unwrap().is_empty());
    assert_eq!(save_selection(&db, &run, &[0, 1]).unwrap().len(), 2);
    assert_eq!(save_selection(&db, &run, &[0, 1]).unwrap().len(), 2);
    drop(db);
    let db = crate::database::open_database(&path).unwrap();
    let saved = list_selections(&db).unwrap();
    assert_eq!(saved.len(), 2);
    let first = saved.iter().find(|s| s.post.title == "测试帖子0").unwrap();
    assert_eq!(first.post.summary, "测试内容");
    assert_eq!(first.post.raw_body.as_deref(), Some("真实读取正文"));
    assert_eq!(first.post.published_at, result.posts[0].published_at);
    assert_eq!(first.post.retrieved_at, result.posts[0].retrieved_at);
    assert_eq!(first.post.url, result.posts[0].url);
    assert_eq!(first.post.source, result.posts[0].source);
    assert!(!first.created_at.is_empty());
    assert!(saved.iter().all(|s| s.post.metrics.likes.is_none()));
    delete_selection(&db, &saved[0].id).unwrap();
    assert_eq!(list_selections(&db).unwrap().len(), 1);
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
    drop(db);
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn all_time_groups_are_preserved_separately_while_invalid_urls_are_rejected() {
    let now = Utc::now();
    let mut rows = output().posts;
    let mut old = rows[0].clone();
    old.url = Some("https://www.xiaohongshu.com/explore/old".into());
    old.published_at = Some((now - chrono::Duration::days(8)).to_rfc3339());
    rows.push(old);
    let mut future = rows[0].clone();
    future.published_at = Some((now + chrono::Duration::days(1)).to_rfc3339());
    rows.push(future);
    let mut invalid = rows[0].clone();
    invalid.url = Some("https://evil.example/explore/test".into());
    rows.push(invalid);
    let (posts, _) = crate::discovery::search::filter_posts_with_time_policy(
        rows,
        ResearchTimeWindow::Last7Days,
        now,
        true,
    );
    assert_eq!(posts.len(), 3);
    assert_eq!(
        posts
            .iter()
            .filter(|p| p.time_status.as_deref() == Some("unknown"))
            .count(),
        2
    );
    assert_eq!(
        posts
            .iter()
            .filter(|p| p.time_status.as_deref() == Some("outside"))
            .count(),
        1
    );
}

#[test]
fn duplicate_post_across_runs_and_tracking_urls_preserves_original_full_data() {
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    let original = output();
    let first = save_run(&db, "APP定制", "xiaohongshu", "last_7_days", &original).unwrap();
    let saved = save_selection(&db, &first, &[0]).unwrap();
    let mut duplicate = output();
    duplicate.posts[0].url =
        Some("https://www.xiaohongshu.com/search_result/test0?xsec_token=changed".into());
    duplicate.posts[0].summary = "different".into();
    let second = save_run(&db, "APP定制", "xiaohongshu", "last_7_days", &duplicate).unwrap();
    let after = save_selection(&db, &second, &[0]).unwrap();
    assert_eq!(after.len(), 1);
    assert_eq!(after[0].id, saved[0].id);
    assert_eq!(after[0].post.url, original.posts[0].url);
    assert_eq!(after[0].post.summary, original.posts[0].summary);
}

#[test]
fn historical_json_with_two_title_only_selections_remains_readable() {
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    let run = save_run(&db, "APP定制", "xiaohongshu", "last_7_days", &output()).unwrap();
    save_selection(&db, &run, &[0, 1]).unwrap();
    let mut json = serde_json::to_value(output()).unwrap();
    for post in json["posts"].as_array_mut().unwrap() {
        post.as_object_mut().unwrap().remove("rawBody");
        post.as_object_mut().unwrap().remove("timeStatus");
    }
    db.execute(
        "UPDATE mvp_discovery_runs SET output_json=?1 WHERE id=?2",
        params![json.to_string(), run],
    )
    .unwrap();
    let saved = list_selections(&db).unwrap();
    assert_eq!(saved.len(), 2);
    assert!(saved.iter().all(|s| s.post.raw_body.is_none()));
}

#[test]
fn browser_urls_require_trusted_https_without_credentials_or_custom_ports() {
    for url in [
        "http://www.xiaohongshu.com/explore/abc",
        "https://www.xiaohongshu.com.evil.test/abc",
        "https://user:secret@www.xiaohongshu.com/explore/abc",
        "https://www.xiaohongshu.com:8443/explore/abc",
        "javascript:alert(1)",
        "file:///D:/secret",
    ] {
        assert!(validated_post_url(url).is_err(), "{url}");
    }
    let url = "https://www.xiaohongshu.com/search_result/abc?xsec_token=original";
    assert_eq!(validated_post_url(url).unwrap().as_str(), url);
}

#[test]
#[ignore = "one explicitly authorized read-only desktop search; never invokes a paid API"]
fn live_v11_app_customization_search() {
    assert_eq!(
        std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
        Ok("v11-one-readonly-search")
    );
    let root = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance");
    let request = crate::discovery::search::DiscoveryRequest {
        topic: "APP定制".into(),
        source: Source::Auto,
        platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last7Days,
        category: "all".into(),
    };
    let mut stages = vec![];
    let result = crate::discovery::search::execute_with_time_policy(
        &request,
        false,
        &mut crate::discovery::active_browser::EdgeSearch::default(),
        &mut |stage| stages.push(stage.to_owned()),
        true,
    );
    std::fs::create_dir_all(root).unwrap();
    std::fs::write(root.join("v11-real-search.json"), serde_json::to_vec_pretty(&serde_json::json!({"topic":request.topic,"stages":stages,"result":result.as_ref().ok(),"error":result.as_ref().err(),"paidRequests":0})).unwrap()).unwrap();
    let output = result.expect("Browser search blocked; no retry or fabricated results");
    println!(
        "Real read-only query completed; posts={}",
        output.posts.len()
    );
    let verification_root = root.join("integration-real-search");
    std::fs::create_dir_all(&verification_root).unwrap();
    let db = crate::database::open_database(&verification_root.join("test.db")).unwrap();
    let run = save_run(
        &db,
        &request.topic,
        request.platform.as_str(),
        request.time_window.as_str(),
        &output,
    )
    .unwrap();
    if !output.posts.is_empty() {
        save_selection(&db, &run, &[0]).unwrap();
    }
    drop(db);
    let db = crate::database::open_database(&verification_root.join("test.db")).unwrap();
    assert_eq!(
        list_selections(&db).unwrap().len(),
        usize::from(!output.posts.is_empty())
    );
}

#[test]
fn v13_visible_enrichment_preserves_identity_and_title_only_never_invents_body() {
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    let run = save_run(&db, "APP定制", "xiaohongshu", "last_7_days", &output()).unwrap();
    let saved = save_selection(&db, &run, &[0]).unwrap().remove(0);
    let title = serde_json::json!({"state":"visible","url":saved.post.url,"title":saved.post.title,"body":saved.post.title});
    assert!(enrich(&db, &saved.id, &title)
        .unwrap()
        .post
        .raw_body
        .is_none());
    let mismatch = serde_json::json!({"state":"visible","url":"https://www.xiaohongshu.com/explore/other","body":"不可保存"});
    assert!(enrich(&db, &saved.id, &mismatch).is_err());
    let visible = serde_json::json!({"state":"visible","url":saved.post.url,"title":"原始标题","body":"页面实际正文 #开发","tags":["#开发"],"publishedLabel":"2026-10-08"});
    let updated = enrich(&db, &saved.id, &visible).unwrap();
    assert_eq!(updated.post.raw_body.as_deref(), Some("页面实际正文 #开发"));
    assert_eq!(updated.post.title, "原始标题");
    assert_eq!(updated.post.visible_tags, vec!["#开发"]);
    assert_eq!(
        enrich(&db, &saved.id, &serde_json::json!({"state":"unreadable"}))
            .unwrap()
            .post
            .raw_body,
        updated.post.raw_body
    );
    assert_eq!(updated.created_at, saved.created_at);
    assert_eq!(updated.post.retrieved_at, saved.post.retrieved_at);
    let reference =
        serde_json::json!([{"runId":run,"postIndex":0,"selectionId":saved.id,"post":saved.post}])
            .to_string();
    let resolved = crate::mvp::references::resolve(&db, &reference).unwrap();
    assert!(resolved.contains("页面实际正文 #开发"));
    assert_eq!(list_selections(&db).unwrap().len(), 1);
}

#[test]
fn v161_scrolled_results_over_forty_save_with_the_same_indices_and_without_duplicates() {
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    let mut result = output();
    let first = result.posts[0].clone();
    result.posts = (0..65)
        .map(|i| {
            let mut row = first.clone();
            row.url = Some(format!("https://www.xiaohongshu.com/explore/scroll{i}"));
            row.title = format!("帖子{i}");
            row
        })
        .collect();
    let id = save_run(&db, "高跟", "xiaohongshu", "last_30_days", &result).unwrap();
    let indices = (0..65).collect::<Vec<_>>();
    let saved = save_selection(&db, &id, &indices).unwrap();
    assert_eq!(saved.len(), 65);
    assert!(saved
        .iter()
        .any(|v| v.post_index == 64 && v.post.title == "帖子64"));
    assert_eq!(save_selection(&db, &id, &indices).unwrap().len(), 65);
}
