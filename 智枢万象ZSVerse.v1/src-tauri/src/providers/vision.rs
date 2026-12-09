//! Explicit Dasein vision contract, verified once on 2026-10-26. No image tool or fallback.
use super::errors;
use crate::error::AppError;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::time::Duration;

pub const ENDPOINT: &str = "https://api.daseinai.xyz/responses";
pub const MODEL: &str = "gpt-5.5";
pub const MAX_BYTES: usize = 5 * 1024 * 1024;
pub fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub struct VisionInput {
    pub bytes: Vec<u8>,
    pub mime: String,
    pub sha256: String,
}
impl std::fmt::Debug for VisionInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VisionInput")
            .field("byte_count", &self.bytes.len())
            .field("mime", &self.mime)
            .finish()
    }
}
pub fn image(bytes: Vec<u8>) -> Result<VisionInput, AppError> {
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(failure("VISION_IMAGE_LIMIT"));
    }
    let format = image::guess_format(&bytes).map_err(|_| failure("VISION_IMAGE_INVALID"))?;
    let mime = match format {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::WebP => "image/webp",
        _ => return Err(failure("VISION_IMAGE_INVALID")),
    };
    let mut reader = image::ImageReader::with_format(std::io::Cursor::new(&bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    reader
        .decode()
        .map_err(|_| failure("VISION_IMAGE_INVALID"))?;
    Ok(VisionInput {
        sha256: sha256(&bytes),
        bytes,
        mime: mime.into(),
    })
}
pub fn body(prompt: &str, input: &VisionInput) -> Result<Value, AppError> {
    if prompt.trim().is_empty() || prompt.chars().count() > 8000 {
        return Err(failure("VISION_CONTEXT_LIMIT"));
    }
    Ok(json!({"model":MODEL,"input":[{"role":"user","content":[
        {"type":"input_text","text":prompt},
        {"type":"input_image","image_url":format!("data:{};base64,{}",input.mime,STANDARD.encode(&input.bytes)),"detail":"auto"}
    ]}]}))
}
pub fn failure(code: &str) -> AppError {
    AppError::new(code, "vision.failed", None)
}

pub async fn ask(secret: &str, prompt: &str, input: &VisionInput) -> Result<String, AppError> {
    send(
        ENDPOINT,
        secret,
        prompt,
        Some(input),
        Duration::from_secs(180),
    )
    .await
}
#[cfg(test)]
pub(crate) async fn ask_mock(
    endpoint: &str,
    prompt: &str,
    input: &VisionInput,
) -> Result<String, AppError> {
    assert!(endpoint.starts_with("http://127.0.0.1:"));
    send(
        endpoint,
        "fake-test-key",
        prompt,
        Some(input),
        Duration::from_secs(2),
    )
    .await
}
async fn send(
    endpoint: &str,
    secret: &str,
    prompt: &str,
    input: Option<&VisionInput>,
    timeout: Duration,
) -> Result<String, AppError> {
    let payload = match input {
        Some(i) => body(prompt, i)?,
        None => text_body(prompt)?,
    };
    let builder = reqwest::Client::builder()
        .timeout(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never());
    #[cfg(test)]
    let builder = builder.no_proxy();
    let client = builder.build().map_err(|_| failure("VISION_NETWORK"))?;
    let mut response = client
        .post(endpoint)
        .bearer_auth(secret)
        .header("Accept", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(network)?;
    if !response.status().is_success() {
        let mut error = errors::map_http_error_redacted(
            response,
            errors::UnauthorizedCode::InvalidApiKey,
            &[
                secret,
                prompt,
                payload["input"][0]["content"][1]["image_url"]
                    .as_str()
                    .unwrap_or(""),
            ],
        )
        .await;
        error.code = "VISION_HTTP_ERROR".into();
        return Err(error);
    }
    if !response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|s| {
            s.split(';')
                .next()
                .is_some_and(|t| t.trim() == "application/json")
        })
    {
        return Err(failure("VISION_INVALID_RESPONSE"));
    }
    let http_status = response.status().as_u16();
    let request_id = errors::request_id_from_headers(response.headers());
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > 2_000_000 {
            return Err(failure("VISION_INVALID_RESPONSE"));
        }
        bytes.extend_from_slice(&chunk);
    }
    let value: Value =
        serde_json::from_slice(&bytes).map_err(|_| failure("VISION_INVALID_RESPONSE"))?;
    let answer = parse(&value)?;
    if let Some(logger) = evidence_logger() {
        logger.event("INFO",&format!("responses_completed {}",json!({"httpStatus":http_status,"requestId":request_id,"model":MODEL,"imageSha256":input.map(|i|&i.sha256),"imageBytes":input.map(|i|i.bytes.len()),"usage":value.get("usage").map(|u|json!({"input_tokens":u.get("input_tokens"),"output_tokens":u.get("output_tokens"),"total_tokens":u.get("total_tokens")}))})));
    }
    Ok(answer)
}
fn evidence_logger() -> Option<crate::logging::AppLogger> {
    option_env!("XIANYU_FRESH_ACCEPTANCE_ROOT")
        .and_then(|p| crate::logging::AppLogger::new(crate::paths::AppPaths::new(p).logs()).ok())
}
pub fn text_body(prompt: &str) -> Result<Value, AppError> {
    if prompt.trim().is_empty() || prompt.chars().count() > 8000 {
        return Err(failure("VISION_CONTEXT_LIMIT"));
    }
    Ok(
        json!({"model":MODEL,"input":[{"role":"user","content":[{"type":"input_text","text":prompt}]}]}),
    )
}
pub async fn chat(secret: &str, prompt: &str) -> Result<String, AppError> {
    send(ENDPOINT, secret, prompt, None, Duration::from_secs(180)).await
}

fn network(error: reqwest::Error) -> AppError {
    failure(if error.is_timeout() {
        "VISION_TIMEOUT"
    } else {
        "VISION_NETWORK"
    })
}
fn parse(value: &Value) -> Result<String, AppError> {
    if value.get("error").is_some_and(|e| !e.is_null())
        || value
            .get("status")
            .and_then(Value::as_str)
            .is_some_and(|s| s != "completed")
    {
        return Err(failure("VISION_INVALID_RESPONSE"));
    }
    let text = value
        .get("output_text")
        .and_then(Value::as_str)
        .map(String::from)
        .unwrap_or_else(|| {
            value
                .get("output")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .flat_map(|o| {
                    o.get("content")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                })
                .filter(|c| c.get("type").and_then(Value::as_str) == Some("output_text"))
                .filter_map(|c| c.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n")
        });
    if text.trim().is_empty() || text.len() > 100_000 {
        return Err(failure("VISION_INVALID_RESPONSE"));
    }
    Ok(text)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };
    fn fixture() -> VisionInput {
        let mut c = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(4, 4)
            .write_to(&mut c, image::ImageFormat::Png)
            .unwrap();
        image(c.into_inner()).unwrap()
    }
    pub(crate) fn server(
        status: u16,
        response: String,
        delay: Duration,
    ) -> (String, thread::JoinHandle<Value>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/responses", l.local_addr().unwrap());
        let h = thread::spawn(move || {
            let (mut s, _) = l.accept().unwrap();
            s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut data = vec![];
            let mut buf = [0; 4096];
            let (end, len) = loop {
                let n = s.read(&mut buf).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&buf[..n]);
                if let Some(i) = data.windows(4).position(|v| v == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&data[..i]);
                    assert!(header.starts_with("POST /responses "));
                    let len = header
                        .lines()
                        .find_map(|s| {
                            s.to_lowercase()
                                .strip_prefix("content-length:")
                                .map(|x| x.trim().parse::<usize>().unwrap())
                        })
                        .unwrap();
                    break (i + 4, len);
                }
            };
            while data.len() < end + len {
                let n = s.read(&mut buf).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&buf[..n]);
            }
            thread::sleep(delay);
            let _=write!(s,"HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nX-Request-Id: vision-mock\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",response.len(),response);
            drop(s);
            l.set_nonblocking(true).unwrap();
            thread::sleep(Duration::from_millis(80));
            assert!(l.accept().is_err(), "unexpected retry");
            serde_json::from_slice(&data[end..end + len]).unwrap()
        });
        (endpoint, h)
    }
    #[test]
    fn ordinary_chat_uses_responses_without_images_or_tools() {
        let b = text_body("你好").unwrap();
        assert_eq!(b["model"], "gpt-5.5");
        assert_eq!(b["input"][0]["content"].as_array().unwrap().len(), 1);
        assert!(b.get("tools").is_none());
        assert!(!b.to_string().contains("input_image"));
        let(endpoint,h)=tests::server(200,json!({"output":[{"content":[{"type":"output_text","text":"你好，真实本地 HTTP Mock"}]}]}).to_string(),Duration::ZERO);
        let answer = tauri::async_runtime::block_on(send(
            &endpoint,
            "fake-test-key",
            "你好",
            None,
            Duration::from_secs(2),
        ))
        .unwrap();
        assert!(answer.starts_with("你好"));
        let actual = h.join().unwrap();
        assert_eq!(actual, b);
    }
    #[test]
    fn actual_http_image_bytes_and_text_contract() {
        let input = fixture();
        let (url,h)=server(200,json!({"status":"completed","output":[{"content":[{"type":"output_text","text":"本地 Mock 文字"}]}]}).to_string(),Duration::ZERO);
        assert_eq!(
            tauri::async_runtime::block_on(send(
                &url,
                "fake-test-key",
                "描述图片",
                Some(&input),
                Duration::from_secs(2)
            ))
            .unwrap(),
            "本地 Mock 文字"
        );
        let p = h.join().unwrap();
        assert_eq!(p, body("描述图片", &input).unwrap());
        assert!(p.get("tools").is_none());
        let raw = STANDARD
            .decode(
                p["input"][0]["content"][1]["image_url"]
                    .as_str()
                    .unwrap()
                    .split(',')
                    .nth(1)
                    .unwrap(),
            )
            .unwrap();
        assert_eq!(raw, input.bytes);
        assert_eq!(sha256(&raw), input.sha256);
    }
    #[test]
    fn errors_are_redacted_no_retry_and_no_fallback() {
        for status in [400, 401, 403, 429, 500, 307] {
            let (url,h)=server(status,json!({"error":{"type":"invalid_request_error","message":"视觉权限拒绝 fake-test-key"}}).to_string(),Duration::ZERO);
            let e = tauri::async_runtime::block_on(send(
                &url,
                "fake-test-key",
                "question",
                Some(&fixture()),
                Duration::from_secs(2),
            ))
            .unwrap_err();
            assert_eq!(e.http_status, Some(status));
            assert_eq!(e.code, "VISION_HTTP_ERROR");
            assert!(!serde_json::to_string(&e).unwrap().contains("fake-test-key"));
            h.join().unwrap();
        }
        let (url, h) = server(200, "{}".into(), Duration::from_millis(180));
        let e = tauri::async_runtime::block_on(send(
            &url,
            "fake-test-key",
            "question",
            Some(&fixture()),
            Duration::from_millis(50),
        ))
        .unwrap_err();
        assert_eq!(e.code, "VISION_TIMEOUT");
        h.join().unwrap();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/responses", l.local_addr().unwrap());
        let closed = thread::spawn(move || {
            let (mut stream, _) = l.accept().unwrap();
            let mut buf = [0; 1024];
            let _ = stream.read(&mut buf);
            stream.shutdown(std::net::Shutdown::Both).unwrap();
        });
        assert_eq!(
            tauri::async_runtime::block_on(send(
                &url,
                "fake-test-key",
                "question",
                Some(&fixture()),
                Duration::from_secs(3)
            ))
            .unwrap_err()
            .code,
            "VISION_NETWORK"
        );
        closed.join().unwrap();
    }
    #[test]
    fn invalid_images_and_non_answers_are_not_success() {
        assert!(image(vec![0, 1, 2]).is_err());
        assert!(image(vec![0; MAX_BYTES + 1]).is_err());
        for v in [
            json!({}),
            json!({"status":"incomplete","output_text":"partial"}),
            json!({"output":[{"type":"image_generation_call","result":"AA=="}]}),
        ] {
            assert!(parse(&v).is_err());
        }
    }
}
