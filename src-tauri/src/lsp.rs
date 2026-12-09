//! Language-server manager: a registry of servers for many languages, detection,
//! one-click auto-install, and a JSON-RPC (LSP) stdio bridge to the frontend.
use crate::util::{augmented_path, find_tool, hidden_command, kill_tree, tools_dir};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{ChildStdin, Stdio};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Clone)]
enum Install {
    /// npm packages installed into the IDE's private tools folder.
    Npm(&'static [&'static str]),
    /// A command the IDE runs for you (e.g. rustup / go install / dotnet tool).
    Cmd { program: &'static str, args: &'static [&'static str] },
    /// Eclipse JDT Language Server tarball.
    Jdtls,
    /// A release zip unpacked into the IDE's tools folder (per-user, no admin rights needed).
    /// `url` picks the right archive for this OS; the server binary is found under `<dir>/[*/]bin/`.
    Zip { dir: &'static str, url: fn() -> String, size: &'static str, from: &'static str },
    /// Needs a manual installer; `hint` is shown to the user.
    #[allow(dead_code)]
    Manual(&'static str),
}

#[derive(Clone)]
struct Def {
    id: &'static str,
    name: &'static str,
    languages: &'static [&'static str],
    bin: &'static str,
    args: &'static [&'static str],
    install: Install,
    needs: Option<&'static str>,
}

fn registry() -> Vec<Def> {
    use Install::*;
    vec![
        Def { id: "jdtls", name: "Eclipse JDT (Java)", languages: &["java"], bin: "", args: &[], install: Jdtls, needs: Some("JDK 21+") },
        Def { id: "rust-analyzer", name: "rust-analyzer (Rust)", languages: &["rust"], bin: "rust-analyzer", args: &[],
              install: Cmd { program: "rustup", args: &["component", "add", "rust-analyzer"] }, needs: Some("rustup") },
        Def { id: "pyright", name: "Pyright (Python)", languages: &["python"], bin: "pyright-langserver", args: &["--stdio"],
              install: Npm(&["pyright"]), needs: Some("Node.js") },
        Def { id: "typescript", name: "TypeScript / JavaScript", languages: &["typescript", "javascript"], bin: "typescript-language-server",
              args: &["--stdio"], install: Npm(&["typescript-language-server", "typescript"]), needs: Some("Node.js") },
        Def { id: "html", name: "HTML", languages: &["html"], bin: "vscode-html-language-server", args: &["--stdio"],
              install: Npm(&["vscode-langservers-extracted"]), needs: Some("Node.js") },
        Def { id: "css", name: "CSS / SCSS / Less", languages: &["css", "scss", "less"], bin: "vscode-css-language-server", args: &["--stdio"],
              install: Npm(&["vscode-langservers-extracted"]), needs: Some("Node.js") },
        Def { id: "json", name: "JSON", languages: &["json"], bin: "vscode-json-language-server", args: &["--stdio"],
              install: Npm(&["vscode-langservers-extracted"]), needs: Some("Node.js") },
        Def { id: "clangd", name: "clangd (C / C++)", languages: &["c", "cpp"], bin: "clangd", args: &[],
              install: Zip { dir: "clangd", url: clangd_url, size: "30 MB", from: "github.com/clangd/clangd" }, needs: None },
        Def { id: "gopls", name: "gopls (Go)", languages: &["go"], bin: "gopls", args: &[],
              install: Cmd { program: "go", args: &["install", "golang.org/x/tools/gopls@latest"] }, needs: Some("Go") },
        Def { id: "bash", name: "Bash", languages: &["shell"], bin: "bash-language-server", args: &["start"],
              install: Npm(&["bash-language-server"]), needs: Some("Node.js") },
        Def { id: "yaml", name: "YAML", languages: &["yaml"], bin: "yaml-language-server", args: &["--stdio"],
              install: Npm(&["yaml-language-server"]), needs: Some("Node.js") },
        Def { id: "docker", name: "Dockerfile", languages: &["dockerfile"], bin: "docker-langserver", args: &["--stdio"],
              install: Npm(&["dockerfile-language-server-nodejs"]), needs: Some("Node.js") },
        Def { id: "php", name: "Intelephense (PHP)", languages: &["php"], bin: "intelephense", args: &["--stdio"],
              install: Npm(&["intelephense"]), needs: Some("Node.js") },
        Def { id: "csharp", name: "csharp-ls (C#)", languages: &["csharp"], bin: "csharp-ls", args: &[],
              install: Cmd { program: "dotnet", args: &["tool", "install", "--global", "csharp-ls"] }, needs: Some(".NET SDK") },
        Def { id: "lua", name: "Lua", languages: &["lua"], bin: "lua-language-server", args: &[],
              install: Zip { dir: "lua-language-server", url: lua_url, size: "15 MB", from: "github.com/LuaLS/lua-language-server" }, needs: None },
        Def { id: "kotlin", name: "Kotlin", languages: &["kotlin"], bin: "kotlin-language-server", args: &[],
              install: Zip { dir: "kotlin-language-server", url: kotlin_url, size: "90 MB", from: "github.com/fwcd/kotlin-language-server" }, needs: Some("JDK 11–21") },
        Def { id: "sql", name: "SQL", languages: &["sql", "mysql", "pgsql"], bin: "sql-language-server", args: &["up", "--method", "stdio"],
              install: Npm(&["sql-language-server"]), needs: Some("Node.js") },
        // The R package `languageserver`, started by R itself; resolve_bin also checks that the package is installed.
        Def { id: "r", name: "R languageserver", languages: &["r"], bin: "R", args: &["--slave", "-e", "languageserver::run()"],
              install: Cmd { program: "Rscript", args: &["-e", R_INSTALL] }, needs: Some("R") },
        Def { id: "sourcekit-lsp", name: "SourceKit-LSP (Swift)", languages: &["swift"], bin: "sourcekit-lsp", args: &[],
              install: Manual("SourceKit-LSP comes with Swift: install the Swift toolchain from swift.org (winget install Swift.Toolchain)."),
              needs: Some("Swift") },
        Def { id: "lemminx", name: "LemMinX (XML)", languages: &["xml"], bin: "lemminx", args: &[],
              install: Zip { dir: "lemminx", url: lemminx_url, size: "20 MB", from: "github.com/redhat-developer/vscode-xml" }, needs: None },
        Def { id: "ruby-lsp", name: "Ruby LSP", languages: &["ruby"], bin: "ruby-lsp", args: &[],
              install: Cmd { program: "gem", args: &["install", "ruby-lsp"] }, needs: Some("Ruby") },
        // 2.x still runs on its own (hybridMode off); 3.x needs a TypeScript server plugin next to it.
        Def { id: "vue", name: "Vue", languages: &["vue"], bin: "vue-language-server", args: &["--stdio"],
              install: Npm(&["@vue/language-server@2", "typescript"]), needs: Some("Node.js") },
    ]
}

fn jdtls_dir() -> PathBuf {
    tools_dir().join("jdtls")
}

fn jdtls_launcher() -> Option<PathBuf> {
    let plugins = jdtls_dir().join("plugins");
    std::fs::read_dir(plugins).ok()?.flatten().map(|e| e.path()).find(|p| {
        let n = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        n.starts_with("org.eclipse.equinox.launcher_") && n.ends_with(".jar")
    })
}

fn os_tag(windows: &'static str, mac: &'static str, linux: &'static str) -> &'static str {
    if cfg!(windows) { windows } else if cfg!(target_os = "macos") { mac } else { linux }
}

fn clangd_url() -> String {
    const V: &str = "23.1.0";
    format!("https://github.com/clangd/clangd/releases/download/{V}/clangd-{}-{V}.zip", os_tag("windows", "mac", "linux"))
}

fn lua_url() -> String {
    const V: &str = "3.19.2";
    let arch = if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" };
    let ext = if cfg!(windows) { "zip" } else { "tar.gz" };
    format!("https://github.com/LuaLS/lua-language-server/releases/download/{V}/lua-language-server-{V}-{}-{arch}.{ext}", os_tag("win32", "darwin", "linux"))
}

/// Installs `languageserver` into the per-user R library, creating it first: a non-interactive
/// install.packages() stops instead of asking to make one when R's own library isn't writable.
const R_INSTALL: &str = "lib <- Sys.getenv('R_LIBS_USER'); dir.create(lib, recursive = TRUE, showWarnings = FALSE); \
    .libPaths(c(lib, .libPaths())); install.packages('languageserver', repos = 'https://cloud.r-project.org')";

/// LemMinX's Java-free native build: one executable at the top of the zip.
fn lemminx_url() -> String {
    const V: &str = "0.30.0";
    let arch = if cfg!(target_arch = "aarch64") { "aarch_64" } else { "x86_64" };
    let name = if cfg!(windows) {
        "win32".to_string()
    } else if cfg!(target_os = "macos") {
        format!("osx-{arch}")
    } else {
        format!("linux-{arch}")
    };
    format!("https://github.com/redhat-developer/vscode-xml/releases/download/{V}/lemminx-{name}.zip")
}

/// Is the R package `languageserver` installed? Looks in R's own library and the usual per-user libraries.
fn r_languageserver_installed(r_bin: &Path) -> bool {
    let mut libs: Vec<PathBuf> = vec![];
    // <R_HOME>/bin/R(.exe) or <R_HOME>/bin/x64/R.exe -> <R_HOME>/library
    for up in r_bin.ancestors().skip(2).take(2) {
        libs.push(up.join("library"));
    }
    for var in ["R_LIBS_USER", "R_LIBS", "R_LIBS_SITE"] {
        if let Ok(v) = std::env::var(var) {
            libs.extend(std::env::split_paths(&v));
        }
    }
    // Default user libraries hold one folder per R version (win-library/4.4, R/x86_64-pc-linux-gnu-library/4.4, …).
    let mut versioned: Vec<PathBuf> = vec![];
    if let Some(local) = dirs::data_local_dir() {
        versioned.push(local.join("R").join("win-library"));
    }
    if let Some(home) = dirs::home_dir() {
        versioned.push(home.join("Documents").join("R").join("win-library"));
        versioned.push(home.join("Library").join("R"));
        versioned.push(home.join("R"));
    }
    for root in versioned {
        let Ok(rd) = std::fs::read_dir(&root) else { continue };
        for p in rd.flatten().map(|e| e.path()) {
            libs.push(p.join("library"));
            if let Ok(rd2) = std::fs::read_dir(&p) {
                libs.extend(rd2.flatten().map(|e| e.path()).flat_map(|q| [q.join("library"), q]));
            }
            libs.push(p);
        }
    }
    libs.extend(["/usr/lib/R/site-library", "/usr/local/lib/R/site-library", "/usr/lib/R/library"].map(PathBuf::from));
    libs.iter().any(|l| l.join("languageserver").join("DESCRIPTION").is_file())
}

fn kotlin_url() -> String {
    "https://github.com/fwcd/kotlin-language-server/releases/download/1.3.13/server.zip".into()
}

/// A server the IDE unpacked into `tools/<dir>`: `<dir>/bin/<bin>` or `<dir>/<one level>/bin/<bin>`.
fn zip_bin(dir: &str, bin: &str) -> Option<PathBuf> {
    let root = tools_dir().join(dir);
    let names: Vec<String> = if cfg!(windows) {
        ["exe", "bat", "cmd"].iter().map(|e| format!("{bin}.{e}")).collect()
    } else {
        vec![bin.to_string()]
    };
    let mut bins = vec![root.join("bin")];
    if let Ok(rd) = std::fs::read_dir(&root) {
        bins.extend(rd.flatten().map(|e| e.path().join("bin")));
    }
    bins.iter().flat_map(|b| names.iter().map(move |n| b.join(n))).find(|p| p.is_file()).or_else(|| top_level_bin(&root, bin))
}

/// A single executable at the top of the unpacked folder, named after the server and its platform
/// (LemMinX: `lemminx-win32.exe`, `lemminx-linux-x86_64`, …).
fn top_level_bin(root: &Path, bin: &str) -> Option<PathBuf> {
    std::fs::read_dir(root).ok()?.flatten().map(|e| e.path()).find(|p| {
        let n = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
        let base = n.strip_suffix(".exe").unwrap_or(&n);
        let named = base == bin || base.starts_with(&format!("{bin}-"));
        let runnable = if cfg!(windows) { n.ends_with(".exe") } else { !n.contains('.') };
        p.is_file() && named && runnable
    })
}

fn resolve_bin(def: &Def) -> Option<PathBuf> {
    match def.install {
        Install::Jdtls => jdtls_launcher(),
        Install::Zip { dir, .. } => zip_bin(dir, def.bin).or_else(|| find_tool(def.bin)),
        _ if def.id == "r" => find_tool(def.bin).filter(|r| r_languageserver_installed(r)),
        _ => find_tool(def.bin),
    }
}

#[derive(Serialize)]
pub struct ServerInfo {
    id: String,
    name: String,
    languages: Vec<String>,
    installed: bool,
    path: Option<String>,
    auto_install: bool,
    install_hint: String,
    needs: Option<String>,
}

#[tauri::command]
pub fn lsp_servers() -> Vec<ServerInfo> {
    registry()
        .into_iter()
        .map(|d| {
            let path = resolve_bin(&d);
            let (auto, hint) = match &d.install {
                Install::Npm(p) => (true, format!("npm install {}", p.join(" "))),
                Install::Cmd { program, args } => (find_tool(program).is_some() || crate::runtimes::runtime_for(program).is_some(), format!("{program} {}", args.join(" "))),
                Install::Jdtls => (true, "Download Eclipse JDT Language Server (~60 MB) from download.eclipse.org".into()),
                Install::Zip { size, from, .. } => (true, format!("Download {} (~{size}) from {from}", d.name)),
                Install::Manual(h) => (false, h.to_string()),
            };
            ServerInfo {
                id: d.id.into(),
                name: d.name.into(),
                languages: d.languages.iter().map(|s| s.to_string()).collect(),
                installed: path.is_some(),
                path: path.map(|p| p.display().to_string()),
                auto_install: auto,
                install_hint: hint,
                needs: d.needs.map(|s| s.to_string()),
            }
        })
        .collect()
}

#[derive(Serialize, Clone)]
struct InstallEvent {
    id: String,
    line: String,
    done: bool,
    ok: bool,
}

fn run_streaming(app: &AppHandle, id: &str, program: &Path, args: &[String], cwd: &Path) -> bool {
    let emit = |line: String| {
        let _ = app.emit("lsp-install", InstallEvent { id: id.into(), line, done: false, ok: false });
    };
    emit(format!("> {} {}", program.display(), args.join(" ")));
    let child = hidden_command(&program.to_string_lossy())
        .args(args)
        .current_dir(cwd)
        .env("PATH", augmented_path())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => {
            emit(format!("Failed to start: {e}"));
            return false;
        }
    };
    let out = child.stdout.take().unwrap();
    let err = child.stderr.take().unwrap();
    let (a1, i1) = (app.clone(), id.to_string());
    let t = std::thread::spawn(move || {
        for l in BufReader::new(err).lines().map_while(Result::ok) {
            let _ = a1.emit("lsp-install", InstallEvent { id: i1.clone(), line: l, done: false, ok: false });
        }
    });
    for l in BufReader::new(out).lines().map_while(Result::ok) {
        emit(l);
    }
    let _ = t.join();
    child.wait().map(|s| s.success()).unwrap_or(false)
}

#[tauri::command]
pub fn lsp_install(app: AppHandle, id: String) -> Result<(), String> {
    let def = registry().into_iter().find(|d| d.id == id).ok_or("unknown server")?;
    std::thread::spawn(move || {
        let ok = match &def.install {
            Install::Npm(pkgs) => {
                let dir = tools_dir().join("npm");
                let _ = std::fs::create_dir_all(&dir);
                match crate::runtimes::ensure_blocking(&app, "npm").ok() {
                    Some(npm) => {
                        let mut args: Vec<String> = vec!["install".into(), "--no-audit".into(), "--no-fund".into(), "--prefix".into(), dir.display().to_string()];
                        args.extend(pkgs.iter().map(|s| s.to_string()));
                        run_streaming(&app, &id, &npm, &args, &dir)
                    }
                    None => false,
                }
            }
            Install::Cmd { program, args } => match crate::runtimes::ensure_blocking(&app, program).ok() {
                Some(p) => {
                    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
                    run_streaming(&app, &id, &p, &args, &tools_dir())
                        // csharp-ls 0.29+ needs the .NET 11 SDK; 0.28 runs on the .NET 10 LTS.
                        || (id == "csharp" && {
                            let mut older = args.clone();
                            older.extend(["--version".into(), "0.28.0".into()]);
                            run_streaming(&app, &id, &p, &older, &tools_dir())
                        })
                }
                None => false,
            },
            Install::Jdtls => {
                let dir = jdtls_dir();
                let _ = std::fs::create_dir_all(&dir);
                let archive = tools_dir().join("jdtls.tar.gz");
                let url = "https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz";
                let (curl, tar) = if cfg!(windows) {
                    (PathBuf::from(r"C:\Windows\System32\curl.exe"), PathBuf::from(r"C:\Windows\System32\tar.exe"))
                } else {
                    (PathBuf::from("curl"), PathBuf::from("tar"))
                };
                run_streaming(&app, &id, &curl, &["-L".into(), "--fail".into(), "-sS".into(), "-o".into(), archive.display().to_string(), url.into()], &tools_dir())
                    && run_streaming(&app, &id, &tar, &["-xzf".into(), archive.display().to_string(), "-C".into(), dir.display().to_string()], &tools_dir())
                    && {
                        let _ = std::fs::remove_file(&archive);
                        jdtls_launcher().is_some()
                    }
            }
            Install::Zip { dir, url, .. } => {
                let dest = tools_dir().join(dir);
                let _ = std::fs::create_dir_all(&dest);
                let url = url();
                let archive = tools_dir().join(format!("{dir}.{}", if url.ends_with(".tar.gz") { "tar.gz" } else { "zip" }));
                let (curl, tar) = if cfg!(windows) {
                    (PathBuf::from(r"C:\Windows\System32\curl.exe"), PathBuf::from(r"C:\Windows\System32\tar.exe"))
                } else {
                    (PathBuf::from("curl"), PathBuf::from(if url.ends_with(".zip") { "unzip" } else { "tar" }))
                };
                let unpack: Vec<String> = if cfg!(windows) || url.ends_with(".tar.gz") {
                    vec!["-xf".into(), archive.display().to_string(), "-C".into(), dest.display().to_string()]
                } else {
                    vec!["-oq".into(), archive.display().to_string(), "-d".into(), dest.display().to_string()]
                };
                let ok = run_streaming(&app, &id, &curl, &["-L".into(), "--fail".into(), "-sS".into(), "-o".into(), archive.display().to_string(), url], &tools_dir())
                    && run_streaming(&app, &id, &tar, &unpack, &tools_dir());
                let _ = std::fs::remove_file(&archive);
                ok
            }
            Install::Manual(_) => false,
        };
        let ok = ok && resolve_bin(&def).is_some();
        let line = if ok { "Installed.".to_string() } else { "Install failed.".to_string() };
        let _ = app.emit("lsp-install", InstallEvent { id: id.clone(), line, done: true, ok });
    });
    Ok(())
}

struct Server {
    pid: u32,
    stdin: ChildStdin,
}

#[derive(Default)]
pub struct Servers(Mutex<HashMap<String, Arc<Mutex<Server>>>>);

#[derive(Serialize, Clone)]
struct LspMsg {
    key: String,
    msg: String,
}

fn workspace_data_dir(root: &str) -> PathBuf {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    root.to_lowercase().hash(&mut h);
    let name = Path::new(root).file_name().unwrap_or_default().to_string_lossy().to_string();
    tools_dir().join("workspaces").join(format!("{name}-{:x}", h.finish()))
}

/// Start (or reuse) a server for `root`. Returns the connection key.
/// The Kotlin server's bundled compiler can't parse newer Java versions
/// (it crashes on JDK 25), so run it on JDK 11–21 when one is installed.
fn kotlin_java_home(chosen: Option<String>) -> Option<String> {
    let jdks = crate::jdk::detect_jdks();
    let ok = |major: u32| (11..=21).contains(&major);
    if let Some(c) = chosen.as_ref().filter(|c| !c.is_empty()) {
        if jdks.iter().any(|j| j.home.eq_ignore_ascii_case(c) && ok(j.major)) {
            return chosen;
        }
    }
    jdks.into_iter().find(|j| ok(j.major)).map(|j| j.home).or(chosen)
}

#[tauri::command]
pub fn lsp_start(app: AppHandle, servers: State<Servers>, id: String, root: String, java_home: Option<String>) -> Result<String, String> {
    let key = format!("{id}|{root}");
    if servers.0.lock().contains_key(&key) {
        return Ok(key);
    }
    let def = registry().into_iter().find(|d| d.id == id).ok_or("unknown server")?;
    let bin = resolve_bin(&def).ok_or_else(|| format!("{} is not installed", def.name))?;
    let mut cmd = match def.install {
        Install::Jdtls => {
            let java = java_home
                .as_ref()
                .filter(|h| !h.is_empty())
                .map(|h| Path::new(h).join("bin").join(if cfg!(windows) { "java.exe" } else { "java" }))
                .or_else(|| find_tool("java"))
                .ok_or("No Java runtime found for jdtls (needs JDK 21+)")?;
            let config = if cfg!(windows) { "config_win" } else if cfg!(target_os = "macos") { "config_mac" } else { "config_linux" };
            let mut c = hidden_command(&java.to_string_lossy());
            c.args([
                "-Declipse.application=org.eclipse.jdt.ls.core.id1",
                "-Dosgi.bundles.defaultStartLevel=4",
                "-Declipse.product=org.eclipse.jdt.ls.core.product",
                "-Dlog.level=WARNING",
                "-Xmx2G",
                "-XX:+UseParallelGC",
                "--add-modules=ALL-SYSTEM",
                "--add-opens", "java.base/java.util=ALL-UNNAMED",
                "--add-opens", "java.base/java.lang=ALL-UNNAMED",
                "-jar",
            ]);
            c.arg(&bin);
            c.arg("-configuration").arg(jdtls_dir().join(config));
            c.arg("-data").arg(workspace_data_dir(&root));
            c
        }
        _ => {
            let mut c = hidden_command(&bin.to_string_lossy());
            c.args(def.args);
            c
        }
    };
    let java_home = if def.id == "kotlin" { kotlin_java_home(java_home) } else { java_home };
    if let Some(h) = java_home.filter(|h| !h.is_empty()) {
        cmd.env("JAVA_HOME", h);
    }
    let mut child = cmd
        .current_dir(&root)
        .env("PATH", augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start {}: {e}", def.name))?;
    let stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    servers.0.lock().insert(key.clone(), Arc::new(Mutex::new(Server { pid: child.id(), stdin })));

    // stderr -> log
    {
        let (app, key) = (app.clone(), key.clone());
        std::thread::spawn(move || {
            for l in BufReader::new(stderr).lines().map_while(Result::ok) {
                let _ = app.emit("lsp-log", LspMsg { key: key.clone(), msg: l });
            }
        });
    }
    // stdout -> framed JSON-RPC messages
    let result_key = key.clone();
    std::thread::spawn(move || {
        let mut r = BufReader::new(stdout);
        loop {
            let mut len: Option<usize> = None;
            loop {
                let mut line = String::new();
                match r.read_line(&mut line) {
                    Ok(0) | Err(_) => {
                        let _ = app.emit("lsp-exit", LspMsg { key: key.clone(), msg: String::new() });
                        app.state::<Servers>().0.lock().remove(&key);
                        let _ = child.wait();
                        return;
                    }
                    Ok(_) => {}
                }
                let line = line.trim_end();
                if line.is_empty() {
                    if len.is_some() {
                        break;
                    }
                    continue;
                }
                if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                    len = v.trim().parse().ok();
                }
            }
            let mut body = vec![0u8; len.unwrap()];
            if r.read_exact(&mut body).is_err() {
                continue;
            }
            let msg = String::from_utf8_lossy(&body).into_owned();
            let _ = app.emit("lsp-msg", LspMsg { key: key.clone(), msg });
        }
    });
    Ok(result_key)
}

#[tauri::command]
pub fn lsp_send(servers: State<Servers>, key: String, msg: String) -> Result<(), String> {
    let s = servers.0.lock().get(&key).cloned().ok_or("server not running")?;
    let mut s = s.lock();
    let frame = format!("Content-Length: {}\r\n\r\n{}", msg.len(), msg);
    s.stdin.write_all(frame.as_bytes()).map_err(|e| e.to_string())?;
    s.stdin.flush().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn lsp_stop(servers: State<Servers>, key: String) -> Result<(), String> {
    if let Some(s) = servers.0.lock().remove(&key) {
        kill_tree(s.lock().pid);
    }
    Ok(())
}

pub fn stop_all(app: &AppHandle) {
    let all: Vec<_> = app.state::<Servers>().0.lock().drain().map(|(_, v)| v).collect();
    for s in all {
        kill_tree(s.lock().pid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_ids_are_unique_and_new_servers_present() {
        let reg = registry();
        let mut ids: Vec<&str> = reg.iter().map(|d| d.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), reg.len());
        for id in ["sql", "r", "sourcekit-lsp", "lemminx", "ruby-lsp", "vue"] {
            assert!(reg.iter().any(|d| d.id == id), "{id} missing");
        }
    }

    #[test]
    fn lemminx_url_names_a_release_asset() {
        let u = lemminx_url();
        assert!(u.starts_with("https://github.com/redhat-developer/vscode-xml/releases/download/0.30.0/lemminx-"));
        assert!(u.ends_with(".zip"));
        if cfg!(windows) {
            assert!(u.ends_with("/lemminx-win32.zip"));
        }
    }

    #[test]
    fn finds_top_level_platform_binary() {
        let dir = std::env::temp_dir().join(format!("puirkle-lemminx-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let name = if cfg!(windows) { "lemminx-win32.exe" } else { "lemminx-linux-x86_64" };
        std::fs::write(dir.join(name), b"").unwrap();
        std::fs::write(dir.join("lemminx-win32.sha256"), b"").unwrap();
        let found = top_level_bin(&dir, "lemminx").expect("binary found");
        assert_eq!(found.file_name().unwrap().to_string_lossy(), name);
        assert!(top_level_bin(&dir, "other").is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn finds_languageserver_in_r_home_library() {
        let home = std::env::temp_dir().join(format!("puirkle-r-test-{}", std::process::id()));
        let pkg = home.join("library").join("languageserver");
        std::fs::create_dir_all(&pkg).unwrap();
        std::fs::write(pkg.join("DESCRIPTION"), b"Package: languageserver\n").unwrap();
        assert!(r_languageserver_installed(&home.join("bin").join("R.exe")));
        let _ = std::fs::remove_dir_all(&home);
    }
}
