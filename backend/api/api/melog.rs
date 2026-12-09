use hulhup_api::{connect, json, session_user, today_of};
use vercel_runtime::{run, service_fn, Error, Request, Response, ResponseBody};

// GET /me/log dalam Rust: hari masuk (maks 800 terbaru), streak, total hari.
async fn handler(req: Request) -> Result<Response<ResponseBody>, Error> {
    let c = match connect().await { Ok(c) => c, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let auth = req.headers().get("authorization").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let uid = match session_user(&c, &auth).await { Ok(u) => u, Err(r) => return Ok(r) };
    let xt = req.headers().get("x-today").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let today = today_of(&xt);
    let u = match c.query_one("select streak, days, last_day from users where id=$1", &[&uid]).await { Ok(r) => r, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let (streak, days, last): (i32, i32, Option<String>) = (u.get(0), u.get(1), u.get(2));
    let rows = match c.query("select day from logins where user_id=$1 order by day desc limit 800", &[&uid]).await { Ok(r) => r, Err(_) => return Ok(json(500, r#"{"error":"server"}"#.into())) };
    let mut d: Vec<String> = rows.iter().map(|r| r.get::<_, String>(0)).collect();
    d.sort();
    let s = hulhup_filter::streak::tampil(last.as_deref().unwrap_or(""), &today, streak as i64);
    Ok(json(200, serde_json::json!({ "days": d, "streak": s, "total": days }).to_string()))
}

#[tokio::main]
async fn main() -> Result<(), Error> { run(service_fn(handler)).await }
