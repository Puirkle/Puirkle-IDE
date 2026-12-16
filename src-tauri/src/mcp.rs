//! MCP (Model Context Protocol), both ways.
//!
//! Client: the AI chat in the IDE connects to MCP servers the user adds (a local program spoken to
//! over stdin/stdout, or a URL using Streamable HTTP) and calls their tools.
//!
//! Server: Puirkle itself serves MCP at http://127.0.0.1:<port>/mcp so other AI apps (Claude Code,
//! Cursor, ...) can use the IDE: read the open file, see problems, run code, edit files. It listens
//! on this computer only, checks Host/Origin (no DNS-rebinding from web pages) and a token, and
//! forwards each tool call to the editor (the frontend answers with `mcp_server_reply`).

use crate::util::{augmented_path, find_tool, hidden_command};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const PROTOCOL: &str = "2025-06-18";
const KNOWN_PROTOCOLS: [&str; 3] = ["2024-11-05", "2025-03-26", "2025-06-18"];

// ============================================================================== client

struct Stdio_ {
    stdin: Mutex<ChildStdin>,
    child: Mutex<Child>,
    pending: Arc<Mutex<HashMap<u64, Sender<Value>>>>,
    stderr: Arc<Mutex<String>>,
}

struct Http_ {
    url: String,
    headers: HashMap<String, String>,
    session: Mutex<Option<String>>,
}

enum Transport {
    Stdio(Stdio_),
    Http(Http_),
}

struct Conn {
    t: Transport,
    next: AtomicU64,
}

static CONNS: LazyLock<Mutex<HashMap<String, Arc<Conn>>>> = LazyLock::new(Default::default);

fn rpc_result(msg: Value) -> Result<Value, String> {
    if let Some(e) = msg.get("error") {
        return Err(e["message"].as_str().map(String::from).unwrap_or_else(|| e.to_string()));
    }
    Ok(msg.get("result").cloned().unwrap_or(Value::Null))
}

impl Conn {
    fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let msg = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        match &self.t {
            Transport::Stdio(s) => {
                let (tx, rx) = channel();
                s.pending.lock().unwrap().insert(id, tx);
                {
                    let mut w = s.stdin.lock().unwrap();
                    writeln!(w, "{msg}").and_then(|_| w.flush()).map_err(|e| format!("The MCP server stopped: {e}"))?;
                }
                let r = rx.recv_timeout(timeout);
                s.pending.lock().unwrap().remove(&id);
                match r {
                    Ok(v) => rpc_result(v),
                    Err(_) => {
                        let alive = s.child.lock().unwrap().try_wait().ok().flatten().is_none();
                        let err = s.stderr.lock().unwrap().clone();
                        let tail: String = err.lines().rev().take(6).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n");
                        Err(if alive { format!("No answer to {method} after {}s", timeout.as_secs()) } else { format!("The MCP server exited.\n{tail}") })
                    }
                }
            }
            Transport::Http(h) => {
                let (status, headers, body) = http_post(h, &msg, timeout)?;
                if method == "initialize" {
                    if let Some(sid) = headers.get("mcp-session-id") {
                        *h.session.lock().unwrap() = Some(sid.clone());
                    }
                }
                if status >= 400 {
                    return Err(format!("HTTP {status}: {}", body.chars().take(300).collect::<String>()));
                }
                let ct = headers.get("content-type").cloned().unwrap_or_default();
                let found = if ct.contains("text/event-stream") {
                    // Streamable HTTP may answer as SSE: take the event carrying our id.
                    let mut data = String::new();
                    let mut hit = None;
                    for line in body.lines().chain(std::iter::once("")) {
                        if let Some(d) = line.strip_prefix("data:") {
                            data.push_str(d.trim_start());
                        } else if line.trim().is_empty() && !data.is_empty() {
                            if let Ok(v) = serde_json::from_str::<Value>(&data) {
                                if v.get("id").and_then(Value::as_u64) == Some(id) {
                                    hit = Some(v);
                                    break;
                                }
                            }
                            data.clear();
                        }
                    }
                    hit
                } else {
                    serde_json::from_str::<Value>(&body).ok()
                };
                rpc_result(found.ok_or_else(|| format!("The server sent no answer to {method}"))?)
            }
        }
    }

    fn notify(&self, method: &str) {
        let msg = json!({ "jsonrpc": "2.0", "method": method });
        match &self.t {
            Transport::Stdio(s) => {
                let mut w = s.stdin.lock().unwrap();
                let _ = writeln!(w, "{msg}").and_then(|_| w.flush());
            }
            Transport::Http(h) => {
                let _ = http_post(h, &msg, Duration::from_secs(15));
            }
        }
    }

    fn close(&self) {
        match &self.t {
            Transport::Stdio(s) => {
                let _ = s.child.lock().unwrap().kill();
            }
            Transport::Http(h) => {
                if h.session.lock().unwrap().is_some() {
                    let _ = curl_http(h, "DELETE", None, Duration::from_secs(5));
                }
            }
        }
    }
}

fn http_post(h: &Http_, msg: &Value, timeout: Duration) -> Result<(u16, HashMap<String, String>, String), String> {
    curl_http(h, "POST", Some(msg.to_string()), timeout)
}

/// One HTTP request through curl (headers are passed on stdin, never on the command line).
fn curl_http(h: &Http_, method: &str, body: Option<String>, timeout: Duration) -> Result<(u16, HashMap<String, String>, String), String> {
    use crate::ai::{curl, q};
    let tmp = crate::util::tools_dir().join("tmp");
    let _ = std::fs::create_dir_all(&tmp);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let body_file = tmp.join(format!("mcp-{}-{nanos}.json", std::process::id()));
    let mut cfg = format!("url = {}\nrequest = {}\n", q(&h.url), q(method));
    let mut hdrs = h.headers.clone();
    hdrs.insert("Content-Type".into(), "application/json".into());
    hdrs.insert("Accept".into(), "application/json, text/event-stream".into());
    hdrs.insert("MCP-Protocol-Version".into(), PROTOCOL.into());
    if let Some(s) = h.session.lock().unwrap().clone() {
        hdrs.insert("Mcp-Session-Id".into(), s);
    }
    for (k, v) in &hdrs {
        if k.contains(['\n', '\r', ':']) || v.contains(['\n', '\r']) {
            return Err(format!("Invalid header {k}"));
        }
        cfg.push_str(&format!("header = {}\n", q(&format!("{k}: {v}"))));
    }
    if let Some(b) = &body {
        std::fs::write(&body_file, b).map_err(|e| e.to_string())?;
        cfg.push_str(&format!("data-binary = {}\n", q(&format!("@{}", body_file.display()))));
    }
    let mut child = hidden_command(&curl())
        .args(["-sS", "-i", "--compressed", "-K", "-", "--max-time"])
        .arg(timeout.as_secs().max(1).to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(cfg.as_bytes());
    }
    let out = child.wait_with_output().map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&body_file);
    let out = out?;
    let mut text = String::from_utf8_lossy(&out.stdout).into_owned();
    let mut status = 0u16;
    let mut headers = HashMap::new();
    // Skip "HTTP/1.1 100 Continue" blocks; parse the final header block.
    while text.starts_with("HTTP/") {
        let split = text.find("\r\n\r\n").map(|i| (i, 4)).or_else(|| text.find("\n\n").map(|i| (i, 2)));
        let Some((i, n)) = split else { break };
        let head = text[..i].to_string();
        text = text[i + n..].to_string();
        status = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).unwrap_or(0);
        headers.clear();
        for line in head.lines().skip(1) {
            if let Some((k, v)) = line.split_once(':') {
                headers.insert(k.trim().to_lowercase(), v.trim().to_string());
            }
        }
        if status != 100 {
            break;
        }
    }
    if status == 0 {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() { "Could not connect".into() } else { err });
    }
    Ok((status, headers, text))
}

fn spawn_stdio(command: &str, args: &[String], env: &HashMap<String, String>, cwd: Option<&str>) -> Result<Stdio_, String> {
    let program = find_tool(command).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|| command.to_string());
    let mut cmd = hidden_command(&program);
    cmd.args(args).env("PATH", augmented_path()).envs(env).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(d) = cwd.filter(|d| std::path::Path::new(d).is_dir()) {
        cmd.current_dir(d);
    }
    let mut child = cmd.spawn().map_err(|e| format!("Could not start {command}: {e}"))?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr_pipe = child.stderr.take().ok_or("no stderr")?;
    let pending: Arc<Mutex<HashMap<u64, Sender<Value>>>> = Default::default();
    let stderr = Arc::new(Mutex::new(String::new()));
    {
        let stderr = stderr.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stderr_pipe).lines().map_while(Result::ok) {
                let mut s = stderr.lock().unwrap();
                s.push_str(&line);
                s.push('\n');
                if s.len() > 20_000 {
                    let cut = s.len() - 10_000;
                    let cut = (cut..s.len()).find(|&i| s.is_char_boundary(i)).unwrap_or(0);
                    *s = s[cut..].to_string();
                }
            }
        });
    }
    let stdin = Mutex::new(stdin);
    let s = Stdio_ { stdin, child: Mutex::new(child), pending: pending.clone(), stderr };
    // Reader: answers go to whoever waits on that id; the server's own requests get a reply.
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(v) = serde_json::from_str::<Value>(line.trim()) else { continue };
            let is_response = v.get("result").is_some() || v.get("error").is_some();
            if is_response {
                if let Some(id) = v.get("id").and_then(Value::as_u64) {
                    if let Some(tx) = pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(v);
                    }
                }
            }
            // Server-to-client requests (ping, roots/list, sampling) are answered by `pump_requests`.
            else if v.get("id").is_some() && v.get("method").is_some() {
                if let Some(tx) = pending.lock().unwrap().get(&u64::MAX) {
                    let _ = tx.send(v);
                }
            }
        }
    });
    Ok(s)
}

/// Answer requests the server sends us (ping -> {}, everything else: not supported).
fn pump_requests(conn: Arc<Conn>) {
    let Transport::Stdio(s) = &conn.t else { return };
    let (tx, rx) = channel::<Value>();
    s.pending.lock().unwrap().insert(u64::MAX, tx);
    let conn2 = conn.clone();
    std::thread::spawn(move || {
        while let Ok(req) = rx.recv() {
            let Transport::Stdio(s) = &conn2.t else { return };
            let id = req["id"].clone();
            let reply = if req["method"] == "ping" {
                json!({ "jsonrpc": "2.0", "id": id, "result": {} })
            } else if req["method"] == "roots/list" {
                json!({ "jsonrpc": "2.0", "id": id, "result": { "roots": [] } })
            } else {
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Not supported by Puirkle IDE" } })
            };
            let mut w = s.stdin.lock().unwrap();
            if writeln!(w, "{reply}").and_then(|_| w.flush()).is_err() {
                return;
            }
        }
    });
}

/// Connect (or reconnect) to an MCP server and list its tools.
#[tauri::command]
pub async fn mcp_connect(
    name: String,
    command: Option<String>,
    args: Option<Vec<String>>,
    env: Option<HashMap<String, String>>,
    cwd: Option<String>,
    url: Option<String>,
    headers: Option<HashMap<String, String>>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(old) = CONNS.lock().unwrap().remove(&name) {
            old.close();
        }
        let t = if let Some(url) = url.filter(|u| !u.trim().is_empty()) {
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("The URL must start with http:// or https://".to_string());
            }
            Transport::Http(Http_ { url, headers: headers.unwrap_or_default(), session: Mutex::new(None) })
        } else {
            let command = command.filter(|c| !c.trim().is_empty()).ok_or("Give a command (for a local server) or a url")?;
            Transport::Stdio(spawn_stdio(&command, &args.unwrap_or_default(), &env.unwrap_or_default(), cwd.as_deref())?)
        };
        let conn = Arc::new(Conn { t, next: AtomicU64::new(1) });
        pump_requests(conn.clone());
        let init = conn.request(
            "initialize",
            json!({
                "protocolVersion": PROTOCOL,
                "capabilities": { "roots": { "listChanged": false } },
                "clientInfo": { "name": "Puirkle IDE", "version": env!("CARGO_PKG_VERSION") }
            }),
            Duration::from_secs(90),
        );
        let init = match init {
            Ok(v) => v,
            Err(e) => {
                conn.close();
                return Err(e);
            }
        };
        conn.notify("notifications/initialized");
        let mut tools = Vec::new();
        let mut cursor: Option<String> = None;
        for _ in 0..20 {
            let params = match &cursor { Some(c) => json!({ "cursor": c }), None => json!({}) };
            let page = conn.request("tools/list", params, Duration::from_secs(60))?;
            tools.extend(page["tools"].as_array().cloned().unwrap_or_default());
            cursor = page["nextCursor"].as_str().map(String::from);
            if cursor.is_none() {
                break;
            }
        }
        CONNS.lock().unwrap().insert(name, conn);
        Ok(json!({ "server": init["serverInfo"], "instructions": init["instructions"], "tools": tools }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn mcp_call(name: String, tool: String, arguments: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let conn = CONNS.lock().unwrap().get(&name).cloned().ok_or_else(|| format!("MCP server \"{name}\" is not connected"))?;
        conn.request("tools/call", json!({ "name": tool, "arguments": arguments }), Duration::from_secs(600))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn mcp_disconnect(name: String) {
    if let Some(c) = CONNS.lock().unwrap().remove(&name) {
        c.close();
    }
}

// ============================================================================== server

struct Server {
    stop: Arc<AtomicBool>,
    port: u16,
    /// The listener thread; joined on stop so the port is free again before a restart.
    thread: Option<std::thread::JoinHandle<()>>,
}

static SERVER: LazyLock<Mutex<Option<Server>>> = LazyLock::new(Default::default);
static WAITERS: LazyLock<Mutex<HashMap<String, Sender<Value>>>> = LazyLock::new(Default::default);
static CALL_ID: AtomicU64 = AtomicU64::new(1);

fn tool(name: &str, description: &str, props: Value, required: &[&str]) -> Value {
    json!({ "name": name, "description": description, "inputSchema": { "type": "object", "properties": props, "required": required } })
}

/// The IDE's tools, offered to outside AI apps (the in-IDE chat uses the same set).
pub fn ide_tools() -> Value {
    let path = json!({ "type": "string", "description": "File path, absolute or relative to the project folder" });
    json!([
        tool("get_project", "The open project: its folder, detected languages and build tools.", json!({}), &[]),
        tool("get_open_file", "The file open in the editor: path, language, cursor, selected text and full content.", json!({}), &[]),
        tool("list_open_files", "Paths of all files open in editor tabs.", json!({}), &[]),
        tool("list_files", "List files in a folder of the project (recursive, skips build output).", json!({ "path": { "type": "string", "description": "Folder; default: the project folder" } }), &[]),
        tool("read_file", "Read a text file.", json!({ "path": path }), &["path"]),
        tool("open_file", "Open a file in the editor, optionally at a line.", json!({ "path": path, "line": { "type": "integer" } }), &["path"]),
        tool("write_file", "Create or overwrite a whole file. When the file is open, the change is one undo step in the editor.", json!({ "path": path, "content": { "type": "string" } }), &["path", "content"]),
        tool("edit_file", "Replace one exact piece of text in a file (old_text must appear exactly once).", json!({ "path": path, "old_text": { "type": "string" }, "new_text": { "type": "string" } }), &["path", "old_text", "new_text"]),
        tool("search_code", "Search all project files for text (or a regular expression). Returns path:line: text for each match.", json!({ "query": { "type": "string" }, "regex": { "type": "boolean" } }), &["query"]),
        tool("get_problems", "Errors and warnings the editor shows (from the language servers), for one file or all open files.", json!({ "path": { "type": "string", "description": "Optional file" } }), &[]),
        tool("run_file", "Run a file the way the Run button does (compiling if needed) and return its output and exit code. Waits up to 120 s.", json!({ "path": { "type": "string", "description": "Optional; default: the open file" } }), &[]),
    ])
}

fn respond(stream: &mut TcpStream, status: &str, extra: &[(&str, String)], body: &str) {
    let mut head = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n", body.len());
    if !body.is_empty() {
        head.push_str("Content-Type: application/json\r\n");
    }
    for (k, v) in extra {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn local_host(v: &str, port: u16) -> bool {
    let v = v.trim().trim_start_matches("http://").trim_end_matches('/');
    let ok = [format!("127.0.0.1:{port}"), format!("localhost:{port}"), format!("[::1]:{port}"), "127.0.0.1".into(), "localhost".into()];
    ok.iter().any(|o| v.eq_ignore_ascii_case(o))
}

fn handle(app: &AppHandle, mut stream: TcpStream, port: u16, token: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let mut reader = BufReader::new(match stream.try_clone() { Ok(s) => s, Err(_) => return });
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() {
        return;
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").split('?').next().unwrap_or("").to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).is_err() || h.trim().is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    // Only this computer, and never a web page (DNS rebinding / drive-by from a browser).
    if !headers.get("host").map(|h| local_host(h, port)).unwrap_or(false) {
        return respond(&mut stream, "403 Forbidden", &[], "");
    }
    if let Some(o) = headers.get("origin") {
        if !local_host(o, port) && !o.starts_with("http://localhost") && !o.starts_with("http://127.0.0.1") {
            return respond(&mut stream, "403 Forbidden", &[], "");
        }
    }
    if path != "/mcp" {
        return respond(&mut stream, "404 Not Found", &[], "");
    }
    if !token.is_empty() && headers.get("authorization").map(|a| a.trim() != format!("Bearer {token}")).unwrap_or(true) {
        return respond(&mut stream, "401 Unauthorized", &[("WWW-Authenticate", "Bearer".into())], r#"{"error":"Puirkle IDE: wrong or missing token"}"#);
    }
    match method.as_str() {
        "POST" => {}
        "DELETE" => return respond(&mut stream, "200 OK", &[], ""),
        _ => return respond(&mut stream, "405 Method Not Allowed", &[("Allow", "POST, DELETE".into())], ""),
    }
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > 32 * 1024 * 1024 {
        return respond(&mut stream, "413 Payload Too Large", &[], "");
    }
    let mut body = vec![0u8; len];
    if reader.read_exact(&mut body).is_err() {
        return;
    }
    let Ok(msg) = serde_json::from_slice::<Value>(&body) else {
        return respond(&mut stream, "400 Bad Request", &[], r#"{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}"#);
    };
    let batch = msg.is_array();
    let msgs = if let Value::Array(a) = msg { a } else { vec![msg] };
    let mut out = Vec::new();
    let mut session = None;
    for m in msgs {
        let Some(id) = m.get("id").cloned() else { continue }; // notification: nothing to answer
        let params = m.get("params").cloned().unwrap_or(Value::Null);
        let result: Result<Value, (i64, String)> = match m["method"].as_str().unwrap_or("") {
            "initialize" => {
                let asked = params["protocolVersion"].as_str().unwrap_or(PROTOCOL);
                let v = if KNOWN_PROTOCOLS.contains(&asked) { asked } else { PROTOCOL };
                session = Some(format!("puirkle-{}", CALL_ID.fetch_add(1, Ordering::SeqCst)));
                Ok(json!({
                    "protocolVersion": v,
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "Puirkle IDE", "version": env!("CARGO_PKG_VERSION") },
                    "instructions": "Puirkle IDE is the code editor the user has open. Use these tools to see what they are working on (get_open_file, get_problems), read and change project files, and run code."
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": ide_tools() })),
            "tools/call" => {
                let call_id = format!("c{}", CALL_ID.fetch_add(1, Ordering::SeqCst));
                let (tx, rx) = channel();
                WAITERS.lock().unwrap().insert(call_id.clone(), tx);
                let _ = app.emit("mcp-server-call", json!({ "callId": call_id, "name": params["name"], "arguments": params["arguments"] }));
                let r = rx.recv_timeout(Duration::from_secs(300));
                WAITERS.lock().unwrap().remove(&call_id);
                Ok(r.unwrap_or_else(|_| json!({ "content": [{ "type": "text", "text": "Puirkle IDE did not answer in time." }], "isError": true })))
            }
            other => Err((-32601, format!("Method not found: {other}"))),
        };
        out.push(match result {
            Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
            Err((code, message)) => json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
        });
    }
    if out.is_empty() {
        return respond(&mut stream, "202 Accepted", &[], "");
    }
    let body = if batch { Value::Array(out).to_string() } else { out.remove(0).to_string() };
    let extra: Vec<(&str, String)> = session.map(|s| vec![("Mcp-Session-Id", s)]).unwrap_or_default();
    respond(&mut stream, "200 OK", &extra, &body);
}

/// Start serving MCP on 127.0.0.1:<port>. Returns the port.
#[tauri::command]
pub fn mcp_server_start(app: AppHandle, port: u16, token: String) -> Result<u16, String> {
    mcp_server_stop();
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| format!("Port {port} is not free: {e}"))?;
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(port);
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    let thread = std::thread::spawn(move || {
        while !stop2.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let _ = stream.set_nonblocking(false);
                    let app = app.clone();
                    let token = token.clone();
                    std::thread::spawn(move || handle(&app, stream, port, &token));
                }
                Err(_) => std::thread::sleep(Duration::from_millis(40)),
            }
        }
    });
    *SERVER.lock().unwrap() = Some(Server { stop, port, thread: Some(thread) });
    Ok(port)
}

#[tauri::command]
pub fn mcp_server_stop() {
    let old = SERVER.lock().unwrap().take();
    if let Some(mut s) = old {
        s.stop.store(true, Ordering::SeqCst);
        let _ = s.port;
        // Wait for the listener to close (it checks every 40 ms), so the same port can be used again.
        if let Some(t) = s.thread.take() {
            let _ = t.join();
        }
    }
}

/// The editor's answer to a tool call from an outside AI app.
#[tauri::command]
pub fn mcp_server_reply(call_id: String, result: Value) {
    if let Some(tx) = WAITERS.lock().unwrap().remove(&call_id) {
        let _ = tx.send(result);
    }
}

#[cfg(test)]
mod tests {
    use super::local_host;

    #[test]
    fn hosts() {
        assert!(local_host("127.0.0.1:7457", 7457));
        assert!(local_host("localhost:7457", 7457));
        assert!(local_host("http://localhost:7457", 7457));
        assert!(!local_host("evil.example:7457", 7457));
        assert!(!local_host("127.0.0.1:9999", 7457));
    }
}
