//! Self-service account operations. Password rotation revokes every session atomically.
use crate::{
    api::{bearer, current_user},
    db::{digest, hash_password, validate_credentials, verify_password, Db},
    error::BackendError,
    AppState,
};
use axum::{extract::State, http::HeaderMap, Json};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{ImageFormat, ImageReader};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::Cursor;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProfileInput {
    pub display_name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanguageInput {
    account_id: Uuid,
    language: String,
}

pub async fn language(State(s): State<AppState>, h: HeaderMap) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &h).await?;
    let value: Option<String> = s.db.connection().await?.query_one(
        "SELECT preferred_language FROM users WHERE id=$1", &[&user.id]
    ).await?.get(0);
    Ok(Json(json!({"accountId":user.id, "language":value})))
}

pub async fn set_language(State(s): State<AppState>, h: HeaderMap, Json(input): Json<LanguageInput>) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &h).await?;
    if user.id != input.account_id { return Err(BackendError::Forbidden); }
    if !matches!(input.language.as_str(), "zh-CN" | "en-US") {
        return Err(BackendError::Invalid("unsupported language".into()));
    }
    s.db.connection().await?.execute("UPDATE users SET preferred_language=$2 WHERE id=$1",
        &[&user.id, &input.language]).await?;
    Ok(Json(json!({"accountId":user.id, "language":input.language})))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PasswordInput {
    pub current_password: String,
    pub new_password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AvatarInput {
    png: Option<String>,
}

pub async fn avatar(
    State(s): State<AppState>,
    h: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &h).await?;
    let c = s.db.connection().await?;
    let row = c.query_opt("SELECT image_png FROM account_avatars WHERE user_id=$1", &[&user.id]).await?;
    Ok(Json(json!({"png":row.map(|row| STANDARD.encode(row.get::<_,Vec<u8>>(0)))})))
}

pub async fn update_avatar(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(input): Json<AvatarInput>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &h).await?;
    s.db.rate_limit(&format!("profile-avatar:{}", user.id), 8, 300).await?;
    let image = input.png.as_deref().map(avatar_png).transpose()?;
    let mut c = s.db.connection().await?;
    let tx = c.transaction().await?;
    let eligible = tx.query_opt(
        "SELECT id FROM users WHERE id=$1 AND status='active' AND NOT must_change_password FOR UPDATE",
        &[&user.id],
    ).await?;
    if eligible.is_none() {
        return Err(BackendError::Forbidden);
    }
    if let Some(png) = &image {
        tx.execute(
            "INSERT INTO account_avatars(user_id,image_png) VALUES($1,$2)
             ON CONFLICT(user_id) DO UPDATE SET image_png=excluded.image_png,updated_at=now()",
            &[&user.id, png],
        ).await?;
    } else {
        tx.execute("DELETE FROM account_avatars WHERE user_id=$1", &[&user.id]).await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"png":image.map(|png| STANDARD.encode(png))})))
}

fn avatar_png(encoded: &str) -> Result<Vec<u8>, BackendError> {
    let invalid = || BackendError::Invalid("expected a valid PNG avatar up to 256 × 256".into());
    if encoded.is_empty() || encoded.len() > 512 * 1024 {
        return Err(invalid());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| invalid())?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(256);
    limits.max_image_height = Some(256);
    limits.max_alloc = Some(4 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|_| invalid())?;
    let mut out = Cursor::new(Vec::new());
    image.to_rgba8().write_to(&mut out, ImageFormat::Png).map_err(|_| invalid())?;
    Ok(out.into_inner())
}

pub async fn update_profile(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(input): Json<ProfileInput>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &h).await?;
    s.db.update_display_name(user.id, &input.display_name)
        .await?;
    Ok(Json(json!({"ok":true})))
}
pub async fn change_password(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(input): Json<PasswordInput>,
) -> Result<Json<Value>, BackendError> {
    let token = bearer(&h)?;
    let user = s.db.authenticate(&token).await?;
    s.db.rate_limit(&format!("password-change:{}", user.id), 5, 300)
        .await?;
    s.db.change_password(&token, &input.current_password, &input.new_password)
        .await?;
    Ok(Json(json!({"ok":true,"reauthenticationRequired":true})))
}
impl Db {
    pub async fn update_display_name(&self, user: Uuid, name: &str) -> Result<(), BackendError> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
            return Err(BackendError::Invalid(
                "display name must contain 1-60 printable characters".into(),
            ));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        if tx.execute("UPDATE users SET display_name=$2 WHERE id=$1 AND status='active' AND NOT must_change_password",&[&user,&name]).await?!=1 {return Err(BackendError::Forbidden)}
        crate::admin::audit(
            &tx,
            Some(user),
            "profile_update",
            &user.to_string(),
            None,
            Some(json!({"displayName":name})),
            "self-service profile update",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn change_password(
        &self,
        token: &str,
        current: &str,
        new: &str,
    ) -> Result<(), BackendError> {
        validate_credentials("account@example.test", new)?;
        if current == new {
            return Err(BackendError::Invalid("new password must differ".into()));
        }
        let hash = hash_password(new)?;
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        // Serialize against login and concurrent rotations. Recheck the session after acquiring the user lock.
        let row=tx.query_opt("SELECT u.id,u.password_hash FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active' FOR UPDATE OF u",&[&digest(token)]).await?.ok_or(BackendError::Unauthorized)?;
        let user: Uuid = row.get(0);
        if tx.query_opt("SELECT token_hash FROM sessions WHERE token_hash=$1 AND revoked_at IS NULL AND expires_at>now()",&[&digest(token)]).await?.is_none() || !verify_password(current,row.get(1))? {return Err(BackendError::Unauthorized)}
        tx.execute(
            "UPDATE users SET password_hash=$2,must_change_password=false WHERE id=$1",
            &[&user, &hash],
        )
        .await?;
        tx.execute(
            "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
            &[&user],
        )
        .await?;
        tx.execute("DELETE FROM admin_reauth WHERE user_id=$1", &[&user])
            .await?;
        crate::admin::audit(
            &tx,
            Some(user),
            "password_changed",
            &user.to_string(),
            None,
            None,
            "self-service password rotation; all sessions revoked",
        )
        .await?;
        crate::email_auth::enqueue_security_change(&tx, user).await?;
        tx.commit().await?;
        Ok(())
    }
    /// Local operator initialization only; never exposed as an HTTP endpoint.
    /// Refuses all existing accounts and never resets their credentials or roles.
    pub async fn create_initial_account(
        &self,
        email: &str,
        password: &str,
        admin: bool,
    ) -> Result<Uuid, BackendError> {
        let email = email.trim().to_ascii_lowercase();
        validate_credentials(&email, password)?;
        let hash = hash_password(password)?;
        let user = Uuid::new_v4();
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114002)", &[])
            .await?;
        if admin
            && tx
                .query_one("SELECT count(*) FROM users WHERE role='admin'", &[])
                .await?
                .get::<_, i64>(0)
                > 0
        {
            return Err(BackendError::Conflict(
                "administrator already exists; existing credentials preserved".into(),
            ));
        }
        if tx
            .query_opt("SELECT id FROM users WHERE lower(email)=$1", &[&email])
            .await?
            .is_some()
        {
            return Err(BackendError::Conflict(
                "account already exists; existing credentials preserved".into(),
            ));
        }
        let role = if admin { "admin" } else { "user" };
        tx.execute("INSERT INTO users(id,email,password_hash,role,must_change_password) VALUES($1,$2,$3,$4,true)",&[&user,&email,&hash,&role]).await?;
        tx.execute(
            "INSERT INTO credit_accounts(user_id,available,frozen,consumed) VALUES($1,0,0,0)",
            &[&user],
        )
        .await?;
        crate::admin::audit(
            &tx,
            Some(user),
            "initial_account",
            &user.to_string(),
            None,
            Some(json!({"role":role,"mustChangePassword":true})),
            "local operator initialization; zero balance",
        )
        .await?;
        tx.commit().await?;
        Ok(user)
    }
}
