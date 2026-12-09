#[cfg(test)]
use super::domain::XIANYU_ADAPTER_VERSION;

#[cfg(test)]
use super::domain::{
    FieldDetection, LoginState, PageInspection, PageState, XianyuPublishPageFingerprint,
};
#[cfg(test)]
use scraper::{ElementRef, Html, Selector};

#[cfg(test)]
const SECURITY_TERMS: &[&str] = &[
    "验证码",
    "安全验证",
    "滑块",
    "短信验证",
    "设备验证",
    "风控",
    "captcha",
];
#[cfg(test)]
const LOGIN_TERMS: &[&str] = &["登录", "扫码登录", "短信登录", "login"];
#[cfg(test)]
const SUCCESS_TERMS: &[&str] = &["发布成功", "发布完成", "商品已发布"];
#[cfg(test)]
const SELLER_MANAGEMENT_TERMS: &[&str] = &["下架", "删除"];

pub struct XianyuPageAdapter;

impl XianyuPageAdapter {
    #[cfg(test)]
    pub fn inspect_html(html: &str, url: &str) -> PageInspection {
        let document = Html::parse_document(html);
        let text = document.root_element().text().collect::<String>();
        let security = contains_any(&text, SECURITY_TERMS)
            || has_selector(
                &document,
                "iframe[src*='captcha'], [id*='captcha'], [class*='captcha']",
            );
        let title_field = find_field(&document, &["标题", "商品标题", "title"], "input");
        let description_field = find_field(
            &document,
            &["描述", "商品描述", "宝贝描述", "description"],
            "textarea, [contenteditable='true']",
        );
        let price_field = find_field(&document, &["价格", "售价", "price"], "input");
        let image_upload = find_upload(&document);
        let final_submit = find_submit(&document);
        let path_matches = reqwest::Url::parse(url).ok().is_some_and(|value| {
            value
                .host_str()
                .is_some_and(|host| host.ends_with("goofish.com"))
                && value.path() == "/publish"
        });
        let legacy_form = title_field.detected
            && description_field.detected
            && price_field.detected
            && image_upload.detected;
        let real_form = path_matches
            && description_field.detected
            && price_field.detected
            && image_upload.detected
            && final_submit.detected;
        let has_publish_form = legacy_form || real_form;
        let login_page = has_selector(&document, "input[type='password']")
            || contains_any(&text, LOGIN_TERMS) && !has_publish_form;
        let authenticated_navigation =
            has_link_path(&document, "/publish") && has_link_path(&document, "/im");
        let structure_changed = path_matches && !security && !real_form;
        let seller_item = is_item_detail_url(url)
            && SELLER_MANAGEMENT_TERMS
                .iter()
                .all(|term| contains_any(&text, &[*term]));
        let page_state = if security {
            PageState::SecurityVerification
        } else if contains_any(&text, SUCCESS_TERMS) || seller_item {
            PageState::PublishSuccess
        } else if has_publish_form {
            PageState::PublishForm
        } else if login_page {
            PageState::Login
        } else if structure_changed {
            PageState::Unsupported
        } else if url.contains("goofish.com") {
            PageState::Home
        } else {
            PageState::Unsupported
        };
        let login_state = if security {
            LoginState::SecurityVerificationRequired
        } else if login_page {
            LoginState::LoginRequired
        } else if has_publish_form
            || page_state == PageState::PublishSuccess
            || authenticated_navigation
        {
            LoginState::LoggedIn
        } else {
            LoginState::Unknown
        };
        let fingerprint = XianyuPublishPageFingerprint {
            path_matches,
            image_signal: image_upload.detected,
            description_signal: description_field.detected,
            price_signal: price_field.detected,
            final_submit_signal: final_submit.detected,
            matched: real_form,
        };
        PageInspection {
            adapter_version: XIANYU_ADAPTER_VERSION.to_owned(),
            page_state,
            login_state,
            url: url.to_owned(),
            title: document
                .select(&Selector::parse("title").expect("valid selector"))
                .next()
                .map(|node| node.text().collect::<String>())
                .unwrap_or_default(),
            title_field,
            description_field,
            price_field,
            image_upload,
            final_submit,
            structure_changed,
            fingerprint,
            security_challenge: security,
        }
    }

    pub fn live_inspection_script() -> &'static str {
        include_str!("scripts/inspect.js")
    }

    pub fn sanitized_snapshot_script() -> &'static str {
        include_str!("scripts/sanitize.js")
    }

    pub fn mark_publish_fields_script() -> &'static str {
        include_str!("scripts/mark-publish-fields.js")
    }

    pub fn draft_validation_script(
        title: &str,
        description: &str,
        price: &str,
        image_count: usize,
    ) -> String {
        format!(
            "({})({}, {}, {}, {})",
            include_str!("scripts/validate-publish-draft.js"),
            serde_json::to_string(title).expect("string is serializable"),
            serde_json::to_string(description).expect("string is serializable"),
            serde_json::to_string(price).expect("string is serializable"),
            image_count,
        )
    }

    pub fn publish_result_script(snapshot: &crate::publishing::domain::PublishSnapshot) -> String {
        format!(
            "({})({}, {}, {})",
            include_str!("scripts/detect-publish-result.js"),
            serde_json::to_string(&snapshot.title).expect("string is serializable"),
            serde_json::to_string(&snapshot.description).expect("string is serializable"),
            snapshot.price,
        )
    }
}

#[cfg(test)]
fn is_item_detail_url(value: &str) -> bool {
    reqwest::Url::parse(value).ok().is_some_and(|url| {
        let trusted = url.scheme() == "https"
            && matches!(url.host_str(), Some("goofish.com" | "www.goofish.com"));
        let path_id = url
            .path()
            .strip_prefix("/item/")
            .or_else(|| url.path().strip_prefix("/item2/"))
            .map(|id| id.trim_end_matches('/'))
            .is_some_and(valid_item_id);
        let query_id = url.path() == "/item"
            && url
                .query_pairs()
                .find_map(|(key, value)| (key == "id").then_some(value))
                .is_some_and(|id| valid_item_id(&id));
        trusted && (path_id || query_id)
    })
}

#[cfg(test)]
fn valid_item_id(value: &str) -> bool {
    !value.is_empty()
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
}

#[cfg(test)]
fn has_selector(document: &Html, selector: &str) -> bool {
    Selector::parse(selector)
        .ok()
        .and_then(|selector| document.select(&selector).next())
        .is_some()
}

#[cfg(test)]
fn has_link_path(document: &Html, path: &str) -> bool {
    let selector = Selector::parse("a[href]").expect("valid link selector");
    document.select(&selector).any(|node| {
        node.value()
            .attr("href")
            .and_then(|href| reqwest::Url::parse(href).ok())
            .is_some_and(|url| {
                url.host_str()
                    .is_some_and(|host| host.ends_with("goofish.com"))
                    && url.path() == path
            })
    })
}

#[cfg(test)]
fn contains_any(text: &str, terms: &[&str]) -> bool {
    let normalized = text.to_ascii_lowercase();
    terms
        .iter()
        .any(|term| normalized.contains(&term.to_ascii_lowercase()))
}

#[cfg(test)]
fn find_field(document: &Html, names: &[&str], fallback_selector: &str) -> FieldDetection {
    let labels = Selector::parse("label").expect("valid label selector");
    for label in document.select(&labels) {
        let label_text = label.text().collect::<String>();
        if contains_any(&label_text, names) {
            if let Some(target) = label.value().attr("for") {
                let selector = format!("#{target}");
                if has_selector(document, &selector) {
                    return detected("associated_label", label_text.trim());
                }
            }
            if label
                .select(&Selector::parse(fallback_selector).expect("valid selector"))
                .next()
                .is_some()
            {
                return detected("associated_label", label_text.trim());
            }
            let field = Selector::parse(fallback_selector).expect("valid selector");
            if label
                .ancestors()
                .filter_map(ElementRef::wrap)
                .find(|ancestor| {
                    ancestor.value().attr("class").is_some_and(|value| {
                        value.split_whitespace().any(|name| name == "ant-form-item")
                    })
                })
                .and_then(|container| container.select(&field).next())
                .is_some()
            {
                return detected("form_item_label", label_text.trim());
            }
        }
    }
    let selector = Selector::parse(fallback_selector).expect("valid fallback selector");
    for node in document.select(&selector) {
        for attribute in ["aria-label", "placeholder", "name"] {
            if let Some(value) = node.value().attr(attribute) {
                if contains_any(value, names) {
                    return detected(attribute, value);
                }
            }
        }
    }
    FieldDetection::missing()
}

#[cfg(test)]
fn find_upload(document: &Html) -> FieldDetection {
    let selector = Selector::parse("input[type='file']").expect("valid file selector");
    document
        .select(&selector)
        .find(|node| {
            node.value()
                .attr("accept")
                .is_none_or(|value| value.contains("image"))
        })
        .map(|_| detected("input_type", "image upload"))
        .unwrap_or_else(FieldDetection::missing)
}

#[cfg(test)]
fn find_submit(document: &Html) -> FieldDetection {
    let selector = Selector::parse("button, [role='button'], input[type='submit']")
        .expect("valid button selector");
    for node in document.select(&selector) {
        let text = node.text().collect::<String>();
        let name = node
            .value()
            .attr("aria-label")
            .or_else(|| node.value().attr("value"))
            .unwrap_or(&text);
        if contains_any(
            name,
            &["发布", "确认发布", "立即发布", "发布商品", "publish"],
        ) {
            return detected("accessible_name", name.trim());
        }
    }
    FieldDetection::missing()
}

#[cfg(test)]
fn detected(selector_type: &str, name: &str) -> FieldDetection {
    FieldDetection {
        detected: true,
        selector_type: Some(selector_type.to_owned()),
        accessible_name: Some(name.chars().take(80).collect()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_publish_form_with_semantic_fields() {
        let inspection = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/publish_form.html"),
            "https://www.goofish.com/item/create",
        );
        assert_eq!(inspection.page_state, PageState::PublishForm);
        assert_eq!(inspection.login_state, LoginState::LoggedIn);
        assert!(inspection.title_field.detected);
        assert!(inspection.description_field.detected);
        assert!(inspection.price_field.detected);
        assert!(inspection.image_upload.detected);
        assert!(inspection.final_submit.detected);
    }

    #[test]
    fn detects_realistic_publish_form_and_missing_title_capability() {
        let inspection = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/xianyu_publish_form_realistic_v1.html"),
            "https://www.goofish.com/publish",
        );
        assert_eq!(inspection.page_state, PageState::PublishForm);
        assert!(!inspection.title_field.detected);
        assert!(inspection.description_field.detected);
        assert!(inspection.price_field.detected);
        assert!(inspection.image_upload.detected);
        assert!(inspection.final_submit.detected);
    }

    #[test]
    fn flags_changed_publish_structure_instead_of_guessing_fields() {
        let inspection = XianyuPageAdapter::inspect_html(
            r#"<html><head><title>发闲置</title></head><body><label>宝贝描述</label><div contenteditable="true"></div></body></html>"#,
            "https://www.goofish.com/publish",
        );
        assert_eq!(inspection.page_state, PageState::Unsupported);
        assert!(inspection.structure_changed);
        assert!(!inspection.fingerprint.matched);
    }

    #[test]
    fn security_challenge_takes_precedence_over_form_fields() {
        let inspection = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/security_challenge.html"),
            "https://www.goofish.com/security",
        );
        assert_eq!(inspection.page_state, PageState::SecurityVerification);
        assert_eq!(
            inspection.login_state,
            LoginState::SecurityVerificationRequired
        );
    }

    #[test]
    fn detects_logged_out_success_and_unsupported_pages() {
        let logged_out = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/logged_out.html"),
            "https://www.goofish.com/",
        );
        let success = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/publish_success.html"),
            "https://www.goofish.com/item/123",
        );
        let unsupported = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/unsupported_page.html"),
            "https://example.invalid/",
        );
        assert_eq!(logged_out.login_state, LoginState::LoginRequired);
        assert_eq!(success.page_state, PageState::PublishSuccess);
        assert_eq!(unsupported.page_state, PageState::Unsupported);
    }

    #[test]
    fn realistic_success_fixture_uses_minimal_sanitized_semantics() {
        let inspection = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/xianyu_publish_success_realistic_v1.html"),
            "https://www.goofish.com/item?id=sanitized-item-001&spm=publish",
        );
        assert_eq!(inspection.page_state, PageState::PublishSuccess);
        assert_eq!(inspection.login_state, LoginState::LoggedIn);
        let fixture =
            include_str!("../../tests/fixtures/xianyu/xianyu_publish_success_realistic_v1.html");
        assert!(!fixture.contains("Cookie"));
        assert!(!fixture.contains("Authorization"));
        assert!(!fixture.contains("手机号"));
        assert!(fixture.contains("下架"));
        assert!(fixture.contains("删除"));
    }

    #[test]
    fn detects_logged_in_home_from_visible_authenticated_navigation() {
        let inspection = XianyuPageAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/logged_in_home.html"),
            "https://www.goofish.com/",
        );
        assert_eq!(inspection.page_state, PageState::Home);
        assert_eq!(inspection.login_state, LoginState::LoggedIn);
    }

    #[test]
    fn adapter_has_no_submit_action() {
        let snapshot = crate::publishing::domain::PublishSnapshot {
            id: "snapshot".to_owned(),
            job_id: "job".to_owned(),
            product_id: "product".to_owned(),
            sku: "SKU".to_owned(),
            service_type: "custom".to_owned(),
            title: "Sanitized title".to_owned(),
            description: "Sanitized description".to_owned(),
            price: 49.0,
            images: Vec::new(),
            primary_cover_asset_id: None,
            source_product_updated_at: "2026-01-01T00:00:00Z".to_owned(),
            created_at: "2026-01-01T00:00:00Z".to_owned(),
        };
        let scripts = [
            XianyuPageAdapter::live_inspection_script(),
            XianyuPageAdapter::sanitized_snapshot_script(),
            XianyuPageAdapter::mark_publish_fields_script(),
            include_str!("scripts/validate-publish-draft.js"),
            &XianyuPageAdapter::publish_result_script(&snapshot),
        ]
        .join("\n");
        for forbidden in [
            ".click(",
            ".submit(",
            "requestSubmit(",
            "dispatchEvent(",
            "Input.dispatchMouseEvent",
        ] {
            assert!(
                !scripts.contains(forbidden),
                "forbidden action: {forbidden}"
            );
        }
    }
}
