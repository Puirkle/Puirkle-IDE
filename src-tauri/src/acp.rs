//! Agents over ACP (Agent Client Protocol): the AI chat can talk to an outside coding agent such as
//! Google Antigravity (`agy acp`). The agent runs as a child process speaking JSON-RPC, one message
//! per line on stdin/stdout. This file is only the pipe; the protocol lives in the frontend (src/ai/acp.ts).
use crate::util::{augmented_path, find_tool_in, hidden_command, kill_tree};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use tauri::{AppHandle, Emitter};

struct Agent {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    pid: u32,
}

static AGENTS: LazyLock<Mutex<HashMap<String, Arc<Agent>>>> = LazyLock::new(Default::default);
/// Each start gets a new number, so messages from an agent that was replaced are told apart.
static GEN: AtomicU64 = AtomicU64::new(1);

#[derive(Serialize, Clone)]
struct Line {
    id: String,
    gen: u64,
    line: String,
}

#[derive(Serialize, Clone)]
struct Exit {
    id: String,
    gen: u64,
    code: Option<i32>,
    stderr: String,
}

/// PATH plus the folders the agents' own installers use (Antigravity CLI: %LOCALAPPDATA%\agy\bin on
/// Windows, ~/.local/bin elsewhere), so an agent installed a minute ago is found without a restart.
fn agent_path() -> String {
    let sep = if cfg!(windows) { ";" } else { ":" };
    let mut extra: Vec<PathBuf> = vec![];
    if let Some(local) = dirs::data_local_dir() {
        extra.push(local.join("agy").join("bin"));
        extra.push(local.join("Programs").join("Antigravity").join("bin"));
    }
    if let Some(home) = dirs::home_dir() {
        extra.push(home.join(".local").join("bin"));
        extra.push(home.join(".agy").join("bin"));
    }
    let mut parts: Vec<String> = extra.iter().filter(|p| p.is_dir()).map(|p| p.display().to_string()).collect();
    parts.push(augmented_path());
    parts.join(sep)
}

/// Where `program` is, or None when it isn't installed.
#[tauri::command]
pub fn acp_find(program: String) -> Option<String> {
    find_tool_in(&program, &agent_path()).map(|p| p.display().to_string())
}

/// Start an agent. Its stdout lines arrive as "acp://line" events and its end as "acp://exit", both
/// with the number returned here.
#[tauri::command]
pub fn acp_start(app: AppHandle, id: String, command: String, args: Vec<String>, cwd: Option<String>) -> Result<u64, String> {
    acp_stop(id.clone());
    let path = agent_path();
    let program = find_tool_in(&command, &path).ok_or_else(|| format!("{command} is not installed (it isn't on PATH)."))?;
    let mut cmd = hidden_command(&program.to_string_lossy());
    cmd.args(&args).env("PATH", &path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(d) = cwd.filter(|d| std::path::Path::new(d).is_dir()) {
        cmd.current_dir(d);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start {command}: {e}"))?;
    let gen = GEN.fetch_add(1, Ordering::SeqCst);
    let pid = child.id();
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr_pipe = child.stderr.take().ok_or("no stderr")?;

    let stderr = Arc::new(Mutex::new(String::new()));
    {
        let stderr = stderr.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr_pipe).lines().map_while(Result::ok) {
                let mut s = stderr.lock().unwrap();
                s.push_str(&line);
                s.push('\n');
                if s.len() > 8_000 {
                    let cut = s.len() - 4_000;
                    let cut = (cut..s.len()).find(|&i| s.is_char_boundary(i)).unwrap_or(0);
                    *s = s[cut..].to_string();
                }
            }
        });
    }

    let agent = Arc::new(Agent { stdin: Mutex::new(stdin), child: Mutex::new(child), pid });
    AGENTS.lock().unwrap().insert(id.clone(), agent.clone());

    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if !line.trim().is_empty() {
                let _ = app.emit("acp://line", Line { id: id.clone(), gen, line });
            }
        }
        // stdout closed: the agent ended (or was stopped).
        let code = agent.child.lock().unwrap().wait().ok().and_then(|s| s.code());
        std::thread::sleep(std::time::Duration::from_millis(100));
        let err = stderr.lock().unwrap().clone();
        let mut agents = AGENTS.lock().unwrap();
        if agents.get(&id).is_some_and(|a| Arc::ptr_eq(a, &agent)) {
            agents.remove(&id);
        }
        drop(agents);
        let _ = app.emit("acp://exit", Exit { id, gen, code, stderr: err });
    });
    Ok(gen)
}

/// Send one JSON-RPC message (a single line) to the agent.
#[tauri::command]
pub fn acp_send(id: String, line: String) -> Result<(), String> {
    let agent = AGENTS.lock().unwrap().get(&id).cloned().ok_or("The agent isn't running.")?;
    let mut w = agent.stdin.lock().unwrap();
    writeln!(w, "{}", line.replace(['\n', '\r'], " ")).and_then(|_| w.flush()).map_err(|e| format!("The agent stopped: {e}"))
}

#[tauri::command]
pub fn acp_stop(id: String) {
    let old = AGENTS.lock().unwrap().remove(&id);
    if let Some(a) = old {
        // The whole tree: on Windows `agy` may be a .cmd that runs the real program as a child.
        kill_tree(a.pid);
        let _ = a.child.lock().unwrap().kill();
    }
}
