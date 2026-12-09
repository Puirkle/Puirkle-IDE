use notify_debouncer_full::{new_debouncer, notify::RecursiveMode, DebounceEventResult};
use parking_lot::Mutex;
use regex::RegexBuilder;
use serde::Serialize;
use std::any::Any;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
}

const HIDDEN: &[&str] = &[".git", ".metadata"];

#[tauri::command]
pub fn list_dir(path: String) -> Result<Vec<Entry>, String> {
    let mut out: Vec<Entry> = fs::read_dir(&path)
        .map_err(|e| format!("{path}: {e}"))?
        .filter_map(|e| e.ok())
        .filter(|e| !HIDDEN.contains(&e.file_name().to_string_lossy().as_ref()))
        .map(|e| Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            path: e.path().to_string_lossy().into_owned(),
            is_dir: e.file_type().map(|t| t.is_dir()).unwrap_or(false),
        })
        .collect();
    out.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

#[tauri::command]
pub fn read_file(path: String) -> Result<String, String> {
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 32 * 1024 * 1024 {
        return Err("File is larger than 32 MB".into());
    }
    let bytes = fs::read(&path).map_err(|e| e.to_string())?;
    if bytes.iter().take(8000).any(|b| *b == 0) {
        return Err("BINARY".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[derive(Serialize)]
pub struct FileInfo {
    size: u64,
    binary: bool,
}

/// Size, and whether the file looks binary (a zero byte in its first 8000 bytes).
#[tauri::command]
pub fn file_info(path: String) -> Result<FileInfo, String> {
    use std::io::Read;
    let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
    let mut f = fs::File::open(&path).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 8000];
    let n = f.read(&mut buf).map_err(|e| e.to_string())?;
    Ok(FileInfo { size: meta.len(), binary: buf[..n].contains(&0) })
}

/// Raw bytes of a file (at most `max` bytes, and never more than 512 MB), sent as binary.
#[tauri::command]
pub fn read_file_bytes(path: String, max: Option<u64>) -> Result<tauri::ipc::Response, String> {
    use std::io::Read;
    const LIMIT: u64 = 512 * 1024 * 1024;
    let size = fs::metadata(&path).map_err(|e| e.to_string())?.len();
    let want = max.unwrap_or(size).min(size);
    if want > LIMIT {
        return Err("File is larger than 512 MB".into());
    }
    let mut bytes = Vec::with_capacity(want as usize);
    fs::File::open(&path)
        .map_err(|e| e.to_string())?
        .take(want)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Disassemble a .class file with the JDK's javap (members, bytecode, line numbers).
#[tauri::command]
pub async fn javap(path: String, java_home: Option<String>) -> Result<String, String> {
    let exe = if cfg!(windows) { "javap.exe" } else { "javap" };
    let from_home = java_home.map(|h| Path::new(&h).join("bin").join(exe)).filter(|p| p.exists());
    let program = match from_home.or_else(|| crate::util::find_tool("javap")) {
        Some(p) => p,
        None => return Err("NO_JAVAP".into()),
    };
    let out = tauri::async_runtime::spawn_blocking(move || {
        crate::util::hidden_command(&program.to_string_lossy())
            .args(["-p", "-c", "-l", "-constants", "-J-Dstdout.encoding=UTF-8"])
            .arg(&path)
            .output()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[tauri::command]
pub fn write_file(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = Path::new(&path).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

#[tauri::command]
pub fn create_file(path: String, content: Option<String>) -> Result<(), String> {
    let p = Path::new(&path);
    if p.exists() {
        return Err(format!("{} already exists", p.display()));
    }
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content.unwrap_or_default()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn rename_path(from: String, to: String) -> Result<(), String> {
    if Path::new(&to).exists() {
        return Err(format!("{to} already exists"));
    }
    if let Some(parent) = Path::new(&to).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_path(path: String) -> Result<(), String> {
    // Recycle bin, not permanent delete.
    trash::delete(&path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn reveal_in_os(path: String) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(format!("/select,{}", path))
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn walker(root: &str) -> ignore::Walk {
    ignore::WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .require_git(false)
        .filter_entry(|e| {
            let n = e.file_name().to_string_lossy();
            !matches!(n.as_ref(), ".git" | "node_modules" | ".metadata" | ".gradle")
        })
        .build()
}

#[tauri::command]
pub fn list_files(root: String) -> Vec<String> {
    walker(&root)
        .filter_map(|e| e.ok())
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .take(50_000)
        .map(|e| e.path().to_string_lossy().into_owned())
        .collect()
}

#[derive(Serialize)]
pub struct SearchHit {
    path: String,
    line: usize,
    col: usize,
    len: usize,
    text: String,
}

#[tauri::command]
pub async fn search_in_files(
    root: String,
    query: String,
    is_regex: bool,
    case_sensitive: bool,
    whole_word: bool,
) -> Result<Vec<SearchHit>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut pat = if is_regex { query.clone() } else { regex::escape(&query) };
        if whole_word {
            pat = format!(r"\b{pat}\b");
        }
        let re = RegexBuilder::new(&pat)
            .case_insensitive(!case_sensitive)
            .build()
            .map_err(|e| e.to_string())?;
        let mut hits = Vec::new();
        'files: for entry in walker(&root).filter_map(|e| e.ok()) {
            if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
                continue;
            }
            let Ok(bytes) = fs::read(entry.path()) else { continue };
            if bytes.len() > 4 * 1024 * 1024 || bytes.iter().take(4000).any(|b| *b == 0) {
                continue;
            }
            let text = String::from_utf8_lossy(&bytes);
            for (i, line) in text.lines().enumerate() {
                for m in re.find_iter(line) {
                    let col = line[..m.start()].encode_utf16().count();
                    let len = m.as_str().encode_utf16().count();
                    hits.push(SearchHit {
                        path: entry.path().to_string_lossy().into_owned(),
                        line: i + 1,
                        col: col + 1,
                        len,
                        text: line.chars().take(300).collect(),
                    });
                    if hits.len() >= 5000 {
                        break 'files;
                    }
                }
            }
        }
        Ok(hits)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Default)]
pub struct WatchState(pub Mutex<Option<Box<dyn Any + Send>>>);

#[derive(Serialize, Clone)]
struct FsChange {
    kind: String,
    paths: Vec<String>,
}

#[tauri::command]
pub fn watch_folder(app: AppHandle, state: State<WatchState>, root: String) -> Result<(), String> {
    watch_folders(app, state, vec![root])
}

/// Watch every folder of a (multi-root) workspace with one debouncer; replaces any previous watch.
#[tauri::command]
pub fn watch_folders(app: AppHandle, state: State<WatchState>, roots: Vec<String>) -> Result<(), String> {
    let mut debouncer = new_debouncer(
        Duration::from_millis(300),
        None,
        move |res: DebounceEventResult| {
            if let Ok(events) = res {
                for ev in events {
                    let kind = format!("{:?}", ev.event.kind);
                    let paths: Vec<String> = ev
                        .event
                        .paths
                        .iter()
                        .filter(|p| !p.components().any(|c| c.as_os_str() == ".git"))
                        .map(|p| p.to_string_lossy().into_owned())
                        .collect();
                    if !paths.is_empty() {
                        let _ = app.emit("fs-changed", FsChange { kind, paths });
                    }
                }
            }
        },
    )
    .map_err(|e| e.to_string())?;
    for root in &roots {
        debouncer
            .watch(PathBuf::from(root).as_path(), RecursiveMode::Recursive)
            .map_err(|e| e.to_string())?;
    }
    *state.0.lock() = Some(Box::new(debouncer));
    Ok(())
}
