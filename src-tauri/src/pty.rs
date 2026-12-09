//! Integrated terminal sessions backed by a real pseudo-console (ConPTY on Windows).
use crate::util::Utf8Stream;
use parking_lot::Mutex;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
}

#[derive(Default)]
pub struct Ptys(Mutex<HashMap<String, Arc<Mutex<Session>>>>);

#[derive(Serialize, Clone)]
struct PtyOut {
    id: String,
    data: String,
}

#[tauri::command]
pub fn pty_open(
    app: AppHandle,
    ptys: State<Ptys>,
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    java_home: Option<String>,
) -> Result<(), String> {
    let system = native_pty_system();
    let pair = system
        .openpty(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())?;
    let shell = if cfg!(windows) {
        "powershell.exe".to_string()
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into())
    };
    let mut cmd = CommandBuilder::new(shell);
    if cfg!(windows) {
        cmd.arg("-NoLogo");
    }
    cmd.cwd(&cwd);
    let mut path = crate::util::augmented_path();
    if let Some(home) = java_home.filter(|h| !h.is_empty()) {
        let sep = if cfg!(windows) { ";" } else { ":" };
        let bin = std::path::Path::new(&home).join("bin");
        path = format!("{}{sep}{path}", bin.display());
        cmd.env("JAVA_HOME", home);
    }
    cmd.env("PATH", path);
    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let session = Arc::new(Mutex::new(Session { master: pair.master, writer, child }));
    ptys.0.lock().insert(id.clone(), session);

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut dec = Utf8Stream::default();
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 {
                break;
            }
            let data = dec.push(&buf[..n]);
            if !data.is_empty() {
                let _ = app.emit("pty-out", PtyOut { id: id.clone(), data });
            }
        }
        let _ = app.emit("pty-exit", PtyOut { id: id.clone(), data: String::new() });
        app.state::<Ptys>().0.lock().remove(&id);
    });
    Ok(())
}

#[tauri::command]
pub fn pty_write(ptys: State<Ptys>, id: String, data: String) -> Result<(), String> {
    let s = ptys.0.lock().get(&id).cloned().ok_or("no terminal")?;
    let mut s = s.lock();
    s.writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
    s.writer.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_resize(ptys: State<Ptys>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    let s = ptys.0.lock().get(&id).cloned().ok_or("no terminal")?;
    let s = s.lock();
    s.master
        .resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn pty_close(ptys: State<Ptys>, id: String) -> Result<(), String> {
    if let Some(s) = ptys.0.lock().remove(&id) {
        let _ = s.lock().child.kill();
    }
    Ok(())
}
