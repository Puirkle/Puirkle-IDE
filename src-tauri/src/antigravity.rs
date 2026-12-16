//! Google Antigravity: put Puirkle's MCP server into Antigravity's MCP config (so its agent can use
//! the editor), take it out again, and read Antigravity's own MCP servers for Puirkle's AI chat.
//! Only the "puirkle" entry is touched; everything else in the file is kept as it is.
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

const ENTRY: &str = "puirkle";

fn gemini_dir() -> Option<PathBuf> {
    dirs::home_dir().map(|h| h.join(".gemini"))
}

/// Config files to keep in step: the current one (~/.gemini/config/mcp_config.json, shared by
/// Antigravity 2.0, the IDE and the CLI) and the older IDE one, when that folder exists.
fn config_files() -> Vec<PathBuf> {
    let Some(g) = gemini_dir() else { return vec![] };
    let mut v = vec![g.join("config").join("mcp_config.json")];
    let legacy = g.join("antigravity");
    if legacy.is_dir() {
        v.push(legacy.join("mcp_config.json"));
    }
    v
}

fn installed() -> bool {
    let mut places: Vec<PathBuf> = vec![];
    if let Some(g) = gemini_dir() {
        places.push(g.join("antigravity"));
        places.push(g.join("config").join("mcp_config.json"));
    }
    if let Some(local) = dirs::data_local_dir() {
        places.push(local.join("Programs").join("Antigravity"));
    }
    if cfg!(target_os = "macos") {
        places.push(PathBuf::from("/Applications/Antigravity.app"));
    }
    places.iter().any(|p| p.exists()) || crate::util::which("antigravity").is_some()
}

/// The file as JSON; a missing or empty file is an empty object. A file that isn't valid JSON is an
/// error, so it is never overwritten.
fn read(path: &PathBuf) -> Result<Map<String, Value>, String> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(_) => return Ok(Map::new()),
    };
    if text.trim().is_empty() {
        return Ok(Map::new());
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(m)) => Ok(m),
        _ => Err(format!("{} isn't valid JSON, so Puirkle left it alone. Fix it in Antigravity (Manage MCP servers → View raw config) and try again.", path.display())),
    }
}

fn write(path: &PathBuf, doc: &Map<String, Value>) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    if path.is_file() {
        let _ = std::fs::copy(path, path.with_extension("json.bak"));
    }
    let text = serde_json::to_string_pretty(&Value::Object(doc.clone())).map_err(|e| e.to_string())?;
    std::fs::write(path, text + "\n").map_err(|e| format!("{}: {e}", path.display()))
}

#[derive(Serialize)]
pub struct AntigravityStatus {
    installed: bool,
    /// Puirkle's entry is in Antigravity's config.
    connected: bool,
    /// The address and token in that entry match the ones given.
    up_to_date: bool,
    config: String,
}

#[tauri::command]
pub fn antigravity_status(url: String, token: String) -> AntigravityStatus {
    let files = config_files();
    let entry = files.iter().find_map(|f| read(f).ok().and_then(|m| m.get("mcpServers").and_then(|s| s.get(ENTRY)).cloned()));
    let up_to_date = entry.as_ref().map(|e| {
        e.get("serverUrl").and_then(Value::as_str) == Some(url.as_str())
            && e.pointer("/headers/Authorization").and_then(Value::as_str) == Some(format!("Bearer {token}").as_str())
    });
    AntigravityStatus {
        installed: installed() || entry.is_some(),
        connected: entry.is_some(),
        up_to_date: up_to_date.unwrap_or(false),
        config: files.first().map(|p| p.display().to_string()).unwrap_or_default(),
    }
}

/// Add (or update) Puirkle in Antigravity's MCP config. Returns the files written.
#[tauri::command]
pub fn antigravity_connect(url: String, token: String) -> Result<Vec<String>, String> {
    let files = config_files();
    if files.is_empty() {
        return Err("Couldn't find your home folder.".into());
    }
    let entry = json!({ "serverUrl": url, "headers": { "Authorization": format!("Bearer {token}") } });
    // Read every file first, so a broken one stops the change before anything is written.
    let docs = files.iter().map(read).collect::<Result<Vec<_>, _>>()?;
    let mut done = vec![];
    for (path, mut doc) in files.into_iter().zip(docs) {
        let servers = doc.entry("mcpServers").or_insert_with(|| json!({}));
        if !servers.is_object() {
            *servers = json!({});
        }
        servers.as_object_mut().unwrap().insert(ENTRY.into(), entry.clone());
        write(&path, &doc)?;
        done.push(path.display().to_string());
    }
    Ok(done)
}

/// Take Puirkle out of Antigravity's MCP config.
#[tauri::command]
pub fn antigravity_disconnect() -> Result<(), String> {
    for path in config_files() {
        let mut doc = read(&path)?;
        let removed = doc.get_mut("mcpServers").and_then(Value::as_object_mut).map(|s| s.remove(ENTRY).is_some()).unwrap_or(false);
        if removed {
            write(&path, &doc)?;
        }
    }
    Ok(())
}

/// Antigravity's own MCP servers (without Puirkle), as an "mcpServers" object.
#[tauri::command]
pub fn antigravity_servers() -> Result<Value, String> {
    let mut all = Map::new();
    for path in config_files() {
        if let Some(Value::Object(s)) = read(&path)?.remove("mcpServers") {
            for (k, v) in s {
                if k != ENTRY {
                    all.entry(k).or_insert(v);
                }
            }
        }
    }
    Ok(Value::Object(all))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_other_servers() {
        let dir = std::env::temp_dir().join(format!("ag-test-{}", std::process::id()));
        let path = dir.join("mcp_config.json");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, r#"{"mcpServers":{"github":{"command":"npx"}},"other":1}"#).unwrap();
        let mut doc = read(&path).unwrap();
        doc.get_mut("mcpServers").unwrap().as_object_mut().unwrap().insert(ENTRY.into(), json!({"serverUrl": "u"}));
        write(&path, &doc).unwrap();
        let back: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(back["mcpServers"]["github"]["command"], "npx");
        assert_eq!(back["mcpServers"]["puirkle"]["serverUrl"], "u");
        assert_eq!(back["other"], 1);
        std::fs::write(&path, "{ broken").unwrap();
        assert!(read(&path).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
