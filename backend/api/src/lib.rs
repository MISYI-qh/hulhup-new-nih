//! Dasar bersama fungsi Rust API: sambungan Postgres (TLS) dan cek sesi (sama dengan authUser di Node).
pub mod streak;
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

/// Hasil cek sesi: id pengguna, atau respons galat siap kirim (401 tanpa sesi, 403 bila akun diblokir).
pub async fn session_user(c: &tokio_postgres::Client, auth: &str) -> Result<i64, vercel_runtime::Response<vercel_runtime::ResponseBody>> {
    let un = || json(401, r#"{"error":"unauthorized"}"#.into());
    let t = match auth.strip_prefix("Bearer ") { Some(t) if !t.is_empty() && t.len() <= 200 => t, _ => return Err(un()) };
    let h = hex::encode(Sha256::digest(t.as_bytes()));
    let r = match c.query_opt("select u.id, u.status from sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires>$2", &[&h, &now_ms()]).await {
        Ok(Some(r)) => r, Ok(None) => return Err(un()), Err(_) => return Err(json(500, r#"{"error":"server"}"#.into())),
    };
    let st: String = r.get(1);
    if st != "active" { return Err(json(403, r#"{"error":"banned"}"#.into())); }
    Ok(r.get::<_, i64>(0))
}

fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719468; let era = z.div_euclid(146097); let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1; let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}
fn days_of(s: &str) -> Option<i64> {
    let p: Vec<&str> = s.split('-').collect();
    if p.len() != 3 || p[0].len() != 4 || p[1].len() != 2 || p[2].len() != 2 { return None; }
    let (y, m, d): (i64, i64, i64) = (p[0].parse().ok()?, p[1].parse().ok()?, p[2].parse().ok()?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) { return None; }
    let y2 = if m <= 2 { y - 1 } else { y }; let era = y2.div_euclid(400); let yoe = y2.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1; let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let r = era * 146097 + doe - 719468;
    let (y3, m3, d3) = civil(r); if (y3, m3, d3) != (y, m, d) { return None; }
    Some(r)
}
/// Tanggal "hari ini" menurut klien (header X-Today) bila masuk akal (±36 jam dari waktu server), kalau tidak tanggal UTC server. Sama dengan todayOf di Node.
pub fn today_of(header: &str) -> String {
    let now = now_ms(); let fmt = |d: i64| { let (y, m, dd) = civil(d); format!("{y:04}-{m:02}-{dd:02}") };
    if let Some(d) = days_of(header) { let t = d * 86_400_000 + 12 * 3_600_000; if (t - now).abs() <= 36 * 3_600_000 { return header.to_string(); } }
    fmt(now.div_euclid(86_400_000))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tanggal_klien_masuk_akal() {
        let hari_ini = today_of("");
        assert_eq!(hari_ini.len(), 10);
        assert_eq!(today_of(&hari_ini), hari_ini);
        assert_eq!(today_of("2000-01-01"), hari_ini); // terlalu jauh: pakai tanggal server
        assert_eq!(today_of("2026-02-30"), hari_ini); // tanggal tidak ada
        assert_eq!(today_of("bukan-tanggal"), hari_ini);
    }
    #[test]
    fn hitung_hari() {
        assert_eq!(days_of("1970-01-01"), Some(0));
        assert_eq!(days_of("2026-12-09"), Some(20_796));
        assert_eq!(days_of("2024-02-29").map(civil), Some((2024, 2, 29)));
        assert_eq!(days_of("2023-02-29"), None);
    }
}
