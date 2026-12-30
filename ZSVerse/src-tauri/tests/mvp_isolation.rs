#[test]
fn mvp_acceptance_build_has_an_immutable_isolated_root() {
    let expected = match option_env!("XIANYU_APP_MODE") {
        Some("compatibility") => r"D:\咸鱼AI运营助手数据\temp\v1.14.0-precloud-p0",
        Some("release-candidate") => {
            r"D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release\release-candidate"
        }
        Some("production") => r"D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release\production",
        _ => r"D:\咸鱼AI运营助手数据\temp\v1.14.1-precloud-release\acceptance",
    };
    assert_eq!(option_env!("XIANYU_FRESH_ACCEPTANCE_ROOT"), Some(expected));
}
