//! Dasar bersama fungsi Rust API: sambungan Postgres (TLS) dan cek sesi (sama dengan authUser di Node).
use sha2::{Digest, Sha256};

pub fn json(status: u16, body: String) -> vercel_runtime::Response<vercel_runtime::ResponseBody> {
    vercel_runtime::Response::builder().status(status).header("content-type", "application/json; charset=utf-8").header("cache-control", "no-store").body(vercel_runtime::ResponseBody::from(body)).unwrap()
}

pub async fn connect() -> Result<tokio_postgres::Client, String> {
    let url = std::env::var("DATABASE_URL").map_err(|_| "no_db".to_string())?;
    let url = url.replace("&channel_binding=require", "").replace("channel_binding=require&", "").replace("?channel_binding=require", "");
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let cfg = rustls::ClientConfig::builder().with_root_certificates(roots).with_no_client_auth();
    let (client, conn) = tokio_postgres::connect(&url, tokio_postgres_rustls::MakeRustlsConnect::new(cfg)).await.map_err(|e| e.to_string())?;
    tokio::spawn(async move { let _ = conn.await; });
    Ok(client)
}

pub fn now_ms() -> i64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0) }

/// id pengguna dari header Authorization: Bearer; None bila sesi tidak sah.
pub async fn session_user(c: &tokio_postgres::Client, auth: &str) -> Option<i64> {
    let t = auth.strip_prefix("Bearer ")?;
    if t.is_empty() || t.len() > 200 { return None; }
    let h = hex::encode(Sha256::digest(t.as_bytes()));
    let r = c.query_opt("select u.id from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires>$2 and u.status='active'", &[&h, &now_ms()]).await.ok()??;
    Some(r.get::<_, i64>(0))
}
