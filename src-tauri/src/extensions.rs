//! Extensions: VS Code extensions from Open VSX (themes, snippets, languages, grammars only),
//! plus themes / keymaps / snippets imported from other IDEs.
//!
//! Everything lives in `<data-local>/PuirkleIDE/extensions/<id>/`. An installed extension's
//! `extension/` folder from the .vsix is unpacked there, so `package.json` sits at the top.
//!
//! Safety rules:
//!  - downloads only from https://open-vsx.org/api/ (redirects must stay on HTTPS and on Open VSX hosts);
//!  - the .vsix is unpacked by our own small zip reader, which rejects the whole archive if any
//!    entry has an absolute path, a drive letter or a `..` part (zip-slip);
//!  - only data files are unpacked or read: JSON, plist/tmTheme, TextMate grammars and snippets.
//!    JavaScript (or any other code) from an extension is never written to disk or run.
use crate::util::{hidden_command, tools_dir};
use serde::Serialize;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

/// File types we unpack from a .vsix and allow reading/writing in an extension folder.
const DATA_EXTS: &[&str] = &["json", "jsonc", "code-snippets", "tmtheme", "tmlanguage", "plist", "xml"];
/// Largest single file we unpack (grammars can be big, but not this big).
const MAX_ENTRY: u64 = 16 * 1024 * 1024;
/// Largest total of unpacked data (zip-bomb guard).
const MAX_TOTAL: u64 = 128 * 1024 * 1024;
/// Largest .vsix we download.
const MAX_DOWNLOAD: &str = "200M";

pub fn ext_dir() -> PathBuf {
    let d = tools_dir().join("extensions");
    let _ = std::fs::create_dir_all(&d);
    d
}

/// A relative path inside an archive or extension folder, or None if it could escape
/// (absolute, drive letter, `..`, or odd characters).
pub fn safe_rel_path(name: &str) -> Option<PathBuf> {
    let n = name.replace('\\', "/");
    if n.is_empty() || n.starts_with('/') || n.contains(':') || n.contains('\0') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in n.split('/') {
        match part {
            "" | "." => continue,
            ".." => return None,
            p => {
                // Each part must be a plain name on every OS.
                let pb = Path::new(p);
                let mut comps = pb.components();
                match (comps.next(), comps.next()) {
                    (Some(Component::Normal(_)), None) => out.push(p),
                    _ => return None,
                }
            }
        }
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

/// An extension folder id: a single plain folder name such as `GitHub.github-vscode-theme-6.5.0`.
fn safe_id(id: &str) -> Result<String, String> {
    let ok = !id.is_empty()
        && id.len() <= 200
        && !id.starts_with('.')
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'));
    if ok && id != ".." {
        Ok(id.to_string())
    } else {
        Err(format!("Not a valid extension id: {id}"))
    }
}

fn is_data_file(p: &Path) -> bool {
    let name = p.file_name().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    match name.rsplit_once('.') {
        Some((_, ext)) => DATA_EXTS.contains(&ext),
        None => false,
    }
}

// ---------------------------------------------------------------------------------------------
// Minimal zip reader (stored + deflate), enough for .vsix files and exported IDE settings.

pub struct ZipEntry {
    pub name: String,
    method: u16,
    flags: u16,
    comp_size: u64,
    size: u64,
    local_offset: u64,
}

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(i..i + 2)?.try_into().ok()?))
}
fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?))
}

/// The central directory of a zip file.
pub fn zip_entries(data: &[u8]) -> Result<Vec<ZipEntry>, String> {
    let bad = || "This file is not a valid zip archive.".to_string();
    if data.len() < 22 {
        return Err(bad());
    }
    let lo = data.len().saturating_sub(22 + 65535);
    let eocd = (lo..=data.len() - 22).rev().find(|&i| u32_at(data, i) == Some(0x0605_4b50)).ok_or_else(bad)?;
    let count = u16_at(data, eocd + 10).ok_or_else(bad)? as usize;
    let cd_offset = u32_at(data, eocd + 16).ok_or_else(bad)?;
    if cd_offset == u32::MAX {
        return Err("Zip64 archives are not supported.".into());
    }
    let mut pos = cd_offset as usize;
    let mut out = Vec::with_capacity(count);
    for _ in 0..count {
        if u32_at(data, pos) != Some(0x0201_4b50) {
            return Err(bad());
        }
        let flags = u16_at(data, pos + 8).ok_or_else(bad)?;
        let method = u16_at(data, pos + 10).ok_or_else(bad)?;
        let comp_size = u32_at(data, pos + 20).ok_or_else(bad)? as u64;
        let size = u32_at(data, pos + 24).ok_or_else(bad)? as u64;
        let name_len = u16_at(data, pos + 28).ok_or_else(bad)? as usize;
        let extra_len = u16_at(data, pos + 30).ok_or_else(bad)? as usize;
        let comment_len = u16_at(data, pos + 32).ok_or_else(bad)? as usize;
        let local_offset = u32_at(data, pos + 42).ok_or_else(bad)? as u64;
        let name_bytes = data.get(pos + 46..pos + 46 + name_len).ok_or_else(bad)?;
        let name = String::from_utf8_lossy(name_bytes).into_owned();
        out.push(ZipEntry { name, method, flags, comp_size, size, local_offset });
        pos += 46 + name_len + extra_len + comment_len;
    }
    Ok(out)
}

/// The uncompressed bytes of one entry (at most `limit` bytes).
pub fn zip_read(data: &[u8], e: &ZipEntry, limit: u64) -> Result<Vec<u8>, String> {
    let bad = || format!("Damaged zip entry: {}", e.name);
    if e.flags & 1 != 0 {
        return Err(format!("Encrypted zip entry: {}", e.name));
    }
    if e.size > limit {
        return Err(format!("{} is too large ({} bytes).", e.name, e.size));
    }
    let lh = e.local_offset as usize;
    if u32_at(data, lh) != Some(0x0403_4b50) {
        return Err(bad());
    }
    let n = u16_at(data, lh + 26).ok_or_else(bad)? as usize;
    let x = u16_at(data, lh + 28).ok_or_else(bad)? as usize;
    let start = lh + 30 + n + x;
    let raw = data.get(start..start + e.comp_size as usize).ok_or_else(bad)?;
    let mut out = Vec::new();
    match e.method {
        0 => out.extend_from_slice(raw),
        8 => {
            flate2::read::DeflateDecoder::new(raw).take(limit + 1).read_to_end(&mut out).map_err(|_| bad())?;
        }
        m => return Err(format!("Unsupported compression ({m}) in {}", e.name)),
    }
    if out.len() as u64 > limit {
        return Err(format!("{} is too large.", e.name));
    }
    Ok(out)
}

/// Unpack the data files of a .vsix (`extension/...` entries) into `dest`.
/// Rejects the whole archive if any entry path is unsafe. Returns the files written.
pub fn unpack_vsix(data: &[u8], dest: &Path) -> Result<Vec<String>, String> {
    let entries = zip_entries(data)?;
    // Check every path first: one bad entry means the archive is not trusted at all.
    for e in &entries {
        if safe_rel_path(&e.name).is_none() && !e.name.ends_with('/') {
            return Err(format!("The extension contains an unsafe file path ({}), so it was not installed.", e.name));
        }
        if e.name.contains("..") && e.name.replace('\\', "/").split('/').any(|p| p == "..") {
            return Err(format!("The extension contains an unsafe file path ({}), so it was not installed.", e.name));
        }
    }
    let mut written = vec![];
    let mut total = 0u64;
    for e in &entries {
        if e.name.ends_with('/') {
            continue;
        }
        let Some(rel) = safe_rel_path(&e.name) else { continue };
        let Ok(inner) = rel.strip_prefix("extension") else { continue };
        if inner.as_os_str().is_empty() || !is_data_file(inner) {
            continue; // code, images, docs: never unpacked
        }
        let bytes = zip_read(data, e, MAX_ENTRY)?;
        total += bytes.len() as u64;
        if total > MAX_TOTAL {
            return Err("The extension is too large to unpack.".into());
        }
        let target = dest.join(inner);
        if !target.starts_with(dest) {
            return Err("Unsafe path.".into());
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
        written.push(inner.to_string_lossy().replace('\\', "/"));
    }
    if !dest.join("package.json").is_file() {
        return Err("This does not look like a VS Code extension (no package.json).".into());
    }
    Ok(written)
}

// ---------------------------------------------------------------------------------------------
// Download helpers

fn curl() -> String {
    #[cfg(windows)]
    {
        let sys = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let p = Path::new(&sys).join("System32").join("curl.exe");
        if p.exists() {
            return p.to_string_lossy().into_owned();
        }
    }
    "curl".into()
}

/// Only Open VSX's own API over HTTPS.
pub fn check_openvsx_url(url: &str) -> Result<(), String> {
    let ok = url.starts_with("https://open-vsx.org/api/")
        && !url.contains("..")
        && !url.contains('@')
        && !url.chars().any(|c| c.is_whitespace() || c.is_control());
    if ok {
        Ok(())
    } else {
        Err("Extensions can only be downloaded from open-vsx.org over HTTPS.".into())
    }
}

/// Hosts Open VSX downloads may redirect to (its own storage/CDN).
fn allowed_final_host(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else { return false };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_ascii_lowercase();
    host == "open-vsx.org" || host.ends_with(".open-vsx.org") || host == "openvsx.eclipsecontent.org"
}

fn curl_base() -> std::process::Command {
    let mut c = hidden_command(&curl());
    c.args(["-sS", "-L", "--fail", "--proto", "=https", "--proto-redir", "=https", "--max-redirs", "5", "--connect-timeout", "20"]);
    c
}

fn curl_get_text(url: &str) -> Result<String, String> {
    check_openvsx_url(url)?;
    let out = curl_base()
        .args(["--max-time", "60", "--max-filesize", "20M", "-H", "Accept: application/json", url])
        .output()
        .map_err(|e| format!("Could not start curl: {e}"))?;
    if !out.status.success() {
        return Err(format!("Open VSX could not be reached. {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn sha256_hex(data: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let d = Sha256::digest(data);
    d.iter().map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------------------------------------
// Commands

#[derive(Serialize)]
pub struct InstalledExt {
    id: String,
    path: String,
    /// package.json text (None if missing).
    manifest: Option<String>,
    /// .puirkle-meta.json text (install info, enabled flag).
    meta: Option<String>,
}

#[tauri::command]
pub fn ext_root() -> String {
    ext_dir().display().to_string()
}

#[tauri::command]
pub fn ext_list() -> Vec<InstalledExt> {
    let mut out = vec![];
    let Ok(rd) = std::fs::read_dir(ext_dir()) else { return out };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() {
            continue;
        }
        let id = e.file_name().to_string_lossy().into_owned();
        if safe_id(&id).is_err() {
            continue;
        }
        let read = |f: &str| std::fs::read_to_string(p.join(f)).ok();
        out.push(InstalledExt { id, path: p.display().to_string(), manifest: read("package.json"), meta: read(".puirkle-meta.json") });
    }
    out.sort_by(|a, b| a.id.to_lowercase().cmp(&b.id.to_lowercase()));
    out
}

/// GET an Open VSX API URL (search, extension details) and return the JSON text.
#[tauri::command]
pub async fn ext_api_get(url: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || curl_get_text(&url)).await.map_err(|e| e.to_string())?
}

/// Download a .vsix from Open VSX, check its SHA-256 (when Open VSX publishes one), and unpack
/// its data files into `extensions/<id>/`. Older versions of the same extension are removed.
#[tauri::command]
pub async fn ext_install(id: String, url: String, sha256_url: Option<String>, replaces: Vec<String>, meta: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || install_blocking(&id, &url, sha256_url.as_deref(), &replaces, &meta))
        .await
        .map_err(|e| e.to_string())?
}

fn install_blocking(id: &str, url: &str, sha256_url: Option<&str>, replaces: &[String], meta: &str) -> Result<String, String> {
    let id = safe_id(id)?;
    check_openvsx_url(url)?;
    if !url.to_ascii_lowercase().ends_with(".vsix") {
        return Err("Only .vsix files can be installed.".into());
    }
    serde_json::from_str::<serde_json::Value>(meta).map_err(|_| "Bad extension info.".to_string())?;
    let root = ext_dir();
    let tmp = root.join(format!(".download-{id}.vsix"));
    let out = curl_base()
        .args(["--max-time", "600", "--max-filesize", MAX_DOWNLOAD, "-w", "%{url_effective}", "-o"])
        .arg(&tmp)
        .arg(url)
        .output()
        .map_err(|e| format!("Could not start curl: {e}"))?;
    let cleanup = || {
        let _ = std::fs::remove_file(&tmp);
    };
    if !out.status.success() {
        cleanup();
        return Err(format!("Download failed. {}", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let final_url = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !final_url.is_empty() && !allowed_final_host(&final_url) {
        cleanup();
        return Err(format!("The download was redirected to an unexpected site ({final_url}), so it was not installed."));
    }
    let data = std::fs::read(&tmp).map_err(|e| e.to_string());
    cleanup();
    let data = data?;
    if let Some(su) = sha256_url {
        if let Ok(text) = curl_get_text(su) {
            let want = text.split_whitespace().next().unwrap_or("").to_ascii_lowercase();
            if want.len() == 64 && want != sha256_hex(&data) {
                return Err("The downloaded file did not match its checksum, so it was not installed.".into());
            }
        }
    }
    let staging = root.join(format!(".staging-{id}"));
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    if let Err(e) = unpack_vsix(&data, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    std::fs::write(staging.join(".puirkle-meta.json"), meta).map_err(|e| e.to_string())?;
    let dest = root.join(&id);
    let _ = std::fs::remove_dir_all(&dest);
    std::fs::rename(&staging, &dest).map_err(|e| e.to_string())?;
    for old in replaces {
        if let Ok(old) = safe_id(old) {
            if old != id {
                let _ = std::fs::remove_dir_all(root.join(old));
            }
        }
    }
    Ok(id)
}

#[tauri::command]
pub fn ext_uninstall(id: String) -> Result<(), String> {
    let id = safe_id(&id)?;
    let p = ext_dir().join(id);
    if p.is_dir() {
        std::fs::remove_dir_all(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn ext_file(id: &str, rel: &str) -> Result<PathBuf, String> {
    let id = safe_id(id)?;
    let rel = safe_rel_path(rel).ok_or_else(|| format!("Unsafe path: {rel}"))?;
    if !is_data_file(&rel) {
        return Err(format!("Only theme, grammar, snippet and settings files can be used: {}", rel.display()));
    }
    Ok(ext_dir().join(id).join(rel))
}

/// Read a data file inside an extension folder.
#[tauri::command]
pub fn ext_read_file(id: String, rel: String) -> Result<String, String> {
    let p = ext_file(&id, &rel)?;
    let bytes = std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))?;
    if bytes.len() as u64 > MAX_ENTRY {
        return Err("File too large.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).trim_start_matches('\u{feff}').to_string())
}

/// Write a data file inside an extension folder (imported themes/keymaps/snippets, settings).
#[tauri::command]
pub fn ext_write_file(id: String, rel: String, content: String) -> Result<(), String> {
    let p = ext_file(&id, &rel)?;
    if let Some(parent) = p.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(p, content).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct ArchiveText {
    name: String,
    text: String,
}

/// Text of the colour-scheme / keymap / snippet files inside an exported settings archive
/// (JetBrains settings .zip or .jar). Nothing is unpacked to disk.
#[tauri::command]
pub fn ext_read_archive(path: String) -> Result<Vec<ArchiveText>, String> {
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 300 * 1024 * 1024 {
        return Err("The archive is too large.".into());
    }
    let data = std::fs::read(&path).map_err(|e| e.to_string())?;
    let mut out = vec![];
    for e in zip_entries(&data)? {
        let Some(rel) = safe_rel_path(&e.name) else { continue };
        let lower = rel.to_string_lossy().to_lowercase();
        let wanted = [".icls", ".xml", ".json", ".code-snippets", ".tmtheme", ".sublime-color-scheme", ".sublime-keymap", ".sublime-snippet"]
            .iter()
            .any(|x| lower.ends_with(x));
        if !wanted || e.size > 4 * 1024 * 1024 {
            continue;
        }
        if let Ok(bytes) = zip_read(&data, &e, 4 * 1024 * 1024) {
            out.push(ArchiveText { name: rel.to_string_lossy().replace('\\', "/"), text: String::from_utf8_lossy(&bytes).into_owned() });
        }
        if out.len() > 2000 {
            break;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// Build a zip in memory. `deflate` picks the compression for every entry.
    fn make_zip(files: &[(&str, &[u8])], deflate: bool) -> Vec<u8> {
        let mut out = Vec::new();
        let mut central = Vec::new();
        for (name, body) in files {
            let (method, payload): (u16, Vec<u8>) = if deflate {
                let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
                enc.write_all(body).unwrap();
                (8, enc.finish().unwrap())
            } else {
                (0, body.to_vec())
            };
            let offset = out.len() as u32;
            out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
            out.extend_from_slice(&[20, 0, 0, 0]);
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&[0; 8]); // time, date, crc (unchecked)
            out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&(body.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name.as_bytes());
            out.extend_from_slice(&payload);

            central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
            central.extend_from_slice(&[20, 0, 20, 0, 0, 0]);
            central.extend_from_slice(&method.to_le_bytes());
            central.extend_from_slice(&[0; 8]);
            central.extend_from_slice(&(payload.len() as u32).to_le_bytes());
            central.extend_from_slice(&(body.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&[0; 12]); // extra, comment, disk, int attr, ext attr
            central.extend_from_slice(&offset.to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let cd_offset = out.len() as u32;
        out.extend_from_slice(&central);
        out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
        out.extend_from_slice(&[0; 4]);
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(files.len() as u16).to_le_bytes());
        out.extend_from_slice(&(central.len() as u32).to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("puirkle-ext-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn safe_paths() {
        assert_eq!(safe_rel_path("extension/package.json"), Some(PathBuf::from("extension").join("package.json")));
        assert_eq!(safe_rel_path("a\\b.json"), Some(PathBuf::from("a").join("b.json")));
        assert_eq!(safe_rel_path("./a/./b.json"), Some(PathBuf::from("a").join("b.json")));
        for bad in ["../evil.json", "extension/../../evil.json", "/etc/passwd", "\\windows\\x.json", "C:/x.json", "C:x.json", "a/..", "", "file.json:ads"] {
            assert_eq!(safe_rel_path(bad), None, "{bad} should be rejected");
        }
    }

    #[test]
    fn ids() {
        assert!(safe_id("GitHub.github-vscode-theme-6.5.0").is_ok());
        assert!(safe_id("imported-theme-darcula").is_ok());
        for bad in ["..", ".", "a/b", "a\\b", "", "C:x", ".hidden"] {
            assert!(safe_id(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn urls() {
        assert!(check_openvsx_url("https://open-vsx.org/api/a/b/1.0.0/file/a.b-1.0.0.vsix").is_ok());
        assert!(check_openvsx_url("http://open-vsx.org/api/a/b").is_err());
        assert!(check_openvsx_url("https://open-vsx.org.evil.com/api/a").is_err());
        assert!(check_openvsx_url("https://evil.com/https://open-vsx.org/api/").is_err());
        assert!(check_openvsx_url("https://open-vsx.org/api/../x").is_err());
        assert!(check_openvsx_url("https://open-vsx.org/api/x@evil.com").is_err());
        assert!(allowed_final_host("https://openvsx.eclipsecontent.org/a/b.vsix"));
        assert!(allowed_final_host("https://open-vsx.org/api/a"));
        assert!(!allowed_final_host("https://evil.com/open-vsx.org"));
        assert!(!allowed_final_host("http://open-vsx.org/api/a"));
    }

    #[test]
    fn unpacks_only_data_files() {
        for deflate in [false, true] {
            let zip = make_zip(
                &[
                    ("extension.vsixmanifest", b"<xml/>"),
                    ("extension/package.json", br#"{"name":"t","contributes":{}}"#),
                    ("extension/themes/dark-color-theme.json", b"{\"colors\":{}}"),
                    ("extension/syntaxes/x.tmLanguage.json", b"{}"),
                    ("extension/snippets/s.code-snippets", b"{}"),
                    ("extension/out/extension.js", b"require('child_process')"),
                    ("extension/icon.png", b"\x89PNG"),
                    ("extension/run.exe", b"MZ"),
                ],
                deflate,
            );
            let d = temp_dir(if deflate { "deflate" } else { "stored" });
            let written = unpack_vsix(&zip, &d).unwrap();
            assert!(d.join("package.json").is_file());
            assert!(d.join("themes").join("dark-color-theme.json").is_file());
            assert!(d.join("syntaxes").join("x.tmLanguage.json").is_file());
            assert!(d.join("snippets").join("s.code-snippets").is_file());
            assert!(!d.join("out").join("extension.js").exists(), "JavaScript must never be unpacked");
            assert!(!d.join("icon.png").exists());
            assert!(!d.join("run.exe").exists());
            assert!(!d.join("extension.vsixmanifest").exists());
            assert_eq!(written.len(), 4);
            assert_eq!(std::fs::read_to_string(d.join("themes").join("dark-color-theme.json")).unwrap(), "{\"colors\":{}}");
            let _ = std::fs::remove_dir_all(&d);
        }
    }

    #[test]
    fn rejects_zip_slip() {
        for evil in ["../evil.json", "extension/../../evil.json", "/abs/evil.json", "C:/evil.json", "extension\\..\\..\\evil.json"] {
            let zip = make_zip(&[("extension/package.json", b"{}"), (evil, b"{}")], true);
            let parent = temp_dir("slip");
            let d = parent.join("inner");
            std::fs::create_dir_all(&d).unwrap();
            let r = unpack_vsix(&zip, &d);
            assert!(r.is_err(), "{evil} should be rejected");
            assert!(!parent.join("evil.json").exists());
            assert!(!d.join("package.json").exists(), "nothing is unpacked from a rejected archive");
            let _ = std::fs::remove_dir_all(&parent);
        }
    }

    #[test]
    fn rejects_non_extension_and_garbage() {
        let d = temp_dir("garbage");
        assert!(unpack_vsix(b"not a zip at all, sorry", &d).is_err());
        let zip = make_zip(&[("readme.json", b"{}")], false);
        assert!(unpack_vsix(&zip, &d).is_err(), "no extension/package.json");
        let _ = std::fs::remove_dir_all(&d);
    }

    /// Unpack real .vsix files: PUIRKLE_TEST_VSIX_DIR=<folder with .vsix files>
    /// PUIRKLE_TEST_UNPACK_DIR=<output folder> cargo test -- --ignored real_vsix
    #[test]
    #[ignore]
    fn real_vsix() {
        let Ok(dir) = std::env::var("PUIRKLE_TEST_VSIX_DIR") else { return };
        let out = PathBuf::from(std::env::var("PUIRKLE_TEST_UNPACK_DIR").unwrap_or_else(|_| format!("{dir}/unpacked")));
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            let p = e.path();
            if p.extension().map(|x| x != "vsix").unwrap_or(true) {
                continue;
            }
            let data = std::fs::read(&p).unwrap();
            let dest = out.join(p.file_stem().unwrap());
            let _ = std::fs::remove_dir_all(&dest);
            std::fs::create_dir_all(&dest).unwrap();
            let files = unpack_vsix(&data, &dest).unwrap_or_else(|e| panic!("{}: {e}", p.display()));
            assert!(files.iter().all(|f| !f.ends_with(".js")), "no JavaScript unpacked");
            println!("{}: {} files: {:?}", p.display(), files.len(), files);
        }
    }

    #[test]
    fn sha256_known_value() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
