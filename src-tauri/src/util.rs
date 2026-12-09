use std::process::Command;

/// Windows flag so spawned console programs don't flash a console window.
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn hidden_command(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Incremental UTF-8 decoder: keeps an incomplete trailing sequence for the next chunk.
#[derive(Default)]
pub struct Utf8Stream {
    pending: Vec<u8>,
}

impl Utf8Stream {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let valid_up_to = match std::str::from_utf8(&self.pending) {
            Ok(_) => self.pending.len(),
            Err(e) => {
                if e.error_len().is_some() {
                    // genuinely invalid bytes: decode lossily, drop everything
                    let s = String::from_utf8_lossy(&self.pending).into_owned();
                    self.pending.clear();
                    return s;
                }
                e.valid_up_to()
            }
        };
        let rest = self.pending.split_off(valid_up_to);
        let s = String::from_utf8(std::mem::replace(&mut self.pending, rest)).unwrap_or_default();
        s
    }
}

/// Kill a process and all of its children.
pub fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        let _ = hidden_command("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .output();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).output();
    }
}

/// Find an executable on PATH.
pub fn which(program: &str) -> Option<std::path::PathBuf> {
    let path = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".into())
            .split(';')
            .map(|s| s.to_ascii_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(&path) {
        for ext in &exts {
            let candidate = dir.join(format!("{program}{ext}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Directory where the IDE keeps auto-installed tools (language servers etc.).
pub fn tools_dir() -> std::path::PathBuf {
    let d = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("PuirkleIDE");
    let _ = std::fs::create_dir_all(&d);
    d
}

/// PATH plus well-known tool folders a GUI app often misses (cargo, go, npm globals, LLVM, our npm servers).
pub fn augmented_path() -> String {
    let sep = if cfg!(windows) { ";" } else { ":" };
    let mut parts: Vec<String> = vec![];
    if let Some(home) = dirs::home_dir() {
        parts.push(home.join(".cargo").join("bin").display().to_string());
        parts.push(home.join("go").join("bin").display().to_string());
        parts.push(home.join(".dotnet").join("tools").display().to_string());
    }
    if let Some(appdata) = dirs::data_dir() {
        parts.push(appdata.join("npm").display().to_string());
    }
    if cfg!(windows) {
        parts.push(r"C:\Program Files\LLVM\bin".into());
        parts.push(r"C:\Program Files\Go\bin".into());
        // Per-user installs that need no admin rights.
        if let Some(local) = dirs::data_local_dir() {
            parts.push(local.join("Programs").join("Go").join("bin").display().to_string());
            parts.push(local.join("Microsoft").join("dotnet").display().to_string());
            // Swift for Windows: per-user toolchain and runtime (swift.exe, sourcekit-lsp.exe and their DLLs).
            let swift = local.join("Programs").join("Swift");
            parts.extend(newest_subdir(&swift.join("Toolchains")).map(|d| d.join("usr").join("bin").display().to_string()));
            parts.extend(newest_subdir(&swift.join("Runtimes")).map(|d| d.join("usr").join("bin").display().to_string()));
            // R installed per user (no admin rights).
            parts.extend(newest_subdir(&local.join("Programs").join("R")).map(|d| d.join("bin").display().to_string()));
        }
        // The R installer doesn't put Rscript on PATH.
        parts.extend(newest_subdir(std::path::Path::new(r"C:\Program Files\R")).map(|d| d.join("bin").display().to_string()));
    }
    if let Some(home) = dirs::home_dir() {
        parts.push(home.join(".dotnet").display().to_string());
    }
    parts.push(tools_dir().join("shellcheck").display().to_string());
    parts.push(tools_dir().join("npm").join("node_modules").join(".bin").display().to_string());
    // Bundled build tools downloaded by the IDE (see buildtools.rs): tools/maven/bin, tools/gradle/bin
    parts.push(tools_dir().join("maven").join("bin").display().to_string());
    parts.push(tools_dir().join("gradle").join("bin").display().to_string());
    let existing = std::env::var("PATH").unwrap_or_default();
    let mut out = existing.clone();
    for p in parts {
        if !existing.to_lowercase().contains(&p.to_lowercase()) {
            out.push_str(sep);
            out.push_str(&p);
        }
    }
    out
}

/// The sub-folder with the highest version in its name (`R-4.10.1` beats `R-4.9.3`), if any.
fn newest_subdir(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    let version = |p: &std::path::PathBuf| -> Vec<u32> {
        p.file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .split(|c: char| !c.is_ascii_digit())
            .filter_map(|s| s.parse().ok())
            .collect()
    };
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_dir()).max_by_key(version)
}

/// `which` over the augmented PATH.
pub fn find_tool(program: &str) -> Option<std::path::PathBuf> {
    find_tool_in(program, &augmented_path())
}

/// Resolve a program name against an explicit PATH string (absolute paths pass through).
pub fn find_tool_in(program: &str, path: &str) -> Option<std::path::PathBuf> {
    let p = std::path::Path::new(program);
    if p.is_absolute() {
        return p.is_file().then(|| p.to_path_buf());
    }
    let exts: Vec<String> = if cfg!(windows) {
        vec![".exe".into(), ".cmd".into(), ".bat".into(), String::new()]
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(&std::ffi::OsString::from(path)) {
        for ext in &exts {
            let c = dir.join(format!("{program}{ext}"));
            if c.is_file() {
                return Some(c);
            }
        }
    }
    None
}
