use super::*;
use crate::providers::{channel::ChannelRepository, image_edit, vision};
pub fn validate_change(original: &[u8], result: &[u8]) -> Result<(), AppError> {
    let decode = |bytes: &[u8]| -> Result<image::DynamicImage, AppError> {
        let mut reader = image::ImageReader::new(Cursor::new(bytes))
            .with_guessed_format()
            .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))?;
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(8192);
        limits.max_image_height = Some(8192);
        limits.max_alloc = Some(128 * 1024 * 1024);
        reader.limits(limits);
        reader
            .decode()
            .map_err(|_| AppError::new("IMAGE_CORRUPT", "image.corrupt", None))
    };
    let a = decode(original)?;
    let b = decode(result)?;
    // Also catches identical pixels re-encoded with different compression/metadata.
    if original == result || a.to_rgba8() == b.to_rgba8() {
        return Err(AppError::new(
            "IMAGE_EDIT_UNCHANGED",
            "image.unchanged",
            None,
        ));
    }
    Ok(()) // Pixel changes are not proof of semantic editing correctness.
}
pub async fn execute(
    state: &AppState,
    root: &std::path::Path,
    turn: &str,
    input: &image_chat::SendInput,
    secret: &str,
    image: &vision::VisionInput,
) -> Result<Vec<LibraryImage>, AppError> {
    let channel = {
        let g = state.runtime.lock();
        let c = g.as_ref().ok_or_else(AppError::runtime_required)?;
        ChannelRepository::new(&c.connection).resolve_default_ai_channel()?
    };
    let result = image_edit::edit(channel, secret.into(), &input.text, image).await?;
    if result.images.len() != 1 {
        return Err(AppError::new("IMAGE_COUNT_MISMATCH", "image.invalid", None));
    }
    validate_change(&image.bytes, &result.images[0].bytes)?;
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if c.paths.root() != root {
        return Err(AppError::runtime_required());
    }
    c.logger.event("INFO",&format!("image_edit_completed {}",serde_json::json!({"endpoint":image_edit::ENDPOINT,"model":image_edit::MODEL,"inputSha256":image.sha256,"inputBytes":image.bytes.len(),"response":result.response_json_sanitized})));
    generation::persist_for_turn(
        &c.connection,
        &c.paths,
        "",
        result,
        workflow::ImageMetadata {
            source: "ai".into(),
            prompt: input.text.clone(),
            parent_id: input.image_ids.first().cloned(),
            ..Default::default()
        },
        Some(turn),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_original_bytes_reencoded_pixels_and_invalid_output() {
        let a = image::DynamicImage::new_rgb8(12, 16);
        let mut png = Cursor::new(vec![]);
        a.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let mut bmp = Cursor::new(vec![]);
        image::DynamicImage::ImageRgba8(a.to_rgba8())
            .write_to(&mut bmp, image::ImageFormat::Png)
            .unwrap();
        assert_ne!(png.get_ref(), bmp.get_ref());
        for bytes in [png.get_ref(), bmp.get_ref()] {
            assert_eq!(
                validate_change(png.get_ref(), bytes).unwrap_err().code,
                "IMAGE_EDIT_UNCHANGED"
            );
        }
        assert!(validate_change(png.get_ref(), b"not an image").is_err());
        let mut b = a.to_rgb8();
        b.put_pixel(3, 4, image::Rgb([255, 0, 0]));
        let mut changed = Cursor::new(vec![]);
        b.write_to(&mut changed, image::ImageFormat::Png).unwrap();
        validate_change(png.get_ref(), changed.get_ref()).unwrap();
    }
}

pub async fn execute_managed(
    state: &AppState,
    root: &std::path::Path,
    turn: &str,
    input: &image_chat::SendInput,
    image: &vision::VisionInput,
) -> Result<Vec<LibraryImage>, AppError> {
    use crate::image_generation::domain::{
        ImageDelivery, ImageProviderOutput, ImageProviderResult,
    };
    use base64::Engine;
    let aspect = input
        .generation
        .as_ref()
        .and_then(|g| g.options.as_ref())
        .map(|o| o.aspect.as_str())
        .unwrap_or("1:1");
    let size = generation::dimensions(aspect)?;
    let result = crate::billing::client::managed_execute("image_edit", &input.request_id,
        serde_json::json!({"origin":"workbench","prompt":input.text,"n":1,"size":size,"quality":generation::managed_quality(input.generation.as_ref().and_then(|g|g.options.as_ref())),"referenceBase64":super::vision_chat::managed_reference(image)?})).await?;
    let images = result["images"]
        .as_array()
        .filter(|v| v.len() == 1)
        .ok_or_else(|| AppError::invalid_input("编辑结果必须为一张图片"))?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(images[0]["base64"].as_str().unwrap_or(""))
        .map_err(|_| AppError::invalid_input("原图解码失败"))?;
    if vision::sha256(&bytes) != images[0]["sha256"].as_str().unwrap_or("") {
        return Err(AppError::invalid_input("原图校验不一致"));
    }
    validate_change(&image.bytes, &bytes)?;
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if c.paths.root() != root {
        return Err(AppError::runtime_required());
    }
    generation::persist_for_turn(&c.connection, &c.paths, "", ImageProviderResult {
        images: vec![ImageProviderOutput { bytes, delivery: ImageDelivery::Base64 }],
        response_json_sanitized: serde_json::json!({"billing":result["billing"],"simulated":result["simulated"],"requestedParameters":result["requestedParameters"]}).to_string()
    }, workflow::ImageMetadata { source: if result["simulated"]==true {"mock"} else {"ai"}.into(), prompt:input.text.clone(), parent_id:input.image_ids.first().cloned(), aspect:Some(aspect.into()), ..Default::default() }, Some(turn))
}
