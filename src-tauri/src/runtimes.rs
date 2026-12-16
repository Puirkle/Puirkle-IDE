//! Per-user language runtimes the IDE installs by itself when a program is missing: JDK, Node.js,
//! Python, Go, .NET, Rust, C/C++ (llvm-mingw), Kotlin, PHP, Ruby, Lua, SQLite, R, mongosh and
//! Git Bash. No admin rights and no winget: each comes from its official download, into
//! `<tools>/runtimes/<id>`, whose bin folders are on `util::augmented_path()`.
use crate::util::{find_tool, hidden_command, tools_dir};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Emitter;

pub struct Runtime {
    pub id: &'static str,
    pub name: &'static str,
    /// Programs this runtime provides (the first one is the one checked for "installed").
    pub programs: &'static [&'static str],
}

pub const RUNTIMES: &[Runtime] = &[
    Runtime { id: "jdk", name: "Java JDK 25", programs: &["javac", "java", "jar", "javap"] },
    Runtime { id: "node", name: "Node.js", programs: &["node", "npm", "npx"] },
    Runtime { id: "python", name: "Python 3", programs: &["python", "python3", "pip", "pip3"] },
    Runtime { id: "go", name: "Go", programs: &["go", "gofmt"] },
    Runtime { id: "dotnet", name: ".NET SDK", programs: &["dotnet"] },
    Runtime { id: "rust", name: "Rust", programs: &["cargo", "rustc", "rustup"] },
    Runtime { id: "cpp", name: "C/C++ compiler", programs: &["clang++", "clang", "g++", "gcc", "c++", "cc"] },
    Runtime { id: "kotlin", name: "Kotlin compiler", programs: &["kotlinc"] },
    Runtime { id: "php", name: "PHP", programs: &["php"] },
    Runtime { id: "ruby", name: "Ruby", programs: &["ruby", "gem", "bundle"] },
    Runtime { id: "lua", name: "Lua", programs: &["lua"] },
    Runtime { id: "sqlite", name: "SQLite", programs: &["sqlite3"] },
    Runtime { id: "r", name: "R", programs: &["Rscript", "R"] },
    Runtime { id: "mongosh", name: "MongoDB Shell", programs: &["mongosh"] },
    Runtime { id: "git", name: "Git and Bash", programs: &["git", "bash"] },
];

pub fn runtime_for(program: &str) -> Option<&'static Runtime> {
    let p = Path::new(program).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    RUNTIMES.iter().find(|r| r.programs.iter().any(|q| q.eq_ignore_ascii_case(&p)))
}

pub fn runtimes_dir() -> PathBuf {
    tools_dir().join("runtimes")
}

/// Folders inside our runtimes that hold executables, for PATH.
pub fn bin_dirs() -> Vec<PathBuf> {
    let r = runtimes_dir();
    let mut v = vec![];
    if cfg!(target_os = "macos") {
        v.push(r.join("jdk").join("Contents").join("Home").join("bin"));
    }
    v.push(r.join("jdk").join("bin"));
    v.push(r.join("node"));
    v.push(r.join("node").join("bin"));
    v.push(r.join("python"));
    v.push(r.join("python").join("Scripts"));
    v.push(r.join("python").join("bin"));
    v.push(r.join("go").join("bin"));
    v.push(r.join("dotnet"));
    v.push(r.join("cpp").join("bin"));
    v.push(r.join("kotlin").join("bin"));
    v.push(r.join("php"));
    v.push(r.join("ruby").join("bin"));
    v.push(r.join("lua"));
    v.push(r.join("sqlite"));
    v.push(r.join("r").join("bin"));
    v.push(r.join("mongosh").join("bin"));
    v.push(r.join("git").join("bin"));
    v.push(r.join("git").join("cmd"));
    v
}

/// The JDK home inside a folder we unpacked one into (macOS JDKs keep it in Contents/Home).
fn jdk_home_in(d: PathBuf) -> Option<PathBuf> {
    let home = if cfg!(target_os = "macos") { d.join("Contents").join("Home") } else { d };
    home.join("bin").join(if cfg!(windows) { "javac.exe" } else { "javac" }).is_file().then_some(home)
}

/// The JDK we installed, for the JDK list.
pub fn our_jdk_home() -> Option<PathBuf> {
    jdk_home_in(runtimes_dir().join("jdk"))
}

/// The other Java versions the user picked (`runtimes/jdk-17`, ...). Not on PATH: runs use them
/// through JAVA_HOME when one is chosen.
pub fn our_versioned_jdks() -> Vec<PathBuf> {
    std::fs::read_dir(runtimes_dir())
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("jdk-"))
        .filter_map(|e| jdk_home_in(e.path()))
        .collect()
}

#[derive(Serialize, Clone)]
struct InstallEvent {
    id: String,
    line: String,
    done: bool,
    ok: bool,
}

fn emit(app: &tauri::AppHandle, id: &str, line: &str, done: bool, ok: bool) {
    let _ = app.emit("runtime-install", InstallEvent { id: id.into(), line: line.into(), done, ok });
}

pub(crate) fn sys(exe: &str) -> String {
    if !cfg!(windows) {
        return exe.into();
    }
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let p = Path::new(&root).join("System32").join(format!("{exe}.exe"));
    if p.is_file() { p.display().to_string() } else { exe.into() }
}

pub(crate) fn run(program: &str, args: &[&str]) -> Result<String, String> {
    let out = hidden_command(program).args(args).output().map_err(|e| format!("{program}: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let name = Path::new(program).file_name().unwrap_or_default().to_string_lossy().to_string();
        let err = String::from_utf8_lossy(&out.stderr);
        let msg = if err.trim().is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { err.trim().to_string() };
        Err(format!("{name} failed: {}", msg.lines().last().unwrap_or("")))
    }
}

pub(crate) fn fetch_text(url: &str) -> Result<String, String> {
    run(&sys("curl"), &["-L", "--fail", "-sS", "-H", "Accept: application/vnd.github+json", url])
}

pub(crate) fn fetch_json(url: &str) -> Result<Value, String> {
    serde_json::from_str(&fetch_text(url)?).map_err(|e| format!("{url}: {e}"))
}

pub(crate) fn download(url: &str, dest: &Path) -> Result<(), String> {
    run(&sys("curl"), &["-L", "--fail", "-sS", "--retry", "3", "-o", &dest.display().to_string(), url]).map(|_| ())
}

/// The newest GitHub release asset whose name matches.
pub(crate) fn github_asset(repo: &str, pick: impl Fn(&str) -> bool) -> Result<String, String> {
    let rel = fetch_json(&format!("https://api.github.com/repos/{repo}/releases/latest"))?;
    rel["assets"]
        .as_array()
        .and_then(|a| a.iter().find(|x| x["name"].as_str().map(&pick).unwrap_or(false)))
        .and_then(|x| x["browser_download_url"].as_str())
        .map(String::from)
        .ok_or_else(|| format!("no matching download in the latest {repo} release"))
}

fn os() -> &'static str {
    if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "mac" } else { "linux" }
}
fn arm() -> bool {
    cfg!(target_arch = "aarch64")
}

enum Source {
    /// An archive (zip / tar.gz / nupkg) whose content goes to the runtime folder.
    Archive(String),
    /// An installer run with these arguments; `{dir}` is replaced by the runtime folder.
    Installer { url: String, args: Vec<String> },
    /// A script run by an interpreter with these arguments.
    Script { url: String, interpreter: Vec<String>, args: Vec<String> },
}

/// Eclipse Temurin (Adoptium) JDK download for this computer.
fn temurin_url(major: u32) -> String {
    let o = match os() { "windows" => "windows", "mac" => "mac", _ => "linux" };
    let a = if arm() { "aarch64" } else { "x64" };
    format!("https://api.adoptium.net/v3/binary/latest/{major}/ga/{o}/{a}/jdk/hotspot/normal/eclipse")
}

fn unsupported(name: &str, how: &str) -> String {
    format!("{name} can't be installed automatically on this system. {how}")
}

fn source(id: &str) -> Result<Source, String> {
    let win = cfg!(windows);
    Ok(match id {
        "jdk" => Source::Archive(temurin_url(25)),
        v if v.starts_with("jdk-") => Source::Archive(temurin_url(v[4..].parse().map_err(|_| format!("unknown Java version {v}"))?)),
        "node" => {
            let index = fetch_json("https://nodejs.org/dist/index.json")?;
            let v = index
                .as_array()
                .and_then(|a| a.iter().find(|x| !x["lts"].is_boolean()))
                .and_then(|x| x["version"].as_str())
                .ok_or("couldn't read the Node.js release list")?
                .to_string();
            let a = if arm() { "arm64" } else { "x64" };
            let file = match os() { "windows" => format!("node-{v}-win-{a}.zip"), "mac" => format!("node-{v}-darwin-{a}.tar.gz"), _ => format!("node-{v}-linux-{a}.tar.gz") };
            Source::Archive(format!("https://nodejs.org/dist/{v}/{file}"))
        }
        "python" => {
            let triple = match (os(), arm()) {
                ("windows", false) => "x86_64-pc-windows-msvc",
                ("windows", true) => "aarch64-pc-windows-msvc",
                ("mac", true) => "aarch64-apple-darwin",
                ("mac", false) => "x86_64-apple-darwin",
                (_, true) => "aarch64-unknown-linux-gnu",
                _ => "x86_64-unknown-linux-gnu",
            };
            let suffix = format!("-{triple}-install_only.tar.gz");
            Source::Archive(github_asset("astral-sh/python-build-standalone", |n| n.starts_with("cpython-3.13.") && n.ends_with(&suffix))?)
        }
        "go" => {
            let list = fetch_json("https://go.dev/dl/?mode=json")?;
            let (o, a) = (match os() { "windows" => "windows", "mac" => "darwin", _ => "linux" }, if arm() { "arm64" } else { "amd64" });
            let file = list[0]["files"]
                .as_array()
                .and_then(|f| f.iter().find(|x| x["os"] == o && x["arch"] == a && x["kind"] == "archive"))
                .and_then(|x| x["filename"].as_str())
                .ok_or("couldn't read the Go release list")?;
            Source::Archive(format!("https://go.dev/dl/{file}"))
        }
        "dotnet" => {
            if win {
                Source::Script {
                    url: "https://dot.net/v1/dotnet-install.ps1".into(),
                    interpreter: vec![sys("powershell"), "-NoProfile".into(), "-ExecutionPolicy".into(), "Bypass".into(), "-File".into()],
                    args: vec!["-Channel".into(), "LTS".into(), "-InstallDir".into(), "{dir}".into(), "-NoPath".into()],
                }
            } else {
                Source::Script {
                    url: "https://dot.net/v1/dotnet-install.sh".into(),
                    interpreter: vec!["bash".into()],
                    args: vec!["--channel".into(), "LTS".into(), "--install-dir".into(), "{dir}".into(), "--no-path".into()],
                }
            }
        }
        "rust" => {
            if win {
                // The GNU host links without the Visual Studio build tools.
                Source::Installer {
                    url: "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe".into(),
                    args: ["-y", "--no-modify-path", "--profile", "minimal", "--default-host", "x86_64-pc-windows-gnu"].map(String::from).to_vec(),
                }
            } else {
                Source::Script {
                    url: "https://sh.rustup.rs".into(),
                    interpreter: vec!["sh".into()],
                    args: ["-y", "--no-modify-path", "--profile", "minimal"].map(String::from).to_vec(),
                }
            }
        }
        "cpp" => {
            if !win {
                return Err(unsupported("A C/C++ compiler", if cfg!(target_os = "macos") { "Run: xcode-select --install" } else { "Install gcc with your package manager, e.g. sudo apt install build-essential" }));
            }
            let a = if arm() { "aarch64" } else { "x86_64" };
            Source::Archive(github_asset("mstorsjo/llvm-mingw", |n| n.ends_with(&format!("-ucrt-{a}.zip")))?)
        }
        "kotlin" => Source::Archive(github_asset("JetBrains/kotlin", |n| n.starts_with("kotlin-compiler-") && n.ends_with(".zip"))?),
        "php" => {
            if !win {
                return Err(unsupported("PHP", "Install it with your package manager, e.g. brew install php or sudo apt install php-cli"));
            }
            let rel = fetch_json("https://windows.php.net/downloads/releases/releases.json")?;
            let obj = rel.as_object().ok_or("couldn't read the PHP release list")?;
            let newest = obj.keys().max_by_key(|k| k.split('.').filter_map(|p| p.parse::<u32>().ok()).collect::<Vec<_>>()).ok_or("no PHP releases")?;
            let ver = &obj[newest];
            let zip = ver
                .as_object()
                .and_then(|o| o.iter().find(|(k, _)| k.starts_with("nts-") && k.ends_with("-x64")).map(|(_, v)| v))
                .and_then(|v| v["zip"]["path"].as_str())
                .ok_or("no 64-bit PHP download found")?;
            Source::Archive(format!("https://windows.php.net/downloads/releases/{zip}"))
        }
        "ruby" => {
            if !win {
                return Err(unsupported("Ruby", "Install it with your package manager, e.g. brew install ruby or sudo apt install ruby-full"));
            }
            Source::Installer {
                url: github_asset("oneclick/rubyinstaller2", |n| n.starts_with("rubyinstaller-") && n.ends_with("-x64.exe") && !n.contains("devkit"))?,
                args: ["/verysilent", "/currentuser", "/norestart", "/tasks=", "/dir={dir}"].map(String::from).to_vec(),
            }
        }
        "lua" => {
            if !win {
                return Err(unsupported("Lua", "Install it with your package manager, e.g. brew install lua or sudo apt install lua5.4"));
            }
            // Old versions get removed, so pick the newest 5.4.x the project lists.
            let page = fetch_text("https://sourceforge.net/projects/luabinaries/files/")?;
            let ver = page
                .split("/projects/luabinaries/files/")
                .skip(1)
                .filter_map(|s| s.split('/').next())
                .filter(|v| v.starts_with("5.4.") && v[4..].chars().all(|c| c.is_ascii_digit()))
                .max_by_key(|v| v[4..].parse::<u32>().unwrap_or(0))
                .unwrap_or("5.4.8")
                .to_string();
            Source::Archive(format!("https://sourceforge.net/projects/luabinaries/files/{ver}/Tools%20Executables/lua-{ver}_Win64_bin.zip/download"))
        }
        "sqlite" => {
            if !win {
                return Err(unsupported("SQLite", "Install it with your package manager, e.g. sudo apt install sqlite3"));
            }
            let page = fetch_text("https://www.sqlite.org/download.html")?;
            let rel = page
                .lines()
                .filter_map(|l| l.split(',').nth(2))
                .find(|p| p.contains("sqlite-tools-win-x64-") && p.ends_with(".zip"))
                .ok_or("couldn't find the SQLite tools download")?;
            Source::Archive(format!("https://www.sqlite.org/{rel}"))
        }
        "r" => {
            if !win {
                return Err(unsupported("R", "Install it from https://cloud.r-project.org or with your package manager"));
            }
            let page = fetch_text("https://cloud.r-project.org/bin/windows/base/release.html")?;
            let exe = page
                .split(|c| c == '"' || c == '=' || c == ' ' || c == '\'')
                .find(|s| s.starts_with("R-") && s.ends_with("-win.exe"))
                .ok_or("couldn't find the R download")?;
            Source::Installer {
                url: format!("https://cloud.r-project.org/bin/windows/base/{exe}"),
                args: ["/VERYSILENT", "/CURRENTUSER", "/NORESTART", "/SUPPRESSMSGBOXES", "/DIR={dir}"].map(String::from).to_vec(),
            }
        }
        "mongosh" => {
            let tag = match (os(), arm()) { ("windows", _) => "-win32-x64.zip", ("mac", true) => "-darwin-arm64.zip", ("mac", false) => "-darwin-x64.zip", (_, true) => "-linux-arm64.tgz", _ => "-linux-x64.tgz" };
            Source::Archive(github_asset("mongodb-js/mongosh", |n| n.starts_with("mongosh-") && n.ends_with(tag))?)
        }
        "git" => {
            if !win {
                return Err(unsupported("Git", "Install it with your package manager, e.g. sudo apt install git"));
            }
            // PortableGit is a self-extracting 7-Zip archive: `-y -o<dir>`.
            Source::Installer {
                url: github_asset("git-for-windows/git", |n| n.starts_with("PortableGit-") && n.ends_with("-64-bit.7z.exe"))?,
                args: ["-y", "-o{dir}"].map(String::from).to_vec(),
            }
        }
        other => return Err(format!("unknown runtime {other}")),
    })
}

/// Move the content of `staging` into `target`; an archive with one top folder is flattened.
pub(crate) fn place(staging: &Path, target: &Path) -> Result<(), String> {
    let entries: Vec<PathBuf> = std::fs::read_dir(staging).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).collect();
    let src = if entries.len() == 1 && entries[0].is_dir() { entries[0].clone() } else { staging.to_path_buf() };
    if target.exists() {
        std::fs::remove_dir_all(target).map_err(|e| format!("could not replace {}: {e}", target.display()))?;
    }
    if let Some(p) = target.parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    // A move only works on the same drive; across drives (C: downloads, D: projects) copy instead.
    if std::fs::rename(&src, target).is_ok() {
        return Ok(());
    }
    copy_dir(&src, target)?;
    let _ = std::fs::remove_dir_all(&src);
    Ok(())
}

fn copy_dir(src: &Path, dst: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dst).map_err(|e| format!("{}: {e}", dst.display()))?;
    for e in std::fs::read_dir(src).map_err(|e| e.to_string())?.flatten() {
        let (from, to) = (e.path(), dst.join(e.file_name()));
        if from.is_dir() {
            copy_dir(&from, &to)?;
        } else {
            std::fs::copy(&from, &to).map_err(|e| format!("{}: {e}", to.display()))?;
        }
    }
    Ok(())
}

fn install_blocking(app: &tauri::AppHandle, rt: &Runtime) -> Result<(), String> {
    let base = runtimes_dir();
    let dl = tools_dir().join("downloads");
    std::fs::create_dir_all(&dl).map_err(|e| e.to_string())?;
    let target = base.join(rt.id);
    emit(app, rt.id, &format!("Finding the latest {}…", rt.name), false, false);
    match source(rt.id)? {
        Source::Archive(url) => {
            let name = url.rsplit('/').next().unwrap_or("download");
            let tgz = url.ends_with(".tar.gz") || url.ends_with(".tgz") || (rt.id.starts_with("jdk") && !cfg!(windows));
            let file = dl.join(format!("{}{}", rt.id, if tgz { ".tar.gz" } else { ".zip" }));
            emit(app, rt.id, &format!("Downloading {}…", if name == "download" || name == "eclipse" { rt.name } else { name }), false, false);
            download(&url, &file)?;
            emit(app, rt.id, "Unpacking…", false, false);
            let staging = tools_dir().join(format!("_extract_{}", rt.id));
            let _ = std::fs::remove_dir_all(&staging);
            std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
            let (f, s) = (file.display().to_string(), staging.display().to_string());
            if !tgz && !cfg!(windows) {
                run("unzip", &["-oq", &f, "-d", &s])?;
            } else {
                run(&sys("tar"), &["-xf", &f, "-C", &s])?;
            }
            place(&staging, &target)?;
            let _ = std::fs::remove_dir_all(&staging);
            let _ = std::fs::remove_file(&file);
        }
        Source::Installer { url, args } => {
            let file = dl.join(format!("{}-setup.exe", rt.id));
            emit(app, rt.id, &format!("Downloading {}…", url.rsplit('/').next().unwrap_or(rt.name)), false, false);
            download(&url, &file)?;
            emit(app, rt.id, &format!("Installing {}…", rt.name), false, false);
            let dir = target.display().to_string();
            let args: Vec<String> = args.iter().map(|a| a.replace("{dir}", &dir)).collect();
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            run(&file.display().to_string(), &args)?;
            let _ = std::fs::remove_file(&file);
        }
        Source::Script { url, interpreter, args } => {
            let file = dl.join(format!("{}-install.{}", rt.id, if url.ends_with(".ps1") { "ps1" } else { "sh" }));
            emit(app, rt.id, &format!("Downloading the {} installer…", rt.name), false, false);
            download(&url, &file)?;
            emit(app, rt.id, &format!("Installing {}…", rt.name), false, false);
            let dir = target.display().to_string();
            let mut all: Vec<String> = interpreter[1..].to_vec();
            all.push(file.display().to_string());
            all.extend(args.iter().map(|a| a.replace("{dir}", &dir)));
            let all: Vec<&str> = all.iter().map(String::as_str).collect();
            run(&interpreter[0], &all)?;
            let _ = std::fs::remove_file(&file);
        }
    }
    // Lua for Windows ships lua54.exe; the runner and language server call it `lua`.
    if rt.id == "lua" {
        let exe = target.join("lua.exe");
        if !exe.is_file() {
            if let Some(src) = std::fs::read_dir(&target).ok().into_iter().flatten().flatten().map(|e| e.path()).find(|p| {
                let n = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                n.starts_with("lua") && n.ends_with(".exe") && !n.starts_with("luac") && !n.starts_with("wlua")
            }) {
                std::fs::copy(src, exe).map_err(|e| e.to_string())?;
            }
        }
    }
    // A chosen Java version isn't on PATH: check its own bin folder.
    if rt.id.starts_with("jdk-") {
        return jdk_home_in(target).map(|_| ()).ok_or_else(|| format!("{} was installed but javac wasn't found", rt.name));
    }
    // Check our own copy, not one found elsewhere on PATH.
    let ours = std::env::join_paths(bin_dirs().into_iter().filter(|d| d.starts_with(&target))).unwrap_or_default();
    if crate::util::find_tool_in(rt.programs[0], &ours.to_string_lossy()).is_none() {
        return Err(format!("{} was installed but {} wasn't found", rt.name, rt.programs[0]));
    }
    Ok(())
}

static INSTALL_LOCK: Mutex<()> = Mutex::new(());

/// Find `program`, installing its runtime first if it's missing. Returns the program's path.
pub fn ensure_blocking(app: &tauri::AppHandle, program: &str) -> Result<PathBuf, String> {
    if let Some(p) = find_tool(program) {
        return Ok(p);
    }
    let rt = runtime_for(program).ok_or_else(|| format!("{program} isn't installed, and Puirkle IDE doesn't know how to install it."))?;
    let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(p) = find_tool(program) {
        return Ok(p);
    }
    // Kotlin needs a JDK to run.
    if rt.id == "kotlin" && find_tool("java").is_none() {
        if let Some(jdk) = RUNTIMES.iter().find(|r| r.id == "jdk") {
            install_one(app, jdk)?;
        }
    }
    install_one(app, rt)?;
    find_tool(program).ok_or_else(|| format!("{} was installed but {program} wasn't found", rt.name))
}

fn install_one(app: &tauri::AppHandle, rt: &Runtime) -> Result<(), String> {
    match install_blocking(app, rt) {
        Ok(()) => {
            emit(app, rt.id, &format!("{} is ready", rt.name), true, true);
            Ok(())
        }
        Err(e) => {
            let _ = std::fs::remove_dir_all(tools_dir().join(format!("_extract_{}", rt.id)));
            emit(app, rt.id, &e, true, false);
            Err(e)
        }
    }
}

#[derive(Serialize)]
pub struct RuntimeStatus {
    id: String,
    name: String,
    path: Option<String>,
    /// Installed by the IDE (in its tools folder) rather than found on the system.
    ours: bool,
}

#[tauri::command]
pub fn runtime_status() -> Vec<RuntimeStatus> {
    let ours = runtimes_dir();
    RUNTIMES
        .iter()
        .map(|r| {
            let path = r.programs.iter().find_map(|p| find_tool(p));
            RuntimeStatus {
                id: r.id.into(),
                name: r.name.into(),
                ours: path.as_ref().map(|p| p.starts_with(&ours)).unwrap_or(false),
                path: path.map(|p| p.display().to_string()),
            }
        })
        .collect()
}

/// Make sure `program` can be started, installing its runtime if needed. Returns its path.
#[tauri::command]
pub async fn runtime_ensure(app: tauri::AppHandle, program: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || ensure_blocking(&app, &program).map(|p| p.display().to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Install a runtime by id (from the first-run picker or the Languages view).
#[tauri::command]
pub async fn runtime_install(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let rt = RUNTIMES.iter().find(|r| r.id == id).ok_or_else(|| format!("unknown runtime {id}"))?;
    // An explicit install puts the IDE's own copy in place, even if another one exists.
    tauri::async_runtime::spawn_blocking(move || {
        let ours = runtimes_dir().join(rt.id);
        let mut has_ours = crate::util::find_tool_in(
            rt.programs[0],
            &std::env::join_paths(bin_dirs().into_iter().filter(|d| d.starts_with(&ours))).unwrap_or_default().to_string_lossy(),
        )
        .is_some();
        // An older JDK of ours (21) is replaced: Minecraft 26 and newer need Java 25.
        if rt.id == "jdk" && has_ours {
            let release = std::fs::read_to_string(ours.join("release")).unwrap_or_default();
            let major = release
                .lines()
                .find_map(|l| l.strip_prefix("JAVA_VERSION="))
                .and_then(|v| v.trim_matches('"').split('.').next().and_then(|m| m.parse::<u32>().ok()))
                .unwrap_or(0);
            has_ours = major >= 25;
        }
        if has_ours {
            return Ok(());
        }
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        install_one(&app, rt)
    })
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Serialize)]
pub struct JavaVersions {
    /// Feature releases Adoptium has builds for, newest first.
    available: Vec<u32>,
    lts: Vec<u32>,
    newest_lts: u32,
}

/// Java versions that can be downloaded (Eclipse Temurin).
#[tauri::command]
pub async fn java_versions() -> Result<JavaVersions, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let v = fetch_json("https://api.adoptium.net/v3/info/available_releases")?;
        let nums = |k: &str| -> Vec<u32> {
            let mut out: Vec<u32> = v[k].as_array().map(|a| a.iter().filter_map(|x| x.as_u64().map(|n| n as u32)).collect()).unwrap_or_default();
            out.sort_unstable_by(|a, b| b.cmp(a));
            out
        };
        Ok(JavaVersions { available: nums("available_releases"), lts: nums("available_lts_releases"), newest_lts: v["most_recent_lts"].as_u64().unwrap_or(25) as u32 })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Download Java `major` (Eclipse Temurin) for this user. Returns its JDK home. Java 25 is the
/// default JDK (on PATH); other versions go next to it and are used through JAVA_HOME.
#[tauri::command]
pub async fn java_install(app: tauri::AppHandle, major: u32) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if major == 25 {
            if let Some(h) = our_jdk_home() {
                return Ok(h.display().to_string());
            }
        }
        let id: &'static str = if major == 25 { "jdk" } else { Box::leak(format!("jdk-{major}").into_boxed_str()) };
        if let Some(h) = jdk_home_in(runtimes_dir().join(id)) {
            return Ok(h.display().to_string());
        }
        let name: &'static str = Box::leak(format!("Java {major}").into_boxed_str());
        let rt: &'static Runtime = Box::leak(Box::new(Runtime { id, name, programs: &["javac", "java"] }));
        let _guard = INSTALL_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        install_one(&app, rt)?;
        jdk_home_in(runtimes_dir().join(id)).map(|h| h.display().to_string()).ok_or_else(|| format!("Java {major} was installed but javac wasn't found"))
    })
    .await
    .map_err(|e| e.to_string())?
}
