use super::domain::{
    DerivedMetrics, MetricDelta, PerformanceAggregate, PublishedMetricSnapshot,
    PublishedProductPerformance, ScoreGoal, ScoreWeights,
};
use chrono::{DateTime, Utc};
use std::collections::BTreeMap;

pub fn delta(
    previous: Option<&PublishedMetricSnapshot>,
    latest: Option<&PublishedMetricSnapshot>,
) -> MetricDelta {
    let Some(latest) = latest else {
        return MetricDelta::default();
    };
    let Some(previous) = previous else {
        return MetricDelta::default();
    };
    MetricDelta {
        views: non_negative_delta(previous.views, latest.views),
        wants: non_negative_delta(previous.wants, latest.wants),
        inquiries: non_negative_delta(previous.inquiries, latest.inquiries),
        valid_inquiries: non_negative_delta(previous.valid_inquiries, latest.valid_inquiries),
        orders: non_negative_delta(previous.orders, latest.orders),
        revenue_cumulative: non_negative_delta_f64(
            previous.revenue_cumulative,
            latest.revenue_cumulative,
        ),
    }
}

pub fn derive(
    published_at: &str,
    previous: Option<&PublishedMetricSnapshot>,
    latest: Option<&PublishedMetricSnapshot>,
) -> DerivedMetrics {
    let Some(latest) = latest else {
        return DerivedMetrics::default();
    };
    let listing_age_days = elapsed_days(published_at, &latest.captured_at);
    DerivedMetrics {
        listing_age_days,
        views_per_day: ratio_f64(latest.views.map(|value| value as f64), listing_age_days),
        wants_per_view: ratio_i64(latest.wants, latest.views),
        inquiries_per_view: ratio_i64(latest.inquiries, latest.views),
        orders_per_view: ratio_i64(latest.orders, latest.views),
        orders_per_inquiry: ratio_i64(latest.orders, latest.inquiries),
        revenue_per_view: ratio_mixed(latest.revenue_cumulative, latest.views),
        revenue_per_order: ratio_mixed(latest.revenue_cumulative, latest.orders),
        recent_delta: delta(previous, Some(latest)),
    }
}

pub fn weights(goal: ScoreGoal) -> ScoreWeights {
    match goal {
        ScoreGoal::Balanced => ScoreWeights {
            views_per_day: 0.30,
            wants_per_view: 0.15,
            inquiries_per_view: 0.20,
            orders_per_view: 0.20,
            revenue_cumulative: 0.15,
        },
        ScoreGoal::Traffic => ScoreWeights {
            views_per_day: 0.60,
            wants_per_view: 0.15,
            inquiries_per_view: 0.10,
            orders_per_view: 0.10,
            revenue_cumulative: 0.05,
        },
        ScoreGoal::Inquiry => ScoreWeights {
            views_per_day: 0.15,
            wants_per_view: 0.10,
            inquiries_per_view: 0.55,
            orders_per_view: 0.15,
            revenue_cumulative: 0.05,
        },
        ScoreGoal::Orders => ScoreWeights {
            views_per_day: 0.10,
            wants_per_view: 0.05,
            inquiries_per_view: 0.15,
            orders_per_view: 0.55,
            revenue_cumulative: 0.15,
        },
        ScoreGoal::Revenue => ScoreWeights {
            views_per_day: 0.10,
            wants_per_view: 0.05,
            inquiries_per_view: 0.10,
            orders_per_view: 0.20,
            revenue_cumulative: 0.55,
        },
    }
}

pub fn assign_scores(products: &mut [PublishedProductPerformance], goal: ScoreGoal) {
    let maxima = ScoreValues {
        views_per_day: max_known(products.iter().map(|item| item.derived.views_per_day)),
        wants_per_view: max_known(products.iter().map(|item| item.derived.wants_per_view)),
        inquiries_per_view: max_known(products.iter().map(|item| item.derived.inquiries_per_view)),
        orders_per_view: max_known(products.iter().map(|item| item.derived.orders_per_view)),
        revenue_cumulative: max_known(products.iter().map(|item| {
            item.latest
                .as_ref()
                .and_then(|value| value.revenue_cumulative)
        })),
    };
    let score_weights = weights(goal);
    for product in products {
        let values = ScoreValues {
            views_per_day: normalize(product.derived.views_per_day, maxima.views_per_day),
            wants_per_view: normalize(product.derived.wants_per_view, maxima.wants_per_view),
            inquiries_per_view: normalize(
                product.derived.inquiries_per_view,
                maxima.inquiries_per_view,
            ),
            orders_per_view: normalize(product.derived.orders_per_view, maxima.orders_per_view),
            revenue_cumulative: normalize(
                product
                    .latest
                    .as_ref()
                    .and_then(|value| value.revenue_cumulative),
                maxima.revenue_cumulative,
            ),
        };
        product.performance_score = weighted_score(&values, &score_weights);
    }
}

pub fn aggregate_by<F>(
    products: &[PublishedProductPerformance],
    key_for: F,
) -> Vec<PerformanceAggregate>
where
    F: Fn(&PublishedProductPerformance) -> Option<&str>,
{
    let mut groups: BTreeMap<String, Vec<&PublishedProductPerformance>> = BTreeMap::new();
    for product in products {
        if let Some(key) = key_for(product).filter(|value| !value.trim().is_empty()) {
            groups.entry(key.to_owned()).or_default().push(product);
        }
    }
    groups
        .into_iter()
        .map(|(key, items)| {
            let views = items
                .iter()
                .filter_map(|item| item.latest.as_ref()?.views.map(|value| value as f64))
                .collect::<Vec<_>>();
            let views_per_day = items
                .iter()
                .filter_map(|item| item.derived.views_per_day)
                .collect::<Vec<_>>();
            let inquiries = items
                .iter()
                .filter_map(|item| item.latest.as_ref()?.inquiries.map(|value| value as f64))
                .collect::<Vec<_>>();
            let orders = sum_known_i64(
                items
                    .iter()
                    .map(|item| item.latest.as_ref().and_then(|value| value.orders)),
            );
            let revenue = sum_known_f64(items.iter().map(|item| {
                item.latest
                    .as_ref()
                    .and_then(|value| value.revenue_cumulative)
            }));
            let published_count = items.len();
            PerformanceAggregate {
                key,
                published_count,
                known_metric_count: views.len(),
                mean_views: mean(&views),
                median_views: median(&views),
                mean_views_per_day: mean(&views_per_day),
                mean_inquiries: mean(&inquiries),
                orders,
                revenue,
                confidence: confidence(views.len()).to_owned(),
            }
        })
        .collect()
}

pub fn confidence(sample_size: usize) -> &'static str {
    match sample_size {
        0..=2 => "insufficient_data",
        3..=4 => "low_confidence",
        _ => "preliminary",
    }
}

pub fn mean(values: &[f64]) -> Option<f64> {
    (!values.is_empty()).then(|| values.iter().sum::<f64>() / values.len() as f64)
}

pub fn median(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let midpoint = sorted.len() / 2;
    Some(if sorted.len() % 2 == 0 {
        (sorted[midpoint - 1] + sorted[midpoint]) / 2.0
    } else {
        sorted[midpoint]
    })
}

pub fn sum_known_i64(values: impl Iterator<Item = Option<i64>>) -> Option<i64> {
    let values = values.flatten().collect::<Vec<_>>();
    (!values.is_empty()).then(|| values.iter().sum())
}

pub fn sum_known_f64(values: impl Iterator<Item = Option<f64>>) -> Option<f64> {
    let values = values.flatten().collect::<Vec<_>>();
    (!values.is_empty()).then(|| values.iter().sum())
}

#[derive(Default)]
struct ScoreValues {
    views_per_day: Option<f64>,
    wants_per_view: Option<f64>,
    inquiries_per_view: Option<f64>,
    orders_per_view: Option<f64>,
    revenue_cumulative: Option<f64>,
}

fn weighted_score(values: &ScoreValues, weights: &ScoreWeights) -> Option<f64> {
    let pairs = [
        (values.views_per_day, weights.views_per_day),
        (values.wants_per_view, weights.wants_per_view),
        (values.inquiries_per_view, weights.inquiries_per_view),
        (values.orders_per_view, weights.orders_per_view),
        (values.revenue_cumulative, weights.revenue_cumulative),
    ];
    let known = pairs
        .into_iter()
        .filter_map(|(value, weight)| value.map(|value| (value, weight)))
        .collect::<Vec<_>>();
    let total_weight = known.iter().map(|(_, weight)| weight).sum::<f64>();
    (total_weight > 0.0).then(|| {
        known
            .iter()
            .map(|(value, weight)| value * weight)
            .sum::<f64>()
            / total_weight
            * 100.0
    })
}

fn max_known(values: impl Iterator<Item = Option<f64>>) -> Option<f64> {
    values
        .flatten()
        .filter(|value| *value >= 0.0)
        .max_by(f64::total_cmp)
}

fn normalize(value: Option<f64>, maximum: Option<f64>) -> Option<f64> {
    match (value, maximum) {
        (Some(value), Some(maximum)) if maximum > 0.0 => Some((value / maximum).clamp(0.0, 1.0)),
        (Some(_), Some(0.0)) => Some(0.0),
        _ => None,
    }
}

fn elapsed_days(start: &str, end: &str) -> Option<f64> {
    let start = DateTime::parse_from_rfc3339(start)
        .ok()?
        .with_timezone(&Utc);
    let end = DateTime::parse_from_rfc3339(end).ok()?.with_timezone(&Utc);
    let seconds = (end - start).num_seconds().max(0) as f64;
    Some((seconds / 86_400.0).max(1.0))
}

fn ratio_i64(numerator: Option<i64>, denominator: Option<i64>) -> Option<f64> {
    ratio_f64(
        numerator.map(|value| value as f64),
        denominator.map(|value| value as f64),
    )
}

fn ratio_mixed(numerator: Option<f64>, denominator: Option<i64>) -> Option<f64> {
    ratio_f64(numerator, denominator.map(|value| value as f64))
}

fn ratio_f64(numerator: Option<f64>, denominator: Option<f64>) -> Option<f64> {
    match (numerator, denominator) {
        (Some(numerator), Some(denominator)) if denominator > 0.0 => Some(numerator / denominator),
        _ => None,
    }
}

fn non_negative_delta(previous: Option<i64>, latest: Option<i64>) -> Option<i64> {
    match (previous, latest) {
        (Some(previous), Some(latest)) if latest >= previous => Some(latest - previous),
        _ => None,
    }
}

fn non_negative_delta_f64(previous: Option<f64>, latest: Option<f64>) -> Option<f64> {
    match (previous, latest) {
        (Some(previous), Some(latest)) if latest >= previous => Some(latest - previous),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::performance::domain::{MetricSource, PublishedMetricSnapshot};

    fn snapshot(views: Option<i64>, inquiries: Option<i64>) -> PublishedMetricSnapshot {
        PublishedMetricSnapshot {
            id: "snapshot".to_owned(),
            product_id: "product".to_owned(),
            publish_job_id: None,
            item_id: None,
            captured_at: "2026-08-13T00:00:00Z".to_owned(),
            source: MetricSource::Manual,
            adapter_version: None,
            views,
            wants: None,
            inquiries,
            valid_inquiries: None,
            orders: Some(1),
            revenue_cumulative: Some(49.0),
            listing_status: None,
            notes: None,
            anomaly_fields: Vec::new(),
            created_at: "2026-08-13T00:00:00Z".to_owned(),
        }
    }

    #[test]
    fn unknown_is_not_zero_and_zero_denominators_are_unknown() {
        let latest = snapshot(None, Some(0));
        let derived = derive("2026-08-12T00:00:00Z", None, Some(&latest));
        assert_eq!(derived.views_per_day, None);
        assert_eq!(derived.inquiries_per_view, None);
        assert_eq!(derived.orders_per_inquiry, None);
    }

    #[test]
    fn derives_rates_and_non_negative_snapshot_deltas() {
        let previous = snapshot(Some(20), Some(2));
        let latest = snapshot(Some(35), Some(4));
        let derived = derive("2026-08-11T00:00:00Z", Some(&previous), Some(&latest));
        assert_eq!(derived.views_per_day, Some(17.5));
        assert_eq!(derived.inquiries_per_view, Some(4.0 / 35.0));
        assert_eq!(derived.recent_delta.views, Some(15));
        assert_eq!(derived.recent_delta.inquiries, Some(2));
        assert_eq!(derived.revenue_per_order, Some(49.0));
    }

    #[test]
    fn cumulative_decrease_does_not_create_a_negative_delta() {
        let previous = snapshot(Some(35), Some(4));
        let latest = snapshot(Some(20), Some(2));
        let result = delta(Some(&previous), Some(&latest));
        assert_eq!(result.views, None);
        assert_eq!(result.inquiries, None);
    }

    #[test]
    fn median_handles_even_and_odd_samples() {
        assert_eq!(median(&[1.0, 9.0, 3.0]), Some(3.0));
        assert_eq!(median(&[1.0, 9.0, 3.0, 5.0]), Some(4.0));
    }

    #[test]
    fn sample_confidence_has_fixed_guardrails() {
        assert_eq!(confidence(2), "insufficient_data");
        assert_eq!(confidence(4), "low_confidence");
        assert_eq!(confidence(5), "preliminary");
    }

    #[test]
    fn score_renormalizes_known_fields() {
        let weights = weights(ScoreGoal::Balanced);
        let score = weighted_score(
            &ScoreValues {
                views_per_day: Some(0.5),
                ..ScoreValues::default()
            },
            &weights,
        );
        assert_eq!(score, Some(50.0));
    }

    #[test]
    fn known_zero_scores_zero_instead_of_becoming_best() {
        assert_eq!(normalize(Some(0.0), Some(0.0)), Some(0.0));
    }

    #[test]
    fn aggregates_service_mean_median_and_known_sample_count() {
        let product = |id: &str, service_type: &str, views: Option<i64>| {
            let latest = views.map(|value| snapshot(Some(value), Some(0)));
            PublishedProductPerformance {
                product_id: id.to_owned(),
                title: format!("Product {id}"),
                service_type: Some(service_type.to_owned()),
                search_intent: None,
                concept: None,
                differentiation_angle: None,
                theme_key: None,
                published_at: "2026-08-12T00:00:00Z".to_owned(),
                published_url: None,
                derived: derive("2026-08-12T00:00:00Z", None, latest.as_ref()),
                latest,
                snapshot_count: usize::from(views.is_some()),
                performance_score: None,
            }
        };
        let products = vec![
            product("p1", "store_poster", Some(10)),
            product("p2", "store_poster", Some(30)),
            product("p3", "store_poster", None),
        ];

        let aggregate = aggregate_by(&products, |item| item.service_type.as_deref())
            .into_iter()
            .next()
            .unwrap();
        assert_eq!(aggregate.published_count, 3);
        assert_eq!(aggregate.known_metric_count, 2);
        assert_eq!(aggregate.mean_views, Some(20.0));
        assert_eq!(aggregate.median_views, Some(20.0));
        assert_eq!(aggregate.confidence, "insufficient_data");
    }
}
