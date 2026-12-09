use std::env;

use crate::error::BackendError;

#[derive(Clone)]
pub struct Config {
    pub environment: String,
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub session_ttl_hours: i64,
    pub mock_provider_enabled: bool,
    pub mock_commerce_enabled: bool,
    pub allow_test_auth: bool,
}

impl Config {
    pub fn from_env() -> Result<Self, BackendError> {
        let environment = env::var("APP_ENV").unwrap_or_else(|_| "development".to_owned());
        let mock_provider_enabled = bool_env("MOCK_PROVIDER_ENABLED", false)?;
        let mock_commerce_enabled = bool_env("MOCK_COMMERCE_ENABLED", false)?;
        let allow_test_auth = bool_env("ALLOW_TEST_AUTH", false)?;
        Self::validate_runtime_flags(
            &environment,
            mock_provider_enabled,
            mock_commerce_enabled,
            allow_test_auth,
        )?;
        let staging_commerce = bool_env("STAGING_COMMERCE_SANDBOX", false)?;
        Self::validate_staging_commerce(&environment, staging_commerce)?;
        let production = environment == "production";
        let config = Self {
            environment,
            host: env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into()),
            port: env::var("PORT")
                .unwrap_or_else(|_| "8787".into())
                .parse()
                .map_err(|_| BackendError::Config("PORT must be an integer".into()))?,
            database_url: env::var(if production {
                "DATABASE_URL"
            } else {
                "TEST_DATABASE_URL"
            })
            .map_err(|_| BackendError::Config("TEST_DATABASE_URL is required".into()))?,
            session_ttl_hours: env::var("SESSION_TTL_HOURS")
                .unwrap_or_else(|_| "168".into())
                .parse()
                .map_err(|_| BackendError::Config("SESSION_TTL_HOURS must be an integer".into()))?,
            mock_provider_enabled,
            mock_commerce_enabled: mock_commerce_enabled || staging_commerce,
            allow_test_auth,
        };
        if production {
            validate_production_database(&config.database_url)?;
            validate_production_transport()?;
        } else {
            validate_test_database(&config.database_url)?;
        }
        if !(matches!(config.host.as_str(), "127.0.0.1" | "::1")
            || (config.environment == "staging" && config.host == "0.0.0.0"))
            || !matches!(
                config.environment.as_str(),
                "development" | "test" | "staging" | "production"
            )
            || !(1..=168).contains(&config.session_ttl_hours)
        {
            return Err(BackendError::Config(
                "MVP requires loopback host, test/development environment and bounded sessions"
                    .into(),
            ));
        }
        if config.environment == "staging" {
            validate_production_transport()?;
        }
        Ok(config)
    }

    pub fn validate_runtime_flags(
        environment: &str,
        mock_provider_enabled: bool,
        mock_commerce_enabled: bool,
        allow_test_auth: bool,
    ) -> Result<(), BackendError> {
        if !matches!(environment, "development" | "test")
            && (mock_provider_enabled || mock_commerce_enabled || allow_test_auth)
        {
            return Err(BackendError::Config(
                "mock provider/auth is disabled in production".into(),
            ));
        }
        Ok(())
    }
    pub fn validate_staging_commerce(environment: &str, enabled: bool) -> Result<(), BackendError> {
        if enabled && environment != "staging" {
            return Err(BackendError::Config(
                "staging sandbox cannot enable production commerce".into(),
            ));
        }
        Ok(())
    }
}

fn bool_env(name: &str, default: bool) -> Result<bool, BackendError> {
    match env::var(name) {
        Ok(value) => match value.to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" => Ok(true),
            "0" | "false" | "no" => Ok(false),
            _ => Err(BackendError::Config(format!(
                "{name} must be true or false"
            ))),
        },
        Err(_) => Ok(default),
    }
}

#[cfg(test)]
mod tests {
    use super::Config;

    #[test]
    fn production_flags_are_fail_closed_by_contract() {
        assert!(Config::validate_staging_commerce("production", true).is_err());
        assert!(Config::validate_staging_commerce("staging", true).is_ok());
        assert!(Config::validate_staging_commerce("production", false).is_ok());
        assert!(Config::validate_runtime_flags("production", true, false, false).is_err());
        assert!(Config::validate_runtime_flags("production", false, true, false).is_err());
        assert!(Config::validate_runtime_flags("production", false, false, true).is_err());
        assert!(Config::validate_runtime_flags("development", true, true, true).is_ok());
        for environment in ["production", "staging", "unknown", ""] {
            for flags in 1..8 {
                assert!(Config::validate_runtime_flags(
                    environment,
                    flags & 1 != 0,
                    flags & 2 != 0,
                    flags & 4 != 0
                )
                .is_err());
            }
        }
    }
}

/// Check parsed database identity, never substring-match credentials or query strings.
pub fn validate_test_database(url: &str) -> Result<(), BackendError> {
    let config = url
        .parse::<tokio_postgres::Config>()
        .map_err(|_| BackendError::Config("invalid test database configuration".into()))?;
    if !matches!(
        config.get_dbname(),
        Some("xianyu_credits_test" | "xianyu_credits_staging")
    ) || config.get_hosts().len() != 1
        || !config.get_hostaddrs().is_empty()
        || !matches!(&config.get_hosts()[0],tokio_postgres::config::Host::Tcp(h) if h=="127.0.0.1" || h=="::1")
        || !config.get_options().unwrap_or("").is_empty()
    {
        return Err(BackendError::Config(
            "only loopback xianyu_credits_test database is allowed".into(),
        ));
    }
    Ok(())
}

/// Production DB is local/private via a local authenticated tunnel; never use test credentials.
pub fn validate_production_database(url: &str) -> Result<(), BackendError> {
    let c = url
        .parse::<tokio_postgres::Config>()
        .map_err(|_| BackendError::Config("invalid production database configuration".into()))?;
    if c.get_dbname() != Some("xianyu_credits")
        || c.get_hosts().len() != 1
        || !c.get_hostaddrs().is_empty()
        || !matches!(&c.get_hosts()[0],tokio_postgres::config::Host::Tcp(h) if h=="127.0.0.1"||h=="::1")
        || c.get_password().is_none_or(|p| p.len() < 16)
        || !c.get_options().unwrap_or("").is_empty()
    {
        return Err(BackendError::Config(
            "production requires dedicated local database and strong secret".into(),
        ));
    }
    Ok(())
}

pub fn validate_production_transport() -> Result<(), BackendError> {
    if std::env::var("PROVIDER_MODE").as_deref() != Ok("hosted")
        || std::env::var("ALLOW_PAID_DISPATCH").as_deref() != Ok("true")
        || std::env::var("TLS_CERT_FILE")
            .unwrap_or_default()
            .is_empty()
        || std::env::var("TLS_KEY_FILE").unwrap_or_default().is_empty()
    {
        return Err(BackendError::Config(
            "production requires explicit hosted authorization and TLS certificate/key".into(),
        ));
    }
    Ok(())
}
