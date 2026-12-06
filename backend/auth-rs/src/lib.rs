//! Inti autentikasi Hulhup dalam Rust: hash sandi (kompatibel dengan Node: scrypt N=16384 r=8 p=1, 64 byte,
//! salt = teks hex apa adanya), token sesi, batas laju, dan alur masuk. Tabel dan SQL sama dengan backend Node,
//! jadi akun dan sesi lama tetap berlaku.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_postgres::Client;

pub const SESSION_MS: i64 = 90 * 24 * 3600 * 1000;

pub fn scrypt_hex(pw: &str, salt: &str) -> String {
    let params = scrypt::Params::new(14, 8, 1, 64).expect("params");
    let mut out = [0u8; 64];
    scrypt::scrypt(pw.as_bytes(), salt.as_bytes(), &params, &mut out).expect("scrypt");
    hex::encode(out)
}

/// Bandingkan dalam waktu tetap.
pub fn check_pw(pw: &str, salt: &str, hash_hex: &str) -> bool {
    let a = scrypt_hex(pw, salt);
    let (a, b) = (a.as_bytes(), hash_hex.as_bytes());
    a.len() == b.len() && a.ct_eq(b).into()
}

pub fn hash_pw(pw: &str) -> (String, String) {
    let mut s = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut s);
    let salt = hex::encode(s);
    let hash = scrypt_hex(pw, &salt);
    (salt, hash)
}

pub fn sha_hex(s: &str) -> String { hex::encode(Sha256::digest(s.as_bytes())) }

pub fn new_token() -> String {
    let mut b = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut b);
    URL_SAFE_NO_PAD.encode(b)
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// Nama perangkat untuk daftar sesi (mengikuti Node: header x-device bila ada).
pub fn clean_device(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric() || " .·()+-/_".contains(*c)).collect::<String>().trim().chars().take(60).collect()
}

#[derive(Debug, Deserialize)]
pub struct LoginReq {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub ip: String,
    #[serde(default)]
    pub device: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct LoginOk { pub user_id: i64, pub token: String }

#[derive(Debug, PartialEq)]
pub struct AuthErr { pub code: &'static str, pub status: u16 }
const fn e(code: &'static str, status: u16) -> AuthErr { AuthErr { code, status } }

impl From<tokio_postgres::Error> for AuthErr { fn from(_: tokio_postgres::Error) -> Self { e("server_error", 500) } }

/// Batas laju sama dengan Node: tabel rate_hits(k, win, n).
pub async fn hit(c: &Client, key: &str, limit: i32, window_sec: i64) -> Result<(), AuthErr> {
    let win = now_ms() / 1000 / window_sec;
    let r = c.query_one("insert into rate_hits(k, win, n) values ($1, $2, 1) on conflict (k, win) do update set n = rate_hits.n + 1 returning n", &[&key, &win]).await?;
    if r.get::<_, i32>(0) > limit { return Err(e("rate_limited", 429)); }
    Ok(())
}

const DUMMY_SALT: &str = "00000000000000000000000000000000";
const DUMMY_HASH: &str = "00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";

pub async fn login(c: &Client, req: &LoginReq) -> Result<LoginOk, AuthErr> {
    let username = req.username.trim().to_lowercase();
    let password = req.password.trim();
    if username.is_empty() || username.len() > 254 { return Err(e("bad_credentials", 401)); }
    hit(c, &format!("login:{}", req.ip), 20, 600).await?;
    hit(c, &format!("loginu:{}", username), 8, 600).await?;
    let row = c.query_opt(
        "select id, pass_salt, pass_hash, status from users where username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1) order by (username=$1) desc, (lower(email)=$1) desc limit 1",
        &[&username]).await?;
    // Selalu hitung scrypt (juga bila akun tidak ada) agar waktu respons sama.
    let ok = match &row {
        Some(r) => check_pw(password, r.get::<_, &str>(1), r.get::<_, &str>(2)),
        None => { check_pw(password, DUMMY_SALT, DUMMY_HASH); false }
    };
    let r = match (row, ok) { (Some(r), true) => r, _ => return Err(e("bad_credentials", 401)) };
    if r.get::<_, &str>(3) != "active" { return Err(e("banned", 403)); }
    let uid: i64 = r.get(0);
    let token = new_token();
    let t = now_ms();
    let device = clean_device(&req.device);
    c.execute("insert into sessions(token_hash, user_id, created, expires, device, last_seen) values ($1,$2,$3,$4,$5,$3)", &[&sha_hex(&token), &uid, &t, &(t + SESSION_MS), &device]).await?;
    Ok(LoginOk { user_id: uid, token })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn kompatibel_dengan_node() {
        // Vektor dari util.js (Node): hashPw dengan salt tetap.
        let salt = "0123456789abcdef0123456789abcdef";
        let want = include_str!("../testdata/node_hash.txt").trim();
        assert_eq!(scrypt_hex("sandi-rahasia-1", salt), want);
        assert!(check_pw("sandi-rahasia-1", salt, want));
        assert!(!check_pw("salah", salt, want));
    }
    #[test]
    fn token_unik_dan_panjang() {
        let (a, b) = (new_token(), new_token());
        assert_ne!(a, b); assert_eq!(a.len(), 43);
        assert_eq!(sha_hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
    #[test]
    fn perangkat_dibersihkan() { assert_eq!(clean_device("  Pixel <7>  "), "Pixel 7"); }
}
