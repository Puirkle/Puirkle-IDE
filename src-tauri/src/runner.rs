//! Runs build/run command sequences (javac, java, mvnw, gradlew) and streams output to the UI.
use crate::util::{hidden_command, kill_tree, Utf8Stream};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::process::{ChildStdin, Stdio};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Deserialize, Clone)]
pub struct Step {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: String,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

struct Running {
    pid: u32,
    stdin: Option<ChildStdin>,
}

#[derive(Default)]
pub struct Procs(Mutex<HashMap<String, Arc<Mutex<Running>>>>);

#[derive(Serialize, Clone)]
struct Out {
    id: String,
    data: String,
    err: bool,
}

#[derive(Serialize, Clone)]
struct Exit {
    id: String,
    code: Option<i32>,
    step: usize,
}

fn quote(s: &str) -> String {
    if s.contains(' ') { format!("\"{s}\"") } else { s.to_string() }
}

#[tauri::command]
pub fn run_steps(app: AppHandle, procs: State<Procs>, id: String, steps: Vec<Step>) -> Result<(), String> {
    let slot = Arc::new(Mutex::new(Running { pid: 0, stdin: None }));
    procs.0.lock().insert(id.clone(), slot.clone());
    std::thread::spawn(move || {
        let mut last_code: Option<i32> = Some(0);
        let mut idx = 0;
        for (i, step) in steps.iter().enumerate() {
            idx = i;
            let line = format!(
                "> {} {}\n",
                quote(&step.program),
                step.args.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ")
            );
            let _ = app.emit("proc-out", Out { id: id.clone(), data: line, err: false });
            let mut path = crate::util::augmented_path();
            if let Some(home) = step.env.get("JAVA_HOME").filter(|h| !h.is_empty()) {
                let sep = if cfg!(windows) { ";" } else { ":" };
                path = format!("{}{sep}{path}", std::path::Path::new(home).join("bin").display());
            }
            let program = crate::util::find_tool_in(&step.program, &path)
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| step.program.clone());
            let mut cmd = hidden_command(&program);
            cmd.env("PATH", &path);
            cmd.args(&step.args)
                .current_dir(&step.cwd)
                .envs(&step.env)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let mut child = match cmd.spawn() {
                Ok(c) => c,
                Err(e) => {
                    let _ = app.emit(
                        "proc-out",
                        Out { id: id.clone(), data: format!("Failed to start {}: {e}\n", step.program), err: true },
                    );
                    last_code = None;
                    break;
                }
            };
            {
                let mut r = slot.lock();
                r.pid = child.id();
                r.stdin = child.stdin.take();
            }
            let mut readers = vec![];
            for (pipe, err) in [
                (child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>), false),
                (child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>), true),
            ] {
                if let Some(mut pipe) = pipe {
                    let app = app.clone();
                    let id = id.clone();
                    readers.push(std::thread::spawn(move || {
                        let mut buf = [0u8; 8192];
                        let mut dec = Utf8Stream::default();
                        while let Ok(n) = pipe.read(&mut buf) {
                            if n == 0 {
                                break;
                            }
                            let data = dec.push(&buf[..n]);
                            if !data.is_empty() {
                                let _ = app.emit("proc-out", Out { id: id.clone(), data, err });
                            }
                        }
                    }));
                }
            }
            for r in readers {
                let _ = r.join();
            }
            let status = child.wait();
            slot.lock().stdin = None;
            last_code = status.ok().and_then(|s| s.code());
            if last_code != Some(0) {
                break;
            }
        }
        let _ = app.emit("proc-exit", Exit { id: id.clone(), code: last_code, step: idx });
        app.state::<Procs>().0.lock().remove(&id);
    });
    Ok(())
}

#[tauri::command]
pub fn proc_write(procs: State<Procs>, id: String, data: String) -> Result<(), String> {
    let slot = procs.0.lock().get(&id).cloned().ok_or("process not running")?;
    let mut r = slot.lock();
    let stdin = r.stdin.as_mut().ok_or("stdin closed")?;
    stdin.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    stdin.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn proc_kill(procs: State<Procs>, id: String) -> Result<(), String> {
    if let Some(slot) = procs.0.lock().get(&id).cloned() {
        let pid = slot.lock().pid;
        if pid != 0 {
            kill_tree(pid);
        }
    }
    Ok(())
}
