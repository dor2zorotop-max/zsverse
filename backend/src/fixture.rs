//! Loopback-only synthetic upstream. Never implements a live provider fallback.
use axum::{
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::post,
    Json, Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
#[derive(Clone)]
pub struct Fixture {
    pub secret: String,
    pub calls: Arc<AtomicUsize>,
}
pub fn router(secret: String, calls: Arc<AtomicUsize>) -> Router {
    Router::new()
        .route("/images/generations", post(generate))
        .route("/images/edits", post(edit))
        .route("/responses", post(respond))
        .layer(axum::extract::DefaultBodyLimit::max(7 * 1024 * 1024))
        .with_state(Fixture { secret, calls })
}
fn authorized(s: &Fixture, h: &HeaderMap) -> bool {
    h.get("authorization")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == format!("Bearer {}", s.secret))
}
fn output(v: Value) -> axum::response::Response {
    (
        [("x-request-id", uuid::Uuid::new_v4().to_string())],
        Json(v),
    )
        .into_response()
}
fn images(size: &str, n: u64, edited: bool) -> Value {
    let (w, h) = size.split_once('x').unwrap_or(("1024", "1024"));
    let w = w.parse::<u32>().unwrap_or(1024).min(1536);
    let h = h.parse::<u32>().unwrap_or(1024).min(1536);
    let data: Vec<_> = (0..n.min(4))
        .map(|i| {
            let im = image::RgbImage::from_fn(w, h, |x, y| {
                image::Rgb([
                    ((x / 8 + i as u32 * 30) % 256) as u8,
                    ((y / 8) % 256) as u8,
                    if edited { 180 } else { 80 },
                ])
            });
            let mut bytes = std::io::Cursor::new(Vec::new());
            im.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
            json!({"b64_json":STANDARD.encode(bytes.into_inner())})
        })
        .collect();
    json!({"data":data,"usage":{"input_tokens":10,"output_tokens":20}})
}
async fn generate(
    State(s): State<Fixture>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> axum::response::Response {
    if !authorized(&s, &h) {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    s.calls.fetch_add(1, Ordering::SeqCst);
    if v["prompt"]
        .as_str()
        .unwrap_or("")
        .contains("[fixture-unknown]")
    {
        return StatusCode::GATEWAY_TIMEOUT.into_response();
    }
    output(images(
        v["size"].as_str().unwrap_or("1024x1024"),
        v["n"].as_u64().unwrap_or(1),
        false,
    ))
}
async fn edit(State(s): State<Fixture>, h: HeaderMap, b: Bytes) -> axum::response::Response {
    if !authorized(&s, &h) {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    s.calls.fetch_add(1, Ordering::SeqCst);
    let text = String::from_utf8_lossy(&b);
    if !text.contains("name=\"image\"") || !text.contains("Content-Type: image/png") {
        return StatusCode::BAD_REQUEST.into_response();
    }
    let size = text
        .split("name=\"size\"\r\n\r\n")
        .nth(1)
        .and_then(|v| v.split("\r\n").next())
        .unwrap_or("1024x1024");
    output(images(size, 1, true))
}
async fn respond(
    State(s): State<Fixture>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> axum::response::Response {
    if !authorized(&s, &h) {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    s.calls.fetch_add(1, Ordering::SeqCst);
    let input = v["input"].as_str().unwrap_or("");
    if input.contains("[fixture-unknown]") {
        return StatusCode::GATEWAY_TIMEOUT.into_response();
    }
    let text = if v.get("instructions").is_some() {
        let payload: Value = serde_json::from_str(input).unwrap_or(json!({}));
        let posts:Vec<_>=(0..payload["count"].as_u64().unwrap_or(1).min(10)).map(|i|json!({"title":format!("测试商品文案{}",i+1),"titleOptions":[format!("测试商品文案{}",i+1),format!("另一测试标题{}",i+1)],"body":format!("这是第{}篇本地模拟上游返回的商品介绍，不是真实AI生成。",i+1),"tags":"测试,本地","sellingPoints":"用于验证完整文案保存流程","imageSuggestion":"展示商品实物"})).collect();
        json!({"posts":posts}).to_string()
    } else if v["input"].is_array() {
        "已接收实际图片字节。这是本地模拟图片理解结果，不代表真实模型识别。".into()
    } else {
        "本地模拟文字回复，用于验证任务、账本与历史保存。".into()
    };
    output(
        json!({"output":[{"content":[{"type":"output_text","text":text}]}],"usage":{"input_tokens":10,"output_tokens":20}}),
    )
}
