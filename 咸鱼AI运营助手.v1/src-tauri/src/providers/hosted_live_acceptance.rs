//! Opt-in one-shot investigation. Ordinary tests never send a paid request.
use super::*;
use crate::image_generation::domain::{ImageOutputFormat, ImageProviderReference, ImageQuality};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::Path};

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[test]
#[ignore = "Paid request: requires explicit user authorization and one-shot gate"]
fn authorized_hosted_reference_once() {
    assert_eq!(
        std::env::var("XIANYU_V163_LIVE_APPROVAL").as_deref(),
        Ok("authorized-one-post-20261024")
    );
    let root = Path::new(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance");
    assert_eq!(crate::rehearsal::root().unwrap().as_deref(), Some(root));
    let evidence = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../.build-cache/temp/v163-live-edit");
    fs::create_dir_all(&evidence).unwrap();
    let db = rusqlite::Connection::open_with_flags(
        root.join("database/xianyu-ai.db"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap();
    db.execute_batch("PRAGMA query_only=ON;").unwrap();
    let original = crate::providers::channel::ChannelRepository::new(&db)
        .resolve_default_ai_channel()
        .unwrap();
    let config = original.config.mvp_image.as_ref().unwrap();
    assert_eq!(
        config.endpoint,
        "https://api.daseinai.xyz/images/generations"
    );
    assert_eq!(config.model, "gpt-image-2");
    assert_eq!(config.protocol, "images");
    let asset_id = "b8a8cb2d-33fc-47a6-af0d-2f096dded51b";
    let (path, origin): (String, String) = db
        .query_row(
            "SELECT local_path,origin FROM assets WHERE id=?1",
            [asset_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(origin, "generated");
    let path = Path::new(&path).canonicalize().unwrap();
    assert!(path.starts_with(root.join("assets").canonicalize().unwrap()));
    let bytes = fs::read(&path).unwrap();
    assert_eq!(
        image::guess_format(&bytes).unwrap(),
        image::ImageFormat::Png
    );
    image::load_from_memory(&bytes).unwrap();
    let source_hash = hash(&bytes);
    let mut channel = original.clone();
    channel.base_url = "https://api.daseinai.xyz".into();
    channel.image_generation_path = Some("/responses".into());
    channel.config.image_tool_model = Some("gpt-image-2".into());
    let request = ImageProviderRequest {
        model: "gpt-5.6-terra".into(),
        prompt: "将当前图片中模特的酒红色连衣裙改为白色蕾丝吊带裙，尽可能保持人物面容、姿势、背景、构图和光线不变。请使用 image_generation 工具返回修改后的图片。".into(),
        size: "1024x1024".into(), quality: ImageQuality::Low,
        output_format: ImageOutputFormat::Png, count: 1, send_output_format: false,
        route_policy: ImageRoutePolicy::HostedOnly,
        references: vec![ImageProviderReference {mime_type: "image/png".into(), bytes}],
    };
    let body = hosted_request_body(&request, "gpt-image-2", "png");
    let encoded = body["input"][0]["content"][1]["image_url"]
        .as_str()
        .unwrap()
        .strip_prefix("data:image/png;base64,")
        .unwrap();
    let wire_bytes = STANDARD.decode(encoded).unwrap();
    assert_eq!(wire_bytes, request.references[0].bytes);
    assert_eq!(hash(&wire_bytes), source_hash);
    let secret = crate::credentials::SecureCredentialService
        .channel_secret(&original.id)
        .unwrap();
    let provider = DaseinResponsesImageProvider::new(channel, secret).unwrap();
    let audit = json!({"action":"edit_existing_image","endpoint":"https://api.daseinai.xyz/responses","hostModel":request.model,"toolModel":"gpt-image-2","tool":"image_generation","size":request.size,"quality":"low","count":1,"assetId":asset_id,"imageBytes":wire_bytes.len(),"imageSha256":source_hash,"dataUrlDecodedEqualsAsset":true,"bodyFields":["model","store","instructions","input","tools","stream"],"toolFields":["type","model","size","quality","output_format","background","partial_images"],"contentType":"application/json","accept":"text/event-stream","userAgent":USER_AGENT_VALUE,"auth":"bearer (value omitted)","automaticRetries":0,"redirects":false,"startedAt":chrono::Utc::now().to_rfc3339()});
    // This marker cannot be overwritten: rerunning the test cannot silently spend again.
    let mut marker = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(evidence.join("attempt-1-started.json"))
        .expect("Attempt already consumed; do not retry");
    marker
        .write_all(serde_json::to_string_pretty(&audit).unwrap().as_bytes())
        .unwrap();
    marker.sync_all().unwrap();
    println!(
        "One authorized Hosted POST starting; input {} bytes, SHA256 {}",
        wire_bytes.len(),
        source_hash
    );
    let result = tauri::async_runtime::block_on(provider.generate(&request));
    let report = match result {
        Ok(result) => {
            assert_eq!(result.images.len(), 1);
            let bytes = &result.images[0].bytes;
            let decoded = image::load_from_memory(bytes);
            match decoded {
                Ok(image) => {
                    assert_ne!(hash(bytes), source_hash, "Returned original unchanged");
                    fs::write(evidence.join("attempt-1-output.png"), bytes).unwrap();
                    json!({"status":"IMAGE_RETURNED_REQUIRES_VISUAL_REVIEW","outputBytes":bytes.len(),"outputSha256":hash(bytes),"width":image.width(),"height":image.height(),"provider":serde_json::from_str::<Value>(&result.response_json_sanitized).unwrap(),"finishedAt":chrono::Utc::now().to_rfc3339()})
                }
                Err(_) => {
                    json!({"status":"FAIL","stage":"image_decode","outputBytes":bytes.len(),"outputSha256":hash(bytes)})
                }
            }
        }
        Err(error) => {
            json!({"status":"FAIL","error":error,"diagnostic":error.diagnostic,"finishedAt":chrono::Utc::now().to_rfc3339()})
        }
    };
    assert_eq!(hash(&fs::read(path).unwrap()), source_hash);
    fs::write(
        evidence.join("attempt-1-result.json"),
        serde_json::to_string_pretty(&report).unwrap(),
    )
    .unwrap();
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
    assert_ne!(
        report["status"], "FAIL",
        "Live result recorded; do not retry without evidence"
    );
}
