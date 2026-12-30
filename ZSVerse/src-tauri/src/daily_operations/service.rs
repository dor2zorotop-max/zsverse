use crate::{
    ai::domain::{GenerationMode, ModelMode, ProductGenerationInput, ServiceType},
    daily_operations::{
        domain::{
            validate_candidate_text, BatchProductionPreview, CandidateSource, DailyPlan,
            DailyStrategy, GeneratePlanInput, ManualPlanItemInput, PlanItemStatus,
            ProductionReadiness, UpdatePlanItemInput,
        },
        hygiene::{
            candidate_invalid_reason, contains_windows_absolute_path, ThemePreferenceContext,
        },
        repository::{CandidateDraft, DailyPlanRepository},
    },
    error::AppError,
};
use rusqlite::Connection;
use sha2::{Digest, Sha256};
use std::collections::{BTreeSet, HashSet};

#[derive(Clone, Copy)]
struct Seed {
    key: &'static str,
    title: &'static str,
    intent: &'static str,
    customer: &'static str,
    angle: &'static str,
}

pub fn generate_plan(
    connection: &Connection,
    input: GeneratePlanInput,
) -> Result<DailyPlan, AppError> {
    let requested_counts = [
        usize::from(input.store_poster_count),
        usize::from(input.pdf_count),
        usize::from(input.portrait_count),
    ];
    let requested = input.strategy();
    if requested.target_count == 0 {
        return Err(validation("at least one daily candidate is required"));
    }
    requested.validate()?;
    if input.theme_preferences.chars().count() > 500 {
        return Err(validation(
            "themePreferences must contain at most 500 characters",
        ));
    }
    if looks_like_absolute_path(&input.theme_preferences) {
        return Err(validation(
            "themePreferences must describe themes, not a local file path",
        ));
    }
    let theme_context = ThemePreferenceContext::parse(&input.theme_preferences);
    let repository = DailyPlanRepository::new(connection);
    let persisted = repository.strategy()?;
    let strategy = DailyStrategy {
        target_count: requested.target_count,
        store_poster_ratio: requested.store_poster_ratio,
        pdf_ratio: requested.pdf_ratio,
        portrait_ratio: requested.portrait_ratio,
        cooldown_days: persisted.cooldown_days,
        allow_ai_expansion: persisted.allow_ai_expansion,
        historical_similarity_enabled: persisted.historical_similarity_enabled,
        ..persisted
    };
    let current = repository.today()?;
    let retained = current
        .as_ref()
        .map(|plan| {
            plan.items
                .iter()
                .filter(|item| item.locked || item.generation_status != PlanItemStatus::Planned)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if retained
        .iter()
        .any(|item| item.sort_order >= i64::from(strategy.target_count))
    {
        return Err(validation(
            "targetCount cannot remove a locked or previously produced item",
        ));
    }

    let retained_counts = counts_for(retained.iter().map(|item| item.service_type));
    let needed = [
        requested_counts[0].saturating_sub(retained_counts[0]),
        requested_counts[1].saturating_sub(retained_counts[1]),
        requested_counts[2].saturating_sub(retained_counts[2]),
    ];
    let total_needed = usize::from(strategy.target_count).saturating_sub(retained.len());
    let balanced = rebalance_counts(needed, total_needed);

    let mut excluded = current
        .as_ref()
        .map(|plan| {
            plan.items
                .iter()
                .map(|item| concept_hash(item.service_type, &item.search_intent))
                .collect::<HashSet<_>>()
        })
        .unwrap_or_default();
    let mut recent_titles = if strategy.historical_similarity_enabled {
        repository.recent_product_titles(strategy.cooldown_days)?
    } else {
        Vec::new()
    };
    recent_titles.extend(
        current
            .as_ref()
            .into_iter()
            .flat_map(|plan| plan.items.iter().map(|item| item.title_seed.clone())),
    );
    let mut recent_intents = current
        .as_ref()
        .map(|plan| {
            plan.items
                .iter()
                .map(|item| item.search_intent.clone())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let schedule = interleave_services(balanced);
    let mut candidates = Vec::with_capacity(schedule.len());
    for service_type in schedule {
        let from_pool = prioritized_candidates(
            repository.candidate_pool(service_type)?,
            service_type,
            &theme_context,
        )
        .into_iter()
        .map(|mut candidate| {
            candidate.requires_reference_images =
                service_type == ServiceType::AiPortrait && strategy.portrait_requires_reference;
            candidate.production_readiness = strategy.readiness_for(service_type);
            candidate
        })
        .find(|candidate| {
            candidate_is_sane(candidate)
                && !excluded.contains(&candidate.concept_hash)
                && !recent_titles
                    .iter()
                    .any(|value| title_similarity(value, &candidate.title_seed) >= 0.72)
                && !recent_intents
                    .iter()
                    .any(|value| title_similarity(value, &candidate.search_intent) >= 0.72)
        });
        let candidate = from_pool
            .map(Ok)
            .unwrap_or_else(|| {
                choose_candidate(
                    service_type,
                    &strategy,
                    &theme_context,
                    &excluded,
                    &recent_titles,
                    &recent_intents,
                    0,
                )
            })
            .or_else(|_| {
                choose_candidate_with_warning(
                    service_type,
                    &strategy,
                    &theme_context,
                    &excluded,
                    &recent_titles,
                    &recent_intents,
                    0,
                )
            })?;
        excluded.insert(candidate.concept_hash.clone());
        recent_titles.push(candidate.title_seed.clone());
        recent_intents.push(candidate.search_intent.clone());
        candidates.push(candidate);
    }
    repository.upsert_candidate_concepts(&candidates)?;
    repository.create_or_replace_today(
        strategy.target_count,
        input.theme_preferences.trim(),
        &candidates,
    )
}

pub fn add_manual_item(
    connection: &Connection,
    input: ManualPlanItemInput,
) -> Result<DailyPlan, AppError> {
    validate_candidate_text(&input.title_seed, "titleSeed")?;
    validate_candidate_text(&input.search_intent, "searchIntent")?;
    validate_candidate_fields(
        &input.title_seed,
        &input.search_intent,
        &input.target_customer,
        &input.differentiation_angle,
        true,
    )?;
    let candidate = CandidateDraft {
        service_type: input.service_type,
        title_seed: input.title_seed.trim().to_owned(),
        search_intent: input.search_intent.trim().to_owned(),
        target_customer: input.target_customer.trim().to_owned(),
        differentiation_angle: input.differentiation_angle.trim().to_owned(),
        requires_reference_images: input.production_readiness
            == ProductionReadiness::NeedsReference,
        production_readiness: input.production_readiness,
        source_strategy: CandidateSource::ManualAdded,
        template_key: None,
        concept_hash: concept_hash(input.service_type, &input.search_intent),
        similarity_warning: false,
        similarity_warning_message: None,
    };
    let repository = DailyPlanRepository::new(connection);
    let plan = repository.get(&input.plan_id)?;
    if plan.items.len() >= 30 {
        return Err(validation("a daily plan cannot contain more than 30 items"));
    }
    if candidate_conflicts_with_plan(&candidate, &plan, "") {
        return Err(validation(
            "candidate duplicates another item in today's plan",
        ));
    }
    repository.upsert_candidate_concepts(std::slice::from_ref(&candidate))?;
    repository.add_item(&input.plan_id, &candidate)
}

pub fn update_item(
    connection: &Connection,
    input: UpdatePlanItemInput,
) -> Result<DailyPlan, AppError> {
    validate_candidate_text(&input.title_seed, "titleSeed")?;
    validate_candidate_text(&input.search_intent, "searchIntent")?;
    validate_candidate_fields(
        &input.title_seed,
        &input.search_intent,
        &input.target_customer,
        &input.differentiation_angle,
        true,
    )?;
    let repository = DailyPlanRepository::new(connection);
    let existing = repository.item(&input.id)?;
    let hash = concept_hash(existing.service_type, &input.search_intent);
    let plan = repository.get(&existing.daily_plan_id)?;
    if plan
        .items
        .iter()
        .filter(|item| item.id != input.id)
        .any(|item| {
            candidate_values_conflict(
                existing.service_type,
                &input.title_seed,
                &input.search_intent,
                &hash,
                item,
            )
        })
    {
        return Err(validation(
            "candidate duplicates another item in today's plan",
        ));
    }
    repository.update_item(&input, &hash)
}

pub fn replace_item(connection: &Connection, id: &str) -> Result<DailyPlan, AppError> {
    let repository = DailyPlanRepository::new(connection);
    let current = repository.item(id)?;
    if current.locked {
        return Err(validation("unlock an item before replacing it"));
    }
    let strategy = repository.strategy()?;
    let plan = repository.get(&current.daily_plan_id)?;
    let excluded = plan
        .items
        .iter()
        .map(|item| concept_hash(item.service_type, &item.search_intent))
        .collect::<HashSet<_>>();
    let mut recent_titles = if strategy.historical_similarity_enabled {
        repository.recent_product_titles(strategy.cooldown_days)?
    } else {
        Vec::new()
    };
    recent_titles.extend(plan.items.iter().map(|item| item.title_seed.clone()));
    let recent_intents = plan
        .items
        .iter()
        .map(|item| item.search_intent.clone())
        .collect::<Vec<_>>();
    let theme_context = ThemePreferenceContext::parse(&plan.notes);
    let from_pool = prioritized_candidates(
        repository.candidate_pool(current.service_type)?,
        current.service_type,
        &theme_context,
    )
    .into_iter()
    .map(|mut candidate| {
        candidate.requires_reference_images =
            current.service_type == ServiceType::AiPortrait && strategy.portrait_requires_reference;
        candidate.production_readiness = strategy.readiness_for(current.service_type);
        candidate
    })
    .find(|candidate| {
        candidate_is_sane(candidate)
            && !excluded.contains(&candidate.concept_hash)
            && !recent_titles
                .iter()
                .any(|value| title_similarity(value, &candidate.title_seed) >= 0.72)
            && !recent_intents
                .iter()
                .any(|value| title_similarity(value, &candidate.search_intent) >= 0.72)
    });
    let candidate = from_pool
        .map(Ok)
        .unwrap_or_else(|| {
            choose_candidate(
                current.service_type,
                &strategy,
                &theme_context,
                &excluded,
                &recent_titles,
                &recent_intents,
                current.sort_order as usize + 1,
            )
        })
        .or_else(|_| {
            choose_candidate_with_warning(
                current.service_type,
                &strategy,
                &theme_context,
                &excluded,
                &recent_titles,
                &recent_intents,
                current.sort_order as usize + 1,
            )
        })?;
    repository.upsert_candidate_concepts(std::slice::from_ref(&candidate))?;
    repository.replace_item(id, &candidate)
}

pub fn production_input(
    item: &crate::daily_operations::domain::DailyPlanItem,
) -> ProductGenerationInput {
    ProductGenerationInput {
        mode: GenerationMode::Create,
        service_type: item.service_type,
        brief: format!(
            "{}。差异化方向：{}",
            item.title_seed, item.differentiation_angle
        ),
        target_customer: item.target_customer.clone(),
        selling_points: vec![item.differentiation_angle.clone()],
        tone: "专业、清晰、克制".to_owned(),
        seed_keywords: vec![item.search_intent.clone()],
        expected_price_min: None,
        expected_price_max: None,
        notes: "来自今日运营计划；不得虚构销量、案例或保证性结果。".to_owned(),
        model_mode: ModelMode::Standard,
        source_product_id: None,
    }
}

pub fn batch_preview(
    items: &[crate::daily_operations::domain::DailyPlanItem],
    strategy: &DailyStrategy,
    text_provider: Option<String>,
    image_provider: Option<String>,
    text_configured: bool,
    image_configured: bool,
) -> BatchProductionPreview {
    let active = items
        .iter()
        .filter(|item| {
            item.generation_status == crate::daily_operations::domain::PlanItemStatus::Planned
        })
        .collect::<Vec<_>>();
    let count = |readiness| {
        active
            .iter()
            .filter(|item| item.production_readiness == readiness)
            .count()
    };
    let ready_count = count(ProductionReadiness::Ready);
    let content_only_count = count(ProductionReadiness::ContentOnly);
    let needs_reference_count = count(ProductionReadiness::NeedsReference);
    let manual_count = count(ProductionReadiness::ManualOnly) + count(ProductionReadiness::Blocked);
    let image_products = active
        .iter()
        .filter(|item| {
            item.production_readiness == ProductionReadiness::Ready
                && item.service_type == ServiceType::StorePoster
        })
        .count();
    BatchProductionPreview {
        ready_count,
        content_only_count,
        needs_reference_count,
        manual_count,
        text_task_count: ready_count + content_only_count + needs_reference_count,
        image_task_count: if strategy.auto_generate_images {
            image_products * 3
        } else {
            0
        },
        hosted_task_count: 0,
        text_provider,
        image_provider,
        text_configured,
        image_configured,
        auto_generate_images: strategy.auto_generate_images,
    }
}

pub fn require_batch_confirmation(confirmed: bool) -> Result<(), AppError> {
    if confirmed {
        Ok(())
    } else {
        Err(AppError::new(
            "BATCH_CONFIRMATION_REQUIRED",
            "m4.errors.confirmationRequired",
            None,
        ))
    }
}

pub fn concept_hash(service_type: ServiceType, intent: &str) -> String {
    let normalized = normalize(intent);
    let mut digest = Sha256::new();
    digest.update(service_type.as_str().as_bytes());
    digest.update(b":");
    digest.update(normalized.as_bytes());
    digest
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn candidate_conflicts_with_plan(
    candidate: &CandidateDraft,
    plan: &DailyPlan,
    replacing_id: &str,
) -> bool {
    plan.items
        .iter()
        .filter(|item| item.id != replacing_id)
        .any(|item| {
            candidate_values_conflict(
                candidate.service_type,
                &candidate.title_seed,
                &candidate.search_intent,
                &candidate.concept_hash,
                item,
            )
        })
}

pub fn candidate_is_sane(candidate: &CandidateDraft) -> bool {
    candidate_invalid_reason(
        &candidate.title_seed,
        &candidate.search_intent,
        &candidate.target_customer,
        &candidate.differentiation_angle,
        candidate.source_strategy == CandidateSource::ManualAdded,
    )
    .is_none()
}

fn validate_candidate_fields(
    concept: &str,
    search_intent: &str,
    target_customer: &str,
    differentiation_angle: &str,
    manual: bool,
) -> Result<(), AppError> {
    candidate_invalid_reason(
        concept,
        search_intent,
        target_customer,
        differentiation_angle,
        manual,
    )
    .map_or(Ok(()), |reason| Err(validation(reason)))
}

fn candidate_values_conflict(
    service_type: ServiceType,
    title: &str,
    search_intent: &str,
    hash: &str,
    item: &crate::daily_operations::domain::DailyPlanItem,
) -> bool {
    service_type == item.service_type
        && (concept_hash(item.service_type, &item.search_intent) == hash
            || title_similarity(&item.title_seed, title) >= 0.72
            || title_similarity(&item.search_intent, search_intent) >= 0.72)
}

#[cfg(test)]
fn allocate_counts(strategy: &DailyStrategy) -> [usize; 3] {
    let target = usize::from(strategy.target_count);
    let ratios = [
        strategy.store_poster_ratio,
        strategy.pdf_ratio,
        strategy.portrait_ratio,
    ];
    let mut counts = [0; 3];
    let mut remainders = Vec::with_capacity(3);
    for (index, ratio) in ratios.into_iter().enumerate() {
        let scaled = target * usize::from(ratio);
        counts[index] = scaled / 100;
        remainders.push((scaled % 100, index));
    }
    remainders.sort_by(|left, right| right.cmp(left));
    for (_, index) in remainders
        .into_iter()
        .take(target - counts.iter().sum::<usize>())
    {
        counts[index] += 1;
    }
    counts
}

fn rebalance_counts(mut counts: [usize; 3], target: usize) -> [usize; 3] {
    let mut index = 0;
    while counts.iter().sum::<usize>() < target {
        counts[index % 3] += 1;
        index += 1;
    }
    while counts.iter().sum::<usize>() > target {
        let index = counts
            .iter()
            .enumerate()
            .max_by_key(|(_, count)| *count)
            .map(|(index, _)| index)
            .expect("service counts are never empty");
        counts[index] -= 1;
    }
    counts
}

fn counts_for(values: impl Iterator<Item = ServiceType>) -> [usize; 3] {
    let mut counts = [0; 3];
    for value in values {
        if let Some(index) = service_index(value) {
            counts[index] += 1;
        }
    }
    counts
}

fn service_index(value: ServiceType) -> Option<usize> {
    match value {
        ServiceType::StorePoster => Some(0),
        ServiceType::PdfImageEditing => Some(1),
        ServiceType::AiPortrait => Some(2),
        ServiceType::Custom => None,
    }
}

fn interleave_services(mut counts: [usize; 3]) -> Vec<ServiceType> {
    let types = [
        ServiceType::StorePoster,
        ServiceType::PdfImageEditing,
        ServiceType::AiPortrait,
    ];
    let mut result = Vec::with_capacity(counts.iter().sum());
    while counts.iter().any(|value| *value > 0) {
        for index in 0..3 {
            if counts[index] > 0 {
                result.push(types[index]);
                counts[index] -= 1;
            }
        }
    }
    result
}

fn choose_candidate(
    service_type: ServiceType,
    strategy: &DailyStrategy,
    theme: &ThemePreferenceContext,
    excluded: &HashSet<String>,
    recent_titles: &[String],
    recent_intents: &[String],
    offset: usize,
) -> Result<CandidateDraft, AppError> {
    let seeds = ordered_seeds(service_type, theme);
    let modifiers = ["搜索直达", "场景细分", "交付清单", "品质升级"];
    for turn in 0..(seeds.len() * modifiers.len()) {
        let index = (turn + offset) % seeds.len();
        let round = ((turn + offset) / seeds.len()) % modifiers.len();
        let seed = seeds[index];
        let modifier = modifiers[round];
        let intent = format!("{} {}", seed.intent, modifier);
        let hash = concept_hash(service_type, &intent);
        let title = seed.title.to_owned();
        if !excluded.contains(&hash)
            && !recent_titles
                .iter()
                .any(|value| title_similarity(value, &title) >= 0.72)
            && !recent_intents
                .iter()
                .any(|value| title_similarity(value, &intent) >= 0.72)
        {
            return Ok(CandidateDraft {
                service_type,
                title_seed: title,
                search_intent: intent,
                target_customer: seed.customer.to_owned(),
                differentiation_angle: seed.angle.to_owned(),
                requires_reference_images: service_type == ServiceType::AiPortrait
                    && strategy.portrait_requires_reference,
                production_readiness: strategy.readiness_for(service_type),
                source_strategy: CandidateSource::RotationPool,
                template_key: Some(format!("{}.{}.{}", service_type.as_str(), seed.key, round)),
                concept_hash: hash,
                similarity_warning: false,
                similarity_warning_message: None,
            });
        }
    }
    Err(AppError::new(
        "DAILY_PLAN_POOL_EXHAUSTED",
        "m4.errors.poolExhausted",
        None,
    ))
}

fn choose_candidate_with_warning(
    service_type: ServiceType,
    strategy: &DailyStrategy,
    theme: &ThemePreferenceContext,
    excluded: &HashSet<String>,
    recent_titles: &[String],
    recent_intents: &[String],
    offset: usize,
) -> Result<CandidateDraft, AppError> {
    let seeds = ordered_seeds(service_type, theme);
    let modifiers = ["搜索直达", "场景细分", "交付清单", "品质升级"];
    let mut fallback = None;
    for turn in 0..(seeds.len() * modifiers.len()) {
        let seed = seeds[(turn + offset) % seeds.len()];
        let round = ((turn + offset) / seeds.len()) % modifiers.len();
        let modifier = modifiers[round];
        let intent = format!("{} {}", seed.intent, modifier);
        let hash = concept_hash(service_type, &intent);
        if excluded.contains(&hash) {
            continue;
        }
        if recent_intents
            .iter()
            .any(|value| title_similarity(value, &intent) >= 0.72)
        {
            continue;
        }
        let title = seed.title.to_owned();
        let similar = recent_titles
            .iter()
            .find(|value| title_similarity(value, &title) >= 0.45);
        let candidate = CandidateDraft {
            service_type,
            title_seed: title,
            search_intent: intent,
            target_customer: seed.customer.to_owned(),
            differentiation_angle: seed.angle.to_owned(),
            requires_reference_images: service_type == ServiceType::AiPortrait
                && strategy.portrait_requires_reference,
            production_readiness: strategy.readiness_for(service_type),
            source_strategy: CandidateSource::TemplateSeed,
            template_key: Some(format!("{}.{}.{}", service_type.as_str(), seed.key, round)),
            concept_hash: hash,
            similarity_warning: similar.is_some(),
            similarity_warning_message: similar
                .map(|value| format!("与近期候选“{}”相似度较高", value)),
        };
        if similar.is_none() {
            return Ok(candidate);
        }
        fallback.get_or_insert(candidate);
    }
    fallback
        .ok_or_else(|| AppError::new("DAILY_PLAN_POOL_EXHAUSTED", "m4.errors.poolExhausted", None))
}

fn normalize(value: &str) -> String {
    value
        .chars()
        .filter(|value| value.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn ordered_seeds(service_type: ServiceType, theme: &ThemePreferenceContext) -> Vec<&'static Seed> {
    let mut seeds = seeds_for(service_type).iter().collect::<Vec<_>>();
    seeds.sort_by_key(|seed| {
        std::cmp::Reverse(seed_preference_score(
            seed,
            theme.relevant_preferences(service_type),
            theme.global_preferences(),
        ))
    });
    seeds
}

fn seed_preference_score(seed: &Seed, relevant: &[String], global: &[String]) -> usize {
    preference_score(
        &format!(
            "{} {} {} {}",
            seed.title, seed.intent, seed.customer, seed.angle
        ),
        relevant,
        global,
    )
}

fn prioritized_candidates(
    mut candidates: Vec<CandidateDraft>,
    service_type: ServiceType,
    theme: &ThemePreferenceContext,
) -> Vec<CandidateDraft> {
    candidates.sort_by_key(|candidate| {
        std::cmp::Reverse(preference_score(
            &format!(
                "{} {} {} {}",
                candidate.title_seed,
                candidate.search_intent,
                candidate.target_customer,
                candidate.differentiation_angle
            ),
            theme.relevant_preferences(service_type),
            theme.global_preferences(),
        ))
    });
    candidates
}

fn preference_score(text: &str, relevant: &[String], global: &[String]) -> usize {
    let seed_text = normalize(text);
    relevant
        .iter()
        .map(|value| (value, 2))
        .chain(global.iter().map(|value| (value, 1)))
        .filter_map(|(value, weight)| {
            let preference = normalize(value);
            (!preference.is_empty()
                && (seed_text.contains(&preference)
                    || preference.contains(&seed_text)
                    || bigrams(&preference)
                        .intersection(&bigrams(&seed_text))
                        .next()
                        .is_some()))
            .then_some(weight)
        })
        .sum()
}

fn looks_like_absolute_path(value: &str) -> bool {
    contains_windows_absolute_path(value)
}

fn title_similarity(left: &str, right: &str) -> f32 {
    let left = bigrams(&normalize(left));
    let right = bigrams(&normalize(right));
    if left.is_empty() || right.is_empty() {
        return 0.0;
    }
    let intersection = left.intersection(&right).count() as f32;
    intersection / (left.len() + right.len() - intersection as usize) as f32
}

fn bigrams(value: &str) -> BTreeSet<String> {
    let chars = value.chars().collect::<Vec<_>>();
    chars.windows(2).map(|pair| pair.iter().collect()).collect()
}

fn seeds_for(service_type: ServiceType) -> &'static [Seed] {
    match service_type {
        ServiceType::StorePoster => STORE_POSTER_SEEDS,
        ServiceType::PdfImageEditing => PDF_SEEDS,
        ServiceType::AiPortrait => PORTRAIT_SEEDS,
        ServiceType::Custom => &[],
    }
}

const STORE_POSTER_SEEDS: &[Seed] = &[
    Seed {
        key: "seafood",
        title: "海鲜自助餐厅活动海报设计",
        intent: "海鲜自助海报设计",
        customer: "海鲜餐厅与自助餐门店",
        angle: "突出丰富食材和活动信息层级",
    },
    Seed {
        key: "hotpot",
        title: "火锅店开业宣传海报设计",
        intent: "火锅店开业海报",
        customer: "火锅店经营者",
        angle: "营造热闹开业氛围并保持价格区清晰",
    },
    Seed {
        key: "tea",
        title: "奶茶店新品宣传海报",
        intent: "奶茶新品海报",
        customer: "茶饮门店",
        angle: "聚焦新品杯型与清爽视觉识别",
    },
    Seed {
        key: "bbq",
        title: "烧烤店夜宵活动海报",
        intent: "烧烤夜宵海报",
        customer: "烧烤与夜宵门店",
        angle: "强化夜间消费场景与招牌菜展示",
    },
    Seed {
        key: "bakery",
        title: "烘焙店节日促销海报",
        intent: "烘焙促销海报",
        customer: "面包与甜品门店",
        angle: "以产品质感和礼赠场景建立高级感",
    },
    Seed {
        key: "coffee",
        title: "咖啡店季节限定海报",
        intent: "咖啡新品海报",
        customer: "咖啡馆",
        angle: "使用克制版式突出季节限定产品",
    },
    Seed {
        key: "beauty",
        title: "美容门店到店活动海报",
        intent: "美容店活动海报",
        customer: "美容与护理门店",
        angle: "清晰表达服务项目并避免夸大功效",
    },
    Seed {
        key: "fitness",
        title: "健身工作室体验课海报",
        intent: "健身体验课海报",
        customer: "健身房与工作室",
        angle: "突出课程场景和专业训练氛围",
    },
    Seed {
        key: "flowers",
        title: "花店节日预订宣传海报",
        intent: "花店节日海报",
        customer: "花店经营者",
        angle: "兼顾花材细节、预订信息和礼赠氛围",
    },
    Seed {
        key: "restaurant",
        title: "餐厅招牌菜推广海报",
        intent: "餐厅菜品海报",
        customer: "本地餐饮门店",
        angle: "以真实菜品质感作为主要视觉焦点",
    },
];

const PDF_SEEDS: &[Seed] = &[
    Seed {
        key: "menu",
        title: "PDF 菜单排版修改服务",
        intent: "PDF菜单排版",
        customer: "餐饮门店",
        angle: "保持原有信息完整并提升菜单可读性",
    },
    Seed {
        key: "brochure",
        title: "PDF 宣传册文字修改",
        intent: "PDF宣传册修改",
        customer: "小微企业与门店",
        angle: "在不破坏版式的前提下完成内容更新",
    },
    Seed {
        key: "quotation",
        title: "PDF 表格与报价单版式优化",
        intent: "PDF报价单排版",
        customer: "销售与服务团队",
        angle: "统一表格层级、对齐和信息密度",
    },
    Seed {
        key: "catalog",
        title: "PDF 产品目录更新排版",
        intent: "PDF产品目录修改",
        customer: "零售与批发商家",
        angle: "支持产品信息替换与目录结构整理",
    },
    Seed {
        key: "ocr",
        title: "扫描 PDF 文字重排服务",
        intent: "扫描PDF文字重排",
        customer: "需要整理存档资料的用户",
        angle: "结合 OCR 校对重建可编辑版式",
    },
    Seed {
        key: "proposal",
        title: "PDF 方案书版面整理",
        intent: "PDF方案书排版",
        customer: "商务与项目团队",
        angle: "优化章节层级和跨页阅读节奏",
    },
    Seed {
        key: "resume",
        title: "PDF 简历内容替换排版",
        intent: "PDF简历修改",
        customer: "求职者",
        angle: "保持专业结构并改善信息扫描效率",
    },
    Seed {
        key: "manual",
        title: "PDF 说明书格式统一",
        intent: "PDF说明书排版",
        customer: "产品与运营团队",
        angle: "统一标题、图注、页码和目录格式",
    },
    Seed {
        key: "form",
        title: "PDF 表单版式整理",
        intent: "PDF表单修改",
        customer: "行政与业务团队",
        angle: "改善字段对齐和打印填写体验",
    },
    Seed {
        key: "course",
        title: "PDF 课程资料排版美化",
        intent: "PDF课件资料排版",
        customer: "培训师与知识服务团队",
        angle: "提升长文档层级和重点信息识别",
    },
];

const PORTRAIT_SEEDS: &[Seed] = &[
    Seed {
        key: "business",
        title: "AI 商务形象写真",
        intent: "AI商务写真",
        customer: "职场人士与创业者",
        angle: "保留人物识别特征并呈现可靠职业气质",
    },
    Seed {
        key: "daily",
        title: "AI 日常生活照",
        intent: "AI生活照",
        customer: "希望补充自然照片的个人用户",
        angle: "自然光和生活化动作，避免过度修饰",
    },
    Seed {
        key: "visit",
        title: "AI 高级感探店写真",
        intent: "AI探店写真",
        customer: "内容创作者与门店主理人",
        angle: "结合门店空间与自然人物互动",
    },
    Seed {
        key: "workplace",
        title: "AI 职场办公写真",
        intent: "AI职场写真",
        customer: "职场人士",
        angle: "真实办公环境和克制商务造型",
    },
    Seed {
        key: "travel",
        title: "AI 城市旅行写真",
        intent: "AI旅行写真",
        customer: "个人用户与旅行内容创作者",
        angle: "利用城市地标氛围但不伪造真实经历",
    },
    Seed {
        key: "coffee",
        title: "AI 咖啡馆氛围写真",
        intent: "AI咖啡馆写真",
        customer: "个人用户",
        angle: "温和室内光与自然坐姿构图",
    },
    Seed {
        key: "outdoor",
        title: "AI 户外自然光写真",
        intent: "AI户外写真",
        customer: "个人用户",
        angle: "柔和自然光和真实环境纵深",
    },
    Seed {
        key: "profile",
        title: "AI 社交头像写真",
        intent: "AI头像写真",
        customer: "需要更新社交头像的用户",
        angle: "清晰面部、干净背景和自然表情",
    },
    Seed {
        key: "fashion",
        title: "AI 简约时尚写真",
        intent: "AI时尚写真",
        customer: "个人用户与穿搭创作者",
        angle: "服装轮廓清晰，风格参考不改变人物身份",
    },
    Seed {
        key: "festival",
        title: "AI 节日主题写真",
        intent: "AI节日写真",
        customer: "个人与家庭用户",
        angle: "节日元素适量，主体保持自然突出",
    },
];

fn validation(detail: impl Into<String>) -> AppError {
    AppError::new(
        "DAILY_PLAN_VALIDATION",
        "m4.errors.validation",
        Some(detail.into()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{daily_operations::repository::DailyPlanRepository, database::run_migrations};

    fn database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
    }

    fn input() -> GeneratePlanInput {
        GeneratePlanInput {
            store_poster_count: 4,
            pdf_count: 3,
            portrait_count: 3,
            theme_preferences: String::new(),
        }
    }

    #[test]
    fn ratio_allocation_is_exact_and_interleaved() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        assert_eq!(plan.items.len(), 10);
        assert_eq!(
            plan.items
                .iter()
                .filter(|item| item.service_type == ServiceType::StorePoster)
                .count(),
            4
        );
        assert_eq!(
            plan.items
                .iter()
                .filter(|item| item.service_type == ServiceType::PdfImageEditing)
                .count(),
            3
        );
        assert_eq!(
            plan.items
                .iter()
                .filter(|item| item.service_type == ServiceType::AiPortrait)
                .count(),
            3
        );
        assert_ne!(plan.items[0].service_type, plan.items[1].service_type);
    }

    #[test]
    fn count_mode_preserves_requested_four_three_three() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let counts = counts_for(plan.items.iter().map(|item| item.service_type));
        assert_eq!(counts, [4, 3, 3]);
        assert_eq!(plan.target_count, 10);
    }

    #[test]
    fn count_mode_supports_thirty_items_in_one_service() {
        let connection = database();
        let plan = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 30,
                pdf_count: 0,
                portrait_count: 0,
                theme_preferences: String::new(),
            },
        )
        .unwrap();
        assert_eq!(plan.items.len(), 30);
        assert!(plan
            .items
            .iter()
            .all(|item| item.service_type == ServiceType::StorePoster));
    }

    #[test]
    fn default_ratios_allocate_small_targets_deterministically() {
        let strategy = DailyStrategy {
            target_count: 3,
            ..DailyStrategy::default()
        };
        assert_eq!(allocate_counts(&strategy), [1, 1, 1]);
        let strategy = DailyStrategy {
            target_count: 7,
            ..DailyStrategy::default()
        };
        assert_eq!(allocate_counts(&strategy), [3, 2, 2]);
    }

    #[test]
    fn zero_count_plan_is_rejected_without_writing() {
        let connection = database();
        let error = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 0,
                pdf_count: 0,
                portrait_count: 0,
                theme_preferences: String::new(),
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "DAILY_PLAN_VALIDATION");
        assert!(DailyPlanRepository::new(&connection)
            .today()
            .unwrap()
            .is_none());
    }

    #[test]
    fn theme_preferences_reject_local_absolute_paths() {
        let connection = database();
        let mut value = input();
        value.theme_preferences = r"C:\Users\Example\test-image.png".to_owned();
        let error = generate_plan(&connection, value).unwrap_err();
        assert_eq!(error.code, "DAILY_PLAN_VALIDATION");
    }

    #[test]
    fn theme_preferences_guide_selection_without_entering_candidate_fields() {
        let connection = database();
        let raw_theme = "门店海报：\n火锅开业、海鲜促销\nPDF：\n菜单排版、宣传册修改\nAI写真：\n高级感生活照、职业写真";
        let plan = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 1,
                pdf_count: 1,
                portrait_count: 1,
                theme_preferences: raw_theme.to_owned(),
            },
        )
        .unwrap();
        assert!(plan.items.iter().all(|item| {
            !item.title_seed.contains(raw_theme)
                && !item.search_intent.contains(raw_theme)
                && !item.differentiation_angle.contains(raw_theme)
                && !item.title_seed.contains("搜索直达")
                && candidate_invalid_reason(
                    &item.title_seed,
                    &item.search_intent,
                    &item.target_customer,
                    &item.differentiation_angle,
                    false,
                )
                .is_none()
        }));
    }

    #[test]
    fn candidate_pool_skips_polluted_records_and_keeps_clean_records() {
        let connection = database();
        connection
            .execute(
                r#"INSERT INTO candidate_concepts
                   (id, service_type, concept, search_intent, target_customer,
                    differentiation_angle, source, normalized_hash, created_at)
                   VALUES ('polluted', 'store_poster',
                           '门店海报：火锅 PDF：菜单 AI写真：职业照', '组合服务',
                           '本地商家', '组合方向', 'ai_expansion', 'polluted-hash',
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
                [],
            )
            .unwrap();
        let clean = CandidateDraft {
            service_type: ServiceType::StorePoster,
            title_seed: "成都火锅开业海报".to_owned(),
            search_intent: "成都火锅门店开业视觉".to_owned(),
            target_customer: "火锅门店".to_owned(),
            differentiation_angle: "突出开业信息".to_owned(),
            requires_reference_images: false,
            production_readiness: ProductionReadiness::Ready,
            source_strategy: CandidateSource::ManualAdded,
            template_key: None,
            concept_hash: "clean-hash".to_owned(),
            similarity_warning: false,
            similarity_warning_message: None,
        };
        let repository = DailyPlanRepository::new(&connection);
        repository
            .upsert_candidate_concepts(std::slice::from_ref(&clean))
            .unwrap();
        let pool = repository.candidate_pool(ServiceType::StorePoster).unwrap();
        assert!(pool.iter().any(|item| item.concept_hash == "clean-hash"));
        assert!(pool.iter().all(|item| item.concept_hash != "polluted-hash"));
    }

    #[test]
    fn polluted_pool_candidate_is_not_used_by_replace_or_regeneration() {
        let connection = database();
        let plan = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 1,
                pdf_count: 1,
                portrait_count: 1,
                theme_preferences: String::new(),
            },
        )
        .unwrap();
        connection
            .execute(
                r#"INSERT INTO candidate_concepts
                   (id, service_type, concept, search_intent, target_customer,
                    differentiation_angle, source, normalized_hash, created_at)
                   VALUES ('polluted', 'store_poster', 'D:\private\prompt.txt',
                           '污染候选', '本地商家', '测试', 'ai_expansion', 'polluted-hash',
                           '2000-01-01T00:00:00.000Z')"#,
                [],
            )
            .unwrap();
        let poster = plan
            .items
            .iter()
            .find(|item| item.service_type == ServiceType::StorePoster)
            .unwrap();
        let replaced = replace_item(&connection, &poster.id).unwrap();
        assert!(replaced
            .items
            .iter()
            .all(|item| item.title_seed != r"D:\private\prompt.txt"));

        let locked = replaced
            .items
            .iter()
            .find(|item| item.service_type == ServiceType::PdfImageEditing)
            .unwrap()
            .clone();
        update_item(
            &connection,
            UpdatePlanItemInput {
                id: locked.id.clone(),
                title_seed: locked.title_seed.clone(),
                search_intent: locked.search_intent.clone(),
                target_customer: locked.target_customer.clone(),
                differentiation_angle: locked.differentiation_angle.clone(),
                production_readiness: locked.production_readiness,
                locked: true,
            },
        )
        .unwrap();
        let regenerated = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 1,
                pdf_count: 1,
                portrait_count: 1,
                theme_preferences: "火锅、菜单、职业照".to_owned(),
            },
        )
        .unwrap();
        assert!(regenerated.items.iter().any(|item| item.id == locked.id));
        assert!(regenerated.items.iter().all(|item| {
            candidate_invalid_reason(
                &item.title_seed,
                &item.search_intent,
                &item.target_customer,
                &item.differentiation_angle,
                item.source_strategy == CandidateSource::ManualAdded,
            )
            .is_none()
        }));
    }

    #[test]
    fn malformed_old_planned_item_remains_readable_with_warning() {
        let connection = database();
        let plan = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 1,
                pdf_count: 0,
                portrait_count: 0,
                theme_preferences: String::new(),
            },
        )
        .unwrap();
        connection
            .execute(
                "UPDATE daily_plan_items SET title_seed = ?2 WHERE id = ?1",
                rusqlite::params![plan.items[0].id, r"C:\Users\Example\old-theme.txt"],
            )
            .unwrap();
        let loaded = DailyPlanRepository::new(&connection).get(&plan.id).unwrap();
        assert_eq!(
            loaded.items[0].title_seed,
            r"C:\Users\Example\old-theme.txt"
        );
        assert!(loaded.items[0].similarity_warning);
        assert_eq!(
            loaded.items[0].similarity_warning_message.as_deref(),
            Some("malformed_candidate")
        );
    }

    #[test]
    fn candidate_pool_persists_and_records_usage() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM candidate_concepts", [], |row| {
                row.get(0)
            })
            .unwrap();
        let used: i64 = connection
            .query_row(
                "SELECT SUM(times_used) FROM candidate_concepts",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert!(count >= plan.items.len() as i64);
        assert_eq!(used, plan.items.len() as i64);
    }

    #[test]
    fn rebalancing_reduces_shortages_when_retained_type_exceeds_ratio() {
        assert_eq!(rebalance_counts([0, 3, 3], 4), [0, 2, 2]);
        assert_eq!(rebalance_counts([0, 4, 1], 3), [0, 2, 1]);
    }

    #[test]
    fn readiness_routes_three_business_types() {
        let strategy = DailyStrategy::default();
        assert_eq!(
            strategy.readiness_for(ServiceType::StorePoster),
            ProductionReadiness::Ready
        );
        assert_eq!(
            strategy.readiness_for(ServiceType::PdfImageEditing),
            ProductionReadiness::ContentOnly
        );
        assert_eq!(
            strategy.readiness_for(ServiceType::AiPortrait),
            ProductionReadiness::NeedsReference
        );
    }

    #[test]
    fn regeneration_keeps_locked_item_and_softens_historical_cooldown() {
        let connection = database();
        let first = generate_plan(&connection, input()).unwrap();
        let locked_id = first.items[0].id.clone();
        let locked_title = first.items[0].title_seed.clone();
        let mut update = UpdatePlanItemInput {
            id: locked_id.clone(),
            title_seed: locked_title.clone(),
            search_intent: first.items[0].search_intent.clone(),
            target_customer: first.items[0].target_customer.clone(),
            differentiation_angle: first.items[0].differentiation_angle.clone(),
            production_readiness: first.items[0].production_readiness,
            locked: true,
        };
        update_item(&connection, update.clone()).unwrap();
        let regenerated = generate_plan(&connection, input()).unwrap();
        let preserved = regenerated
            .items
            .iter()
            .find(|item| item.id == locked_id)
            .unwrap();
        assert_eq!(preserved.title_seed, locked_title);
        assert_eq!(regenerated.items.len(), 10);
        let hashes = regenerated
            .items
            .iter()
            .map(|item| concept_hash(item.service_type, &item.search_intent))
            .collect::<HashSet<_>>();
        assert_eq!(hashes.len(), regenerated.items.len());
        update.locked = false;
    }

    #[test]
    fn historical_similarity_is_a_warning_instead_of_a_failure() {
        let strategy = DailyStrategy::default();
        let mut excluded = HashSet::new();
        for seed in STORE_POSTER_SEEDS {
            for modifier in ["搜索直达", "场景细分", "交付清单", "品质升级"] {
                if seed.key != "seafood" || modifier != "搜索直达" {
                    excluded.insert(concept_hash(
                        ServiceType::StorePoster,
                        &format!("{} {}", seed.intent, modifier),
                    ));
                }
            }
        }
        let candidate = choose_candidate_with_warning(
            ServiceType::StorePoster,
            &strategy,
            &ThemePreferenceContext::default(),
            &excluded,
            &["海鲜自助餐厅活动海报设计 · 搜索直达".to_owned()],
            &[],
            0,
        )
        .unwrap();
        assert!(candidate.similarity_warning);
        assert!(candidate.similarity_warning_message.is_some());
    }

    #[test]
    fn replace_keeps_service_type_and_manual_add_persists() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let original = plan.items[1].clone();
        let replaced = replace_item(&connection, &original.id).unwrap();
        let replacement = replaced
            .items
            .iter()
            .find(|item| item.sort_order == original.sort_order)
            .unwrap();
        assert_eq!(replacement.service_type, original.service_type);
        assert_ne!(replacement.search_intent, original.search_intent);
        let added = add_manual_item(
            &connection,
            ManualPlanItemInput {
                plan_id: plan.id,
                service_type: ServiceType::PdfImageEditing,
                title_seed: "手工 PDF 服务".to_owned(),
                search_intent: "手工PDF排版".to_owned(),
                target_customer: "本地商家".to_owned(),
                differentiation_angle: "用户手工补充".to_owned(),
                production_readiness: ProductionReadiness::ContentOnly,
            },
        )
        .unwrap();
        assert!(added
            .items
            .iter()
            .any(|item| item.source_strategy == CandidateSource::ManualAdded));
    }

    #[test]
    fn manual_add_and_edit_reject_same_day_duplicates() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let existing = plan.items[0].clone();
        let add_error = add_manual_item(
            &connection,
            ManualPlanItemInput {
                plan_id: plan.id.clone(),
                service_type: existing.service_type,
                title_seed: existing.title_seed.clone(),
                search_intent: existing.search_intent.clone(),
                target_customer: "重复测试".to_owned(),
                differentiation_angle: "重复测试".to_owned(),
                production_readiness: existing.production_readiness,
            },
        )
        .unwrap_err();
        assert_eq!(add_error.code, "DAILY_PLAN_VALIDATION");

        let other = plan
            .items
            .iter()
            .find(|item| item.id != existing.id && item.service_type == existing.service_type)
            .unwrap()
            .clone();
        let edit_error = update_item(
            &connection,
            UpdatePlanItemInput {
                id: other.id,
                title_seed: existing.title_seed,
                search_intent: existing.search_intent,
                target_customer: other.target_customer,
                differentiation_angle: other.differentiation_angle,
                production_readiness: other.production_readiness,
                locked: other.locked,
            },
        )
        .unwrap_err();
        assert_eq!(edit_error.code, "DAILY_PLAN_VALIDATION");
    }

    #[test]
    fn manual_add_cannot_exceed_the_daily_limit() {
        let connection = database();
        let plan = generate_plan(
            &connection,
            GeneratePlanInput {
                store_poster_count: 30,
                pdf_count: 0,
                portrait_count: 0,
                theme_preferences: String::new(),
            },
        )
        .unwrap();
        let error = add_manual_item(
            &connection,
            ManualPlanItemInput {
                plan_id: plan.id,
                service_type: ServiceType::PdfImageEditing,
                title_seed: "额外 PDF 服务".to_owned(),
                search_intent: "额外PDF排版".to_owned(),
                target_customer: "本地商家".to_owned(),
                differentiation_angle: "手工补充".to_owned(),
                production_readiness: ProductionReadiness::ContentOnly,
            },
        )
        .unwrap_err();
        assert_eq!(error.code, "DAILY_PLAN_VALIDATION");
    }

    #[test]
    fn batch_preview_never_auto_routes_portraits_to_hosted() {
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let preview = batch_preview(
            &plan.items,
            &DailyStrategy::default(),
            Some("Text".to_owned()),
            Some("Image".to_owned()),
            true,
            true,
        );
        assert_eq!(preview.text_task_count, 10);
        assert_eq!(preview.image_task_count, 0);
        assert_eq!(preview.hosted_task_count, 0);
    }

    #[test]
    fn batch_execution_requires_explicit_confirmation() {
        assert_eq!(
            require_batch_confirmation(false).unwrap_err().code,
            "BATCH_CONFIRMATION_REQUIRED"
        );
        assert!(require_batch_confirmation(true).is_ok());
    }

    #[test]
    fn plan_persists_after_reopen() {
        let path =
            crate::database::test_data_root().join(format!("m4-plan-{}.db", uuid::Uuid::new_v4()));
        let id;
        {
            let mut connection = Connection::open(&path).unwrap();
            run_migrations(&mut connection).unwrap();
            id = generate_plan(&connection, input()).unwrap().id;
        }
        let connection = Connection::open(&path).unwrap();
        let loaded = DailyPlanRepository::new(&connection).get(&id).unwrap();
        assert_eq!(loaded.items.len(), 10);
        drop(connection);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn product_association_queue_and_partial_failure_are_independent() {
        use crate::{models::ProductInput, repositories::ProductRepository};
        let connection = database();
        let plan = generate_plan(&connection, input()).unwrap();
        let repository = DailyPlanRepository::new(&connection);
        let successful = &plan.items[0];
        let failed = &plan.items[1];
        let product = ProductRepository::new(&connection)
            .save(ProductInput {
                id: None,
                sku: "M4-QUEUE-001".to_owned(),
                category: "test".to_owned(),
                title: "M4 queued product".to_owned(),
                description: String::new(),
                price: 10.0,
                status: "draft".to_owned(),
            })
            .unwrap();
        connection.execute(
            r#"INSERT INTO ai_generations
                 (id, product_id, generation_type, provider, model, status, created_at, updated_at)
               VALUES ('m4-generation', ?1, 'text', 'test', 'test', 'completed',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            [&product.id],
        ).unwrap();
        repository
            .associate_product(&successful.id, &product.id, "m4-generation")
            .unwrap();
        repository
            .enqueue_product(&successful.id, &product.id)
            .unwrap();
        repository
            .mark_failed(
                failed.id.as_str(),
                &AppError::new(
                    "TEST_FAILURE",
                    "errors.unknown",
                    Some("independent failure".to_owned()),
                ),
            )
            .unwrap();
        let reloaded = repository.get(&plan.id).unwrap();
        let success = reloaded
            .items
            .iter()
            .find(|item| item.id == successful.id)
            .unwrap();
        let failure = reloaded
            .items
            .iter()
            .find(|item| item.id == failed.id)
            .unwrap();
        assert_eq!(
            success.generation_status,
            crate::daily_operations::domain::PlanItemStatus::QueuedForPublish
        );
        assert_eq!(success.product_id.as_deref(), Some(product.id.as_str()));
        assert_eq!(
            failure.generation_status,
            crate::daily_operations::domain::PlanItemStatus::Failed
        );
        assert_eq!(failure.last_error_code.as_deref(), Some("TEST_FAILURE"));
        let queue = repository.list_publish_queue().unwrap();
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].source_type, "daily_plan");
        let regenerated = generate_plan(&connection, input()).unwrap();
        assert!(regenerated
            .items
            .iter()
            .any(|item| item.id == successful.id));
        assert!(regenerated.items.iter().any(|item| item.id == failed.id));
    }
}
