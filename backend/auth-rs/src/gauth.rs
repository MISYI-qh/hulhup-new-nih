//! Masuk dengan Google + manajemen sesi, dalam Rust. Token Google/Firebase diverifikasi sendiri (RS256 + JWKS),
//! tabel dan aturan sama dengan backend Node lama sehingga akun yang ada tetap berlaku.
use crate::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde_json::{json, Value};
use std::sync::Mutex;
use tokio_postgres::Client;

pub const FB_PROJECT: &str = "hulhup";
pub const WEB_CLIENT: &str = "555376760197-5hp95ao1asjbq2j5pvkc3j9b0iea3agm.apps.googleusercontent.com";

#[derive(Clone, Debug)]
pub struct Jwk { pub kid: String, pub n: Vec<u8>, pub e: Vec<u8> }
#[derive(Debug, PartialEq, Clone, Copy)]
pub enum Kind { Google, Firebase }
#[derive(Debug)]
pub struct Parsed { pub kind: Kind, pub kid: String, signing: String, sig: Vec<u8>, pl: Value }
#[derive(Debug, PartialEq, Clone)]
pub struct GUser { pub sub: String, pub email: String, pub name: String }

fn b64(s: &str) -> Option<Vec<u8>> { URL_SAFE_NO_PAD.decode(s.as_bytes()).ok() }

/// Tahap 1: bentuk token, algoritma, penerbit dan audiens. Belum memeriksa tanda tangan.
pub fn parse(tok: &str) -> Result<Parsed, ()> {
    if tok.len() > 4000 { return Err(()); }
    let p: Vec<&str> = tok.split('.').collect();
    if p.len() != 3 { return Err(()); }
    let head: Value = serde_json::from_slice(&b64(p[0]).ok_or(())?).map_err(|_| ())?;
    let pl: Value = serde_json::from_slice(&b64(p[1]).ok_or(())?).map_err(|_| ())?;
    if head["alg"] != "RS256" { return Err(()); }
    let kid = head["kid"].as_str().ok_or(())?.to_string();
    let iss = pl["iss"].as_str().unwrap_or("");
    let kind = if iss == format!("https://securetoken.google.com/{FB_PROJECT}") {
        if pl["aud"] != FB_PROJECT { return Err(()); }
        Kind::Firebase
    } else if iss == "accounts.google.com" || iss == "https://accounts.google.com" {
        if pl["aud"] != WEB_CLIENT { return Err(()); }
        Kind::Google
    } else { return Err(()) };
    Ok(Parsed { kind, kid, signing: format!("{}.{}", p[0], p[1]), sig: b64(p[2]).ok_or(())?, pl })
}

/// Tahap 2: tanda tangan, masa berlaku, dan data akun.
pub fn finish(p: &Parsed, k: &Jwk, now_s: i64) -> Result<GUser, ()> {
    let pk = ring::signature::RsaPublicKeyComponents { n: &k.n, e: &k.e };
    pk.verify(&ring::signature::RSA_PKCS1_2048_8192_SHA256, p.signing.as_bytes(), &p.sig).map_err(|_| ())?;
    let exp = p.pl["exp"].as_i64().unwrap_or(0);
    if exp <= now_s - 30 { return Err(()); }
    if let Some(iat) = p.pl["iat"].as_i64() { if iat > now_s + 300 { return Err(()); } }
    let mut sub = p.pl["sub"].as_str().unwrap_or("").to_string();
    if p.kind == Kind::Firebase {
        if p.pl["firebase"]["sign_in_provider"] != "google.com" { return Err(()); }
        sub = p.pl["firebase"]["identities"]["google.com"][0].as_str().unwrap_or("").to_string();
    }
    let email = p.pl["email"].as_str().unwrap_or("").to_lowercase();
    if sub.is_empty() || email.is_empty() || p.pl["email_verified"] == false { return Err(()); }
    Ok(GUser { sub, email, name: p.pl["name"].as_str().unwrap_or("").chars().take(40).collect() })
}

type Cache = Vec<(Kind, i64, Vec<Jwk>)>;
static KEYS: Mutex<Cache> = Mutex::new(Vec::new());

pub fn parse_jwks(j: &Value) -> Vec<Jwk> {
    j["keys"].as_array().map(|a| a.iter().filter_map(|k| Some(Jwk { kid: k["kid"].as_str()?.to_string(), n: b64(k["n"].as_str()?)?, e: b64(k["e"].as_str()?)? })).collect()).unwrap_or_default()
}

async fn keys(kind: Kind, force: bool) -> Vec<Jwk> {
    if !force { if let Some((_, exp, v)) = KEYS.lock().unwrap().iter().find(|x| x.0 == kind) { if *exp > now_ms() { return v.clone(); } } }
    let url = match kind { Kind::Google => "https://www.googleapis.com/oauth2/v3/certs", Kind::Firebase => "https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com" };
    let got = tokio::task::spawn_blocking(move || ureq::get(url).timeout(std::time::Duration::from_secs(5)).call().ok().and_then(|r| r.into_json::<Value>().ok())).await.ok().flatten();
    let v = got.map(|j| parse_jwks(&j)).unwrap_or_default();
    if !v.is_empty() { let mut g = KEYS.lock().unwrap(); g.retain(|x| x.0 != kind); g.push((kind, now_ms() + 3_600_000, v.clone())); }
    v
}

pub async fn verify_google(tok: &str) -> Result<GUser, AuthErr> {
    let bad = || e("bad_google", 401);
    let p = parse(tok).map_err(|_| bad())?;
    let mut k = keys(p.kind, false).await.into_iter().find(|x| x.kid == p.kid);
    if k.is_none() { k = keys(p.kind, true).await.into_iter().find(|x| x.kid == p.kid); }
    finish(&p, &k.ok_or_else(bad)?, now_ms() / 1000).map_err(|_| bad())
}

// ---------- masuk / daftar lewat Google ----------
#[derive(Debug, Deserialize)]
pub struct GoogleReq {
    #[serde(default)] pub token: String, #[serde(default)] pub ip: String, #[serde(default)] pub device: String,
    #[serde(default)] pub name: Option<String>, #[serde(default)] pub username: Option<String>, #[serde(default)] pub birth: Option<String>, #[serde(default)] pub slot: Option<String>,
}

async fn session(c: &impl tokio_postgres::GenericClient, uid: i64, device: &str) -> Result<String, AuthErr> {
    let token = new_token(); let t = now_ms();
    c.execute("insert into sessions(token_hash, user_id, created, expires, device, last_seen) values ($1,$2,$3,$4,$5,$3)", &[&sha_hex(&token), &uid, &t, &(t + SESSION_MS), &clean_device(device)]).await?;
    Ok(token)
}

/// Hasil: {user_id, token} atau {need_signup, email, name}.
pub async fn google(c: &mut Client, req: &GoogleReq, g: &GUser) -> Result<Value, AuthErr> {
    if let Some(r) = c.query_opt("select u.id, u.status from google_accounts ga join users u on u.id=ga.user_id where ga.sub=$1", &[&g.sub]).await? {
        if r.get::<_, &str>(1) != "active" { return Err(e("banned", 403)); }
        let uid: i64 = r.get(0);
        return Ok(json!({ "user_id": uid, "token": session(c, uid, &req.device).await? }));
    }
    // Email Google ini sudah dipakai akun email+sandi: jangan buat akun ganda.
    if !g.email.is_empty() && c.query_opt("select 1 from users where lower(email)=$1 union select 1 from google_accounts where lower(email)=$1 limit 1", &[&g.email]).await?.is_some() {
        return Err(e("google_not_linked", 409));
    }
    let Some(un) = &req.username else { return Ok(json!({ "need_signup": true, "email": g.email, "name": g.name })) };
    hit(c, &format!("reg:{}", req.ip), 5, 3600).await?;
    let name = req.name.clone().unwrap_or_else(|| g.name.clone()); let name = name.trim().to_string();
    let username = un.trim().to_lowercase(); let birth = req.birth.clone().unwrap_or_default(); let birth = birth.trim().to_string();
    if name.is_empty() || name.chars().count() > 40 { return Err(e("bad_name", 400)); }
    if !ok_username(&username) { return Err(e("bad_username", 400)); }
    let bd = parse_date(&birth).ok_or(e("bad_age", 400))?; let today = civil_from_ms(now_ms());
    if bd > today { return Err(e("bad_age", 400)); }
    if age_at(bd, today) < MIN_AGE { return Err(e("too_young", 400)); }
    let (salt, hash) = hash_pw(&new_token()); // sandi acak: akun ini masuk lewat Google
    let slot = req.slot.as_ref().map(|x| x.chars().take(10).collect::<String>());
    let t = now_ms();
    let tx = c.transaction().await?;
    let row = match tx.query_one("insert into users(username, name, birth, pass_hash, pass_salt, created, rem, email) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id", &[&username, &name, &birth, &hash, &salt, &t, &slot, &g.email]).await {
        Ok(r) => r,
        Err(err) => { if err.code().map(|c| c.code()) == Some("23505") { return Err(e("username_taken", 409)); } return Err(e("server_error", 500)); }
    };
    let uid: i64 = row.get(0);
    tx.execute("insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,true,$4)", &[&g.sub, &uid, &g.email, &t]).await?;
    let token = session(&tx, uid, &req.device).await?;
    tx.commit().await?;
    Ok(json!({ "user_id": uid, "token": token }))
}

#[derive(Debug, Deserialize)]
pub struct UidReq { #[serde(default)] pub user_id: i64, #[serde(default)] pub token: String, #[serde(default)] pub cur: String, #[serde(default)] pub sid: String, #[serde(default)] pub state: String, #[serde(default)] pub code: String, #[serde(default)] pub ip: String }

async fn ginfo(c: &Client, uid: i64) -> Result<Option<(String, bool)>, AuthErr> {
    Ok(c.query_opt("select email, signup from google_accounts where user_id=$1", &[&uid]).await?.map(|r| (r.get(0), r.get(1))))
}
pub async fn google_info(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    let i = ginfo(c, r.user_id).await?;
    Ok(json!({ "linked": i.is_some(), "email": i.as_ref().map(|x| x.0.clone()), "signup": i.map(|x| x.1).unwrap_or(false) }))
}
pub async fn google_link(c: &Client, r: &UidReq, g: &GUser) -> Result<Value, AuthErr> {
    hit(c, &format!("glk:{}", r.user_id), 10, 600).await?;
    let o: Option<i64> = c.query_opt("select user_id from google_accounts where sub=$1", &[&g.sub]).await?.map(|x| x.get(0));
    if let Some(ou) = o { if ou != r.user_id { return Err(e("google_taken", 409)); } }
    if ginfo(c, r.user_id).await?.is_some() && o.is_none() { return Err(e("google_already", 409)); }
    if o.is_none() { c.execute("insert into google_accounts(sub, user_id, email, signup, created) values ($1,$2,$3,false,$4)", &[&g.sub, &r.user_id, &g.email, &now_ms()]).await?; }
    Ok(json!({ "linked": true, "email": g.email, "signup": false }))
}
pub async fn google_unlink(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    let Some(i) = ginfo(c, r.user_id).await? else { return Ok(json!({ "linked": false })) };
    if i.1 { return Err(e("need_password", 400)); } // akun dibuat lewat Google: belum punya sandi sendiri
    c.execute("delete from google_accounts where user_id=$1", &[&r.user_id]).await?;
    Ok(json!({ "linked": false }))
}

// ---------- serah-terima login Google dari tab browser ke aplikasi ----------
pub async fn handoff(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    hit(c, &format!("glh:{}", r.ip), 20, 600).await?;
    if !(20..=80).contains(&r.state.len()) || !r.state.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-') { return Err(e("bad_request", 400)); }
    c.execute("delete from kv where k like 'gh:%' and (v::json->>'e')::bigint < $1", &[&now_ms()]).await?;
    let code = new_token();
    let v = json!({ "t": r.token, "s": r.state, "e": now_ms() + 120_000 }).to_string();
    c.execute("insert into kv(k, v) values ($1,$2) on conflict (k) do update set v=excluded.v", &[&format!("gh:{code}"), &v]).await?;
    Ok(json!({ "code": code }))
}
pub async fn claim(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    hit(c, &format!("glc:{}", r.ip), 30, 600).await?;
    let k = format!("gh:{}", r.code);
    let Some(row) = c.query_opt("delete from kv where k=$1 returning v", &[&k]).await? else { return Err(e("not_found", 404)) };
    let o: Value = serde_json::from_str(row.get::<_, &str>(0)).map_err(|_| e("not_found", 404))?;
    if o["e"].as_i64().unwrap_or(0) < now_ms() || o["s"].as_str() != Some(r.state.as_str()) { return Err(e("not_found", 404)); }
    Ok(json!({ "token": o["t"] }))
}

// ---------- sesi ----------
pub async fn logout(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    if r.cur.len() == 64 { c.execute("delete from sessions where token_hash=$1", &[&r.cur]).await?; }
    Ok(json!({ "ok": true }))
}
pub async fn logout_others(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    let n = c.execute("delete from sessions where user_id=$1 and token_hash<>$2", &[&r.user_id, &r.cur]).await?;
    Ok(json!({ "ok": true, "closed": n }))
}
pub async fn sessions(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    let rows = c.query("select token_hash, device, created, last_seen from sessions where user_id=$1 and expires>$2 order by last_seen desc limit 50", &[&r.user_id, &now_ms()]).await?;
    let items: Vec<Value> = rows.iter().map(|x| { let h: String = x.get(0); let dev: Option<String> = x.get(1); let cr: i64 = x.get(2); let ls: Option<i64> = x.get(3);
        json!({ "id": h.chars().take(16).collect::<String>(), "device": dev.filter(|d| !d.is_empty()).unwrap_or_else(|| "Perangkat".into()), "created": cr, "last_seen": ls.filter(|v| *v > 0).unwrap_or(cr), "current": h == r.cur }) }).collect();
    Ok(json!({ "items": items }))
}
pub async fn session_delete(c: &Client, r: &UidReq) -> Result<Value, AuthErr> {
    if r.sid.len() != 16 || !r.sid.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) { return Err(e("not_found", 404)); }
    let n = c.execute("delete from sessions where user_id=$1 and left(token_hash,16)=$2 and token_hash<>$3", &[&r.user_id, &r.sid, &r.cur]).await?;
    if n == 0 { return Err(e("not_found", 404)); }
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fx() -> (Value, Jwk) {
        let v: Value = serde_json::from_str(include_str!("../testdata/google.json")).unwrap();
        let k = parse_jwks(&json!({ "keys": [v["jwk"].clone()] })).remove(0);
        (v, k)
    }
    fn run(v: &Value, name: &str, k: &Jwk, now: i64) -> Result<GUser, ()> { let p = parse(v[name].as_str().unwrap())?; finish(&p, k, now) }
    #[test]
    fn token_google_dan_firebase_sah() {
        let (v, k) = fx();
        let g = run(&v, "google", &k, 1_800_000_000).unwrap();
        assert_eq!((g.sub.as_str(), g.email.as_str(), g.name.as_str()), ("111", "budi@gmail.com", "Budi G"));
        let f = run(&v, "firebase", &k, 1_800_000_000).unwrap();
        assert_eq!((f.sub.as_str(), f.email.as_str()), ("111", "budi@gmail.com"));
    }
    #[test]
    fn token_buruk_ditolak() {
        let (v, k) = fx();
        assert!(run(&v, "wrongaud", &k, 1_800_000_000).is_err());
        assert!(run(&v, "expired", &k, 1_800_000_000).is_err());
        assert!(run(&v, "unverified", &k, 1_800_000_000).is_err());
        let t = v["google"].as_str().unwrap();
        assert!(parse(&format!("{t}x")).and_then(|p| finish(&p, &k, 1_800_000_000)).is_err()); // tanda tangan rusak
        let mut kk = k.clone(); kk.n[10] ^= 1;
        assert!(run(&v, "google", &kk, 1_800_000_000).is_err()); // kunci lain
        assert!(parse("x.y.z").is_err());
        assert!(parse(&"a".repeat(4001)).is_err());
    }
    #[test]
    fn algoritma_none_ditolak() {
        let h = URL_SAFE_NO_PAD.encode(r#"{"alg":"none","kid":"k1"}"#);
        let b = URL_SAFE_NO_PAD.encode(r#"{"iss":"https://accounts.google.com","aud":"x"}"#);
        assert!(parse(&format!("{h}.{b}.")).is_err());
    }
}
