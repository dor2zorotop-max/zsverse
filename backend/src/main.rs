use std::{net::SocketAddr, sync::Arc, time::Duration};
use xianyu_commercial_backend::{
    config::Config,
    db::{Db, PoolSettings},
    provider::{AiProvider, MockProvider},
    router,
    runtime_provider::RuntimeProvider,
    AppState,
};
#[tokio::main]
async fn main() {
    if run().await.is_err() {
        eprintln!("startup/service failed; inspect validated configuration and database readiness (sensitive details suppressed)");
        std::process::exit(1)
    }
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let config = Config::from_env()?;
    let payment_mode = xianyu_commercial_backend::payment_providers::configured_mode()?;
    xianyu_commercial_backend::payment_providers::validate_startup_mode(
        &config.environment,
        payment_mode,
    )?;
    let number = |name: &str, default: u64| -> Result<u64, Box<dyn std::error::Error>> {
        Ok(std::env::var(name)
            .map(|s| s.parse())
            .unwrap_or(Ok(default))?)
    };
    let db = Db::connect_pool(
        &config.database_url,
        PoolSettings {
            max_size: number("DB_POOL_SIZE", 8)? as u32,
            acquire_seconds: number("DB_ACQUIRE_SECONDS", 3)?,
            idle_seconds: number("DB_IDLE_SECONDS", 60)?,
            lifetime_seconds: number("DB_LIFETIME_SECONDS", 600)?,
        },
        config.environment == "production",
    )
    .await?;
    let args: Vec<_> = std::env::args().collect();
    if args.iter().any(|s| s == "--migrate") {
        db.migrate().await?;
        if config.environment != "production" {
            db.seed_test_rules().await?;
            if config.mock_commerce_enabled {
                db.seed_test_commerce().await?;
            }
            if config.environment != "staging" {
                db.seed_p0_test().await?;
            }
        }
        println!("migrations applied to validated database");
        return Ok(());
    }
    if let Some(i) = args.iter().position(|s| s == "--authorize-tester") {
        if !config.mock_commerce_enabled {
            return Err("test commerce disabled".into());
        }
        db.authorize_tester(args.get(i + 1).ok_or("email required")?)
            .await?;
        return Ok(());
    }
    if let Some(i) = args.iter().position(|s| s == "--bootstrap-admin") {
        db.bootstrap_admin(args.get(i + 1).ok_or("email required")?)
            .await?;
        println!("administrator initialized; no default password created");
        return Ok(());
    }
    if args.iter().any(|s| s == "--initialize-account") {
        use std::io::Read;
        #[derive(serde::Deserialize)]
        #[serde(deny_unknown_fields)]
        struct InitialAccount {
            email: String,
            password: String,
            admin: bool,
        }
        let mut input = String::new();
        std::io::stdin().take(4096).read_to_string(&mut input)?;
        let account: InitialAccount = serde_json::from_str(&input)?;
        db.create_initial_account(&account.email, &account.password, account.admin)
            .await?;
        println!("initial account created; password change required; zero credits");
        return Ok(());
    }
    let mode = std::env::var("PROVIDER_MODE").unwrap_or_else(|_| "mock".into());
    let provider: Arc<dyn AiProvider> = if mode == "mock" {
        Arc::new(MockProvider::from_config(&config)?)
    } else {
        if mode == "fixture" && config.environment == "production" {
            return Err("fixture forbidden".into());
        }
        Arc::new(RuntimeProvider::new(
            db.clone(),
            mode,
            std::env::var("PROVIDER_ORIGIN")?,
            std::fs::read_to_string(std::env::var("PROVIDER_SECRET_FILE")?)?
                .trim()
                .into(),
            std::env::var("ALLOW_PAID_DISPATCH").as_deref() == Ok("true"),
            number("PROVIDER_CONCURRENCY", 2)? as usize,
        )?)
    };
    let state = AppState {
        db,
        config: config.clone(),
        provider,
    };
    let workers = number("WORKER_COUNT", 2)?;
    if !(1..=4).contains(&workers) {
        return Err("worker count out of bounds".into());
    }
    let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
    let mut handles = Vec::new();
    handles.push(tokio::spawn(xianyu_commercial_backend::run_security_mail(state.clone(), stop_rx.clone())));
    for _ in 0..workers {
        handles.push(tokio::spawn(xianyu_commercial_backend::worker::run_until(
            state.clone(),
            stop_rx.clone(),
        )));
    }
    let address: SocketAddr = format!("{}:{}", config.host, config.port).parse()?;
    let app = router(state).into_make_service_with_connect_info::<SocketAddr>();
    if let (Ok(cert), Ok(key)) = (
        std::env::var("TLS_CERT_FILE"),
        std::env::var("TLS_KEY_FILE"),
    ) {
        let tls = axum_server::tls_rustls::RustlsConfig::from_pem_file(cert, key).await?;
        let handle = axum_server::Handle::new();
        let signal = handle.clone();
        let stop = stop_tx.clone();
        tokio::spawn(async move {
            let _ = tokio::signal::ctrl_c().await;
            let _ = stop.send(true);
            signal.graceful_shutdown(Some(Duration::from_secs(65)));
        });
        println!("local HTTPS service ready");
        axum_server::bind_rustls(address, tls)
            .handle(handle)
            .serve(app)
            .await?;
    } else {
        let listener = tokio::net::TcpListener::bind(address).await?;
        println!("local test HTTP service ready");
        let stop = stop_tx.clone();
        axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = tokio::signal::ctrl_c().await;
                let _ = stop.send(true);
            })
            .await?;
    }
    let _ = stop_tx.send(true);
    let deadline = tokio::time::Instant::now() + Duration::from_secs(65);
    for mut h in handles {
        if tokio::time::timeout_at(deadline, &mut h).await.is_err() {
            h.abort();
        }
    } // persisted leases fence interrupted in-flight work, never requeue paid calls
    Ok(())
}
