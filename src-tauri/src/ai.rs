//! HTTP bridge for the AI assistant (user's own API key, or a local model such as Ollama / LM Studio).
//!
//! Requests go through Windows' bundled curl.exe instead of the webview's fetch, so:
//!  - there are no CORS problems with local servers (Ollama, LM Studio, llama.cpp),
//!  - the API key never appears on a process command line (headers are passed in a curl
//!    config read from stdin) and is only sent to the URL the user configured.
use crate::util::hidden_command;
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::process::Stdio;

#[derive(Serialize)]
pub struct HttpResult {
    status: u16,
    body: String,
}

/// Quote a value for a curl config file.
pub(crate) fn q(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

pub(crate) fn curl() -> String {
    #[cfg(windows)]
    {
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let p = std::path::Path::new(&sys).join("System32").join("curl.exe");
        if p.exists() {
            return p.to_string_lossy().into_owned();
        }
    }
    "curl".into()
}

#[tauri::command]
pub async fn ai_http(
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    timeout_secs: Option<u64>,
) -> Result<HttpResult, String> {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Only http:// and https:// URLs are allowed".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        // Body goes to a private temp file (it can be large and contain quotes/newlines).
        let tmp_dir = crate::util::tools_dir().join("tmp");
        let _ = std::fs::create_dir_all(&tmp_dir);
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let body_file = tmp_dir.join(format!("ai-{}-{nanos}.json", std::process::id()));

        let mut cfg = String::new();
        cfg.push_str(&format!("url = {}\n", q(&url)));
        cfg.push_str(&format!("request = {}\n", q(method.as_deref().unwrap_or(if body.is_some() { "POST" } else { "GET" }))));
        for (k, v) in headers.unwrap_or_default() {
            if k.contains(['\n', '\r', ':']) || v.contains(['\n', '\r']) {
                return Err(format!("Invalid header {k}"));
            }
            cfg.push_str(&format!("header = {}\n", q(&format!("{k}: {v}"))));
        }
        if let Some(b) = &body {
            std::fs::write(&body_file, b).map_err(|e| e.to_string())?;
            cfg.push_str(&format!("data-binary = {}\n", q(&format!("@{}", body_file.display()))));
        }

        let mut child = hidden_command(&curl())
            .args(["-sS", "--compressed", "-K", "-", "-w", "\n%{http_code}", "--max-time"])
            .arg(timeout_secs.unwrap_or(60).to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not start curl: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(cfg.as_bytes());
        }
        let out = child.wait_with_output().map_err(|e| e.to_string());
        let _ = std::fs::remove_file(&body_file);
        let out = out?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let (resp, code) = match text.rfind('\n') {
            Some(i) => (text[..i].to_string(), text[i + 1..].trim().to_string()),
            None => (String::new(), text.trim().to_string()),
        };
        let status: u16 = code.parse().unwrap_or(0);
        if status == 0 {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() { "Could not connect".into() } else { err });
        }
        Ok(HttpResult { status, body: resp })
    })
    .await
    .map_err(|e| e.to_string())?
}
