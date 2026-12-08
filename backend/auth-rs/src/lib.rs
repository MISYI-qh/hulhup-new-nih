//! Inti autentikasi Hulhup dalam Rust: hash sandi (kompatibel dengan Node: scrypt N=16384 r=8 p=1, 64 byte,
//! salt = teks hex apa adanya), token sesi, batas laju, dan alur masuk. Tabel dan SQL sama dengan backend Node,
//! jadi akun dan sesi lama tetap berlaku.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_postgres::Client;
pub mod gauth;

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

// ---------- cek domain email ----------
/// Domain harus punya catatan MX (bisa menerima email). Domain tidak ada / tanpa MX ditolak.
/// Bila DNS sendiri gagal (timeout, galat sementara), tidak menolak supaya pendaftar asli tidak terhalang.
pub async fn email_domain_ok(domain: &str) -> bool {
    use hickory_resolver::config::{ResolverConfig, ResolverOpts};
    use hickory_resolver::error::ResolveErrorKind;
    use hickory_resolver::TokioAsyncResolver;
    let mut opts = ResolverOpts::default();
    opts.timeout = std::time::Duration::from_secs(3);
    opts.attempts = 2;
    let r = TokioAsyncResolver::tokio(ResolverConfig::cloudflare(), opts);
    match r.mx_lookup(format!("{}.", domain.trim_end_matches('.'))).await {
        Ok(l) => l.iter().any(|m| { let h = m.exchange().to_utf8(); h != "." && !h.is_empty() }),
        Err(e) => !matches!(e.kind(), ResolveErrorKind::NoRecordsFound { .. }),
    }
}

// ---------- kode verifikasi email saat daftar ----------
#[derive(Debug, Deserialize)]
pub struct EmailCodeReq { #[serde(default)] pub email: String, #[serde(default)] pub ip: String }

fn email_code_hash(code: &str, email: &str) -> String { sha_hex(&format!("{}:{}", code, email)) }

/// Kirim kode 6 angka ke email calon pendaftar. Email harus benar, domainnya bisa menerima email, dan belum dipakai akun lain.
pub async fn email_code(c: &Client, req: &EmailCodeReq) -> Result<MailJob, AuthErr> {
    let email = req.email.trim().to_lowercase();
    if !ok_email(&email) { return Err(e("bad_email", 400)); }
    hit(c, &format!("regc:{}", req.ip), 10, 3600).await?;
    hit(c, &format!("regce:{}", email), 5, 3600).await?;
    if !email_domain_ok(email.rsplit('@').next().unwrap_or("")).await { return Err(e("bad_email_domain", 400)); }
    if c.query_opt("select 1 from users where lower(email)=$1 union select 1 from google_accounts where lower(email)=$1 limit 1", &[&email]).await?.is_some() {
        return Err(e("email_taken", 409));
    }
    let code = format!("{:06}", rand::thread_rng().next_u32() % 1_000_000);
    c.execute("insert into email_codes(email, code_hash, expires, tries) values ($1,$2,$3,0) on conflict (email) do update set code_hash=$2, expires=$3, tries=0", &[&email, &email_code_hash(&code, &email), &(now_ms() + 10 * 60 * 1000)]).await?;
    Ok(MailJob { to: email, name: String::new(), code })
}

// ---------- daftar ----------
pub const MIN_AGE: i32 = 13;

#[derive(Debug, Deserialize)]
pub struct RegisterReq {
    #[serde(default)] pub name: String,
    #[serde(default)] pub username: String,
    #[serde(default)] pub password: String,
    #[serde(default)] pub birth: String,
    #[serde(default)] pub email: String,
    #[serde(default)] pub slot: Option<String>,
    #[serde(default)] pub email_code: String,
    #[serde(default)] pub ip: String,
    #[serde(default)] pub device: String,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct RegisterOk { pub user_id: i64, pub token: String }

pub fn ok_username(s: &str) -> bool { (3..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') }

pub fn ok_email(s: &str) -> bool {
    if s.len() > 254 || s.chars().any(|c| c.is_whitespace()) { return false; }
    let Some((local, domain)) = s.split_once('@') else { return false };
    if local.is_empty() || local.len() > 64 || domain.contains('@') { return false; }
    let parts: Vec<&str> = domain.split('.').collect();
    parts.len() >= 2 && parts.iter().all(|p| !p.is_empty())
}

/// (tahun, bulan, hari) dari YYYY-MM-DD yang benar-benar ada di kalender.
pub fn parse_date(s: &str) -> Option<(i32, u32, u32)> {
    let b = s.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' { return None; }
    let (y, m, d) = (s[0..4].parse::<i32>().ok()?, s[5..7].parse::<u32>().ok()?, s[8..10].parse::<u32>().ok()?);
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let dim = match m { 1 | 3 | 5 | 7 | 8 | 10 | 12 => 31, 4 | 6 | 9 | 11 => 30, 2 => if leap { 29 } else { 28 }, _ => return None };
    if d == 0 || d > dim || y < 1900 { return None; }
    Some((y, m, d))
}

/// Tanggal sipil UTC dari milidetik epoch.
pub fn civil_from_ms(ms: i64) -> (i32, u32, u32) {
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    ((y + if m <= 2 { 1 } else { 0 }) as i32, m, d)
}

pub fn age_at(birth: (i32, u32, u32), today: (i32, u32, u32)) -> i32 {
    let mut a = today.0 - birth.0;
    if (today.1, today.2) < (birth.1, birth.2) { a -= 1; }
    a.max(0)
}

pub async fn register(c: &mut Client, req: &RegisterReq) -> Result<RegisterOk, AuthErr> {
    hit(c, &format!("reg:{}", req.ip), 5, 3600).await?;
    let name = req.name.trim();
    let username = req.username.trim().to_lowercase();
    let pw = req.password.trim();
    let birth = req.birth.trim();
    let email = req.email.trim().to_lowercase();
    if name.is_empty() || name.chars().count() > 40 { return Err(e("bad_name", 400)); }
    if !ok_username(&username) { return Err(e("bad_username", 400)); }
    if pw.chars().count() < 6 || pw.chars().count() > 100 || pw.chars().any(|ch| ch.is_whitespace()) { return Err(e("bad_password", 400)); }
    let bd = parse_date(birth).ok_or(e("bad_age", 400))?;
    let today = civil_from_ms(now_ms());
    if (bd.0, bd.1, bd.2) > today { return Err(e("bad_age", 400)); }
    if age_at(bd, today) < MIN_AGE { return Err(e("too_young", 400)); }
    if !ok_email(&email) { return Err(e("bad_email", 400)); }
    if c.query_opt("select 1 from users where lower(email)=$1 union select 1 from google_accounts where lower(email)=$1 limit 1", &[&email]).await?.is_some() {
        return Err(e("email_taken", 409));
    }
    // Bukti email milik pendaftar: kode 6 angka yang dikirim ke email itu (10 menit, maks 5 salah, sekali pakai).
    let Some(cr) = c.query_opt("select code_hash, expires, tries from email_codes where email=$1", &[&email]).await? else { return Err(e("bad_email_code", 400)) };
    let (ch, cexp, ctries): (String, i64, i32) = (cr.get(0), cr.get(1), cr.get(2));
    if cexp < now_ms() || ctries >= 5 { return Err(e("bad_email_code", 400)); }
    if !bool::from(email_code_hash(req.email_code.trim(), &email).as_bytes().ct_eq(ch.as_bytes())) {
        c.execute("update email_codes set tries=tries+1 where email=$1", &[&email]).await?;
        return Err(e("bad_email_code", 400));
    }
    let (salt, hash) = hash_pw(pw);
    let slot = req.slot.as_ref().map(|x| x.chars().take(10).collect::<String>());
    let t = now_ms();
    let tx = c.transaction().await?;
    let row = match tx.query_one(
        "insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id",
        &[&username, &name, &birth, &hash, &salt, &t, &slot, &email]).await {
        Ok(r) => r,
        Err(err) => { if err.code().map(|c| c.code()) == Some("23505") { return Err(e("username_taken", 409)); } return Err(e("server_error", 500)); }
    };
    let uid: i64 = row.get(0);
    let token = new_token();
    tx.execute("insert into sessions(token_hash, user_id, created, expires, device, last_seen) values ($1,$2,$3,$4,$5,$3)", &[&sha_hex(&token), &uid, &t, &(t + SESSION_MS), &clean_device(&req.device)]).await?;
    tx.execute("delete from email_codes where email=$1", &[&email]).await?;
    tx.commit().await?;
    Ok(RegisterOk { user_id: uid, token })
}

// ---------- lupa sandi (kode 6 angka lewat email) ----------
const FIND_USER: &str = "select id, coalesce(nullif(email, ''), (select email from google_accounts g where g.user_id=users.id limit 1)) as email, name from users where status='active' and (username=$1 or lower(email)=$1 or id in (select user_id from google_accounts where lower(email)=$1)) order by (username=$1) desc, (lower(email)=$1) desc limit 1";

fn clean_id(s: &str) -> String { s.trim().to_lowercase().trim_start_matches('@').to_string() }
fn code_hash(code: &str, uid: i64) -> String { sha_hex(&format!("{}:{}", code, uid)) }

#[derive(Debug, Deserialize)]
pub struct ForgotReq { #[serde(default)] pub id: String, #[serde(default)] pub ip: String }

/// Email yang harus dikirim backend (kunci Resend tetap hanya di backend Node). Akun/email tidak ada ditolak dengan account_not_found.
#[derive(Debug, Serialize, PartialEq)]
pub struct MailJob { pub to: String, pub name: String, pub code: String }

pub async fn forgot(c: &Client, req: &ForgotReq) -> Result<Option<MailJob>, AuthErr> {
    let id = clean_id(&req.id);
    if id.is_empty() || id.chars().count() > 120 { return Err(e("bad_request", 400)); }
    hit(c, &format!("pwf:{}", req.ip), 10, 3600).await?;
    hit(c, &format!("pwfu:{}", id), 5, 3600).await?;
    let Some(r) = c.query_opt(FIND_USER, &[&id]).await? else { return Err(e("account_not_found", 404)) };
    let (uid, email, name): (i64, Option<String>, String) = (r.get(0), r.get(1), r.get(2));
    let Some(email) = email.filter(|m| ok_email(m)) else { return Err(e("account_not_found", 404)) };
    let code = format!("{:06}", rand::thread_rng().next_u32() % 1_000_000);
    c.execute("insert into pw_reset(user_id, code_hash, expires, tries) values ($1,$2,$3,0) on conflict (user_id) do update set code_hash=$2, expires=$3, tries=0", &[&uid, &code_hash(&code, uid), &(now_ms() + 10 * 60 * 1000)]).await?;
    Ok(Some(MailJob { to: email, name, code }))
}

#[derive(Debug, Deserialize)]
pub struct ResetReq { #[serde(default)] pub id: String, #[serde(default)] pub code: String, #[serde(default, rename = "new")] pub new_pw: String, #[serde(default)] pub ip: String }

pub async fn reset(c: &mut Client, req: &ResetReq) -> Result<(), AuthErr> {
    let id = clean_id(&req.id);
    let code = req.code.trim();
    let pw = req.new_pw.trim();
    hit(c, &format!("pwr:{}", req.ip), 20, 3600).await?;
    if pw.chars().count() < 6 || pw.chars().count() > 100 || pw.chars().any(|ch| ch.is_whitespace()) { return Err(e("bad_password", 400)); }
    let user = c.query_opt(FIND_USER, &[&id]).await?;
    let Some(user) = user else { return Err(e("bad_code", 400)) };
    let uid: i64 = user.get(0);
    let Some(r) = c.query_opt("select code_hash, expires, tries from pw_reset where user_id=$1", &[&uid]).await? else { return Err(e("bad_code", 400)) };
    let (hash_db, expires, tries): (String, i64, i32) = (r.get(0), r.get(1), r.get(2));
    if expires < now_ms() || tries >= 5 { return Err(e("bad_code", 400)); }
    let want = code_hash(code, uid);
    if !bool::from(want.as_bytes().ct_eq(hash_db.as_bytes())) {
        c.execute("update pw_reset set tries=tries+1 where user_id=$1", &[&uid]).await?;
        return Err(e("bad_code", 400));
    }
    let (salt, hash) = hash_pw(pw);
    let tx = c.transaction().await?;
    tx.execute("update users set pass_hash=$2, pass_salt=$3 where id=$1", &[&uid, &hash, &salt]).await?;
    tx.execute("delete from sessions where user_id=$1", &[&uid]).await?;
    tx.execute("delete from pw_reset where user_id=$1", &[&uid]).await?;
    tx.commit().await?;
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct ChPwReq { #[serde(default)] pub user_id: i64, #[serde(default)] pub old: String, #[serde(default, rename = "new")] pub new_pw: String, #[serde(default)] pub cur: String }

/// Ganti sandi akun yang sedang masuk. Sesi lain (selain [cur] = sha256 token saat ini) dihanguskan.
pub async fn change_pw(c: &mut Client, req: &ChPwReq) -> Result<(), AuthErr> {
    if req.user_id <= 0 || req.cur.len() != 64 { return Err(e("bad_request", 400)); }
    hit(c, &format!("pw:{}", req.user_id), 8, 600).await?;
    let Some(r) = c.query_opt("select pass_salt, pass_hash from users where id=$1 and status='active'", &[&req.user_id]).await? else { return Err(e("bad_credentials", 401)) };
    let (salt, hash): (String, String) = (r.get(0), r.get(1));
    if !check_pw(req.old.trim(), &salt, &hash) { return Err(e("bad_credentials", 401)); }
    let pw = req.new_pw.trim();
    if pw.chars().count() < 6 || pw.chars().count() > 100 || pw.chars().any(|ch| ch.is_whitespace()) { return Err(e("bad_password", 400)); }
    let (ns, nh) = hash_pw(pw);
    let tx = c.transaction().await?;
    tx.execute("update users set pass_hash=$2, pass_salt=$3 where id=$1", &[&req.user_id, &nh, &ns]).await?;
    tx.execute("delete from sessions where user_id=$1 and token_hash<>$2", &[&req.user_id, &req.cur]).await?;
    tx.commit().await?;
    Ok(())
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
    fn validasi_daftar() {
        assert!(ok_username("abc_12") && !ok_username("ab") && !ok_username("Abc") && !ok_username("a b c"));
        assert!(ok_email("a@mail.test") && !ok_email("bukan-email") && !ok_email("a@b") && !ok_email("a b@c.d") && !ok_email("a@@c.d"));
        assert_eq!(parse_date("2000-02-29"), Some((2000, 2, 29)));
        assert_eq!(parse_date("2001-02-29"), None);
        assert_eq!(parse_date("1899-01-01"), None);
        assert_eq!(parse_date("2000-1-01"), None);
        assert_eq!(civil_from_ms(0), (1970, 1, 1));
        assert_eq!(civil_from_ms(1_796_614_080_000), (2026, 12, 7));
        assert_eq!(age_at((2000, 6, 15), (2026, 6, 14)), 25);
        assert_eq!(age_at((2000, 6, 15), (2026, 6, 15)), 26);
    }
    #[test]
    fn hash_kode_pemulihan_cocok_node() {
        // Node: sha(code + ':' + uid)
        assert_eq!(code_hash("123456", 7), sha_hex("123456:7"));
        assert_eq!(clean_id("  @AbC "), "abc");
    }
    #[test]
    fn perangkat_dibersihkan() { assert_eq!(clean_device("  Pixel <7>  "), "Pixel 7"); }
}
