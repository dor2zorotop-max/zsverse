// Run with `cargo test --features tauri/custom-protocol --test embedded_frontend`.
// A default/debug test run must not be counted as production asset validation.
#[cfg(not(dev))]
#[test]
fn production_context_contains_html_javascript_and_styles() {
    assert!(!tauri::is_dev(), "portable must not use build.devUrl");
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();
    let assets = context.assets();
    let html = assets.get(&"index.html".into()).expect("embedded HTML");
    let html = std::str::from_utf8(&html).expect("UTF-8 HTML");
    assert!(html.contains("id=\"root\""));
    let mut javascript = false;
    let mut stylesheet = false;
    for value in html.split('"') {
        if value.starts_with("/assets/") {
            let bytes = assets
                .get(&value.trim_start_matches('/').into())
                .expect("every frontend entrypoint must be embedded");
            assert!(!bytes.is_empty());
            javascript |= value.ends_with(".js");
            stylesheet |= value.ends_with(".css");
        }
    }
    assert!(javascript && stylesheet, "JS and CSS must be embedded");
}
