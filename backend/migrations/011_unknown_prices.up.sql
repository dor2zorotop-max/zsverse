-- Controlled prepaid tests with unknown prices must not store fictional rates.
ALTER TABLE provider_models ALTER COLUMN estimate_micros DROP NOT NULL;
ALTER TABLE provider_models ALTER COLUMN task_max_micros DROP NOT NULL;
ALTER TABLE provider_models ALTER COLUMN input_micros DROP NOT NULL;
ALTER TABLE provider_models ALTER COLUMN output_micros DROP NOT NULL;
ALTER TABLE provider_models ALTER COLUMN image_micros DROP NOT NULL;
ALTER TABLE provider_models ADD CONSTRAINT price_or_explicit_call_authorization CHECK (
 (estimate_micros IS NOT NULL AND task_max_micros IS NOT NULL AND input_micros IS NOT NULL AND output_micros IS NOT NULL AND image_micros IS NOT NULL)
 OR call_authorization IS NOT NULL
);
