use hulhup_api::{connect, json, session_user};
use vercel_runtime::{run, service_fn, Error, Request, Response, ResponseBody};

// GET /stats dalam Rust: tanpa sesi sah = nol.
async fn handler(req: Request) -> Result<Response<ResponseBody>, Error> {
    let c = match connect().await { Ok(c) => c, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let auth = req.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let uid = match session_user(&c, &auth).await {
        Ok(u) => u,
        Err(r) if r.status() == 403 => return Ok(r),
        Err(r) if r.status() == 500 => return Ok(r),
        Err(_) => return Ok(json(200, r#"{"taps":0,"tapf":{}}"#.into())),
    };
    let row = match c.query_one("select taps, tapf::text from users where id=$1", &[&uid]).await { Ok(r) => r, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let taps: i64 = row.get(0);
    let tapf: serde_json::Value = serde_json::from_str(&row.get::<_, Option<String>>(1).unwrap_or_default()).unwrap_or(serde_json::json!({}));
    Ok(json(200, serde_json::json!({ "taps": taps, "tapf": tapf }).to_string()))
}

#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
