use hulhup_api::{connect, json};
use vercel_runtime::{run, service_fn, Error, Request, Response, ResponseBody};

async fn handler(_req: Request) -> Result<Response<ResponseBody>, Error> {
    let c = match connect().await { Ok(c) => c, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let rows = match c.query("select username from users where badge is not null and status='active'", &[]).await { Ok(r) => r, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let mut m = serde_json::Map::new();
    for r in rows { m.insert(r.get::<_, String>(0), serde_json::Value::String("purple".into())); } // semua centang ungu
    Ok(json(200, serde_json::json!({ "badges": m }).to_string()))
}

#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
