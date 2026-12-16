use serde::Serialize;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone)]
pub struct Jdk {
    pub home: String,
    pub version: String,
    pub major: u32,
    pub vendor: String,
}

fn read_release(home: &Path) -> Option<(String, String)> {
    let text = std::fs::read_to_string(home.join("release")).ok()?;
    let mut version = None;
    let mut vendor = String::new();
    for line in text.lines() {
        if let Some(v) = line.strip_prefix("JAVA_VERSION=") {
            version = Some(v.trim_matches('"').to_string());
        }
        if let Some(v) = line.strip_prefix("IMPLEMENTOR=") {
            vendor = v.trim_matches('"').to_string();
        }
    }
    Some((version?, vendor))
}

fn major_of(version: &str) -> u32 {
    let mut parts = version.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty());
    let first: u32 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    if first == 1 {
        parts.next().and_then(|s| s.parse().ok()).unwrap_or(first)
    } else {
        first
    }
}

fn javac_name() -> &'static str {
    if cfg!(windows) { "javac.exe" } else { "javac" }
}

#[tauri::command]
pub fn detect_jdks() -> Vec<Jdk> {
    let mut homes: BTreeSet<PathBuf> = BTreeSet::new();
    if let Ok(h) = std::env::var("JAVA_HOME") {
        homes.insert(PathBuf::from(h));
    }
    if let Some(javac) = crate::util::which("javac") {
        if let Ok(real) = std::fs::canonicalize(&javac) {
            if let Some(home) = real.parent().and_then(|p| p.parent()) {
                homes.insert(home.to_path_buf());
            }
        }
    }
    let mut roots: Vec<PathBuf> = vec![];
    for pf in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Ok(p) = std::env::var(pf) {
            for vendor in [
                "Eclipse Adoptium", "Java", "Microsoft", "Zulu", "Amazon Corretto",
                "BellSoft", "OpenJDK", "Eclipse Foundation", "Semeru", "GraalVM",
            ] {
                roots.push(PathBuf::from(&p).join(vendor));
            }
        }
    }
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join(".jdks"));
        roots.push(home.join(".sdkman/candidates/java"));
    }
    if cfg!(target_os = "macos") {
        roots.push(PathBuf::from("/Library/Java/JavaVirtualMachines"));
    }
    if cfg!(target_os = "linux") {
        roots.push(PathBuf::from("/usr/lib/jvm"));
    }
    // The JDK Puirkle installed itself, and the JDKs bundled with IntelliJ IDEA / Android Studio.
    if let Some(h) = crate::runtimes::our_jdk_home() {
        homes.insert(h);
    }
    homes.extend(crate::runtimes::our_versioned_jdks());
    for pf in ["ProgramFiles", "ProgramW6432"] {
        if let Ok(p) = std::env::var(pf) {
            homes.insert(PathBuf::from(&p).join("Android").join("Android Studio").join("jbr"));
            if let Ok(rd) = std::fs::read_dir(PathBuf::from(&p).join("JetBrains")) {
                for e in rd.flatten() {
                    homes.insert(e.path().join("jbr"));
                }
            }
        }
    }
    if let Some(local) = dirs::data_local_dir() {
        if let Ok(rd) = std::fs::read_dir(local.join("Programs")) {
            for e in rd.flatten() {
                homes.insert(e.path().join("jbr")); // JetBrains Toolbox installs
            }
        }
    }
    for root in roots {
        if let Ok(rd) = std::fs::read_dir(&root) {
            for e in rd.flatten() {
                homes.insert(e.path());
            }
        }
    }
    let mut out: Vec<Jdk> = homes
        .into_iter()
        .filter(|h| h.join("bin").join(javac_name()).is_file())
        .filter_map(|h| {
            let h = std::fs::canonicalize(&h).unwrap_or(h);
            let (version, vendor) = read_release(&h).unwrap_or(("unknown".into(), String::new()));
            let s = h.to_string_lossy().trim_start_matches(r"\\?\").to_string();
            Some(Jdk { home: s, major: major_of(&version), version, vendor })
        })
        .collect();
    out.sort_by(|a, b| b.major.cmp(&a.major).then(a.home.cmp(&b.home)));
    out.dedup_by(|a, b| a.home.eq_ignore_ascii_case(&b.home));
    out
}
