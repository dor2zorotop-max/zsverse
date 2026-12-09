//! Versioned Credits calculation; supplier currency costs remain a separate UNKNOWN field.
use serde_json::Value;

pub fn charge(
    rule: Option<&Value>,
    result: Option<&Value>,
    fixed: i64,
    reserved: i64,
) -> Option<i64> {
    let amount = match rule {
        None => fixed,
        Some(rule) => {
            let result = result?;
            match rule["mode"].as_str()? {
                "tokens" => {
                    let usage = &result["usage"];
                    let input = usage
                        .get("input_tokens")
                        .or_else(|| usage.get("prompt_tokens"))?
                        .as_u64()?;
                    let output = usage
                        .get("output_tokens")
                        .or_else(|| usage.get("completion_tokens"))?
                        .as_u64()?;
                    let unit = rule["tokensPerUnit"].as_u64()?;
                    if unit == 0 {
                        return None;
                    }
                    let weighted = input
                        .checked_mul(rule["inputCredits"].as_u64()?)?
                        .checked_add(output.checked_mul(rule["outputCredits"].as_u64()?)?)?;
                    i64::try_from(weighted.div_ceil(unit))
                        .ok()?
                        .max(rule["minimumCredits"].as_i64()?)
                }
                "images" => i64::try_from(result["images"].as_array()?.len())
                    .ok()?
                    .checked_mul(rule["creditsPerImage"].as_i64()?)?,
                _ => return None,
            }
        }
    };
    (amount >= 0 && amount <= reserved).then_some(amount)
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn actual_tokens_release_unused_reservation_and_accept_both_usage_formats() {
        let rule = json!({"mode":"tokens","tokensPerUnit":1000,"inputCredits":1,"outputCredits":2,"minimumCredits":1});
        for usage in [
            json!({"input_tokens":1250,"output_tokens":510}),
            json!({"prompt_tokens":1250,"completion_tokens":510}),
        ] {
            assert_eq!(
                charge(Some(&rule), Some(&json!({"usage":usage})), 10, 10),
                Some(3)
            )
        }
    }
    #[test]
    fn missing_usage_overflow_or_above_reservation_never_guess_a_charge() {
        let r = json!({"mode":"tokens","tokensPerUnit":1000,"inputCredits":1,"outputCredits":2,"minimumCredits":1});
        assert_eq!(charge(Some(&r), Some(&json!({})), 10, 10), None);
        assert_eq!(
            charge(
                Some(&r),
                Some(&json!({"usage":{"input_tokens":-1,"output_tokens":2}})),
                10,
                10
            ),
            None
        );
        assert_eq!(
            charge(
                Some(&r),
                Some(&json!({"usage":{"input_tokens":999999,"output_tokens":2}})),
                10,
                10
            ),
            None
        );
    }
    #[test]
    fn image_count_and_legacy_fixed_rules_remain_explicit() {
        assert_eq!(
            charge(
                Some(&json!({"mode":"images","creditsPerImage":20})),
                Some(&json!({"images":[{},{}]})),
                60,
                60
            ),
            Some(40)
        );
        assert_eq!(charge(None, None, 10, 20), Some(10));
        assert_eq!(charge(None, None, 30, 20), None);
    }
}
