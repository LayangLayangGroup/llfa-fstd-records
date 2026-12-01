//! Development server: exposes App::call over HTTP (POST /call) and serves the UI
//! from ../ui/dist, so the real core can be tested in a browser on Linux.
use frs_core::App;
use serde_json::{json, Value};
use std::io::Read as _;

fn main() {
    let cfg = std::env::args().nth(1).unwrap_or_else(|| "/tmp/frs_cfg".into());
    let dist = std::env::args().nth(2).unwrap_or_else(|| "../ui/dist".into());
    let port = std::env::args().nth(3).unwrap_or_else(|| "8765".into());
    let mut app = App::new(cfg.into());
    let server = tiny_http::Server::http(format!("127.0.0.1:{port}")).expect("bind");
    eprintln!("FRS dev server on http://127.0.0.1:{port}");
    for mut req in server.incoming_requests() {
        let url = req.url().to_string();
        if req.method() == &tiny_http::Method::Post && url == "/call" {
            let mut body = String::new();
            let _ = req.as_reader().read_to_string(&mut body);
            let v: Value = serde_json::from_str(&body).unwrap_or(json!({}));
            let cmd = v["cmd"].as_str().unwrap_or("").to_string();
            let res = match app.call(&cmd, &v["args"]) {
                Ok(r) => json!({"ok": true, "data": r}),
                Err(e) => json!({"ok": false, "error": e}),
            };
            let resp = tiny_http::Response::from_string(res.to_string())
                .with_header("Content-Type: application/json".parse::<tiny_http::Header>().unwrap());
            let _ = req.respond(resp);
        } else {
            let path = if url == "/" { "/index.html".to_string() } else { url.split('?').next().unwrap().to_string() };
            let f = std::path::Path::new(&dist).join(path.trim_start_matches('/'));
            match std::fs::read(&f) {
                Ok(b) => {
                    let ct = match path.rsplit('.').next().unwrap_or("") {
                        "html" => "text/html; charset=utf-8",
                        "js" => "application/javascript",
                        "css" => "text/css",
                        "png" => "image/png",
                        "woff2" => "font/woff2",
                        "pdf" => "application/pdf",
                        _ => "application/octet-stream",
                    };
                    let _ = req.respond(tiny_http::Response::from_data(b).with_header(format!("Content-Type: {ct}").parse::<tiny_http::Header>().unwrap()));
                }
                Err(_) => { let _ = req.respond(tiny_http::Response::from_string("not found").with_status_code(404)); }
            }
        }
    }
}
