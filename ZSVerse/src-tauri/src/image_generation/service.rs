use crate::{
    error::AppError,
    image_generation::{
        domain::{
            GeneratedImageFile, ImageFitMode, ImageGenerationInput, ImageGenerationRecord,
            ImageOutputFormat, ImageProviderRequest, ImageProviderResult, ProcessedImage,
        },
        repository::ImageGenerationRepository,
    },
    paths::AppPaths,
    providers::{channel::ProviderChannel, ImageGenerationProvider},
};
use image::{imageops, DynamicImage, GenericImageView, ImageFormat, Rgba, RgbaImage};
use rusqlite::Connection;
use std::{
    fs::{self, OpenOptions},
    io::{Cursor, Write},
    path::PathBuf,
};
use uuid::Uuid;

pub struct ImageGenerationPlan {
    pub id: String,
    pub input: ImageGenerationInput,
    pub request: ImageProviderRequest,
}

pub fn prepare_generation(
    connection: &Connection,
    input: ImageGenerationInput,
    channel: &ProviderChannel,
) -> Result<ImageGenerationPlan, AppError> {
    input.validate()?;
    validate_reference_capability(&input, channel)?;
    let references = load_reference_files(connection, &input, channel)?;
    let request = ImageProviderRequest {
        model: channel.default_model.clone(),
        prompt: input.provider_prompt(),
        size: input.size.clone(),
        quality: input.quality,
        output_format: input.output_format,
        count: input.count,
        send_output_format: channel.config.send_output_format,
        route_policy: input.route_policy,
        references,
    };
    let id = Uuid::new_v4().to_string();
    ImageGenerationRepository::new(connection).create_running(&id, &input, channel)?;
    Ok(ImageGenerationPlan { id, input, request })
}

fn validate_reference_capability(
    input: &ImageGenerationInput,
    channel: &ProviderChannel,
) -> Result<(), AppError> {
    if input.references.is_empty() {
        return Ok(());
    }
    if input.route_policy != crate::image_generation::domain::ImageRoutePolicy::HostedOnly {
        return Err(AppError::new(
            "REFERENCE_ROUTE_REQUIRED",
            "m3e.errors.referenceRouteRequired",
            None,
        ));
    }
    if !channel.capabilities.supports_reference_images || !channel.capabilities.supports_image_edits
    {
        return Err(AppError::new(
            "REFERENCE_IMAGES_UNSUPPORTED",
            "m3e.errors.referenceUnsupported",
            None,
        ));
    }
    if input.references.len() > usize::from(channel.capabilities.max_reference_images) {
        return Err(AppError::new(
            "REFERENCE_LIMIT_EXCEEDED",
            "m3e.errors.referenceLimit",
            Some(format!(
                "provider limit: {}",
                channel.capabilities.max_reference_images
            )),
        ));
    }
    Ok(())
}

fn load_reference_files(
    connection: &Connection,
    input: &ImageGenerationInput,
    channel: &ProviderChannel,
) -> Result<Vec<crate::image_generation::domain::ImageProviderReference>, AppError> {
    let mut references = Vec::with_capacity(input.references.len());
    for reference in &input.references {
        let (path, mime_type): (String, String) = connection
            .query_row(
                "SELECT local_path, mime_type FROM assets WHERE id = ?1 AND asset_type = 'image'",
                [&reference.asset_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "REFERENCE_ASSET_NOT_FOUND",
                    "m3e.errors.referenceAssetMissing",
                    None,
                ),
                other => other.into(),
            })?;
        if !channel
            .capabilities
            .supported_reference_mime_types
            .iter()
            .any(|supported| supported == &mime_type)
        {
            return Err(AppError::new(
                "REFERENCE_MIME_UNSUPPORTED",
                "m3e.errors.referenceMimeUnsupported",
                Some(mime_type),
            ));
        }
        let metadata = fs::metadata(&path).map_err(|_| {
            AppError::new(
                "REFERENCE_ASSET_NOT_FOUND",
                "m3e.errors.referenceAssetMissing",
                None,
            )
        })?;
        if !metadata.is_file() || metadata.len() == 0 || metadata.len() > 50 * 1024 * 1024 {
            return Err(AppError::new(
                "REFERENCE_FILE_INVALID",
                "m3e.errors.referenceFileInvalid",
                None,
            ));
        }
        references.push(crate::image_generation::domain::ImageProviderReference {
            mime_type,
            bytes: fs::read(path)?,
        });
    }
    Ok(references)
}

pub async fn request_images(
    provider: &dyn ImageGenerationProvider,
    plan: &ImageGenerationPlan,
) -> Result<ImageProviderResult, AppError> {
    provider.generate(&plan.request).await
}

pub fn persist_images(
    connection: &Connection,
    paths: &AppPaths,
    plan: &ImageGenerationPlan,
    provider_result: &ImageProviderResult,
) -> Result<ImageGenerationRecord, AppError> {
    let files = write_generated_files(paths, plan, provider_result)?;
    match ImageGenerationRepository::new(connection).complete(
        &plan.id,
        &provider_result.response_json_sanitized,
        &files,
    ) {
        Ok(record) => Ok(record),
        Err(error) => {
            cleanup_files(&files);
            Err(error)
        }
    }
}

pub fn fail_generation(
    connection: &Connection,
    generation_id: &str,
    error: &AppError,
) -> Result<(), AppError> {
    ImageGenerationRepository::new(connection).fail(generation_id, error)
}

fn write_generated_files(
    paths: &AppPaths,
    plan: &ImageGenerationPlan,
    provider_result: &ImageProviderResult,
) -> Result<Vec<GeneratedImageFile>, AppError> {
    let generation_root = paths.generated().join(&plan.id);
    let raw_directory = generation_root.join("raw");
    let final_directory = generation_root.join("final");
    fs::create_dir_all(&raw_directory)?;
    fs::create_dir_all(&final_directory)?;
    let mut files = Vec::with_capacity(provider_result.images.len());
    for (index, output) in provider_result.images.iter().enumerate() {
        let processed = match process_image(&output.bytes, output.delivery, &plan.input) {
            Ok(processed) => processed,
            Err(error) => {
                cleanup_files(&files);
                return Err(error);
            }
        };
        let source_format = image::guess_format(&output.bytes).map_err(|_| image_decode_error())?;
        let (raw_extension, _) = format_metadata(source_format)?;
        let stem = format!("{}-{}", index + 1, &Uuid::new_v4().to_string()[..8]);
        let raw_path = raw_directory.join(format!("{stem}.{raw_extension}"));
        let final_name = format!("{stem}.{}", processed.extension);
        let final_path = final_directory.join(&final_name);
        let raw_write = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&raw_path)
            .and_then(|mut file| file.write_all(&output.bytes));
        if let Err(error) = raw_write {
            cleanup_files(&files);
            return Err(error.into());
        }
        let final_destination = if processed.postprocessed || processed.bytes != output.bytes {
            if let Err(error) = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&final_path)
                .and_then(|mut file| file.write_all(&processed.bytes))
            {
                let _ = fs::remove_file(&raw_path);
                cleanup_files(&files);
                return Err(error.into());
            }
            final_path
        } else {
            raw_path.clone()
        };
        files.push(GeneratedImageFile {
            raw_path: raw_path.to_string_lossy().into_owned(),
            local_path: final_destination.to_string_lossy().into_owned(),
            original_name: final_name,
            mime_type: processed.mime_type,
            size_bytes: processed.bytes.len() as i64,
            actual_size: processed.actual_size,
            output_size: processed.output_size,
            postprocessed: processed.postprocessed,
            requested_size: plan.input.size.clone(),
            fit_mode: plan.input.post_process.fit_mode,
            delivery: processed.delivery,
        });
    }
    Ok(files)
}

fn process_image(
    bytes: &[u8],
    delivery: crate::image_generation::domain::ImageDelivery,
    input: &ImageGenerationInput,
) -> Result<ProcessedImage, AppError> {
    let source_format = image::guess_format(bytes).map_err(|_| image_decode_error())?;
    let source = image::load_from_memory(bytes).map_err(|_| image_decode_error())?;
    let (actual_width, actual_height) = source.dimensions();
    let (target_width, target_height) = input.validate()?;
    let image = if input.post_process.enforce_target_size {
        match input.post_process.fit_mode {
            ImageFitMode::None => source,
            ImageFitMode::Contain => contain(
                &source,
                target_width,
                target_height,
                input.post_process.upscale_if_smaller,
            ),
            ImageFitMode::CoverCenterCrop => cover(
                &source,
                target_width,
                target_height,
                input.post_process.upscale_if_smaller,
            )?,
        }
    } else {
        source
    };
    let (output_width, output_height) = image.dimensions();
    let requested_format = effective_output_format(input);
    let reencode = input.post_process.enforce_target_size || requested_format.is_some();
    let (output_bytes, format) = if reencode {
        let format = requested_format.unwrap_or(source_format);
        let mut cursor = Cursor::new(Vec::new());
        image
            .write_to(&mut cursor, format)
            .map_err(|_| post_process_error())?;
        (cursor.into_inner(), format)
    } else {
        (bytes.to_vec(), source_format)
    };
    let (extension, mime_type) = format_metadata(format)?;
    Ok(ProcessedImage {
        bytes: output_bytes,
        extension: extension.to_owned(),
        mime_type: mime_type.to_owned(),
        actual_size: format!("{actual_width}x{actual_height}"),
        output_size: format!("{output_width}x{output_height}"),
        postprocessed: reencode,
        delivery,
    })
}

fn contain(source: &DynamicImage, width: u32, height: u32, upscale: bool) -> DynamicImage {
    let (source_width, source_height) = source.dimensions();
    let scale = (width as f64 / source_width as f64)
        .min(height as f64 / source_height as f64)
        .min(if upscale { f64::MAX } else { 1.0 });
    let resized_width = (source_width as f64 * scale).round().max(1.0) as u32;
    let resized_height = (source_height as f64 * scale).round().max(1.0) as u32;
    let resized = source.resize_exact(
        resized_width,
        resized_height,
        imageops::FilterType::Lanczos3,
    );
    let mut canvas = RgbaImage::from_pixel(width, height, Rgba([255, 255, 255, 255]));
    imageops::overlay(
        &mut canvas,
        &resized,
        i64::from((width - resized_width) / 2),
        i64::from((height - resized_height) / 2),
    );
    DynamicImage::ImageRgba8(canvas)
}

fn cover(
    source: &DynamicImage,
    width: u32,
    height: u32,
    upscale: bool,
) -> Result<DynamicImage, AppError> {
    let (source_width, source_height) = source.dimensions();
    let scale = (width as f64 / source_width as f64).max(height as f64 / source_height as f64);
    if scale > 1.0 && !upscale {
        return Err(AppError::new(
            "SIZE_MISMATCH",
            "m3.errors.sizeMismatch",
            Some("Cover crop requires upscaling for the requested target size".to_owned()),
        ));
    }
    let resized_width = (source_width as f64 * scale).ceil() as u32;
    let resized_height = (source_height as f64 * scale).ceil() as u32;
    let resized = source.resize_exact(
        resized_width,
        resized_height,
        imageops::FilterType::Lanczos3,
    );
    Ok(resized.crop_imm(
        (resized_width - width) / 2,
        (resized_height - height) / 2,
        width,
        height,
    ))
}

fn effective_output_format(input: &ImageGenerationInput) -> Option<ImageFormat> {
    let format = match input.post_process.output_format {
        ImageOutputFormat::Auto => input.output_format,
        explicit => explicit,
    };
    match format {
        ImageOutputFormat::Auto => None,
        ImageOutputFormat::Png => Some(ImageFormat::Png),
        ImageOutputFormat::Jpeg => Some(ImageFormat::Jpeg),
        ImageOutputFormat::Webp => Some(ImageFormat::WebP),
    }
}

fn format_metadata(format: ImageFormat) -> Result<(&'static str, &'static str), AppError> {
    match format {
        ImageFormat::Png => Ok(("png", "image/png")),
        ImageFormat::Jpeg => Ok(("jpg", "image/jpeg")),
        ImageFormat::WebP => Ok(("webp", "image/webp")),
        _ => Err(AppError::new(
            "IMAGE_DECODE_FAILED",
            "m3.errors.imageDecodeFailed",
            Some("Only PNG, JPEG, and WebP outputs are supported".to_owned()),
        )),
    }
}

fn cleanup_files(files: &[GeneratedImageFile]) {
    for file in files {
        let _ = fs::remove_file(PathBuf::from(&file.local_path));
        if file.raw_path != file.local_path {
            let _ = fs::remove_file(PathBuf::from(&file.raw_path));
        }
    }
}

fn image_decode_error() -> AppError {
    AppError::new("IMAGE_DECODE_FAILED", "m3.errors.imageDecodeFailed", None)
}

fn post_process_error() -> AppError {
    AppError::new("POST_PROCESS_FAILED", "m3.errors.postProcessFailed", None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image_generation::domain::{ImageDelivery, ImagePostProcessOptions, ImageQuality};

    fn input(fit_mode: ImageFitMode) -> ImageGenerationInput {
        ImageGenerationInput {
            provider_channel_id: None,
            source_product_id: None,
            source_generation_id: None,
            prompt: "A clean product image".to_owned(),
            avoid_elements: String::new(),
            size: "200x300".to_owned(),
            quality: ImageQuality::High,
            output_format: ImageOutputFormat::Png,
            count: 1,
            route_policy: crate::image_generation::domain::ImageRoutePolicy::DirectOnly,
            references: Vec::new(),
            post_process: ImagePostProcessOptions {
                enforce_target_size: true,
                fit_mode,
                upscale_if_smaller: true,
                output_format: ImageOutputFormat::Png,
            },
        }
    }

    fn source_png() -> Vec<u8> {
        let image =
            DynamicImage::ImageRgba8(RgbaImage::from_pixel(100, 100, Rgba([20, 30, 40, 255])));
        let mut cursor = Cursor::new(Vec::new());
        image.write_to(&mut cursor, ImageFormat::Png).unwrap();
        cursor.into_inner()
    }

    #[test]
    fn contain_and_cover_produce_the_requested_dimensions() {
        for mode in [ImageFitMode::Contain, ImageFitMode::CoverCenterCrop] {
            let processed =
                process_image(&source_png(), ImageDelivery::Base64, &input(mode)).unwrap();
            assert_eq!(processed.actual_size, "100x100");
            assert_eq!(processed.output_size, "200x300");
            assert!(processed.postprocessed);
        }
    }

    #[test]
    fn cover_rejects_required_upscale_when_disabled() {
        let mut input = input(ImageFitMode::CoverCenterCrop);
        input.post_process.upscale_if_smaller = false;
        let error = process_image(&source_png(), ImageDelivery::Base64, &input).unwrap_err();
        assert_eq!(error.code, "SIZE_MISMATCH");
    }
}
