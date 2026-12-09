//! Run a tool and capture its output (for tool windows: pip list, cargo metadata, npm, mvn help…).
use crate::util::{augmented_path, find_tool_in, hidden_command};
use serde::Serialize;
use std::collections::HashMap;
use std::process::Stdio;

#[derive(Serialize)]
pub struct ExecResult {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

#[tauri::command]
pub async fn exec_capture(
    program: String,
    args: Vec<String>,
    cwd: String,
    env: Option<HashMap<String, String>>,
    timeout_secs: Option<u64>,
) -> Result<ExecResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let env = env.unwrap_or_default();
        let mut path = augmented_path();
        if let Some(home) = env.get("JAVA_HOME").filter(|h| !h.is_empty()) {
            let sep = if cfg!(windows) { ";" } else { ":" };
            path = format!("{}{sep}{path}", std::path::Path::new(home).join("bin").display());
        }
        let resolved = find_tool_in(&program, &path)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or(program.clone());
        let mut child = hidden_command(&resolved)
            .args(&args)
            .current_dir(&cwd)
            .envs(&env)
            .env("PATH", &path)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to start {program}: {e}"))?;
        let pid = child.id();
        let limit = timeout_secs.unwrap_or(120);
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            if rx.recv_timeout(std::time::Duration::from_secs(limit)).is_err() {
                crate::util::kill_tree(pid);
            }
        });
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        let _ = tx.send(());
        Ok(ExecResult {
            code: out.status.code(),
            stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
