UPDATE provider_channels
SET base_url = 'https://api.daseinai.xyz',
    image_generation_path = '/images/generations',
    default_model = 'gpt-image-2',
    capabilities_json = json_set(
      capabilities_json,
      '$.acceptsB64Json', json('true'),
      '$.acceptsUrl', json('false'),
      '$.verification', 'verified_contract'
    ),
    config_json = json_set(
      config_json,
      '$.imageToolModel', 'gpt-image-2',
      '$.hostedHostModel', 'gpt-5.6-terra',
      '$.hostedImagePath', '/responses',
      '$.responseMode', 'direct_then_responses',
      '$.outputFormat', 'png',
      '$.sendOutputFormat', json('false')
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE role = 'image'
  AND provider_family = 'openai_compatible_custom'
  AND display_name IN ('DaseinAI', 'DaseinAI · Image')
  AND base_url IN ('https://api.daseinai.xyz', 'https://image.daseinai.xyz')
  AND image_generation_path IN (
    '/images/generations',
    '/v1/images/generations',
    '/responses',
    '/v1/responses'
  )
  AND default_model IN ('gpt-image-2', 'gpt-5.5', 'codex-api-gpt5.5');
