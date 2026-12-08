use http_body_util::BodyExt;
use hulhup_auth::gauth::{self, GoogleReq, UidReq};
use hulhup_auth::{change_pw, ChPwReq, email_code, forgot, login, register, reset, EmailCodeReq, ForgotReq, LoginReq, RegisterReq, ResetReq};
use subtle::ConstantTimeEq;
use vercel_runtime::{run, service_fn, Error, Request, Response, ResponseBody};

fn json(status: u16, body: String) -> Result<Response<ResponseBody>, Error> {
    Ok(Response::builder().status(status).header("content-type", "application/json").body(ResponseBody::from(body))?)
}

fn chain(e: &(dyn std::error::Error + 'static)) -> String {
    let mut out = e.to_string();
    let mut cur = e.source();
    while let Some(x) = cur { out.push_str(" <- "); out.push_str(&x.to_string()); cur = x.source(); }
    out
}

async fn connect() -> Result<tokio_postgres::Client, Error> {
    let url = std::env::var("DATABASE_URL")?;
    // Neon: channel_binding=require tidak perlu untuk TLS biasa dan bisa menggagalkan sambungan.
    let url = url.replace("&channel_binding=require", "").replace("channel_binding=require&", "").replace("?channel_binding=require", "");
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let cfg = rustls::ClientConfig::builder().with_root_certificates(roots).with_no_client_auth();
    let (client, conn) = match tokio_postgres::connect(&url, tokio_postgres_rustls::MakeRustlsConnect::new(cfg)).await {
        Ok(x) => x,
        Err(e) => return Err(chain(&e).into()),
    };
    tokio::spawn(async move { let _ = conn.await; });
    Ok(client)
}

async fn handler(req: Request) -> Result<Response<ResponseBody>, Error> {
    let op: String = req.uri().query().and_then(|q| q.split('&').find_map(|p| p.strip_prefix("op=")).map(|v| v.chars().filter(|c| c.is_ascii_lowercase()).take(12).collect())).unwrap_or_default();
    if req.method() != "POST" { return json(405, r#"{"error":"method"}"#.into()); }
    // Hanya backend Node yang boleh memanggil: rahasia bersama, dibandingkan waktu-tetap.
    let want = std::env::var("AUTH_RS_SECRET").unwrap_or_default();
    let got = req.headers().get("x-auth-secret").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if want.len() < 16 || got.len() != want.len() || !bool::from(got.as_bytes().ct_eq(want.as_bytes())) {
        return json(401, r#"{"error":"unauthorized"}"#.into());
    }
    let bytes = req.into_body().collect().await?.to_bytes();
    if bytes.len() > 4096 { return json(413, r#"{"error":"too_large"}"#.into()); }
    let mut client = match connect().await {
        Ok(c) => c,
        Err(e) => { let m: String = e.to_string().chars().filter(|c| c.is_ascii_alphanumeric() || " :_.<-".contains(*c)).take(300).collect(); eprintln!("auth-rs connect gagal {m}"); return json(500, format!(r#"{{"error":"db_connect {}"}}"#, m)); }
    };
    macro_rules! parse { ($t:ty) => { match serde_json::from_slice::<$t>(&bytes) { Ok(b) => b, Err(_) => return json(400, r#"{"error":"bad_request"}"#.into()) } }; }
    let res: Result<String, hulhup_auth::AuthErr> = match op.as_str() {
        "register" => { let b = parse!(RegisterReq); register(&mut client, &b).await.map(|o| serde_json::to_string(&o).unwrap_or_default()) }
        "emailcode" => { let b = parse!(EmailCodeReq); email_code(&client, &b).await.map(|m| serde_json::json!({ "mail": m }).to_string()) }
        "forgot" => { let b = parse!(ForgotReq); forgot(&client, &b).await.map(|m| serde_json::json!({ "mail": m }).to_string()) }
        "reset" => { let b = parse!(ResetReq); reset(&mut client, &b).await.map(|_| r#"{"ok":true}"#.to_string()) }
        "chpw" => { let b = parse!(ChPwReq); change_pw(&mut client, &b).await.map(|_| r#"{"ok":true}"#.to_string()) }
        "google" => { let b = parse!(GoogleReq); match gauth::verify_google(&b.token).await { Ok(g) => gauth::google(&mut client, &b, &g).await.map(|v| v.to_string()), Err(x) => Err(x) } }
        "glink" => { let b = parse!(UidReq); match gauth::verify_google(&b.token).await { Ok(g) => gauth::google_link(&client, &b, &g).await.map(|v| v.to_string()), Err(x) => Err(x) } }
        "gunlink" => { let b = parse!(UidReq); gauth::google_unlink(&client, &b).await.map(|v| v.to_string()) }
        "ginfo" => { let b = parse!(UidReq); gauth::google_info(&client, &b).await.map(|v| v.to_string()) }
        "ghandoff" => { let b = parse!(UidReq); match gauth::verify_google(&b.token).await { Ok(_) => gauth::handoff(&client, &b).await.map(|v| v.to_string()), Err(x) => Err(x) } }
        "gclaim" => { let b = parse!(UidReq); gauth::claim(&client, &b).await.map(|v| v.to_string()) }
        "logout" => { let b = parse!(UidReq); gauth::logout(&client, &b).await.map(|v| v.to_string()) }
        "logoutoth" => { let b = parse!(UidReq); gauth::logout_others(&client, &b).await.map(|v| v.to_string()) }
        "sessions" => { let b = parse!(UidReq); gauth::sessions(&client, &b).await.map(|v| v.to_string()) }
        "sessiondel" => { let b = parse!(UidReq); gauth::session_delete(&client, &b).await.map(|v| v.to_string()) }
        _ => { let b = parse!(LoginReq); login(&client, &b).await.map(|o| serde_json::to_string(&o).unwrap_or_default()) }
    };
    match res {
        Ok(body) => json(200, body),
        Err(e) => { eprintln!("auth-rs gagal code={} status={}", e.code, e.status); json(e.status, format!(r#"{{"error":"{}"}}"#, e.code)) }
    }
}

#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
