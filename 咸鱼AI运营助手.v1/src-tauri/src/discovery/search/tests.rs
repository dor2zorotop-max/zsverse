use super::*;
use crate::discovery::active_browser::{select_target, state_error, target_action, TargetAction};
use serde_json::json;
fn request(source: Source) -> DiscoveryRequest {
    DiscoveryRequest {
        source,
        topic: "2026年诺贝尔奖物理得主".into(),
        platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last3Days,
        category: "rising".into(),
    }
}
struct FakeBrowser {
    available: bool,
    fail: bool,
    calls: Vec<Source>,
}
impl BrowserSearch for FakeBrowser {
    fn qianfan_available(&self) -> bool {
        self.available
    }
    fn search(
        &mut self,
        source: Source,
        _: &DiscoveryRequest,
        _: &mut dyn FnMut(&str),
    ) -> Result<Vec<SearchPost>, AppError> {
        self.calls.push(source);
        if self.fail {
            Err(AppError::new(
                "DISCOVERY_AUTH_REQUIRED",
                "discoverySearch.loginExpired",
                None,
            ))
        } else {
            Ok(vec![])
        }
    }
}
#[test]
fn chinese_date_labels_use_shanghai_time_and_never_invent_missing_years() {
    let now = "2026-10-12T10:00:00Z".parse::<DateTime<Utc>>().unwrap();
    assert_eq!(
        parse_published_time("2026-10-08 杭州", now).as_deref(),
        Some("2026-10-08T00:00:00+08:00")
    );
    assert_eq!(
        parse_published_time("昨天", now).as_deref(),
        Some("2026-10-11T00:00:00+08:00")
    );
    assert_eq!(
        parse_published_time("3天前", now).as_deref(),
        Some("2026-10-09T10:00:00+00:00")
    );
    for label in ["10月8日", "10-08", "9月发布", "09-17"] {
        assert!(parse_published_time(label, now).is_none(), "{label}");
    }
    for label in ["9月发布", "09-17", "9月17日", "06-17"] {
        assert!(
            definitely_old_label(label, now, now - Duration::days(7)),
            "{label}"
        );
    }
    for label in ["10月8日", "10-08", "10月发布", "不明", "02-31"] {
        assert!(
            !definitely_old_label(label, now, now - Duration::days(7)),
            "{label}"
        );
    }
    let january = "2027-01-03T01:00:00Z".parse::<DateTime<Utc>>().unwrap();
    assert_eq!(
        parse_published_time("2026-12-31", january).as_deref(),
        Some("2026-12-31T00:00:00+08:00")
    );
    assert!(!definitely_old_label(
        "12月31日",
        january,
        january - Duration::days(7)
    ));
    assert!(definitely_old_label(
        "12月20日",
        january,
        january - Duration::days(7)
    ));
    let utc_previous_day = "2026-09-30T18:00:00Z".parse::<DateTime<Utc>>().unwrap();
    assert_eq!(
        parse_published_time("昨天", utc_previous_day).as_deref(),
        Some("2026-09-30T00:00:00+08:00")
    );
    assert!(parse_published_time("2026-02-29", now).is_none());
    assert!(parse_published_time("2024-02-29", now).is_some());
}

#[test]
fn seven_day_results_separate_known_old_and_unknown_without_using_retrieval_as_publication() {
    let now = "2026-10-12T10:00:00Z".parse::<DateTime<Utc>>().unwrap();
    let labels = [
        "2026-10-08",
        "9月发布",
        "09-17",
        "10月8日",
        "3天前",
        "无时间",
    ];
    let rows = labels
        .iter()
        .enumerate()
        .map(|(i, label)| SearchPost {
            title: format!("post{i}"),
            summary: String::new(),
            raw_body: None,
            time_status: None,
            visible_tags: vec![],
            source_sorts: vec![],
            url: Some(format!("https://www.xiaohongshu.com/explore/{i}")),
            source: "www.xiaohongshu.com".into(),
            platform: TargetPlatform::Xiaohongshu,
            published_at: None,
            published_label: Some((*label).into()),
            retrieved_at: now.to_rfc3339(),
            metrics: PublicMetrics::default(),
        })
        .collect::<Vec<_>>();
    let (strict, unknown) = filter_posts(rows.clone(), ResearchTimeWindow::Last7Days, now);
    assert_eq!(
        strict.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        vec!["post0", "post4"]
    );
    assert_eq!(unknown, 2);
    let (all, _) = filter_posts_with_time_policy(rows, ResearchTimeWindow::Last7Days, now, true);
    assert_eq!(
        all.iter()
            .map(|p| p.time_status.as_deref().unwrap())
            .collect::<Vec<_>>(),
        vec!["within", "outside", "outside", "unknown", "within", "unknown"]
    );
    assert!(all[1].published_at.is_none());
    assert_eq!(all[1].published_label.as_deref(), Some("9月发布"));
}

#[test]
fn browser_absent_launches_existing_target_reuses_and_missing_target_opens() {
    assert_eq!(target_action(false, false), TargetAction::Launch);
    assert_eq!(target_action(true, true), TargetAction::Reuse);
    assert_eq!(target_action(true, false), TargetAction::OpenTarget);
    let pages = vec![
        json!({"type":"page","url":"https://www.xiaohongshu.com/explore","webSocketDebuggerUrl":"ws://127.0.0.1:43121/devtools/page/1"}),
    ];
    assert!(select_target(&pages, "www.xiaohongshu.com", 43121).is_some());
    assert!(select_target(&pages, "www.xiaohongshu.com", 43122).is_none());
}
#[test]
fn logged_out_and_challenges_are_distinct_no_bypass() {
    assert_eq!(
        state_error("auth_required").unwrap().code,
        "DISCOVERY_AUTH_REQUIRED"
    );
    assert_eq!(
        state_error("verification_required").unwrap().code,
        "DISCOVERY_VERIFICATION_REQUIRED"
    );
    assert!(state_error("results").is_none());
}
#[test]
fn chinese_freeform_topics_need_no_region_or_marketing_schema() {
    for topic in [
        "2026年诺贝尔奖物理得主",
        "Vibcoding",
        "APP定制",
        "北京三日游",
        "护肤",
        "最近AI行业热点",
        "iPhone 17使用体验",
        "PDF修改",
    ] {
        let mut req = request(Source::Auto);
        req.topic = topic.into();
        req.validate().unwrap();
        let research = crate::research::domain::ResearchRequest {
            topic: topic.into(),
            target_platform: req.platform,
            time_window: req.time_window,
            language: "zh-CN".into(),
            region: String::new(),
            max_queries: 1,
            user_intent: None,
        };
        research.validate().unwrap();
        let queries = crate::research::planner::ResearchQueryPlanner::plan(&research).unwrap();
        assert!(queries[0].contains(topic));
        assert!(!queries[0].contains("APP 需求趋势"));
        let mut db = rusqlite::Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let session =
            crate::research::service::ResearchService::create_session(&db, research, None).unwrap();
        assert_eq!(session.topic, topic);
        assert_eq!(session.region, "");
    }
    let mut req = request(Source::Auto);
    req.topic = "😀".repeat(500);
    req.validate().unwrap();
    req.topic.push('中');
    assert!(req.validate().is_err());
}
#[test]
fn suitable_qianfan_has_priority_but_unrelated_news_goes_to_xiaohongshu() {
    let mut req = request(Source::Auto);
    assert_eq!(source_order(&req, true), vec![Source::Xiaohongshu]);
    req.topic = "商品热搜词 美妆".into();
    assert_eq!(
        source_order(&req, true),
        vec![Source::Qianfan, Source::Xiaohongshu]
    );
    assert_eq!(source_order(&req, false), vec![Source::Xiaohongshu]);
}
#[test]
fn actual_dispatch_calls_qianfan_and_degrades_unsupported_ranking() {
    let mut browser = FakeBrowser {
        available: true,
        fail: false,
        calls: vec![],
    };
    let mut events = vec![];
    let result = execute(&request(Source::Qianfan), false, &mut browser, &mut |s| {
        events.push(s.to_owned())
    })
    .unwrap();
    assert_eq!(browser.calls, vec![Source::Qianfan]);
    assert!(result
        .notices
        .contains(&"discoverySearch.noGrowthMetrics".into()));
    assert!(result.posts.is_empty());
    assert_eq!(events.last().unwrap(), "completed");
}
#[test]
fn auto_browser_failure_offers_research_without_executing_or_completing() {
    let mut browser = FakeBrowser {
        available: false,
        fail: true,
        calls: vec![],
    };
    let mut events = vec![];
    let result = execute(&request(Source::Auto), true, &mut browser, &mut |s| {
        events.push(s.to_owned())
    })
    .unwrap();
    assert!(result.research_fallback);
    assert_eq!(browser.calls, vec![Source::Xiaohongshu]);
    assert_eq!(events.last().unwrap(), "awaiting_fallback");
    assert!(!events.contains(&"completed".into()));
    assert_eq!(
        execute(&request(Source::Auto), false, &mut browser, &mut |_| {})
            .unwrap_err()
            .code,
        "DISCOVERY_AUTH_REQUIRED"
    );
}

#[test]
fn available_xiaohongshu_search_does_not_depend_on_research_health() {
    for research_available in [false, true] {
        let mut browser = FakeBrowser {
            available: true,
            fail: false,
            calls: vec![],
        };
        let req = request(Source::Auto);
        assert!(!qianfan_suitable(&req));
        let output = execute(&req, research_available, &mut browser, &mut |_| {}).unwrap();
        assert_eq!(browser.calls, vec![Source::Xiaohongshu]);
        assert_eq!(output.selected_source, Source::Xiaohongshu);
        assert!(!output.research_fallback);
        assert!(output.source_error.is_none());
    }
}
#[test]
fn local_window_is_72_hours_and_unknown_or_future_times_never_pass() {
    let now = "2026-10-06T12:00:00Z".parse::<DateTime<Utc>>().unwrap();
    let mut rows = vec![];
    for (i, time) in [
        Some("2026-10-03T12:00:00Z"),
        Some("2026-10-03T11:59:59Z"),
        None,
        Some("2026-10-07T12:00:00Z"),
    ]
    .iter()
    .enumerate()
    {
        rows.push(SearchPost {
            title: format!("post {i}"),
            summary: "actual".into(),
            url: Some(format!("https://www.xiaohongshu.com/explore/{i}")),
            source: "www.xiaohongshu.com".into(),
            platform: TargetPlatform::Xiaohongshu,
            published_at: time.map(str::to_owned),
            retrieved_at: now.to_rfc3339(),
            metrics: PublicMetrics::default(),
            published_label: None,
            raw_body: None,
            time_status: None,
            visible_tags: vec![],
            source_sorts: vec![],
        });
    }
    let (rows, unknown) = filter_posts(rows, ResearchTimeWindow::Last3Days, now);
    assert_eq!(rows.len(), 1);
    assert_eq!(unknown, 1);
    assert_eq!(rows[0].metrics.likes, None);
    assert!(
        parse_published_time("3天前", now)
            .unwrap()
            .parse::<DateTime<Utc>>()
            .unwrap()
            == now - Duration::hours(72)
    );
    assert!(parse_published_time("10-05", now).is_none());
}

#[test]
#[ignore = "explicitly authorized two real read-only searches; never calls a Provider"]
fn live_fresh_two_searches() {
    assert_eq!(
        std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
        Ok("two-readonly-searches")
    );
    let root = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance");
    let db = rusqlite::Connection::open_with_flags(
        root.join("database/xianyu-ai.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let channel =
        crate::research::provider::ResearchProviderRegistry::resolve_default_channel(&db).unwrap();
    let research = channel.capabilities.supports_web_search;
    let mut reports = vec![];
    for source in [Source::Xiaohongshu, Source::Auto] {
        let mut events = vec![];
        let result = execute(
            &request(source),
            research,
            &mut crate::discovery::active_browser::EdgeSearch::default(),
            &mut |s| events.push(s.to_owned()),
        );
        reports.push(json!({"source":source,"events":events,"result":result.as_ref().ok(),"error":result.as_ref().err()}));
    }
    let path = root.join("discovery-live-result.json");
    std::fs::write(&path, serde_json::to_vec_pretty(&reports).unwrap()).unwrap();
    println!("{}", serde_json::to_string(&reports).unwrap());
    assert!(reports.iter().all(|r| r["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e == "searching")));
    assert!(reports
        .iter()
        .all(|r| r["error"]["code"] != "INPUT_INVALID"));
}

#[test]
#[ignore = "one user-authorized Xiaohongshu search after manual login; no Research request"]
fn live_fresh_single_authenticated_search() {
    assert_eq!(
        std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
        Ok("one-authenticated-xiaohongshu-search")
    );
    let root = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance");
    assert_eq!(crate::rehearsal::root().unwrap().as_deref(), Some(root));
    // Do not silently switch to a daily profile or launch a browser when the
    // operator's authenticated, dedicated session cannot be identified.
    let profile = std::path::Path::new(r"D:\咸鱼AI运营助手数据\browser-profiles\xiaohongshu-web");
    assert!(
        !crate::browser::process::find_dedicated_edge_processes(profile).is_empty(),
        "The authenticated dedicated Edge session must be identifiable before this single attempt"
    );
    let mut events = vec![];
    let result = execute(
        &request(Source::Xiaohongshu),
        false,
        &mut crate::discovery::active_browser::EdgeSearch::default(),
        &mut |stage| events.push(stage.to_owned()),
    );
    let report = json!({
        "topic": request(Source::Xiaohongshu).topic,
        "profile": profile,
        "events": events,
        "result": result.as_ref().ok(),
        "error": result.as_ref().err(),
        "researchRequests": 0,
    });
    std::fs::write(
        root.join("discovery-single-authenticated-result.json"),
        serde_json::to_vec_pretty(&report).unwrap(),
    )
    .unwrap();
    let output = result.expect("Single browser search failed; inspect saved result, do not retry");
    assert!(!output.research_fallback);
    println!("Real results returned: {}", output.posts.len());
    assert!(
        !output.posts.is_empty(),
        "No confirmed results returned; this is not a verified-result PASS"
    );
}

#[test]
#[ignore = "one user-authorized paid web fallback request; no retry"]
fn live_fresh_single_research_fallback() {
    use crate::research::provider::ResearchProvider;
    assert_eq!(
        std::env::var("XIANYU_DISCOVERY_LIVE_CONFIRM").as_deref(),
        Ok("one-research-fallback")
    );
    let root = std::path::Path::new(r"D:\咸鱼AI运营助手数据\temp\0.9-full-flow-acceptance");
    assert_eq!(crate::rehearsal::root().unwrap().as_deref(), Some(root));
    let db = rusqlite::Connection::open_with_flags(
        root.join("database/xianyu-ai.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    let channel =
        crate::research::provider::ResearchProviderRegistry::resolve_default_channel(&db).unwrap();
    let secret = crate::credentials::SecureCredentialService
        .channel_secret(&channel.id)
        .unwrap();
    let engine =
        crate::research::engine::ResponsesWebSearchEngine::new(&channel, secret, true).unwrap();
    let request = crate::research::domain::ResearchRequest {
        topic: "2026年诺贝尔奖物理得主".into(),
        target_platform: TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last3Days,
        language: "zh-CN".into(),
        region: String::new(),
        max_queries: 1,
        user_intent: None,
    };
    let result = tauri::async_runtime::block_on(engine.search(&request));
    let report = match &result {
        Ok(response) => {
            json!({"status":"success","channelId":channel.id,"requestId":response.request_id,"requestCount":response.request_count,"results":response.results})
        }
        Err(error) => json!({"status":"failed","channelId":channel.id,"error":error}),
    };
    std::fs::write(
        root.join("discovery-research-fallback-result.json"),
        serde_json::to_vec_pretty(&report).unwrap(),
    )
    .unwrap();
    println!(
        "{}",
        json!({"status":report["status"],"requestCount":report["requestCount"],"requestId":report["requestId"],"error":report["error"]})
    );
    assert!(
        result.is_ok(),
        "Single research attempt failed; saved sanitized result; do not retry"
    );
}

#[test]
fn calendar_months_clamp_month_end_and_filter_exact_boundaries_without_inventing_unknown_dates() {
    use ResearchTimeWindow::*;
    let now: DateTime<Utc> = "2026-08-31T16:30:00Z".parse().unwrap(); // September 1 in China.
    for (window, expected) in [
        (Last2Months, "2026-06-30T16:30:00Z"),
        (Last3Months, "2026-05-31T16:30:00Z"),
        (Last4Months, "2026-04-30T16:30:00Z"),
        (Last6Months, "2026-02-28T16:30:00Z"),
    ] {
        let cutoff: DateTime<Utc> = expected.parse().unwrap();
        assert_eq!(window.start(now), cutoff);
        let make = |id: &str, date: Option<String>| {
            serde_json::from_value::<SearchPost>(serde_json::json!({"title":id,"summary":"","url":format!("https://www.xiaohongshu.com/explore/{id}"),"source":"xhs","platform":"xiaohongshu","publishedAt":date,"retrievedAt":now.to_rfc3339(),"metrics":{}})).unwrap()
        };
        let input = vec![
            make("boundary", Some(cutoff.to_rfc3339())),
            make("old", Some((cutoff - Duration::seconds(1)).to_rfc3339())),
            make("unknown", None),
        ];
        let (rows, unknown) = filter_posts_with_time_policy(input, window, now, true);
        assert_eq!(unknown, 1);
        assert_eq!(
            rows.iter()
                .map(|p| p.time_status.as_deref().unwrap())
                .collect::<Vec<_>>(),
            vec!["within", "outside", "unknown"]
        );
        assert_eq!(
            serde_json::from_str::<ResearchTimeWindow>(&serde_json::to_string(&window).unwrap())
                .unwrap(),
            window
        );
    }
    let march: DateTime<Utc> = "2024-03-31T00:00:00Z".parse().unwrap();
    assert_eq!(
        Last4Months.start(march).to_rfc3339(),
        "2023-11-30T00:00:00+00:00"
    );
}
#[test]
fn multi_sort_results_prioritize_confirmed_recent_observed_engagement() {
    let now: DateTime<Utc> = "2026-10-23T00:00:00Z".parse().unwrap();
    let make = |id: &str, date: Option<&str>, likes: u64| {
        serde_json::from_value::<SearchPost>(serde_json::json!({"title":id,"summary":"","url":format!("https://www.xiaohongshu.com/explore/{id}"),"source":"xhs","platform":"xiaohongshu","publishedAt":date,"retrievedAt":now.to_rfc3339(),"metrics":{"likes":likes},"sourceSorts":["最多点赞"]})).unwrap()
    };
    let (rows, _) = filter_posts_with_time_policy(
        vec![
            make("old", Some("2025-01-01T00:00:00Z"), 10000),
            make("recent", Some("2026-10-22T00:00:00Z"), 5),
            make("popular", Some("2026-10-22T00:00:00Z"), 100),
            make("unknown", None, 1000),
        ],
        ResearchTimeWindow::Last30Days,
        now,
        true,
    );
    assert_eq!(
        rows.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        vec!["popular", "recent", "unknown", "old"]
    );
}
