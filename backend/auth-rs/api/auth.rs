use http_body_util::BodyExt;
use hulhup_auth::{login, LoginReq};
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
    if req.method() != "POST" { return json(405, r#"{"error":"method"}"#.into()); }
    // Hanya backend Node yang boleh memanggil: rahasia bersama, dibandingkan waktu-tetap.
    let want = std::env::var("AUTH_RS_SECRET").unwrap_or_default();
    let got = req.headers().get("x-auth-secret").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if want.len() < 16 || got.len() != want.len() || !bool::from(got.as_bytes().ct_eq(want.as_bytes())) {
        return json(401, r#"{"error":"unauthorized"}"#.into());
    }
    let bytes = req.into_body().collect().await?.to_bytes();
    if bytes.len() > 4096 { return json(413, r#"{"error":"too_large"}"#.into()); }
    let body: LoginReq = match serde_json::from_slice(&bytes) { Ok(b) => b, Err(_) => return json(400, r#"{"error":"bad_request"}"#.into()) };
    let client = match connect().await {
        Ok(c) => c,
        Err(e) => { let m: String = e.to_string().chars().filter(|c| c.is_ascii_alphanumeric() || " :_.<-".contains(*c)).take(300).collect(); eprintln!("auth-rs connect gagal {m}"); return json(500, format!(r#"{{"error":"db_connect {}"}}"#, m)); }
    };
    match login(&client, &body).await {
        Ok(ok) => { eprintln!("auth-rs login ok uid={}", ok.user_id); json(200, serde_json::to_string(&ok)?) }
        Err(e) => { eprintln!("auth-rs login gagal code={} status={}", e.code, e.status); json(e.status, format!(r#"{{"error":"{}"}}"#, e.code)) }
    }
}

#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
