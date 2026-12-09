fn main() {
    #[cfg(windows)]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        const ICON: &str = "../智枢万象ZSVerse.v1/public/brand/app/windows.ico";
        println!("cargo:rerun-if-changed={ICON}");
        let resource =
            std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("control-icon.rc");
        let icon = std::path::Path::new(ICON)
            .canonicalize()
            .expect("Brand icon");
        let icon = icon
            .to_str()
            .expect("Unicode icon path")
            .trim_start_matches(r"\\?\");
        std::fs::write(
            &resource,
            format!(
                "#pragma code_page(65001)\n1 ICON \"{}\"\n",
                icon.replace('\\', "/")
            ),
        )
        .expect("Control Center icon resource");
        embed_resource::compile_for(&resource, ["zhishuverse-control"], embed_resource::NONE)
            .manifest_required()
            .expect("Compile Control Center icon");
    }
}
