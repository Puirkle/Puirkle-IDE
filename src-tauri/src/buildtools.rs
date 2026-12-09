//! Bundled build tools (Maven, Gradle) the IDE can download for you.
//! They live in `%LOCALAPPDATA%\PuirkleIDE\{maven,gradle}` so `bin` is already on `util::augmented_path()`.
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::Emitter;

use crate::util::{find_tool_in, hidden_command, tools_dir};

#[derive(Serialize, Clone)]
pub struct BuildTool {
    pub id: String,
    pub name: String,
    /// Executable that will be used (system install wins over bundled).
    pub path: Option<String>,
    /// True when `path` is the IDE's bundled copy.
    pub bundled: bool,
    /// System install found on PATH, if any.
    pub system: Option<String>,
    /// Bundled install, if downloaded.
    pub bundled_path: Option<String>,
    /// Version the bundle downloads.
    pub bundle_version: String,
}

struct Spec {
    id: &'static str,
    name: &'static str,
    program: &'static str,
    bin: &'static str,
    version: &'static str,
    url: &'static str,
}

const SPECS: &[Spec] = &[
    Spec {
        id: "maven",
        name: "Apache Maven",
        program: "mvn",
        bin: "mvn.cmd",
        version: "3.9.9",
        url: "https://archive.apache.org/dist/maven/maven-3/3.9.9/binaries/apache-maven-3.9.9-bin.zip",
    },
    Spec {
        id: "gradle",
        name: "Gradle",
        program: "gradle",
        bin: "gradle.bat",
        version: "8.14.3",
        url: "https://services.gradle.org/distributions/gradle-8.14.3-bin.zip",
    },
];

fn bundled_exe(spec: &Spec) -> PathBuf {
    tools_dir().join(spec.id).join("bin").join(spec.bin)
}

/// Look on the plain PATH (not the augmented one, which also contains our bundled copies).
fn system_exe(spec: &Spec) -> Option<PathBuf> {
    let path = std::env::var("PATH").unwrap_or_default();
    let found = find_tool_in(spec.program, &path)?;
    let ours = tools_dir().join(spec.id);
    if found.starts_with(&ours) {
        None
    } else {
        Some(found)
    }
}

fn status_of(spec: &Spec) -> BuildTool {
    let system = system_exe(spec);
    let b = bundled_exe(spec);
    let bundled_path = b.is_file().then(|| b.display().to_string());
    let path = system.as_ref().map(|p| p.display().to_string()).or_else(|| bundled_path.clone());
    BuildTool {
        id: spec.id.into(),
        name: spec.name.into(),
        bundled: system.is_none() && bundled_path.is_some(),
        path,
        system: system.map(|p| p.display().to_string()),
        bundled_path,
        bundle_version: spec.version.into(),
    }
}

#[tauri::command]
pub fn buildtool_status() -> Vec<BuildTool> {
    SPECS.iter().map(status_of).collect()
}

#[derive(Serialize, Clone)]
struct InstallEvent {
    id: String,
    line: String,
    done: bool,
    ok: bool,
}

fn emit(app: &tauri::AppHandle, id: &str, line: &str, done: bool, ok: bool) {
    let _ = app.emit("buildtool-install", InstallEvent { id: id.into(), line: line.into(), done, ok });
}

fn run(program: &str, args: &[&str]) -> Result<(), String> {
    let out = hidden_command(program)
        .args(args)
        .output()
        .map_err(|e| format!("{program}: {e}"))?;
    if out.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        Err(format!("{} failed: {}", Path::new(program).file_name().unwrap_or_default().to_string_lossy(), err.trim()))
    }
}

fn sys32(exe: &str) -> String {
    if !cfg!(windows) {
        return exe.trim_end_matches(".exe").into();
    }
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let p = Path::new(&root).join("System32").join(exe);
    if p.is_file() {
        p.display().to_string()
    } else {
        exe.into()
    }
}

fn install(app: &tauri::AppHandle, spec: &Spec) -> Result<String, String> {
    let base = tools_dir();
    let dl = base.join("downloads");
    std::fs::create_dir_all(&dl).map_err(|e| e.to_string())?;
    let zip = dl.join(format!("{}-{}.zip", spec.id, spec.version));
    emit(app, spec.id, &format!("Downloading {} {}…", spec.name, spec.version), false, false);
    let zip_s = zip.display().to_string();
    run(&sys32("curl.exe"), &["-L", "--fail", "-sS", "-o", &zip_s, spec.url])?;

    emit(app, spec.id, "Extracting…", false, false);
    let staging = base.join(format!("_extract_{}", spec.id));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let staging_s = staging.display().to_string();
    run(&sys32("tar.exe"), &["-xf", &zip_s, "-C", &staging_s])?;

    // The archive has one top folder (apache-maven-3.9.9 / gradle-8.14.3); flatten it to tools/<id>.
    let top = std::fs::read_dir(&staging)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .find(|p| p.is_dir())
        .ok_or("archive was empty")?;
    let target = base.join(spec.id);
    if target.exists() {
        std::fs::remove_dir_all(&target).map_err(|e| format!("could not replace {}: {e}", target.display()))?;
    }
    std::fs::rename(&top, &target).map_err(|e| e.to_string())?;
    let _ = std::fs::remove_dir_all(&staging);
    let _ = std::fs::remove_file(&zip);

    let exe = bundled_exe(spec);
    if !exe.is_file() {
        return Err(format!("{} not found after extracting", exe.display()));
    }
    Ok(exe.display().to_string())
}

#[tauri::command]
pub async fn buildtool_install(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let spec = SPECS.iter().find(|s| s.id == id).ok_or_else(|| format!("unknown build tool {id}"))?;
    let app2 = app.clone();
    let res = tauri::async_runtime::spawn_blocking(move || install(&app2, spec))
        .await
        .map_err(|e| e.to_string())?;
    match res {
        Ok(exe) => {
            emit(&app, &id, &format!("Installed {exe}"), true, true);
            Ok(())
        }
        Err(e) => {
            emit(&app, &id, &e, true, false);
            Err(e)
        }
    }
}
