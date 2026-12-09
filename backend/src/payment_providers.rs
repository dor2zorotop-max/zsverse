//! Payment provider boundary. It describes how a real gateway will be wired without
//! making a network call or accepting a client supplied payment result.
use crate::error::BackendError;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaymentMode {
    Mock,
    Sandbox,
    Production,
}

impl PaymentMode {
    pub fn parse(value: &str) -> Result<Self, BackendError> {
        match value.trim().to_ascii_lowercase().as_str() {
            "mock" => Ok(Self::Mock),
            "sandbox" => Ok(Self::Sandbox),
            "production" => Ok(Self::Production),
            _ => Err(BackendError::Config(
                "PAYMENT_MODE must be mock, sandbox, or production".into(),
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mock => "mock",
            Self::Sandbox => "sandbox",
            Self::Production => "production",
        }
    }
}

pub fn configured_mode() -> Result<PaymentMode, BackendError> {
    PaymentMode::parse(&std::env::var("PAYMENT_MODE").unwrap_or_else(|_| "mock".into()))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaymentChannel {
    Alipay,
    WeChat,
}

pub trait PaymentProvider: Send + Sync {
    fn channel(&self) -> PaymentChannel;
    fn mode(&self) -> PaymentMode;
    fn live_configuration_ready(&self) -> bool;
    fn ensure_dispatch_allowed(&self) -> Result<(), BackendError> {
        if self.mode() != PaymentMode::Production {
            return Ok(());
        }
        if !self.live_configuration_ready() {
            return Err(BackendError::Config(
                "payment provider credentials are not configured".into(),
            ));
        }
        Err(BackendError::Unavailable)
    }
}

fn has_all(names: &[&str]) -> bool {
    names.iter().all(|name| {
        std::env::var(name)
            .ok()
            .is_some_and(|value| !value.trim().is_empty())
    })
}

#[derive(Clone, Copy, Debug)]
pub struct AlipayProvider {
    mode: PaymentMode,
}

impl AlipayProvider {
    pub fn new(mode: PaymentMode) -> Self {
        Self { mode }
    }

    /// Builds the signed Alipay request through the existing protocol module.
    /// The adapter deliberately does not send it; transport ownership stays server-side.
    pub fn prepare(
        &self,
        keys: &crate::gateway::GatewayKeys,
        command: crate::gateway_transport::PaymentCommand,
    ) -> Result<std::collections::BTreeMap<String, String>, BackendError> {
        self.ensure_dispatch_allowed()?;
        crate::gateway_transport::alipay_command(keys, command)
    }

    pub fn prepare_page_checkout(
        &self,
        keys: &crate::gateway::GatewayKeys,
        checkout: crate::gateway_transport::AlipayPageCheckout<'_>,
    ) -> Result<std::collections::BTreeMap<String, String>, BackendError> {
        self.ensure_dispatch_allowed()?;
        crate::gateway_transport::alipay_page_checkout(keys, checkout)
    }
}

impl PaymentProvider for AlipayProvider {
    fn channel(&self) -> PaymentChannel {
        PaymentChannel::Alipay
    }
    fn mode(&self) -> PaymentMode {
        self.mode
    }
    fn live_configuration_ready(&self) -> bool {
        has_all(&[
            "ALIPAY_APP_ID",
            "ALIPAY_MERCHANT_PRIVATE_KEY_FILE",
            "ALIPAY_TRUSTED_KEY_ID",
        ])
    }
}

#[derive(Clone, Copy, Debug)]
pub struct WeChatPayProvider {
    mode: PaymentMode,
}

impl WeChatPayProvider {
    pub fn new(mode: PaymentMode) -> Self {
        Self { mode }
    }

    /// Builds the signed WeChat Native/APIv3 request through the existing protocol module.
    /// No network request is made by this method.
    pub fn prepare(
        &self,
        keys: &crate::gateway::GatewayKeys,
        command: crate::gateway_transport::PaymentCommand,
    ) -> Result<crate::gateway_transport::Prepared, BackendError> {
        self.ensure_dispatch_allowed()?;
        crate::gateway_transport::wechat_command(keys, command)
    }
}

impl PaymentProvider for WeChatPayProvider {
    fn channel(&self) -> PaymentChannel {
        PaymentChannel::WeChat
    }
    fn mode(&self) -> PaymentMode {
        self.mode
    }
    fn live_configuration_ready(&self) -> bool {
        has_all(&[
            "WECHAT_APP_ID",
            "WECHAT_MERCHANT_ID",
            "WECHAT_MERCHANT_PRIVATE_KEY_FILE",
            "WECHAT_API_V3_KEY",
        ])
    }
}

pub fn validate_startup_mode(environment: &str, mode: PaymentMode) -> Result<(), BackendError> {
    if environment == "production" && mode != PaymentMode::Production {
        return Err(BackendError::Config(
            "production requires explicit PAYMENT_MODE=production".into(),
        ));
    }
    if environment != "production" && mode == PaymentMode::Production {
        return Err(BackendError::Config(
            "production payment mode requires APP_ENV=production".into(),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mode_is_strict_and_defaults_are_non_live() {
        assert_eq!(PaymentMode::parse("mock").unwrap(), PaymentMode::Mock);
        assert_eq!(PaymentMode::parse("SANDBOX").unwrap(), PaymentMode::Sandbox);
        assert!(PaymentMode::parse("live").is_err());
        assert!(validate_startup_mode("development", PaymentMode::Production).is_err());
        assert!(validate_startup_mode("production", PaymentMode::Mock).is_err());
        assert!(validate_startup_mode("test", PaymentMode::Sandbox).is_ok());
    }

    #[test]
    fn adapters_fail_closed_before_network_dispatch() {
        let provider = AlipayProvider::new(PaymentMode::Production);
        assert!(provider.ensure_dispatch_allowed().is_err());
        let provider = WeChatPayProvider::new(PaymentMode::Mock);
        assert!(provider.ensure_dispatch_allowed().is_ok());
    }
}
