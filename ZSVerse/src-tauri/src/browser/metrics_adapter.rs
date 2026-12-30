use crate::performance::domain::ListingStatus;
use serde::{Deserialize, Serialize};

pub const XIANYU_METRICS_ADAPTER_VERSION: &str = "xianyu-metrics-v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsPageEvidence {
    pub page_url: String,
    pub item_id: Option<String>,
    pub trusted_item_page: bool,
    pub own_item_page: bool,
    pub seller_controls: bool,
    pub security_challenge: bool,
    pub page_unavailable: bool,
    pub listing_status: ListingStatus,
    pub views: Option<i64>,
    pub views_signal: Option<String>,
}

pub struct XianyuMetricsAdapter;

impl XianyuMetricsAdapter {
    pub fn read_script() -> &'static str {
        include_str!("scripts/read-own-item-metrics.js")
    }

    #[cfg(test)]
    pub fn inspect_html(html: &str, url: &str) -> MetricsPageEvidence {
        use scraper::{Html, Selector};
        let document = Html::parse_document(html);
        let text = document.root_element().text().collect::<Vec<_>>().join(" ");
        let normalized = normalize_space(&text);
        let seller_controls = ["下架", "删除"]
            .iter()
            .all(|term| normalized.contains(term));
        let security_challenge = ["验证码", "安全验证", "设备验证", "滑块验证"]
            .iter()
            .any(|term| normalized.contains(term))
            || Selector::parse("iframe[src*='captcha'], [id*='captcha'], [class*='captcha']")
                .ok()
                .is_some_and(|selector| document.select(&selector).next().is_some());
        let page_unavailable = ["商品不存在", "宝贝不存在", "商品已删除", "页面不存在"]
            .iter()
            .any(|term| normalized.contains(term));
        let item_id = item_id(url);
        let trusted_item_page = trusted_item_url(url) && item_id.is_some();
        let views = read_views(&normalized);
        MetricsPageEvidence {
            page_url: url.to_owned(),
            item_id,
            trusted_item_page,
            own_item_page: trusted_item_page && seller_controls && !security_challenge,
            seller_controls,
            security_challenge,
            page_unavailable,
            listing_status: listing_status(&normalized, seller_controls, page_unavailable),
            views,
            views_signal: views.map(|_| "visible_text_views".to_owned()),
        }
    }
}

#[cfg(test)]
fn normalize_space(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
fn trusted_item_url(url: &str) -> bool {
    reqwest::Url::parse(url).ok().is_some_and(|url| {
        url.scheme() == "https"
            && matches!(url.host_str(), Some("www.goofish.com" | "goofish.com"))
            && url.path() == "/item"
    })
}

#[cfg(test)]
fn item_id(url: &str) -> Option<String> {
    reqwest::Url::parse(url)
        .ok()?
        .query_pairs()
        .find_map(|(key, value)| {
            (key == "id" && !value.is_empty() && value.chars().all(|value| value.is_ascii_digit()))
                .then(|| value.into_owned())
        })
}

#[cfg(test)]
fn read_views(text: &str) -> Option<i64> {
    let tokens = text.split_whitespace().collect::<Vec<_>>();
    for window in tokens.windows(2) {
        if window[0] == "浏览" {
            if let Some(value) = parse_count(window[1]) {
                return Some(value);
            }
        }
        if window[1].starts_with("浏览") {
            if let Some(value) = parse_count(window[0]) {
                return Some(value);
            }
        }
    }
    None
}

#[cfg(test)]
fn parse_count(value: &str) -> Option<i64> {
    let digits = value
        .chars()
        .take_while(|character| character.is_ascii_digit() || *character == ',')
        .filter(|character| *character != ',')
        .collect::<String>();
    (!digits.is_empty()).then(|| digits.parse().ok()).flatten()
}

#[cfg(test)]
fn listing_status(text: &str, seller_controls: bool, unavailable: bool) -> ListingStatus {
    if text.contains("商品已删除") || text.contains("宝贝不存在") || unavailable {
        ListingStatus::Deleted
    } else if text.contains("已下架") {
        ListingStatus::Delisted
    } else if text.contains("已卖出") || text.contains("交易成功") {
        ListingStatus::Sold
    } else if seller_controls {
        ListingStatus::Active
    } else {
        ListingStatus::Unknown
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_stable_views_from_sanitized_own_item_fixture() {
        let evidence = XianyuMetricsAdapter::inspect_html(
            include_str!("../../tests/fixtures/xianyu/xianyu_metrics_item_realistic_v1.html"),
            "https://www.goofish.com/item?id=1000000000000",
        );
        assert!(evidence.own_item_page);
        assert_eq!(evidence.views, Some(128));
        assert_eq!(evidence.listing_status, ListingStatus::Active);
    }

    #[test]
    fn unavailable_and_security_pages_are_not_own_item_pages() {
        let unavailable = XianyuMetricsAdapter::inspect_html(
            "<main>商品不存在</main>",
            "https://www.goofish.com/item?id=1000000000000",
        );
        let security = XianyuMetricsAdapter::inspect_html(
            "<main>请完成安全验证</main>",
            "https://www.goofish.com/item?id=1000000000000",
        );
        assert!(unavailable.page_unavailable);
        assert_eq!(unavailable.listing_status, ListingStatus::Deleted);
        assert!(security.security_challenge);
        assert!(!security.own_item_page);
    }

    #[test]
    fn metrics_script_has_no_page_write_or_destructive_action() {
        let script = XianyuMetricsAdapter::read_script().to_ascii_lowercase();
        for forbidden in [
            ".click(",
            ".submit(",
            "requestsubmit",
            "dispatchevent",
            ".value =",
            "textcontent =",
            "innerhtml =",
            "keyboard",
            "input.dispatch",
            "form.fill",
        ] {
            assert!(
                !script.contains(forbidden),
                "forbidden metrics action: {forbidden}"
            );
        }
    }
}
