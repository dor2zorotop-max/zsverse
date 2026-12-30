use crate::ai::domain::ServiceType;

const MAX_CONCEPT_CHARS: usize = 120;
const MAX_SEARCH_INTENT_CHARS: usize = 200;
const MAX_TARGET_CUSTOMER_CHARS: usize = 160;
const MAX_DIFFERENTIATION_CHARS: usize = 240;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct ThemePreferenceContext {
    store_poster: Vec<String>,
    pdf_image_editing: Vec<String>,
    ai_portrait: Vec<String>,
    global_preferences: Vec<String>,
}

impl ThemePreferenceContext {
    pub fn parse(value: &str) -> Self {
        let mut context = Self::default();
        let mut active_service = None;
        for line in value.lines().map(str::trim).filter(|line| !line.is_empty()) {
            for segment in line
                .split([';', '；'])
                .map(str::trim)
                .filter(|part| !part.is_empty())
            {
                if let Some((service_type, remainder)) = split_service_label(segment) {
                    active_service = Some(service_type);
                    context.extend(service_type, remainder);
                } else if let Some(service_type) = active_service {
                    context.extend(service_type, segment);
                } else {
                    extend_values(&mut context.global_preferences, segment);
                }
            }
        }
        context
    }

    pub fn relevant_preferences(&self, service_type: ServiceType) -> &[String] {
        match service_type {
            ServiceType::StorePoster => &self.store_poster,
            ServiceType::PdfImageEditing => &self.pdf_image_editing,
            ServiceType::AiPortrait => &self.ai_portrait,
            ServiceType::Custom => &[],
        }
    }

    pub fn global_preferences(&self) -> &[String] {
        &self.global_preferences
    }

    fn extend(&mut self, service_type: ServiceType, value: &str) {
        let target = match service_type {
            ServiceType::StorePoster => &mut self.store_poster,
            ServiceType::PdfImageEditing => &mut self.pdf_image_editing,
            ServiceType::AiPortrait => &mut self.ai_portrait,
            ServiceType::Custom => &mut self.global_preferences,
        };
        extend_values(target, value);
    }
}

pub fn candidate_invalid_reason(
    concept: &str,
    search_intent: &str,
    target_customer: &str,
    differentiation_angle: &str,
    manual: bool,
) -> Option<&'static str> {
    let fields = [
        concept,
        search_intent,
        target_customer,
        differentiation_angle,
    ];
    let concept_limit = if manual { 240 } else { MAX_CONCEPT_CHARS };
    let search_intent_limit = if manual { 240 } else { MAX_SEARCH_INTENT_CHARS };
    let target_customer_limit = if manual {
        240
    } else {
        MAX_TARGET_CUSTOMER_CHARS
    };
    if concept.chars().count() > concept_limit
        || search_intent.chars().count() > search_intent_limit
        || target_customer.chars().count() > target_customer_limit
        || differentiation_angle.chars().count() > MAX_DIFFERENTIATION_CHARS
    {
        return Some("candidate_field_too_long");
    }
    if fields
        .iter()
        .any(|value| contains_windows_absolute_path(value))
    {
        return Some("candidate_contains_absolute_path");
    }
    let combined = fields.join("\n");
    if service_prefix_flags(&combined)
        .into_iter()
        .filter(|value| *value)
        .count()
        >= 2
    {
        return Some("candidate_contains_theme_configuration");
    }
    if !manual
        && service_label_flags(&combined)
            .into_iter()
            .filter(|value| *value)
            .count()
            >= 2
    {
        return Some("candidate_contains_multiple_service_labels");
    }
    None
}

fn split_service_label(value: &str) -> Option<(ServiceType, &str)> {
    const LABELS: &[(&str, ServiceType)] = &[
        ("pdf_image_editing", ServiceType::PdfImageEditing),
        ("pdf image editing", ServiceType::PdfImageEditing),
        ("store_poster", ServiceType::StorePoster),
        ("store poster", ServiceType::StorePoster),
        ("ai_portrait", ServiceType::AiPortrait),
        ("ai portrait", ServiceType::AiPortrait),
        ("门店海报", ServiceType::StorePoster),
        ("PDF图片编辑", ServiceType::PdfImageEditing),
        ("AI写真", ServiceType::AiPortrait),
        ("PDF", ServiceType::PdfImageEditing),
    ];
    for (label, service_type) in LABELS {
        if !value
            .get(..label.len())
            .is_some_and(|prefix| prefix.eq_ignore_ascii_case(label))
        {
            continue;
        }
        let remainder = value[label.len()..].trim_start();
        if let Some(remainder) = remainder
            .strip_prefix(':')
            .or_else(|| remainder.strip_prefix('：'))
        {
            return Some((*service_type, remainder.trim()));
        }
    }
    None
}

fn extend_values(target: &mut Vec<String>, value: &str) {
    target.extend(
        value
            .split(['、', '，', ','])
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .map(str::to_owned),
    );
}

pub fn contains_windows_absolute_path(value: &str) -> bool {
    value.as_bytes().windows(3).any(|part| {
        part[0].is_ascii_alphabetic() && part[1] == b':' && matches!(part[2], b'\\' | b'/')
    })
}

fn service_prefix_flags(value: &str) -> [bool; 3] {
    [
        has_prefix(value, &["门店海报", "store poster", "store_poster"]),
        has_prefix(value, &["PDF", "pdf image editing", "pdf_image_editing"]),
        has_prefix(value, &["AI写真", "ai portrait", "ai_portrait"]),
    ]
}

fn has_prefix(value: &str, labels: &[&str]) -> bool {
    labels.iter().any(|label| {
        value.match_indices(label).any(|(index, _)| {
            value[index + label.len()..]
                .trim_start()
                .starts_with([':', '：'])
        })
    })
}

fn service_label_flags(value: &str) -> [bool; 3] {
    let lower = value.to_ascii_lowercase();
    [
        ["门店海报", "store poster", "store_poster"]
            .iter()
            .any(|label| lower.contains(label)),
        ["pdf", "文档排版"]
            .iter()
            .any(|label| lower.contains(label)),
        ["ai写真", "ai 写真", "ai portrait", "ai_portrait"]
            .iter()
            .any(|label| lower.contains(label)),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECTIONED: &str = "门店海报：\n火锅开业、海鲜促销\nPDF：\n菜单排版、宣传册修改\nAI写真：\n高级感生活照、职业写真";

    #[test]
    fn parses_sectioned_preferences_by_service() {
        let context = ThemePreferenceContext::parse(SECTIONED);
        assert_eq!(
            context.relevant_preferences(ServiceType::StorePoster),
            ["火锅开业", "海鲜促销"]
        );
        assert_eq!(
            context.relevant_preferences(ServiceType::PdfImageEditing),
            ["菜单排版", "宣传册修改"]
        );
        assert_eq!(
            context.relevant_preferences(ServiceType::AiPortrait),
            ["高级感生活照", "职业写真"]
        );
    }

    #[test]
    fn keeps_unstructured_text_as_global_preferences() {
        let context = ThemePreferenceContext::parse("火锅、海鲜自助、奶茶");
        assert_eq!(context.global_preferences(), ["火锅", "海鲜自助", "奶茶"]);
        assert!(context
            .relevant_preferences(ServiceType::StorePoster)
            .is_empty());
    }

    #[test]
    fn rejects_paths_and_multi_section_configuration() {
        assert_eq!(
            candidate_invalid_reason(
                r"成都火锅 C:\Users\Example\brief.txt",
                "火锅海报",
                "餐饮门店",
                "开业活动",
                false,
            ),
            Some("candidate_contains_absolute_path")
        );
        assert_eq!(
            candidate_invalid_reason(
                "门店海报：火锅开业 PDF：菜单排版 AI写真：职业照",
                "火锅海报",
                "餐饮门店",
                "开业活动",
                false,
            ),
            Some("candidate_contains_theme_configuration")
        );
    }

    #[test]
    fn generated_cross_service_labels_are_rejected_without_overblocking_manual_text() {
        assert_eq!(
            candidate_invalid_reason(
                "门店海报与 PDF 菜单混合服务",
                "组合设计",
                "本地商家",
                "组合交付",
                false,
            ),
            Some("candidate_contains_multiple_service_labels")
        );
        assert_eq!(
            candidate_invalid_reason(
                "门店海报与 PDF 菜单组合服务",
                "组合设计",
                "本地商家",
                "组合交付",
                true,
            ),
            None
        );
    }
}
