use crate::error::AppError;
use reqwest::Url;

pub fn canonicalize_research_url(value: &str) -> Result<String, AppError> {
    let mut url =
        Url::parse(value.trim()).map_err(|_| AppError::invalid_input("Research URL is invalid"))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(AppError::invalid_input(
            "Research URL must use http or https",
        ));
    }
    let scheme = url.scheme().to_ascii_lowercase();
    url.set_scheme(&scheme)
        .map_err(|_| AppError::invalid_input("Research URL scheme is invalid"))?;
    url.set_fragment(None);

    let mut query = url
        .query_pairs()
        .filter(|(key, _)| !is_tracking_parameter(key))
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect::<Vec<_>>();
    query.sort();
    url.set_query(None);
    if !query.is_empty() {
        let mut pairs = url.query_pairs_mut();
        for (key, value) in query {
            pairs.append_pair(&key, &value);
        }
    }
    Ok(url.to_string())
}

fn is_tracking_parameter(key: &str) -> bool {
    let key = key.to_ascii_lowercase();
    key.starts_with("utm_")
        || matches!(
            key.as_str(),
            "spm" | "from" | "source" | "fbclid" | "gclid" | "mc_cid" | "mc_eid"
        )
}

pub fn normalized_title_domain(title: &str, domain: &str) -> String {
    format!(
        "{}|{}",
        title
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_lowercase(),
        domain.trim().to_ascii_lowercase()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_url_removes_tracking_but_keeps_business_id() {
        let canonical = canonicalize_research_url(
            "HTTPS://Example.COM/article?id=1072896855769&utm_source=test#comments",
        )
        .unwrap();
        assert_eq!(canonical, "https://example.com/article?id=1072896855769");
    }

    #[test]
    fn canonical_url_rejects_non_http() {
        assert!(canonicalize_research_url("javascript:alert(1)").is_err());
    }
}
