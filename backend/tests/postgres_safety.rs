use xianyu_commercial_backend::config::validate_test_database;
#[test]
fn database_guard_checks_parsed_host_and_name_without_connecting() {
    assert!(validate_test_database("postgres://test:test@127.0.0.1/xianyu_credits_test").is_ok());
    for url in [
        "postgres://test:test@127.0.0.1/production",
        "postgres://test:test@remote/xianyu_credits_test",
        "postgres://test:test@127.0.0.1/customer?application_name=test",
        "postgres://test:test@127.0.0.1/xianyu_credits_test?options=-csearch_path=public",
        "postgres://test:test@127.0.0.1/xianyu_credits_test?hostaddr=192.0.2.1",
    ] {
        assert!(validate_test_database(url).is_err());
    }
}
