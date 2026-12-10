//! Update check against GitHub releases: no update server and no signing keys. The app asks
//! GitHub for the newest release of Puirkle/Puirkle-IDE, compares its tag with its own version,
//! and on Windows downloads that release's installer and starts it. Elsewhere it opens the
//! release page.

use serde::Serialize;
use tauri::AppHandle;

use crate::runtimes::{download, fetch_json};

const REPO: &str = "Puirkle/Puirkle-IDE";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub newer: bool,
    pub page: String,
    /// The Windows installer of the latest release, when there is one.
    pub installer: Option<String>,
}

fn parse(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches(['v', 'V']).split(['.', '-', '+']).take(3).map(|p| p.parse().unwrap_or(0)).collect()
}

/// True when `latest` is a higher version than `current` (major.minor.patch).
fn is_newer(latest: &str, current: &str) -> bool {
    parse(latest) > parse(current)
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<UpdateInfo, String> {
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let rel = fetch_json(&format!("https://api.github.com/repos/{REPO}/releases/latest"))?;
        let latest = rel["tag_name"].as_str().ok_or("GitHub sent no release tag")?.trim_start_matches('v').to_string();
        let page = rel["html_url"].as_str().unwrap_or("https://github.com/Puirkle/Puirkle-IDE/releases/latest").to_string();
        let installer = rel["assets"].as_array().and_then(|a| {
            a.iter()
                .filter_map(|x| Some((x["name"].as_str()?, x["browser_download_url"].as_str()?)))
                .find(|(n, _)| n.ends_with("x64-setup.exe"))
                .map(|(_, u)| u.to_string())
        });
        Ok(UpdateInfo { newer: is_newer(&latest, &current), current, latest, page, installer })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Windows: download the installer to the temp folder, start it, and close the IDE so the
/// installer can replace it. Other systems (or no installer): open the release page.
#[tauri::command]
pub async fn update_install(app: AppHandle, installer: Option<String>, page: String) -> Result<(), String> {
    #[cfg(windows)]
    if let Some(url) = installer {
        let dest = std::env::temp_dir().join(url.rsplit('/').next().unwrap_or("Puirkle-IDE-setup.exe").replace("%20", " "));
        let d = dest.clone();
        tauri::async_runtime::spawn_blocking(move || download(&url, &d)).await.map_err(|e| e.to_string())??;
        // ShellExecute (not CreateProcess) so Windows can show the admin (UAC) prompt the installer needs.
        tauri::async_runtime::spawn_blocking(move || shell_open(&dest)).await.map_err(|e| e.to_string())??;
        app.exit(0);
        return Ok(());
    }
    let _ = (&app, &installer);
    open_url(&page)
}

fn open_url(url: &str) -> Result<(), String> {
    let mut cmd = if cfg!(windows) {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    } else if cfg!(target_os = "macos") {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    } else {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    cmd.spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn versions() {
        assert!(is_newer("v0.2.3", "0.2.2"));
        assert!(is_newer("0.10.0", "0.9.9"));
        assert!(!is_newer("v0.2.2", "0.2.2"));
        assert!(!is_newer("0.2.1", "0.2.2"));
    }
}

/// Start a program the way Explorer does, so a UAC prompt can appear. Errors if the user says No.
#[cfg(windows)]
fn shell_open(path: &std::path::Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let file = wide(path.as_os_str());
    let verb = wide(std::ffi::OsStr::new("open"));
    let r = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL) } as isize;
    match r {
        r if r > 32 => Ok(()),
        5 => Err("the installer needs permission to run. Click Update again and choose Yes when Windows asks.".into()),
        r => Err(format!("could not start the installer (Windows error {r})")),
    }
}
