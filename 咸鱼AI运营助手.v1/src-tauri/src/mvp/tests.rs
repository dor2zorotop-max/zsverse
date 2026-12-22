use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
fn config(base: String, protocol: &str) -> ConfigInput {
    ConfigInput {
        name: "本地验收通道".into(),
        base_url: base,
        model: "chosen-test-model".into(),
        family: "compatible".into(),
        protocol: protocol.into(),
        api_key: "mock-secret-only".into(),
    }
}
fn input(platform: &str) -> GenerateInput {
    GenerateInput {
        topic: "2026年诺贝尔奖物理得主 / APP定制 任意中文".into(),
        platform: platform.into(),
        count: 2,
        style: "专业".into(),
        reference_context: None,
        confirmed: false,
    }
}
fn output() -> serde_json::Value {
    json!({"posts":[{"title":"需求沟通","body":"先梳理应用的使用者和任务，再明确功能边界。","tags":"开发,需求","sellingPoints":"按需求确认功能范围","imageSuggestion":"功能列表示意图"},{"title":"交付注意事项","body":"验收时核对功能清单、部署方式和维护责任。","tags":"交付,验收","sellingPoints":"分阶段验收","imageSuggestion":"验收清单"}]})
}
fn server(
    status: u16,
    body: String,
    delay: Duration,
) -> (
    String,
    std::sync::mpsc::Receiver<String>,
    Arc<AtomicUsize>,
    std::thread::JoinHandle<()>,
) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let (tx, rx) = std::sync::mpsc::channel();
    let count = Arc::new(AtomicUsize::new(0));
    let seen = count.clone();
    let handle = std::thread::spawn(move || {
        let mut until = Instant::now() + Duration::from_secs(30);
        while Instant::now() < until {
            if let Ok((mut stream, _)) = listener.accept() {
                stream.set_nonblocking(false).unwrap();
                until = Instant::now() + Duration::from_secs(1);
                seen.fetch_add(1, Ordering::SeqCst);
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut data = Vec::new();
                let mut buffer = [0u8; 4096];
                loop {
                    let n = stream.read(&mut buffer).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    data.extend_from_slice(&buffer[..n]);
                    if let Some(split) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&data[..split]);
                        let length = headers
                            .lines()
                            .find_map(|line| {
                                line.to_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|s| s.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        if data.len() >= split + 4 + length {
                            break;
                        }
                    }
                }
                let _ = tx.send(String::from_utf8(data).unwrap());
                std::thread::sleep(delay);
                let _=write!(stream,"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
            } else {
                std::thread::sleep(Duration::from_millis(5));
            }
        }
    });
    (base, rx, count, handle)
}
#[test]
fn a_b_n_zero_config_default_and_secure_restart() {
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\mvp-1-acceptance\tests")
        .join(Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("channels.db");
    let db = crate::database::open_database(&path).unwrap();
    let secure = SecureCredentialService;
    assert!(status(&db, &secure).unwrap().is_none());
    let saved = save_config(
        &db,
        &secure,
        config("https://example.org".into(), "chat_completions"),
    )
    .unwrap();
    assert!(saved.configured);
    assert!(saved.last_test.is_none());
    let id = ChannelRepository::new(&db)
        .resolve_default_ai_channel()
        .unwrap()
        .id;
    drop(db);
    let db = crate::database::open_database(&path).unwrap();
    assert_eq!(
        status(&db, &secure).unwrap().unwrap().model,
        "chosen-test-model"
    );
    assert_eq!(secure.channel_secret(&id).unwrap(), "mock-secret-only");
    let plaintext: String = db
        .query_row(
            "SELECT config_json FROM provider_channels WHERE id=?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!plaintext.contains("mock-secret-only"));
    secure.delete_channel_secret(&id).unwrap();
    drop(db);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn c_f_g_m_real_http_contract_both_protocols_and_platforms() {
    for (protocol, platform) in [("responses", "xiaohongshu"), ("chat_completions", "xianyu")] {
        let body = if protocol == "responses" {
            json!({"output_text":output().to_string()})
        } else {
            json!({"choices":[{"message":{"content":output().to_string()}}]})
        };
        let (base, rx, count, handle) = server(200, body.to_string(), Duration::ZERO);
        let mut db = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let channel = ChannelRepository::new(&db)
            .save(config_input(&config(base, protocol), None).unwrap())
            .unwrap();
        let posts = tauri::async_runtime::block_on(generate(
            channel,
            "mock-secret-only".into(),
            input(platform),
        ))
        .unwrap();
        assert_eq!(posts.len(), 2);
        assert_ne!(posts[0].body, posts[1].body);
        assert!(posts.iter().all(|p| p.platform == platform
            && !p.title.is_empty()
            && !p.selling_points.is_empty()));
        let raw = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(raw
            .to_lowercase()
            .contains("authorization: bearer mock-secret-only"));
        assert!(raw.starts_with(if protocol == "responses" {
            "POST /v1/responses "
        } else {
            "POST /v1/chat/completions "
        }));
        let payload: serde_json::Value =
            serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(payload["model"], "chosen-test-model");
        assert!(payload.to_string().contains("任意中文"));
        assert!(!payload.to_string().contains("web_search"));
        handle.join().unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
#[test]
fn d_errors_do_not_retry_or_create_drafts() {
    for status in [401, 429, 500] {
        let (base, _, count, handle) = server(
            status,
            json!({"error":{"message":"test failure"}}).to_string(),
            Duration::ZERO,
        );
        let mut db = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let channel = ChannelRepository::new(&db)
            .save(config_input(&config(base, "responses"), None).unwrap())
            .unwrap();
        assert!(tauri::async_runtime::block_on(generate(
            channel,
            "mock-secret-only".into(),
            input("xiaohongshu")
        ))
        .is_err());
        assert!(list(&db).unwrap().is_empty());
        handle.join().unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
}
#[test]
fn h_i_j_k_l_sqlite_persistence_edit_delete_restart() {
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\mvp-1-acceptance\tests")
        .join(Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root).unwrap();
    let path = root.join("drafts.db");
    let db = crate::database::open_database(&path).unwrap();
    for post in parse_posts(&output(), &input("xianyu")).unwrap() {
        save(
            &db,
            DraftInput {
                id: Some(post.id),
                topic: post.topic,
                platform: post.platform,
                title: post.title,
                body: post.body,
                tags: post.tags,
                selling_points: post.selling_points,
                image_suggestion: post.image_suggestion,
                reference_context: Some(post.reference_context),
                title_options: Some(post.title_options),
            },
        )
        .unwrap();
    }
    drop(db);
    let db = crate::database::open_database(&path).unwrap();
    let drafts = list(&db).unwrap();
    assert_eq!(drafts.len(), 2);
    let edited = save(
        &db,
        DraftInput {
            id: Some(drafts[0].id.clone()),
            topic: drafts[0].topic.clone(),
            platform: "xianyu".into(),
            title: "修改标题".into(),
            body: "修改正文".into(),
            tags: "修改关键词".into(),
            selling_points: "修改卖点".into(),
            image_suggestion: "修改配图".into(),
            reference_context: Some(drafts[0].reference_context.clone()),
            title_options: Some(drafts[0].title_options.clone()),
        },
    )
    .unwrap();
    assert_eq!(edited.created_at, drafts[0].created_at);
    assert_eq!(list(&db).unwrap().len(), 2);
    delete(&db, &drafts[1].id).unwrap();
    drop(db);
    let db = crate::database::open_database(&path).unwrap();
    let remaining = list(&db).unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].title, "修改标题");
    assert_eq!(remaining[0].selling_points, "修改卖点");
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
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn rejects_missing_fields_duplicate_bodies_and_wrong_count() {
    let mut invalid = output();
    invalid["posts"][1]["body"] = invalid["posts"][0]["body"].clone();
    assert!(parse_posts(&invalid, &input("xiaohongshu")).is_err());
    assert!(parse_posts(&json!({"posts":[]}), &input("xiaohongshu")).is_err());
    assert!(parse_posts(&json!({"posts":[{},{}]}), &input("xianyu")).is_err());
}

fn ipc_app(root: &std::path::Path) -> tauri::App<tauri::test::MockRuntime> {
    let state = crate::state::AppState {
        bootstrap: crate::bootstrap::BootstrapStore,
        runtime: std::sync::Arc::new(parking_lot::Mutex::new(Some(
            crate::state::RuntimeContext::open(root).unwrap(),
        ))),
        startup_error: parking_lot::Mutex::new(None),
        credentials: SecureCredentialService,
        browser: crate::browser::LocalEdgeBrowserService::default(),
    };
    tauri::test::mock_builder()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            crate::commands::mvp_status,
            crate::commands::mvp_save_config,
            crate::commands::mvp_test_text,
            crate::commands::mvp_generate,
            crate::commands::mvp_list_drafts,
            crate::commands::mvp_save_draft,
            crate::commands::mvp_delete_draft,
            crate::mvp_library::workflow::import_workflow_images,
            crate::mvp_library::workflow::set_image_purpose,
            crate::mvp_library::workflow::rename_workflow_image,
            crate::mvp_library::workflow::copy_workflow_image,
            crate::mvp_library::workflow::export_draft_package,
            crate::mvp_library::save_template,
            crate::mvp_library::list_templates,
            crate::mvp_library::delete_template,
            crate::mvp_library::template_to_draft,
            crate::mvp_library::import_image,
            crate::mvp_library::list_images,
            crate::mvp_library::image_preview,
            crate::mvp_library::link_image,
            crate::mvp_library::delete_image,
            crate::mvp_library::generation::mvp_image_capability,
            crate::mvp_library::generation::mvp_generate_image,
            crate::mvp_library::image_config::mvp_save_image_config,
        ])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap()
}
fn ipc(
    window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    command: &str,
    body: serde_json::Value,
) -> serde_json::Value {
    tauri::test::get_ipc_response(
        window,
        tauri::webview::InvokeRequest {
            cmd: command.into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(body),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.into(),
        },
    )
    .unwrap()
    .deserialize()
    .unwrap()
}

fn image_ipc_error(
    window: &tauri::WebviewWindow<tauri::test::MockRuntime>,
    input: serde_json::Value,
) -> serde_json::Value {
    tauri::test::get_ipc_response(
        window,
        tauri::webview::InvokeRequest {
            cmd: "mvp_generate_image".into(),
            callback: tauri::ipc::CallbackFn(0),
            error: tauri::ipc::CallbackFn(1),
            url: "http://tauri.localhost".parse().unwrap(),
            body: tauri::ipc::InvokeBody::Json(json!({"input":input})),
            headers: Default::default(),
            invoke_key: tauri::test::INVOKE_KEY.into(),
        },
    )
    .unwrap_err()
}

#[test]
fn v13_image_fix_http_failures_are_distinct_and_do_not_retry_or_change_drafts() {
    use base64::Engine;
    use tauri::Manager;
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(2, 2)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let png_bytes = png.into_inner();
    let valid_image = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    let long_reason = "这是模拟服务商返回的完整中文错误描述，用于验证没有空格的中文不会被当成凭据而丢失，不能作为真实服务商报错原因的证据。请求尺寸为 864×1536 像素。";
    for (status, response, expected) in [
        (
            400,
            json!({"error":{"code":"upstream_text_reply","type":"invalid_request_error","message":"请上传需要修改的原始照片，我就可以将红色衣服改为白色蕾丝吊带裙，并保持人物面容、姿势、背景和光线不变，输出尺寸为 864×1536 像素。"}}),
            "IMAGE_TEXT_REPLY",
        ),
        (
            400,
            json!({"error":{"message":format!("{long_reason} mock-secret-only neutral blue background https://example.test/img?signature=secret"),"code":"request_rejected","type":"invalid_request_error","param":"prompt","debug":"private debug"},"internal":"private"}),
            "API_ERROR",
        ),
        (
            400,
            json!({"internal":"unknown secret field must not reach UI"}),
            "API_ERROR",
        ),
        (
            401,
            json!({"error":{"message":"unauthorized"}}),
            "INVALID_API_KEY",
        ),
        (
            402,
            json!({"error":{"message":"balance insufficient"}}),
            "BILLING_OR_QUOTA",
        ),
        (
            429,
            json!({"error":{"code":"insufficient_quota"}}),
            "BILLING_OR_QUOTA",
        ),
        (
            502,
            json!({"error":{"message":"Upstream access forbidden"}}),
            "UPSTREAM_ACCESS_FORBIDDEN",
        ),
        (
            200,
            json!({"choices":[{"message":{"content":"not an image"}}]}),
            "INVALID_RESPONSE_FORMAT",
        ),
        (
            200,
            json!({"data":[{"b64_json":"not-base64"}]}),
            "IMAGE_DECODE_FAILED",
        ),
        (
            200,
            json!({"data":[{"b64_json":valid_image}]}),
            "IMAGE_SAVE_FAILED",
        ),
    ] {
        let root =
            crate::database::test_data_root().join(format!("v13-image-failure-{}", Uuid::new_v4()));
        let (base, rx, count, handle) = server(status, response.to_string(), Duration::ZERO);
        let app = ipc_app(&root);
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        ipc(
            &window,
            "mvp_save_config",
            json!({"input":{"name":"isolated image error test","baseUrl":base,"model":"text-model","family":"compatible","protocol":"responses","apiKey":"mock-secret-only"}}),
        );
        let before = ipc(&window, "mvp_image_capability", json!({}));
        let id = before["channelId"].as_str().unwrap();
        let capability = ipc(
            &window,
            "mvp_save_image_config",
            json!({"channelId":id,"input":{"endpoint":format!("{base}/images"),"model":"image-model","protocol":"images","hostModel":""}}),
        );
        let draft = ipc(
            &window,
            "mvp_save_draft",
            json!({"input":{"topic":"保留","platform":"xiaohongshu","title":"已有草稿","body":"现有正文不可被图片失败改写","tags":"#开发","sellingPoints":"","imageSuggestion":"简洁配图"}}),
        );
        let parent = if status == 400 {
            let source = root.join("original.png");
            std::fs::write(&source, &png_bytes).unwrap();
            let imported = ipc(
                &window,
                "import_image",
                json!({"source":source.to_str().unwrap()}),
            );
            let asset_id = imported[0]["id"].clone();
            ipc(
                &window,
                "link_image",
                json!({"assetId":asset_id,"draftId":draft["id"],"linked":true}),
            );
            Some(asset_id)
        } else {
            None
        };
        let before_images = ipc(&window, "list_images", json!({}));
        let mut input = json!({"draftId":draft["id"],"channelId":id,"model":"image-model","prompt":"neutral blue background","confirmed":false,"configToken":capability["configToken"]});
        assert_eq!(
            image_ipc_error(&window, input.clone())["code"],
            "IMAGE_CONFIRMATION_REQUIRED"
        );
        input["confirmed"] = json!(true);
        if let Some(parent_id) = &parent {
            input["options"] = json!({"action":"regenerate_from_prompt","count":1,"aspect":"9:16","parentId":parent_id,"referenceIds":[],"edit":false});
        }
        input["configToken"] = json!("stale");
        assert_eq!(
            image_ipc_error(&window, input.clone())["code"],
            "IMAGE_CHANNEL_CHANGED"
        );
        assert_eq!(count.load(Ordering::SeqCst), 0);
        if expected == "IMAGE_SAVE_FAILED" {
            let path = root.join("assets");
            std::fs::remove_dir(&path).unwrap();
            std::fs::write(&path, b"test-only simulated storage obstruction").unwrap();
        }
        input["configToken"] = capability["configToken"].clone();
        let error = image_ipc_error(&window, input);
        assert_eq!(error["code"], expected);
        assert!(!error.to_string().contains("mock-secret-only"));
        assert_eq!(ipc(&window, "list_images", json!({})), before_images);
        if status == 400 {
            assert_eq!(error["httpStatus"], 400);
            let details = response.pointer("/error/message").is_some();
            assert_eq!(error["providerError"]["detailsAvailable"], details);
            if details {
                let upstream = &response["error"];
                if expected == "IMAGE_TEXT_REPLY" {
                    assert_eq!(error["providerError"]["message"], upstream["message"]);
                } else {
                    assert!(error["providerError"]["message"]
                        .as_str()
                        .unwrap()
                        .contains(long_reason));
                }
                assert_eq!(error["providerError"]["code"], upstream["code"]);
                assert_eq!(error["providerError"]["errorType"], upstream["type"]);
                assert_eq!(error["providerError"]["param"], upstream["param"]);
            }
            for forbidden in [
                "signature=",
                "private debug",
                "unknown secret field",
                "neutral blue background",
            ] {
                assert!(!error.to_string().contains(forbidden));
            }
            let key = format!(
                "image:{}:target:{}",
                root.display(),
                parent.as_ref().unwrap().as_str().unwrap()
            );
            drop(GenerationGuard::acquire(&key).expect("failed target must be unlocked"));
            let logs = std::fs::read_to_string(root.join("logs/xianyu-ai.log")).unwrap();
            assert!(logs.contains("image_task_released"));
            assert!(logs.contains("\"lockReleased\":true"));
            assert!(logs.contains("responseBodySanitized"));
            assert!(logs.contains("\"authScheme\":\"bearer\""));
            if expected == "IMAGE_TEXT_REPLY" {
                assert!(logs.contains("upstream_text_reply"));
                assert!(logs.contains("请上传需要修改的原始照片"));
            } else if details {
                assert!(logs.contains(long_reason));
            }
            assert!(!logs.contains("mock-secret-only"));
            assert!(!logs.contains("signature="));
            let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
            let sent: serde_json::Value =
                serde_json::from_str(wire.split_once("\r\n\r\n").unwrap().1).unwrap();
            assert_eq!(sent["size"], "864x1536");
            assert_eq!(sent["n"], 1);
            assert_eq!(sent["prompt"], "neutral blue background");
            assert!(sent.get("image").is_none());
            assert!(sent.get("reference_images").is_none());
        }
        assert_eq!(ipc(&window, "mvp_list_drafts", json!({}))[0], draft);
        handle.join().unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 1);
        SecureCredentialService.delete_channel_secret(id).unwrap();
        window.close().unwrap();
        drop(window);
        app.state::<crate::state::AppState>().runtime.lock().take();
        drop(app);
        std::fs::remove_dir_all(root).unwrap();
    }
}
#[test]
fn mock_e2e_real_tauri_ipc_http_credentials_sqlite_and_restart() {
    use tauri::Manager;
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\mvp-1-acceptance\tests")
        .join(Uuid::new_v4().to_string());
    let (base, rx, count, handle) = server(
        200,
        json!({"output_text":output().to_string()}).to_string(),
        Duration::ZERO,
    );
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(
        ipc(&window, "mvp_status", json!({})),
        serde_json::Value::Null
    );
    let configured = ipc(
        &window,
        "mvp_save_config",
        json!({"input":{"name":"IPC验收","baseUrl":base,"model":"chosen-test-model","family":"compatible","protocol":"responses","apiKey":"mock-secret-only"}}),
    );
    assert_eq!(configured["configured"], true);
    let generated = ipc(
        &window,
        "mvp_generate",
        json!({"input":{"topic":"APP定制","platform":"xiaohongshu","count":2,"style":"专业"}}),
    );
    assert_eq!(generated.as_array().unwrap().len(), 2);
    for post in generated.as_array().unwrap() {
        let mut edited = post.clone();
        edited["body"] = json!(format!("用户编辑：{}", post["body"].as_str().unwrap()));
        ipc(&window, "mvp_save_draft", json!({"input":edited}));
    }
    assert_eq!(
        ipc(&window, "mvp_list_drafts", json!({}))
            .as_array()
            .unwrap()
            .len(),
        2
    );
    let id = {
        let state = app.state::<crate::state::AppState>();
        let guard = state.runtime.lock();
        ChannelRepository::new(&guard.as_ref().unwrap().connection)
            .resolve_default_ai_channel()
            .unwrap()
            .id
    };
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(ipc(&window, "mvp_status", json!({}))["configured"], true);
    let reopened = ipc(&window, "mvp_list_drafts", json!({}));
    assert_eq!(reopened.as_array().unwrap().len(), 2);
    assert!(reopened[0]["body"]
        .as_str()
        .unwrap()
        .starts_with("用户编辑："));
    let mut modified = reopened[0].clone();
    modified["title"] = json!("重启后修改");
    ipc(&window, "mvp_save_draft", json!({"input":modified}));
    ipc(&window, "mvp_delete_draft", json!({"id":reopened[1]["id"]}));
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let final_drafts = ipc(&window, "mvp_list_drafts", json!({}));
    assert_eq!(final_drafts.as_array().unwrap().len(), 1);
    assert_eq!(final_drafts[0]["title"], "重启后修改");
    SecureCredentialService.delete_channel_secret(&id).unwrap();
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    assert!(rx.recv().unwrap().contains("chosen-test-model"));
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn model_id_rejects_lists_before_any_http_or_configuration_write() {
    for model in ["GPT5.6、GPT6", "model-a,model-b", "model-a model-b", ""] {
        let mut input = config("https://example.org".into(), "responses");
        input.model = model.into();
        assert_eq!(
            config_input(&input, None).unwrap_err().code,
            "INVALID_MODEL_ID"
        );
    }
    assert!(validate_model("vendor/model-v1.2").is_ok());
}

fn reference_output() -> serde_json::Value {
    let mut result = output();
    result["posts"][0]["titleOptions"] = json!(["需求沟通", "开发前要说清的功能边界"]);
    result["posts"][1]["titleOptions"] = json!(["交付注意事项", "拿到应用后如何验收"]);
    result
}

fn reference_context() -> String {
    json!([{"runId":"fixture-run","postIndex":0,"selectionId":"saved-reference","post":{"title":"真实参考：APP需求清单","summary":"登录角色与数据权限要逐项确认","rawBody":null,"source":"www.xiaohongshu.com","url":"https://www.xiaohongshu.com/explore/reference1","platform":"xiaohongshu","publishedAt":"2026-10-08T00:00:00+08:00","retrievedAt":"2026-10-12T10:00:00Z","metrics":{"views":null,"likes":null,"comments":null,"saves":null}}}]).to_string()
}

#[test]
fn v12_http_reference_contract_both_protocols_and_strict_titles() {
    for protocol in ["responses", "chat_completions"] {
        let body = if protocol == "responses" {
            json!({"output_text":reference_output().to_string()})
        } else {
            json!({"choices":[{"message":{"content":reference_output().to_string()}}]})
        };
        let (base, rx, count, handle) = server(200, body.to_string(), Duration::ZERO);
        let mut db = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut db).unwrap();
        let channel = ChannelRepository::new(&db)
            .save(config_input(&config(base, protocol), None).unwrap())
            .unwrap();
        let mut request = input("xiaohongshu");
        request.reference_context = Some(reference_context());
        request.confirmed = true;
        let posts =
            tauri::async_runtime::block_on(generate(channel, "mock-secret-only".into(), request))
                .unwrap();
        assert_eq!(posts.len(), 2);
        assert_ne!(posts[0].body, posts[1].body);
        assert_eq!(posts[0].title_options.len(), 2);
        let raw = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let payload: serde_json::Value =
            serde_json::from_str(raw.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        let content = if protocol == "responses" {
            &payload["input"][0]["content"][0]["text"]
        } else {
            &payload["messages"][1]["content"]
        };
        let sent: serde_json::Value = serde_json::from_str(content.as_str().unwrap()).unwrap();
        assert_eq!(sent["references"][0]["title"], "真实参考：APP需求清单");
        assert_eq!(
            sent["references"][0]["summary"],
            "登录角色与数据权限要逐项确认"
        );
        assert_eq!(
            sent["references"][0]["url"],
            "https://www.xiaohongshu.com/explore/reference1"
        );
        assert_eq!(sent["references"][0]["bodyAvailable"], false);
        assert!(sent["references"][0]["body"].is_null());
        assert!(!payload.to_string().contains("web_search"));
        assert!(!payload.to_string().contains("image_generation"));
        if protocol == "responses" {
            assert!(
                payload["text"]["format"]["schema"]["properties"]["posts"]["items"]["required"]
                    .as_array()
                    .unwrap()
                    .contains(&json!("titleOptions"))
            );
        }
        handle.join().unwrap();
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }
    let mut request = input("xiaohongshu");
    request.reference_context = Some(reference_context());
    request.confirmed = true;
    assert!(parse_posts(&output(), &request).is_err());
    let mut invalid = reference_output();
    invalid["posts"][0]["titleOptions"] = json!(["same", "same"]);
    assert!(parse_posts(&invalid, &request).is_err());
    assert!(parse_posts(&json!({"posts":[]}), &request).is_err());
    request.confirmed = false;
    assert!(validate(&request).is_err());
    request.confirmed = true;
    request.reference_context = Some("[]".into());
    assert!(validate(&request).is_err());
}

#[test]
fn v12_reference_ipc_generation_edits_restart_delete_share_mvp_library() {
    use tauri::Manager;
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance\tests")
        .join(Uuid::new_v4().to_string());
    let (base, rx, count, handle) = server(
        200,
        json!({"output_text":reference_output().to_string()}).to_string(),
        Duration::ZERO,
    );
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    ipc(
        &window,
        "mvp_save_config",
        json!({"input":{"name":"v12 local contract","baseUrl":base,"model":"chosen-test-model","family":"compatible","protocol":"responses","apiKey":"mock-secret-only"}}),
    );
    let original: serde_json::Value = serde_json::from_str(&reference_context()).unwrap();
    let channel_id = {
        let state = app.state::<crate::state::AppState>();
        let guard = state.runtime.lock();
        let db = &guard.as_ref().unwrap().connection;
        db.execute("INSERT INTO mvp_discovery_runs VALUES('fixture-run','APP定制','xiaohongshu','last_7_days',?1,'saved')",[json!({"posts":[original[0]["post"]]}).to_string()]).unwrap();
        db.execute("INSERT INTO mvp_discovery_selections VALUES('saved-reference','fixture-run',0,'https://www.xiaohongshu.com/explore/reference1','saved')",[]).unwrap();
        let mut untrusted = original.clone();
        untrusted[0]["post"]["rawBody"] = json!("伪造正文");
        let resolved = references::resolve(db, &untrusted.to_string()).unwrap();
        assert!(!resolved.contains("伪造正文"));
        ChannelRepository::new(db)
            .resolve_default_ai_channel()
            .unwrap()
            .id
    };
    let generated = ipc(
        &window,
        "mvp_generate",
        json!({"input":{"topic":"APP定制","platform":"xiaohongshu","count":2,"style":"真实分享","referenceContext":reference_context(),"confirmed":true}}),
    );
    assert_eq!(generated.as_array().unwrap().len(), 2);
    for (index, post) in generated.as_array().unwrap().iter().enumerate() {
        let mut edited = post.clone();
        edited["title"] = json!(format!("独立编辑标题{index}"));
        edited["body"] = json!(format!("独立编辑正文{index}"));
        edited["tags"] = json!(format!("#标签{index}"));
        ipc(&window, "mvp_save_draft", json!({"input":edited}));
    }
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let drafts = ipc(&window, "mvp_list_drafts", json!({}));
    assert_eq!(drafts.as_array().unwrap().len(), 2);
    for draft in drafts.as_array().unwrap() {
        assert!(draft["body"].as_str().unwrap().starts_with("独立编辑正文"));
        assert!(draft["tags"].as_str().unwrap().starts_with("#标签"));
        let refs: serde_json::Value =
            serde_json::from_str(draft["referenceContext"].as_str().unwrap()).unwrap();
        assert_eq!(refs[0]["selectionId"], "saved-reference");
        assert_eq!(refs[0]["post"]["url"], original[0]["post"]["url"]);
        assert!(refs[0]["post"]["rawBody"].is_null());
        assert_eq!(draft["titleOptions"].as_array().unwrap().len(), 2);
    }
    ipc(&window, "mvp_delete_draft", json!({"id":drafts[0]["id"]}));
    let remaining = ipc(&window, "mvp_list_drafts", json!({}));
    assert_eq!(remaining.as_array().unwrap().len(), 1);
    assert_eq!(remaining[0], drafts[1]);
    {
        let state = app.state::<crate::state::AppState>();
        let guard = state.runtime.lock();
        let db = &guard.as_ref().unwrap().connection;
        assert_eq!(crate::mvp_discovery::list_selections(db).unwrap().len(), 1);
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
    SecureCredentialService
        .delete_channel_secret(&channel_id)
        .unwrap();
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let sent = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(!sent.contains("伪造正文"));
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn v12_repeated_generation_lock_releases_after_failure_or_cancellation() {
    let key = Uuid::new_v4().to_string();
    let first = GenerationGuard::acquire(&key).unwrap();
    assert!(GenerationGuard::acquire(&key).is_err());
    drop(first);
    assert!(GenerationGuard::acquire(&key).is_ok());
}

#[test]
fn v13_image_fix_ipc_http_decode_save_preview_restart_preserves_unified_channel() {
    use base64::Engine;
    use tauri::Manager;
    for protocol in ["images", "responses_image_tool"] {
        let root =
            crate::database::test_data_root().join(format!("v13-image-fix-ipc-{}", Uuid::new_v4()));
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(3, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(png.into_inner());
        let payload = if protocol == "images" {
            json!({"data":[{"b64_json":encoded}]}).to_string()
        } else {
            format!(
                "event: response.completed\ndata: {}\n\ndata: [DONE]\n",
                json!({"type":"response.completed","response":{"output":[{"type":"image_generation_call","result":encoded}]}})
            )
        };
        let (base, rx, count, handle) = server(200, payload, Duration::ZERO);
        let app = ipc_app(&root);
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let text = json!({"name":"我的统一通道","baseUrl":base,"model":"text-model","family":"compatible","protocol":"responses","apiKey":"mock-secret-only"});
        ipc(&window, "mvp_save_config", json!({"input":text}));
        let before = ipc(&window, "mvp_image_capability", json!({}));
        assert_eq!(before["available"], false);
        let channel_id = before["channelId"].as_str().unwrap();
        let endpoint = format!("{base}/exact/image/path");
        let cfg = json!({"endpoint":endpoint,"protocol":protocol,"model":"image-model","hostModel":"explicit-host"});
        let configured = ipc(
            &window,
            "mvp_save_image_config",
            json!({"channelId":channel_id,"input":cfg}),
        );
        assert_eq!(configured["available"], true);
        assert_eq!(configured["model"], "image-model");
        let mut text_edit = text.clone();
        text_edit["model"] = json!("updated-text-model");
        text_edit["apiKey"] = json!("");
        ipc(&window, "mvp_save_config", json!({"input":text_edit}));
        let capability = ipc(&window, "mvp_image_capability", json!({}));
        assert_eq!(capability["config"], cfg);
        assert_eq!(capability["channelId"], channel_id);
        assert_eq!(
            SecureCredentialService.channel_secret(channel_id).unwrap(),
            "mock-secret-only"
        );
        assert_eq!(
            count.load(Ordering::SeqCst),
            0,
            "configuration must not make paid requests"
        );
        let draft = ipc(
            &window,
            "mvp_save_draft",
            json!({"input":{"topic":"APP定制","platform":"xiaohongshu","title":"需求准备","body":"列出功能与验收标准","tags":"#APP定制","sellingPoints":"","imageSuggestion":"清单插图"}}),
        );
        let images = ipc(
            &window,
            "mvp_generate_image",
            json!({"input":{"draftId":draft["id"],"channelId":channel_id,"model":"image-model","prompt":"a simple blue neutral test illustration","confirmed":true,"configToken":capability["configToken"]}}),
        );
        assert_eq!(images.as_array().unwrap().len(), 1);
        let id = images[0]["id"].clone();
        if protocol == "images" {
            // Preview regeneration uses exactly the first-generation builder. Parent is local history only.
            let regenerated = ipc(
                &window,
                "mvp_generate_image",
                json!({"input":{"draftId":draft["id"],"channelId":channel_id,"model":"image-model","prompt":"a simple blue neutral test illustration","confirmed":true,"configToken":capability["configToken"],"options":{"count":1,"aspect":"1:1","parentId":id,"referenceIds":[],"allowWithoutReferences":true,"edit":false}}}),
            );
            assert_eq!(regenerated.as_array().unwrap().len(), 2);
            assert!(regenerated
                .as_array()
                .unwrap()
                .iter()
                .any(|row| row["id"] == id));
            assert!(regenerated
                .as_array()
                .unwrap()
                .iter()
                .all(|row| row["draftIds"][0] == draft["id"]));
        }

        assert_eq!(images[0]["draftIds"][0], draft["id"]);
        let preview = ipc(&window, "image_preview", json!({"id":id,"thumbnail":false}));
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(
                preview
                    .as_str()
                    .unwrap()
                    .strip_prefix("data:image/png;base64,")
                    .unwrap(),
            )
            .unwrap();
        assert_eq!(image::load_from_memory(&decoded).unwrap().width(), 3);
        let state = app.state::<crate::state::AppState>();
        {
            let guard = state.runtime.lock();
            let db = &guard.as_ref().unwrap().connection;
            assert_eq!(ChannelRepository::new(db).list().unwrap().len(), 1);
            assert_eq!(
                ChannelRepository::new(db)
                    .resolve_default_ai_channel()
                    .unwrap()
                    .default_model,
                "updated-text-model"
            );
        }
        window.close().unwrap();
        drop(window);
        state.runtime.lock().take();
        drop(state);
        drop(app);
        let app = ipc_app(&root);
        let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        assert_eq!(
            ipc(&window, "list_images", json!({}))[0]["draftIds"][0],
            draft["id"]
        );
        assert_eq!(
            ipc(&window, "image_preview", json!({"id":id,"thumbnail":false})),
            preview
        );
        assert_eq!(ipc(&window, "mvp_list_drafts", json!({}))[0], draft);
        window.close().unwrap();
        drop(window);
        app.state::<crate::state::AppState>().runtime.lock().take();
        drop(app);
        SecureCredentialService
            .delete_channel_secret(channel_id)
            .unwrap();
        let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(wire.starts_with("POST /exact/image/path "));
        let body: serde_json::Value =
            serde_json::from_str(wire.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        if protocol == "images" {
            assert_eq!(body["model"], "image-model");
            assert_eq!(body["n"], 1);
            assert!(body.get("input").is_none());
        } else {
            assert_eq!(body["model"], "explicit-host");
            assert_eq!(body["tools"][0]["model"], "image-model");
            assert_eq!(body["tools"][0]["type"], "image_generation");
        }
        if protocol == "images" {
            let repeat = rx.recv_timeout(Duration::from_secs(2)).unwrap();
            assert_eq!(repeat.lines().next(), wire.lines().next());
            let repeat_body: serde_json::Value =
                serde_json::from_str(repeat.split_once("\r\n\r\n").unwrap().1).unwrap();
            assert_eq!(repeat_body, body);
            for forbidden in [
                "input",
                "image",
                "images",
                "referenceIds",
                "parentId",
                "edit",
            ] {
                assert!(repeat_body.get(forbidden).is_none());
            }
        }
        handle.join().unwrap();
        assert_eq!(
            count.load(Ordering::SeqCst),
            if protocol == "images" { 2 } else { 1 }
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn v13_library_ipc_import_link_restart_and_template_independence() {
    use tauri::Manager;
    let root = crate::database::test_data_root().join(format!("v13-ipc-{}", Uuid::new_v4()));
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let template = ipc(
        &window,
        "save_template",
        json!({"input":{"id":"","name":"验收清单","platform":"xiaohongshu","category":"开发","title":"需求准备","body":"列出实际角色、功能和验收标准","tags":"#APP定制","imageSuggestion":"需求清单插画"}}),
    );
    let draft = ipc(&window, "template_to_draft", json!({"id":template["id"]}));
    let source = root.join("imports/用户原图.png");
    image::RgbImage::new(3, 3).save(&source).unwrap();
    let images = ipc(&window, "import_image", json!({"source":source}));
    let image_id = images[0]["id"].clone();
    ipc(
        &window,
        "link_image",
        json!({"assetId":image_id,"draftId":draft["id"],"linked":true}),
    );
    assert_eq!(
        ipc(&window, "mvp_image_capability", json!({}))["available"],
        false
    );
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(
        ipc(&window, "list_templates", json!({}))[0]["body"],
        template["body"]
    );
    assert_eq!(
        ipc(&window, "list_images", json!({}))[0]["draftIds"][0],
        draft["id"]
    );
    assert!(ipc(
        &window,
        "image_preview",
        json!({"id":image_id,"thumbnail":false})
    )
    .as_str()
    .unwrap()
    .starts_with("data:image/png;base64,"));
    ipc(&window, "delete_template", json!({"id":template["id"]}));
    ipc(
        &window,
        "delete_image",
        json!({"id":image_id,"confirmed":true}),
    );
    assert_eq!(ipc(&window, "mvp_list_drafts", json!({}))[0], draft);
    assert!(source.exists());
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn v15_real_ipc_local_http_image_reference_creation_history_package_and_restart() {
    use base64::Engine;
    use tauri::Manager;
    let root = crate::database::test_data_root().join(format!("v15-workflow-{}", Uuid::new_v4()));
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let source = root.join("imports/真实产品.png");
    image::RgbImage::new(3, 2).save(&source).unwrap();
    let imported = ipc(
        &window,
        "import_workflow_images",
        json!({"sources":[source],"purpose":"product"}),
    );
    let original_id = imported[0]["id"].clone();
    assert_eq!(imported[0]["metadata"]["source"], "imported");
    assert_eq!(
        ipc(
            &window,
            "import_workflow_images",
            json!({"sources":[source],"purpose":"product"})
        )[0]["id"],
        original_id
    );
    let (base, rx, count, handle) = server(
        200,
        json!({"output_text":output().to_string()}).to_string(),
        Duration::ZERO,
    );
    ipc(
        &window,
        "mvp_save_config",
        json!({"input":{"name":"v15 isolated","baseUrl":base,"model":"text-model","family":"compatible","protocol":"responses","apiKey":"mock-secret-only"}}),
    );
    let channel = ipc(&window, "mvp_image_capability", json!({}))["channelId"]
        .as_str()
        .unwrap()
        .to_owned();
    let posts = ipc(
        &window,
        "mvp_generate",
        json!({"input":{"topic":"真实产品介绍","platform":"xiaohongshu","count":2,"style":"专业","confirmed":true},"imageReferences":[{"id":original_id,"purpose":"product"}]}),
    );
    assert_eq!(posts.as_array().unwrap().len(), 2);
    let first = ipc(
        &window,
        "mvp_save_draft",
        json!({"input":posts[0],"imageIds":[original_id]}),
    );
    ipc(
        &window,
        "mvp_save_draft",
        json!({"input":posts[1],"imageIds":[original_id]}),
    );
    let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let body: serde_json::Value =
        serde_json::from_str(wire.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    let prompt = body.to_string();
    assert!(prompt.contains("真实产品.png"));
    assert!(prompt.contains("filename_and_purpose_only"));
    assert!(prompt.contains("visualContentAvailable"));
    assert!(!prompt.contains("data:image"));
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    let encoded = base64::engine::general_purpose::STANDARD.encode(std::fs::read(&source).unwrap());
    let (base, rx, count, handle) = server(
        200,
        json!({"data":[{"b64_json":encoded},{"b64_json":encoded}]}).to_string(),
        Duration::ZERO,
    );
    let cfg = json!({"endpoint":format!("{base}/images"),"model":"image-model","protocol":"images","hostModel":"","preferences":{"count":2,"aspect":"3:4"}});
    let cap = ipc(
        &window,
        "mvp_save_image_config",
        json!({"channelId":channel,"input":cfg}),
    );
    assert_eq!(cap["config"], cfg);
    {
        let state = app.state::<crate::state::AppState>();
        let guard = state.runtime.lock();
        let db = &guard.as_ref().unwrap().connection;
        let stored: String = db
            .query_row(
                "SELECT config_json FROM provider_channels WHERE id=?1",
                [&channel],
                |r| r.get(0),
            )
            .unwrap();
        let stored: serde_json::Value = serde_json::from_str(&stored).unwrap();
        assert!(
            stored["mvpImage"].get("preferences").is_none(),
            "accepted v1.4 must still parse the original channel shape"
        );
    }
    let images = ipc(
        &window,
        "mvp_generate_image",
        json!({"input":{"draftId":first["id"],"channelId":channel,"model":"image-model","prompt":"最新编辑的产品构图","confirmed":true,"configToken":cap["configToken"],"options":{"count":2,"aspect":"3:4","parentId":original_id}}}),
    );
    assert_eq!(
        images.as_array().unwrap().len(),
        3,
        "identical output must not overwrite imported or earlier images"
    );
    let generated: Vec<_> = images
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["metadata"]["source"] == "ai")
        .collect();
    assert_eq!(generated.len(), 2);
    for image in generated {
        assert_eq!(image["metadata"]["parentId"], original_id);
        assert_eq!(image["metadata"]["prompt"], "最新编辑的产品构图");
        assert_eq!(image["draftIds"][0], first["id"]);
        assert!(ipc(
            &window,
            "image_preview",
            json!({"id":image["id"],"thumbnail":false})
        )
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    }
    let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let body: serde_json::Value =
        serde_json::from_str(wire.split("\r\n\r\n").nth(1).unwrap()).unwrap();
    assert_eq!(body["n"], 2);
    assert_eq!(body["size"], "1152x1536");
    assert_eq!(body["prompt"], "最新编辑的产品构图");
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    let copied = ipc(
        &window,
        "copy_workflow_image",
        json!({"id":original_id,"draftId":first["id"],"prompt":"保留原图的本地副本"}),
    );
    assert_eq!(copied.as_array().unwrap().len(), 4);
    let package = ipc(
        &window,
        "export_draft_package",
        json!({"draftId":first["id"],"platform":"xiaohongshu"}),
    );
    assert_eq!(package["imageCount"], 4);
    assert!(package["text"]
        .as_str()
        .unwrap()
        .contains(first["title"].as_str().unwrap()));
    let manifest: serde_json::Value = serde_json::from_slice(
        &std::fs::read(
            std::path::Path::new(package["directory"].as_str().unwrap()).join("manifest.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(manifest["published"], false);
    assert_eq!(manifest["images"].as_array().unwrap().len(), 4);
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(ipc(&window, "list_images", json!({})), copied);
    assert_eq!(
        ipc(&window, "mvp_image_capability", json!({}))["config"],
        cfg
    );
    let drafts = ipc(&window, "mvp_list_drafts", json!({}));
    assert_eq!(drafts.as_array().unwrap().len(), 2);
    ipc(&window, "mvp_delete_draft", json!({"id":first["id"]}));
    assert_eq!(
        ipc(&window, "mvp_list_drafts", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        ipc(&window, "list_images", json!({}))
            .as_array()
            .unwrap()
            .len(),
        4
    );
    assert!(source.is_file());
    {
        let state = app.state::<crate::state::AppState>();
        let guard = state.runtime.lock();
        let db = &guard.as_ref().unwrap().connection;
        assert_eq!(crate::database::schema_version(db).unwrap(), 26);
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
    SecureCredentialService
        .delete_channel_secret(&channel)
        .unwrap();
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn v16_image_six_outputs_reference_bytes_rename_and_restart() {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use tauri::Manager;
    let root = crate::database::test_data_root().join(format!("v16-{}", Uuid::new_v4()));
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let mut refs = vec![];
    let mut bytes = vec![];
    for n in 0..3u8 {
        let path = root.join(format!("imports/reference-{n}.png"));
        image::RgbImage::from_pixel(3, 2, image::Rgb([n, 10, 20]))
            .save(&path)
            .unwrap();
        bytes.push(std::fs::read(&path).unwrap());
        let result = ipc(
            &window,
            "import_workflow_images",
            json!({"sources":[path],"purpose":"reference"}),
        );
        refs.push(result[0]["id"].clone());
    }
    let draft = ipc(
        &window,
        "mvp_save_draft",
        json!({"input":{"topic":"产品","platform":"xiaohongshu","title":"参考图工作流","body":"保留正文","tags":"#产品","sellingPoints":"","imageSuggestion":"真实参考图片"},"imageIds":[refs[0]]}),
    );
    let encoded = STANDARD.encode(&bytes[0]);
    let (base, rx, count, handle) = server(
        200,
        json!({"data":(0..6).map(|_|json!({"b64_json":encoded})).collect::<Vec<_>>()} ).to_string(),
        Duration::ZERO,
    );
    ipc(
        &window,
        "mvp_save_config",
        json!({"input":{"name":"v16 test","baseUrl":base,"model":"test-text","family":"compatible","protocol":"responses","apiKey":"test-secret"}}),
    );
    let channel = ipc(&window, "mvp_image_capability", json!({}))["channelId"].clone();
    let cfg = json!({"endpoint":format!("{base}/images"),"model":"explicit-image","protocol":"images","hostModel":"","preferences":{"count":6,"aspect":"1:1"}});
    let cap = ipc(
        &window,
        "mvp_save_image_config",
        json!({"channelId":channel,"input":cfg}),
    );
    let mut request = json!({"draftId":draft["id"],"channelId":channel,"model":"explicit-image","prompt":"全新六张图片构图","confirmed":true,"configToken":cap["configToken"],"options":{"count":6,"aspect":"1:1","parentId":refs[1],"referenceIds":refs}});
    assert_eq!(
        image_ipc_error(&window, request.clone())["code"],
        "IMAGE_REFERENCE_UNSUPPORTED"
    );
    assert_eq!(count.load(Ordering::SeqCst), 0);
    request["options"]["allowWithoutReferences"] = json!(true);
    request["options"]["edit"] = json!(true);
    assert_eq!(
        image_ipc_error(&window, request.clone())["code"],
        "IMAGE_REFERENCE_UNSUPPORTED"
    );
    assert_eq!(count.load(Ordering::SeqCst), 0);
    request["options"]["edit"] = json!(false);
    request["options"]["count"] = json!(7);
    assert_eq!(
        image_ipc_error(&window, request.clone())["code"],
        "INVALID_INPUT"
    );
    request["options"]["count"] = json!(6);
    request["options"]["action"] = json!("regenerate_from_prompt");
    request["options"]["referenceIds"] = json!([]);
    let result = ipc(&window, "mvp_generate_image", json!({"input":request}));
    assert_eq!(result.as_array().unwrap().len(), 9);
    let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let body: serde_json::Value =
        serde_json::from_str(wire.split_once("\r\n\r\n").unwrap().1).unwrap();
    assert_eq!(body["n"], 6);
    assert!(!body.to_string().contains("data:image"));
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    // Explicit supported protocol must send all three actual images, with no invented URL.
    let (base, rx, count, handle) = server(
        200,
        json!({"output":[{"type":"image_generation_call","result":encoded}]}).to_string(),
        Duration::ZERO,
    );
    let cfg = json!({"endpoint":format!("{base}/responses"),"model":"explicit-image","protocol":"responses_image_tool","hostModel":"explicit-host"});
    let cap = ipc(
        &window,
        "mvp_save_image_config",
        json!({"channelId":channel,"input":cfg}),
    );
    request["configToken"] = cap["configToken"].clone();
    request["options"]["count"] = json!(1);
    request["options"]["action"] = json!("generate_with_reference");
    request["options"]["referenceIds"] = json!(refs);
    request["options"]["allowWithoutReferences"] = json!(false);
    request["options"]["edit"] = json!(true);
    let result = ipc(&window, "mvp_generate_image", json!({"input":request}));
    assert_eq!(result.as_array().unwrap().len(), 10);
    let wire = rx.recv_timeout(Duration::from_secs(2)).unwrap();
    let body: serde_json::Value =
        serde_json::from_str(wire.split_once("\r\n\r\n").unwrap().1).unwrap();
    let sent = body["input"][0]["content"].as_array().unwrap();
    assert_eq!(sent.len(), 4);
    for data in &bytes {
        assert!(sent
            .iter()
            .any(|v| v["image_url"] == format!("data:image/png;base64,{}", STANDARD.encode(data))));
    }
    handle.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    ipc(
        &window,
        "rename_workflow_image",
        json!({"id":refs[0],"name":"新的产品名称"}),
    );
    let all = ipc(&window, "list_images", json!({}));
    let renamed = all
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["id"] == refs[0])
        .unwrap();
    assert_eq!(renamed["name"], "新的产品名称");
    assert_eq!(renamed["draftIds"][0], draft["id"]);
    assert_eq!(
        std::fs::read(root.join("imports/reference-0.png")).unwrap(),
        bytes[0]
    );
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(ipc(&window, "list_images", json!({})), all);
    assert_eq!(
        ipc(&window, "mvp_list_drafts", json!({}))[0]["body"],
        "保留正文"
    );
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn v161_url_image_download_save_preview_restart_and_sanitized_diagnostics() {
    use std::io::{Read, Write};
    use tauri::Manager;
    let root = crate::database::test_data_root().join(format!("v161-url-{}", Uuid::new_v4()));
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(4, 3)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let png = png.into_inner();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let download_url = format!(
        "http://{}/image.png?signature=private-download-token",
        listener.local_addr().unwrap()
    );
    let download = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 8192];
        let length = stream.read(&mut buffer).unwrap();
        assert!(!String::from_utf8_lossy(&buffer[..length])
            .to_lowercase()
            .contains("authorization"));
        write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",png.len()).unwrap();
        stream.write_all(&png).unwrap();
    });
    let (base, _rx, count, server) = server(
        200,
        json!({"data":[{"url":download_url}]}).to_string(),
        Duration::ZERO,
    );
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    ipc(
        &window,
        "mvp_save_config",
        json!({"input":{"name":"URL test","baseUrl":base,"model":"text","family":"compatible","protocol":"responses","apiKey":"test-private-secret"}}),
    );
    let id = ipc(&window, "mvp_image_capability", json!({}))["channelId"].clone();
    let cap = ipc(
        &window,
        "mvp_save_image_config",
        json!({"channelId":id,"input":{"endpoint":format!("{base}/images"),"model":"gpt-image-2","protocol":"images","hostModel":""}}),
    );
    let draft = ipc(
        &window,
        "mvp_save_draft",
        json!({"input":{"topic":"URL保存","platform":"xiaohongshu","title":"草稿保留","body":"保存前的正文","tags":"","sellingPoints":"","imageSuggestion":"图片"}}),
    );
    let images = ipc(
        &window,
        "mvp_generate_image",
        json!({"input":{"draftId":draft["id"],"channelId":id,"model":"gpt-image-2","prompt":"private prompt must not be logged","confirmed":true,"configToken":cap["configToken"]}}),
    );
    assert_eq!(images.as_array().unwrap().len(), 1);
    assert_eq!(images[0]["draftIds"][0], draft["id"]);
    let preview = ipc(
        &window,
        "image_preview",
        json!({"id":images[0]["id"],"thumbnail":false}),
    );
    assert!(preview
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    server.join().unwrap();
    download.join().unwrap();
    assert_eq!(count.load(Ordering::SeqCst), 1);
    let logs = std::fs::read_to_string(root.join("logs/xianyu-ai.log")).unwrap();
    assert!(logs.contains("image_saved"));
    for sensitive in [
        "test-private-secret",
        "private-download-token",
        "private prompt",
        "b64_json",
    ] {
        assert!(!logs.contains(sensitive));
    }
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    let app = ipc_app(&root);
    let window = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    assert_eq!(ipc(&window, "list_images", json!({})), images);
    assert_eq!(
        ipc(
            &window,
            "image_preview",
            json!({"id":images[0]["id"],"thumbnail":false})
        ),
        preview
    );
    assert_eq!(ipc(&window, "mvp_list_drafts", json!({}))[0], draft);
    window.close().unwrap();
    drop(window);
    app.state::<crate::state::AppState>().runtime.lock().take();
    drop(app);
    SecureCredentialService
        .delete_channel_secret(id.as_str().unwrap())
        .unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
