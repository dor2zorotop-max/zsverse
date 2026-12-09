use std::{io::Read, net::Ipv4Addr, path::PathBuf};
use xianyu_commercial_backend::{
    control::{self, Credentials},
    db::{Db, PoolSettings},
};

#[tokio::main]
async fn main() {
    if let Err(reason) = run().await {
        eprintln!("{reason}");
        std::process::exit(1);
    }
}

async fn run() -> Result<(), &'static str> {
    match std::env::args().nth(1).as_deref() {
        Some("--hash-password") => return hash_password(),
        Some("--generate-totp") => {
            println!("{}", generate_totp());
            return Ok(());
        }
        Some(_) => return Err("Unsupported Control Center command"),
        None => {}
    }
    let production = match std::env::var("ZHISHU_CONTROL_ENV").as_deref() {
        Ok("production") => true,
        Ok("test") => false,
        _ => return Err("ZHISHU_CONTROL_ENV must be production or test"),
    };
    let database = std::env::var(if production {
        "ZHISHU_CONTROL_DATABASE_URL"
    } else {
        "ZHISHU_CONTROL_TEST_DATABASE_URL"
    })
    .map_err(|_| "Private Control Center database URL missing")?;
    let credentials = PathBuf::from(
        std::env::var_os("ZHISHU_CONTROL_CREDENTIALS_FILE")
            .ok_or("Private credentials path missing")?,
    );
    if !credentials.is_absolute() {
        return Err("Private credentials file path must be absolute");
    }
    let credentials = Credentials::load(&credentials)
        .map_err(|_| "Invalid private credentials file or permissions")?;
    let port: u16 = std::env::var("ZHISHU_CONTROL_PORT")
        .unwrap_or_else(|_| "8899".into())
        .parse()
        .map_err(|_| "Invalid Control Center port")?;
    if port < 1024 {
        return Err("Control Center needs a port from 1024 to 65535");
    }
    let db = Db::connect_pool(
        &database,
        PoolSettings {
            max_size: 3,
            ..PoolSettings::default()
        },
        production,
    )
    .await
    .map_err(|_| "Control Center database unavailable or isolation mismatch")?;
    let app = control::router(db, credentials, port, production)
        .map_err(|_| "Invalid Control Center configuration")?;
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, port))
        .await
        .map_err(|_| "Control Center loopback port unavailable")?;
    println!(
        "ZSVerse Control Center http://127.0.0.1:{port} ({})",
        if production { "production" } else { "test" }
    );
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await
    .map_err(|_| "Control Center listener failed")?;
    Ok(())
}

fn hash_password() -> Result<(), &'static str> {
    use argon2::{
        password_hash::{rand_core::OsRng, SaltString},
        Argon2, PasswordHasher,
    };
    let mut password = String::new();
    std::io::stdin()
        .take(259)
        .read_to_string(&mut password)
        .map_err(|_| "Password input unavailable")?;
    let password = password.trim_end_matches(['\r', '\n']);
    if !(12..=256).contains(&password.len()) {
        return Err("Password must contain 12–256 UTF-8 bytes");
    }
    let salt = SaltString::generate(&mut OsRng);
    let hash = Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map_err(|_| "Unable to hash password")?;
    println!("{hash}");
    Ok(())
}

fn generate_totp() -> String {
    use rand::{rngs::OsRng, RngCore};
    const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut random = [0_u8; 32];
    OsRng.fill_bytes(&mut random);
    let mut output = String::with_capacity(52);
    let mut accumulator = 0_u16;
    let mut count = 0;
    for byte in random {
        accumulator = (accumulator << 8) | u16::from(byte);
        count += 8;
        while count >= 5 {
            count -= 5;
            output.push(ALPHABET[((accumulator >> count) & 31) as usize] as char);
        }
        accumulator &= (1 << count) - 1;
    }
    if count > 0 {
        output.push(ALPHABET[(accumulator << (5 - count)) as usize] as char);
    }
    output
}
