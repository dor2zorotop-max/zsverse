mod acquisition;
mod ai;
mod app_mode;
mod assets;
pub mod billing;
mod bootstrap;
mod browser;
mod chat;
mod chat_picker;
mod local_library;
mod commands;
mod creator_prefill;
mod credentials;
mod daily_operations;
mod database;
mod discovery;
mod error;
mod folders;
mod image_generation;
mod logging;
mod models;
mod mvp;
mod mvp_discovery;
mod mvp_library;
mod paths;
mod performance;
mod platform_status;
mod product_images;
mod providers;
mod publishing;
mod rehearsal;
mod repositories;
mod research;
mod social_publishing;
mod state;
mod storage;
mod templates;

use state::AppState;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Fail closed before loading the user's bootstrap pointer.
    if let Err(error) = crate::rehearsal::root() {
        if let Some(root) = std::env::var_os("XIANYU_RC_DATA_ROOT") {
            let path = std::path::PathBuf::from(root);
            let _ = std::fs::create_dir_all(&path);
            let _ = std::fs::write(
                path.join("rc-startup-error.txt"),
                format!("rehearsal: {}\n{:?}", error, error),
            );
        }
        panic!("invalid RC rehearsal directory: {error}");
    }
    let app_state = AppState::load();
    let webview_data_directory = match app_state.webview_data_directory() {
        Ok(path) => path,
        Err(error) => {
            if let Some(root) = std::env::var_os("XIANYU_RC_DATA_ROOT") {
                let path = std::path::PathBuf::from(root);
                let _ = std::fs::create_dir_all(&path);
                let _ = std::fs::write(
                    path.join("rc-startup-error.txt"),
                    format!("webview: {}\n{:?}", error, error),
                );
            }
            panic!("failed to prepare the WebView2 data directory: {error}");
        }
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg("--autostart")
                .build(),
        )
        .manage(app_state)
        .manage(chat_picker::PendingDrop::default())
        .on_window_event(chat_picker::record_drop)
        .setup(move |app| {
            let mode = app_mode::current();
            let title = if mode == app_mode::Mode::Production {
                "智枢万象 ZSVerse".to_owned()
            } else {
                format!(
                    "智枢万象 ZSVerse · {} · {}",
                    option_env!("VITE_APP_VERSION").unwrap_or(env!("CARGO_PKG_VERSION")),
                    mode.label()
                )
            };
            tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title(title)
            .inner_size(1280.0, 800.0)
            .min_inner_size(800.0, 600.0)
            .background_color(tauri::window::Color(9, 19, 33, 255))
            .center()
            .resizable(true)
            .fullscreen(false)
            .data_directory(webview_data_directory.clone())
            .build()?;

            let launched_by_autostart = std::env::args().any(|arg| arg == "--autostart");
            if launched_by_autostart && app.state::<AppState>().launch_minimized() {
                if let Some(window) = app.get_webview_window("main") {
                    window.hide()?;
                }
            }
            Ok(())
        })
        .invoke_handler(|invoke| {
            if invoke.message.webview_ref().label() != "main"
                || !app_mode::current().command_allowed(invoke.message.command())
            {
                invoke.resolver.reject(app_mode::disabled());
                return true;
            }
            let handler: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                billing::billing_status,
                billing::client::billing_connect_test,
                billing::client::billing_connect_cloud,
                billing::client::billing_admin_test_login,
                billing::client::billing_restore_cloud,
                billing::client::billing_phone,
                billing::client::billing_email,
                billing::client::billing_alipay,
                billing::client::billing_disconnect,
                billing::client::billing_snapshot,
                billing::client::billing_account_request,
                billing::client::billing_wallet_request,
                billing::client::billing_open_nowpay,
                billing::client::platform_request,
                creator_prefill::prefill_publish_platform,
                billing::client::workspace_list_drafts,
                billing::client::workspace_list_all,
                billing::client::workspace_save_entry,
            billing::client::workspace_list_assets,
            billing::client::workspace_read_asset,
            billing::client::workspace_upload_asset,
            billing::client::workspace_delete_asset,
                billing::client::workspace_upload_draft,
                billing::client::workspace_import_draft,
                billing::client::workspace_list_templates,
                billing::client::workspace_upload_template,
                billing::client::workspace_import_template,
                billing::client::platform_open_source,
                billing::client::billing_admin_request,
                billing::client::billing_export_mock_image,
                mvp_library::download::image_download_name,
                mvp_library::download::download_image,
                mvp_library::download::download_images,
                mvp_library::workflow::import_workflow_images,
                mvp_library::workflow::save_image_to_library,
                mvp_library::workflow::set_image_purpose,
                mvp_library::workflow::rename_workflow_image,
                mvp_library::workflow::copy_workflow_image,
                mvp_library::workflow::export_draft_package,
                mvp_library::workflow::draft_publication_records,
                mvp_library::workflow::open_publish_platform,
                mvp_library::list_templates,
                mvp_library::save_template,
                mvp_library::delete_template,
                mvp_library::template_to_draft,
                mvp_library::list_images,
                mvp_library::import_image,
                mvp_library::image_preview,
                mvp_library::reference_file_preview,
                chat_picker::pick_chat_attachments,
                local_library::local_library,
                local_library::save_library_zip,
                chat_picker::upload_chat_attachment,
                mvp_library::link_image,
                mvp_library::delete_image,
                mvp_library::generation::mvp_image_capability,
                mvp_library::image_config::mvp_save_image_config,
                mvp_library::generation::mvp_generate_image,
                mvp_library::image_chat::image_chat_list,
                mvp_library::image_chat::image_chat_create,
                mvp_library::image_chat::image_chat_rename,
                mvp_library::image_chat::image_chat_delete,
                mvp_library::image_chat::image_chat_send,
                mvp_library::chat_tasks::image_chat_cancel,
                mvp_library::vision_chat::image_chat_vision_capability,
                commands::read_discovery_source,
                commands::resolve_default_ai_channel,
                commands::open_local_folder,
                commands::detect_platform_status,
                commands::open_platform,
                commands::bootstrap_status,
                commands::validate_data_root,
                commands::initialize_app,
                commands::get_settings,
                commands::set_language,
                commands::update_models,
                commands::set_launch_minimized,
                commands::create_chat_session,
                commands::list_chat_sessions,
                commands::get_chat_session,
                commands::rename_chat_session,
                commands::archive_chat_session,
                commands::list_archived_chat_sessions,
                commands::restore_chat_session,
                commands::delete_chat_session,
                commands::send_chat_message,
                commands::regenerate_chat_message,
                commands::add_chat_attachment,
                commands::list_products,
                commands::get_product,
                commands::save_product,
                commands::add_acquisition_candidate,
                commands::edit_acquisition_candidate,
                commands::list_today_acquisition_candidates,
                commands::get_acquisition_draft,
                commands::list_acquisition_drafts,
                commands::get_social_content_detail,
                commands::save_social_content,
                commands::link_social_post_asset,
                commands::create_social_post,
                commands::get_social_post,
                commands::list_social_publish_posts,
                commands::publishing_capabilities,
                commands::get_social_publish_post,
                commands::transition_social_publish,
                commands::record_social_publication,
                commands::set_social_publish_asset,
                commands::export_social_publish_package,
                commands::get_social_export_directory,
                commands::list_social_posts,
                commands::update_social_post,
                commands::select_social_post_title_variant,
                commands::add_social_post_title_variant,
                commands::list_acquisition_content_items,
                commands::list_content_templates,
                commands::save_content_template,
                commands::delete_content_template,
                commands::list_template_libraries,
                commands::save_template_library,
                commands::delete_template_library,
                commands::copy_content_template,
                commands::create_research_session,
                commands::preview_research_execution,
                commands::execute_research,
                commands::test_research_channel_live,
                commands::validate_research_channel,
                commands::get_research_session,
                commands::list_research_sessions,
                commands::get_research_results,
                commands::get_research_request,
                commands::generate_research_content,
                commands::preview_research_content,
                commands::list_research_content,
                commands::save_research_content,
                commands::list_trend_clusters,
                commands::dashboard_summary,
                commands::get_daily_strategy,
                commands::save_daily_strategy,
                commands::get_today_plan,
                commands::generate_daily_plan,
                commands::add_daily_plan_item,
                commands::update_daily_plan_item,
                commands::delete_daily_plan_item,
                commands::replace_daily_plan_item,
                commands::move_daily_plan_item,
                commands::preview_daily_batch,
                commands::execute_daily_batch,
                commands::list_publish_queue,
                commands::list_assets,
                commands::read_asset_preview,
                commands::import_assets,
                commands::create_backup,
                commands::create_metric_snapshot,
                commands::list_metric_snapshots,
                commands::get_performance_dashboard,
                commands::get_unified_analytics,
                commands::create_social_metric_snapshot,
                commands::list_social_metric_snapshots,
                commands::preview_analytics_feedback,
                commands::apply_analytics_feedback,
                commands::export_unified_analytics,
                commands::sync_xianyu_metrics,
                commands::apply_performance_recommendation,
                commands::dismiss_performance_recommendation,
                commands::export_performance_csv,
                commands::migrate_data_root,
                commands::preview_template_storage,
                commands::migrate_template_storage,
                commands::get_template_storage_path,
                commands::rollback_template_storage,
                commands::credential_status,
                commands::save_openai_key,
                commands::delete_openai_key,
                commands::list_provider_channels,
                commands::list_provider_channel_templates,
                commands::create_provider_channel_from_template,
                commands::copy_provider_channel_as_custom,
                commands::save_provider_channel,
                commands::set_default_provider_channel,
                commands::delete_provider_channel,
                commands::provider_credential_status,
                commands::save_provider_credential,
                commands::delete_provider_credential,
                commands::test_provider_channel,
                commands::test_openai_connection,
                commands::test_text_generation,
                commands::test_image_configuration,
                commands::test_image_generation,
                commands::mvp_status,
                commands::mvp_save_config,
                commands::mvp_test_text,
                commands::mvp_generate,
                commands::mvp_list_drafts,
                commands::mvp_save_draft,
                commands::mvp_delete_draft,
                commands::mvp_search_discovery,
                commands::mvp_save_discovery_selection,
                commands::mvp_list_discovery_selections,
                commands::mvp_read_discovery_body,
                commands::mvp_delete_discovery_selection,
                commands::mvp_open_discovery_url,
                commands::mvp_data_directory,
                commands::generate_product_content,
                commands::generate_image,
                commands::list_image_generations,
                commands::get_image_generation,
                commands::list_ai_generations,
                commands::get_ai_generation,
                commands::save_ai_generation_product,
                commands::get_product_detail,
                commands::prepare_product_image_plan,
                commands::execute_product_image_plan,
                commands::retry_product_image,
                commands::list_product_image_sets,
                commands::set_primary_product_image,
                commands::move_product_image_item,
                commands::unlink_product_image,
                commands::attach_product_asset,
                commands::browser_status,
                commands::launch_xianyu_browser,
                commands::inspect_xianyu_page,
                commands::reconnect_xianyu_browser,
                commands::create_xianyu_diagnostic,
                commands::close_xianyu_browser,
                commands::list_assisted_publish_jobs,
                commands::get_assisted_publish_job,
                commands::enqueue_assisted_publish_job,
                commands::refresh_publish_snapshot,
                commands::start_assisted_publish,
                commands::revalidate_assisted_publish,
                commands::restore_assisted_publish,
                commands::retry_assisted_publish,
                commands::mark_assisted_reviewed,
                commands::detect_assisted_publish_result,
                commands::confirm_assisted_outcome,
                commands::cancel_assisted_publish,
            ];
            handler(invoke)
        })
        .run(tauri::generate_context!())
        .expect("failed to run 咸鱼 AI 运营助手");
}
