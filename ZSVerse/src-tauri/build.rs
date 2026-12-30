fn main() {
    // `cargo build --release` alone still selects Tauri's development URL.
    // The Tauri CLI enables tauri/custom-protocol and embeds frontendDist.
    if std::env::var("PROFILE").as_deref() == Ok("release") && tauri_build::is_dev() {
        panic!("Release builds must embed the frontend. Use Build-ZSVerseWindows.ps1.");
    }
    for key in [
        "XIANYU_FRESH_ACCEPTANCE_ROOT",
        "XIANYU_APP_MODE",
        "XIANYU_CLOUD_ORIGIN",
        "XIANYU_CLOUD_CA_PEM",
        "XIANYU_CONTROLLED_INGRESS",
        "XIANYU_PAYATHON_BUILD",
        "XIANYU_ZSVERSE_V1",
        "XIANYU_BILLING_TEST_BUILD",
        "VITE_APP_MODE",
        "VITE_APP_VERSION",
    ] {
        println!("cargo:rerun-if-env-changed={key}");
    }
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        let mode = std::env::var("XIANYU_APP_MODE")
            .expect("Set an explicit build mode with Build-ZSVerseWindows.ps1");
        let dist = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist/build-mode.json");
        let built: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(dist).expect("Fresh frontend build required"),
        )
        .expect("Frontend build manifest");
        assert_eq!(
            built["mode"].as_str(),
            Some(mode.as_str()),
            "Stale or mismatched frontend assets"
        );
        assert_eq!(
            built["version"].as_str(),
            Some(env!("CARGO_PKG_VERSION")),
            "Stale frontend version"
        );
        assert!(matches!(
            mode.as_str(),
            "compatibility" | "acceptance" | "release-candidate" | "production"
        ));
        assert_eq!(
            std::env::var("VITE_APP_MODE").as_deref(),
            Ok(mode.as_str()),
            "UI/native mode mismatch"
        );
        if mode == "production"
            && env!("CARGO_PKG_VERSION_MAJOR") == "1"
            && std::env::var("XIANYU_PAYATHON_BUILD").as_deref() != Ok("1")
        {
            assert_eq!(
                std::env::var("XIANYU_ZSVERSE_V1").as_deref(),
                Ok("1"),
                "Missing release data profile. Use Build-ZSVerseWindows.ps1."
            );
        }
        if matches!(mode.as_str(), "release-candidate" | "production") {
            assert_ne!(
                std::env::var("XIANYU_BILLING_TEST_BUILD").as_deref(),
                Ok("1"),
                "Consumer builds cannot include testing"
            );
        }
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        // Both native app and Tauri IPC test executables use Common Controls v6.
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'");
        let attributes = tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        tauri_build::try_build(attributes).expect("Tauri Windows resources");
    } else {
        tauri_build::build();
    }
}
