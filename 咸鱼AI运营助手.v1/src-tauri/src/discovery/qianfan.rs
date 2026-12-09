use reqwest::Url;
use serde::{Deserialize, Serialize};

pub const LOGIN_URL: &str = "https://customer.xiaohongshu.com/login?service=https://ark.xiaohongshu.com/ark?from=xhsbusiness";
pub const APP_ORIGIN: &str = "https://ark.xiaohongshu.com/";
pub const LOGIN_HOST: &str = "customer.xiaohongshu.com";
pub const APP_HOST: &str = "ark.xiaohongshu.com";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthState {
    Redirecting,
    AuthRequired,
    Authenticated,
    LoginCancelled,
    PermissionInsufficient,
    InvalidHost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CapabilityStatus {
    VerifiedBrowserReadonly,
    FeatureUnavailable,
    ContractUnknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct QianfanCapability {
    pub key: &'static str,
    pub status: CapabilityStatus,
    pub surface: &'static str,
    pub observed_fields: &'static [&'static str],
}

/// Capability observations from the authenticated Qianfan UI.
///
/// These are deliberately limited to fields that were visible in the page. They do not
/// imply an API contract, and unavailable/unknown capabilities remain explicit so callers
/// can keep using the normal research fallback.
pub fn observed_capabilities() -> Vec<QianfanCapability> {
    vec![
        QianfanCapability {
            key: "insights",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "买点洞察",
            observed_fields: &["站内买点", "需求人数", "具体场景", "人群画像", "关联卖点"],
        },
        QianfanCapability {
            key: "trend_and_hot_words",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "商品机会 / 热搜词",
            observed_fields: &["热门趋势", "热门搜索榜", "热搜词", "蓝海词", "飙升词"],
        },
        QianfanCapability {
            key: "keyword_trends",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "热搜词",
            observed_fields: &[
                "搜索热度",
                "成交指数",
                "搜索曝光",
                "近7日新发笔记",
                "近7日曝光笔记",
            ],
        },
        QianfanCapability {
            key: "post_list",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "笔记管理",
            observed_fields: &[
                "笔记标题",
                "发布时间",
                "笔记阅读数",
                "笔记支付金额",
                "笔记支付订单数",
                "发布状态",
            ],
        },
        QianfanCapability {
            key: "account_and_work_data",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "首页工作台 / 笔记管理",
            observed_fields: &["店铺名称", "店铺分", "已发布笔记", "分页列表"],
        },
        QianfanCapability {
            key: "exposure_and_browse_metrics",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "首页工作台 / 笔记管理",
            observed_fields: &[
                "商品访问量",
                "店铺页访问量",
                "笔记阅读数",
                "近7日笔记搜索曝光",
            ],
        },
        QianfanCapability {
            key: "time_filter",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "首页工作台 / 笔记管理",
            observed_fields: &["实时", "近1日", "近7日", "近30日", "发布时间开始/结束"],
        },
        QianfanCapability {
            key: "industry_category_filter",
            status: CapabilityStatus::VerifiedBrowserReadonly,
            surface: "商品机会 / 热搜词",
            observed_fields: &["商品类目", "搜索人群", "搜索词类型", "关联店内商品"],
        },
        QianfanCapability {
            key: "related_post_search",
            status: CapabilityStatus::FeatureUnavailable,
            surface: "商品机会 / 热搜词",
            observed_fields: &[],
        },
        QianfanCapability {
            key: "like_save_comment_metrics",
            status: CapabilityStatus::FeatureUnavailable,
            surface: "笔记管理",
            observed_fields: &[],
        },
        QianfanCapability {
            key: "stable_api",
            status: CapabilityStatus::ContractUnknown,
            surface: "当前页面未提供可验证的公开契约",
            observed_fields: &[],
        },
    ]
}

pub fn classify_page(
    url: &str,
    authenticated_marker: bool,
    login_cancelled: bool,
    permission_denied: bool,
) -> AuthState {
    let Ok(parsed) = Url::parse(url) else {
        return AuthState::InvalidHost;
    };
    let Some(host) = parsed.host_str() else {
        return AuthState::InvalidHost;
    };
    if host != LOGIN_HOST && host != APP_HOST {
        return AuthState::InvalidHost;
    }
    if login_cancelled {
        return AuthState::LoginCancelled;
    }
    if permission_denied {
        return AuthState::PermissionInsufficient;
    }
    if host == APP_HOST && authenticated_marker {
        return AuthState::Authenticated;
    }
    if host == LOGIN_HOST {
        AuthState::Redirecting
    } else {
        AuthState::AuthRequired
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uses_customer_login_and_ark_business_host() {
        assert_eq!(LOGIN_URL, "https://customer.xiaohongshu.com/login?service=https://ark.xiaohongshu.com/ark?from=xhsbusiness");
        assert_eq!(APP_ORIGIN, "https://ark.xiaohongshu.com/");
        assert!(!LOGIN_URL.contains("qianfan.xiaohongshu.com"));
    }

    #[test]
    fn accepts_customer_to_ark_redirect_and_authenticated_marker() {
        assert_eq!(
            classify_page(
                "https://customer.xiaohongshu.com/login",
                false,
                false,
                false
            ),
            AuthState::Redirecting
        );
        assert_eq!(
            classify_page(APP_ORIGIN, true, false, false),
            AuthState::Authenticated
        );
    }

    #[test]
    fn maps_manual_outcomes_without_reading_cookies() {
        assert_eq!(
            classify_page("https://ark.xiaohongshu.com/ark", false, true, false),
            AuthState::LoginCancelled
        );
        assert_eq!(
            classify_page("https://ark.xiaohongshu.com/ark", false, false, true),
            AuthState::PermissionInsufficient
        );
        assert_eq!(
            classify_page("https://ark.xiaohongshu.com/ark", false, false, false),
            AuthState::AuthRequired
        );
    }

    #[test]
    fn rejects_retired_or_unrelated_hosts() {
        assert_eq!(
            classify_page("https://qianfan.xiaohongshu.com/", false, false, false),
            AuthState::InvalidHost
        );
        assert_eq!(
            classify_page("https://example.com/", false, false, false),
            AuthState::InvalidHost
        );
    }

    #[test]
    fn records_only_observed_readonly_capabilities() {
        let capabilities = observed_capabilities();
        assert!(capabilities.iter().any(|item| {
            item.key == "trend_and_hot_words"
                && item.status == CapabilityStatus::VerifiedBrowserReadonly
        }));
        assert!(capabilities.iter().any(|item| {
            item.key == "related_post_search" && item.status == CapabilityStatus::FeatureUnavailable
        }));
        assert!(capabilities.iter().any(|item| {
            item.key == "stable_api" && item.status == CapabilityStatus::ContractUnknown
        }));
    }
}
