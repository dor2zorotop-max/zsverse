use super::*;
use crate::research::engine::ResolvedResearchChannel;

fn db() -> Connection {
    let mut db = Connection::open_in_memory().unwrap();
    crate::database::run_migrations(&mut db).unwrap();
    db
}
fn input(channel: &ProviderChannel) -> ProviderChannelInput {
    let mut value = serde_json::to_value(channel).unwrap();
    for key in ["isDefault", "createdAt", "updatedAt", "runtimeStatus"] {
        value.as_object_mut().unwrap().remove(key);
    }
    serde_json::from_value(value).unwrap()
}

#[test]
fn independent_defaults_and_preset_contracts() {
    let db = db();
    let repository = ChannelRepository::new(&db);
    assert_eq!(
        repository
            .default_for_role(ChannelRole::Research)
            .unwrap_err()
            .code,
        "AI_CHANNEL_NOT_CONFIGURED"
    );
    let text = repository.create_from_template("daseinai_text").unwrap();
    let image = repository.create_from_template("daseinai_image").unwrap();
    repository.set_default(&text.id).unwrap();
    repository.set_default(&image.id).unwrap();
    for (template, family, host) in [
        (
            "openai_official_research",
            ProviderFamily::OpenaiOfficial,
            "https://api.openai.com",
        ),
        (
            "daseinai_research",
            ProviderFamily::DaseinAi,
            DASEIN_BASE_URL,
        ),
        (
            "openai_compatible_research",
            ProviderFamily::OpenaiCompatibleCustom,
            "https://relay.example.com",
        ),
    ] {
        let channel = repository.create_from_template(template).unwrap();
        assert_eq!(channel.provider_family, family);
        assert_eq!(channel.base_url, host);
        assert_eq!(
            channel.channel_kind,
            if template == "openai_compatible_research" {
                ChannelKind::Custom
            } else {
                ChannelKind::Preset
            }
        );
        assert_eq!(
            ResolvedResearchChannel::from_channel(&channel, false)
                .unwrap()
                .capability_status,
            ResearchCapabilityStatus::Configured
        );
        repository.set_default(&channel.id).unwrap();
        assert_eq!(
            repository.default_for_role(ChannelRole::Text).unwrap().id,
            text.id
        );
        assert_eq!(
            repository.default_for_role(ChannelRole::Image).unwrap().id,
            image.id
        );
        assert_eq!(
            repository
                .default_for_role(ChannelRole::Research)
                .unwrap()
                .id,
            text.id
        );

        let mut disabled = input(&channel);
        disabled.is_enabled = false;
        assert!(repository.save(disabled).is_err());
        let mut changed = input(&channel);
        changed.default_model = "user-selected-model".into();
        assert_eq!(
            repository.save(changed).unwrap().default_model,
            "user-selected-model"
        );
        if channel.channel_kind == ChannelKind::Preset {
            let mut changed = input(&channel);
            changed.base_url = "https://relay.example.test".into();
            assert!(repository.save(changed).is_err());
            let copy = repository.copy_as_custom(&channel.id).unwrap();
            assert_eq!(copy.channel_kind, ChannelKind::Custom);
            assert_ne!(copy.id, channel.id);
            let mut changed = input(&copy);
            changed.base_url = "https://relay.example.test/v1".into();
            changed.text_endpoint_path = Some("/responses".into());
            assert!(repository.save(changed).is_ok());
        }
    }
    for (template, role) in [
        ("openai_compatible_text", ChannelRole::Text),
        ("openai_compatible_image", ChannelRole::Image),
    ] {
        let custom = repository.create_from_template(template).unwrap();
        repository.set_default(&custom.id).unwrap();
        assert_eq!(repository.default_for_role(role).unwrap().id, custom.id);
        assert_eq!(
            repository
                .default_for_role(ChannelRole::Research)
                .unwrap_err()
                .code,
            "RESEARCH_CAPABILITY_NOT_ENABLED"
        );
    }
}

#[test]
fn verification_cannot_be_forged_and_contract_or_credentials_invalidate_it() {
    let db = db();
    let repo = ChannelRepository::new(&db);
    let channel = repo
        .create_from_template("openai_compatible_research")
        .unwrap();
    let mut forged = input(&channel);
    forged.capabilities.research_capability_status = ResearchCapabilityStatus::Verified;
    assert_eq!(
        repo.save(forged)
            .unwrap()
            .capabilities
            .research_capability_status,
        ResearchCapabilityStatus::Configured
    );
    let verified = repo
        .record_research_verification(
            &channel.id,
            ResearchCapabilityStatus::Verified,
            Some(200),
            None,
            Some("synthetic-test"),
        )
        .unwrap();
    assert!(verified.capabilities.last_verified_at.is_some());
    assert_eq!(
        repo.save(input(&verified))
            .unwrap()
            .capabilities
            .research_capability_status,
        ResearchCapabilityStatus::Verified
    );
    let mut changed = input(&verified);
    changed.default_model = "new-model".into();
    let reset = repo.save(changed).unwrap();
    assert_eq!(
        reset.capabilities.research_capability_status,
        ResearchCapabilityStatus::Configured
    );
    assert!(reset.capabilities.last_verified_at.is_none());
    repo.record_research_verification(
        &channel.id,
        ResearchCapabilityStatus::Verified,
        Some(200),
        None,
        None,
    )
    .unwrap();
    repo.invalidate_research_verification(&channel.id).unwrap();
    assert_eq!(
        repo.get(&channel.id)
            .unwrap()
            .capabilities
            .research_capability_status,
        ResearchCapabilityStatus::Configured
    );
    let failed = repo
        .record_research_verification(
            &channel.id,
            ResearchCapabilityStatus::Failed,
            Some(502),
            Some("UPSTREAM_UNAVAILABLE"),
            Some("mock-id"),
        )
        .unwrap();
    assert!(ResolvedResearchChannel::from_channel(&failed, true).is_ok());
    assert_eq!(failed.capabilities.last_http_status, Some(502));
    assert!(
        crate::providers::registry::AIProviderRegistry::validate_research_configuration(
            &failed, true
        )
        .is_ok()
    );
    let mut disabled = input(&failed);
    disabled.capabilities.supports_web_search = false;
    let disabled = repo.save(disabled).unwrap();
    assert_eq!(disabled.role, ChannelRole::Research);
    assert_eq!(
        disabled.capabilities.research_capability_status,
        ResearchCapabilityStatus::Unsupported
    );
    assert!(ResolvedResearchChannel::from_channel(&disabled, true).is_err());
    assert!(repo.set_default(&disabled.id).is_err());
}
