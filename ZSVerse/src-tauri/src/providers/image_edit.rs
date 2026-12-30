//! Explicit, single-image multipart candidate supplied by the user. Never falls back.
use super::{errors, vision, OpenAICompatibleImageProvider};
use crate::{
    error::AppError, image_generation::domain::ImageProviderResult,
    providers::channel::ProviderChannel,
};
pub const ENDPOINT: &str = "https://api.daseinai.xyz/images/edits";
pub const MODEL: &str = "gpt-image-2";
pub fn multipart(prompt: &str, image: &vision::VisionInput, boundary: &str) -> Vec<u8> {
    let mut body = Vec::new();
    for (name, value) in [("model", MODEL), ("prompt", prompt), ("n", "1")] {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    }
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"input.{}\"\r\nContent-Type: {}\r\n\r\n",image.mime.split('/').nth(1).unwrap_or("png"),image.mime).as_bytes());
    body.extend_from_slice(&image.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    body
}
pub async fn edit(
    channel: ProviderChannel,
    secret: String,
    prompt: &str,
    image: &vision::VisionInput,
) -> Result<ImageProviderResult, AppError> {
    send(ENDPOINT, channel, secret, prompt, image).await
}
async fn send(
    endpoint: &str,
    channel: ProviderChannel,
    secret: String,
    prompt: &str,
    image: &vision::VisionInput,
) -> Result<ImageProviderResult, AppError> {
    let boundary = format!("xianyu-{}", uuid::Uuid::new_v4());
    let body = multipart(prompt, image, &boundary);
    let builder = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never());
    #[cfg(test)]
    let builder = builder.no_proxy();
    let response = builder
        .build()
        .map_err(|_| vision::failure("VISION_NETWORK"))?
        .post(endpoint)
        .bearer_auth(&secret)
        .header(
            "Content-Type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .header("Accept", "application/json")
        .body(body)
        .send()
        .await
        .map_err(errors::map_image_network_error)?;
    if !response.status().is_success() {
        let mut e = errors::map_http_error_redacted(
            response,
            errors::UnauthorizedCode::InvalidApiKey,
            &[&secret, prompt],
        )
        .await;
        e.code = if matches!(e.http_status, Some(401 | 403)) {
            "IMAGE_EDIT_FAIL_PERMISSION"
        } else {
            "IMAGE_EDIT_FAILED"
        }
        .into();
        return Err(e);
    }
    OpenAICompatibleImageProvider::new(channel, secret)?
        .decode_response(response)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multipart_contains_exact_bytes_and_no_generation_tool() {
        let mut c = std::io::Cursor::new(vec![]);
        image::DynamicImage::new_rgb8(4, 4)
            .write_to(&mut c, image::ImageFormat::Png)
            .unwrap();
        let bytes = c.into_inner();
        let i = vision::image(bytes.clone()).unwrap();
        let body = multipart("把包改为蓝色", &i, "test-boundary");
        assert!(body.windows(bytes.len()).any(|w| w == bytes));
        let text = String::from_utf8_lossy(&body);
        assert!(text.contains("name=\"image\"; filename=\"input.png\""));
        assert!(text.contains("name=\"prompt\"\r\n\r\n把包改为蓝色"));
        assert!(!text.contains("image_generation"));
        assert!(!text.contains("name=\"quality\""));
        assert!(text.contains("name=\"n\"\r\n\r\n1"));
    }
    #[test]
    fn multipart_over_http_and_permission_error_preserve_request_id() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        let mut c = std::io::Cursor::new(vec![]);
        image::DynamicImage::new_rgb8(4, 4)
            .write_to(&mut c, image::ImageFormat::Png)
            .unwrap();
        let image = vision::image(c.into_inner()).unwrap();
        let original = image.bytes.clone();
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/images/edits", l.local_addr().unwrap());
        let h = std::thread::spawn(move || {
            let (mut stream, _) = l.accept().unwrap();
            let mut data = vec![];
            let mut buf = [0; 4096];
            loop {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                data.extend_from_slice(&buf[..n]);
                if let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&data[..end]);
                    let len = headers
                        .lines()
                        .find_map(|l| {
                            l.to_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|n| n.trim().parse::<usize>().ok())
                        })
                        .unwrap();
                    if data.len() >= end + 4 + len {
                        break;
                    }
                }
            }
            assert!(String::from_utf8_lossy(&data).starts_with("POST /images/edits "));
            assert!(data.windows(original.len()).any(|w| w == original));
            let body =
                r#"{"error":{"message":"当前分组无图片编辑权限","type":"permission_error"}}"#;
            write!(stream,"HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nX-Request-Id: edit-denied-1\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
            l.set_nonblocking(true).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(50));
            assert!(l.accept().is_err());
        });
        let paths = crate::paths::AppPaths::new(
            crate::database::test_data_root()
                .join(format!("edit-contract-{}", uuid::Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let channel = super::super::channel::ChannelRepository::new(&db)
            .create_from_template("daseinai_image")
            .unwrap();
        let e = tauri::async_runtime::block_on(send(
            &endpoint,
            channel,
            "fake-test-key".into(),
            "把包改成蓝色",
            &image,
        ))
        .unwrap_err();
        h.join().unwrap();
        assert_eq!(e.code, "IMAGE_EDIT_FAIL_PERMISSION");
        assert_eq!(e.http_status, Some(403));
        assert_eq!(e.request_id.as_deref(), Some("edit-denied-1"));
        assert!(e.provider_error.unwrap().message.contains("分组"));
    }
}
