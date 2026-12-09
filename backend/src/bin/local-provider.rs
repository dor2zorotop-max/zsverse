use std::sync::{atomic::AtomicUsize, Arc};
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("APP_ENV").as_deref() != Ok("test") {
        return Err("fixture requires APP_ENV=test".into());
    }
    let secret = std::fs::read_to_string(std::env::var("PROVIDER_SECRET_FILE")?)?
        .trim()
        .to_owned();
    let port: u16 = std::env::var("FIXTURE_PORT")
        .unwrap_or("8790".into())
        .parse()?;
    let listener = tokio::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, port)).await?;
    println!("LOCAL SYNTHETIC PROVIDER ONLY; no external dispatch");
    axum::serve(
        listener,
        xianyu_commercial_backend::fixture::router(secret, Arc::new(AtomicUsize::new(0))),
    )
    .await?;
    Ok(())
}
