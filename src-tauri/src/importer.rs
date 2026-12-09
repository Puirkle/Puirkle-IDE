//! Import projects created by other IDEs: Eclipse, IntelliJ IDEA / Android Studio, VS Code,
//! NetBeans, Visual Studio, Dev-C++, Code::Blocks and BlueJ.
//!
//! Everything is read-only and cheap: only the IDE's own project files are parsed (no deep walks),
//! so `detect_project` can call [`scan`] every time a project file changes.
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::OnceLock;

macro_rules! re {
    ($p:expr) => {{
        static R: OnceLock<Regex> = OnceLock::new();
        R.get_or_init(|| Regex::new($p).unwrap())
    }};
}

#[derive(Serialize, Default, Clone, Debug)]
pub struct RunConfig {
    pub name: String,
    /// "java" | "python" | "node" | "cpp" | "dotnet" | "command"
    pub kind: String,
    pub main_class: Option<String>,
    /// Script / executable / jar / .csproj / .dll. For `cpp`: the compiler hint ("gcc" or "g++").
    pub program: Option<String>,
    pub args: Vec<String>,
    pub vm_args: Vec<String>,
    pub cwd: Option<String>,
    pub env: BTreeMap<String, String>,
    /// `cpp`: absolute source files to compile.
    pub sources: Vec<String>,
    /// `cpp`: extra compiler/linker flags.
    pub flags: Vec<String>,
    /// `command`: run through the shell (cmd /c).
    pub shell: bool,
    /// Which IDE the configuration came from.
    pub from: String,
}

#[derive(Serialize, Default, Clone, Debug)]
pub struct SubProject {
    pub name: String,
    pub path: String,
    /// "eclipse" | "module" | "csproj" | "vcxproj" | "folder" ...
    pub kind: String,
}

#[derive(Serialize, Default, Clone, Debug)]
pub struct ImportedProject {
    pub ides: Vec<String>,
    pub name: Option<String>,
    /// Relative to the root (forward slashes) when inside it, absolute otherwise.
    pub source_dirs: Vec<String>,
    pub test_dirs: Vec<String>,
    pub resource_dirs: Vec<String>,
    pub output_dir: Option<String>,
    /// Absolute jar (or class folder) paths.
    pub libraries: Vec<String>,
    pub main_class: Option<String>,
    pub java_version: Option<String>,
    pub encoding: Option<String>,
    pub python_interpreter: Option<String>,
    pub run_configs: Vec<RunConfig>,
    pub sub_projects: Vec<SubProject>,
    pub warnings: Vec<String>,
}

#[tauri::command]
pub async fn import_project(root: String) -> ImportedProject {
    scan(&root)
}

/// Parse every other-IDE project file found at `root`.
pub fn scan(root: &str) -> ImportedProject {
    let mut c = Ctx { root: PathBuf::from(root), out: ImportedProject::default() };
    if !c.root.is_dir() {
        return c.out;
    }
    eclipse(&mut c);
    intellij(&mut c);
    vscode(&mut c);
    netbeans(&mut c);
    visual_studio(&mut c);
    devcpp(&mut c);
    codeblocks(&mut c);
    bluej(&mut c);
    if c.out.main_class.is_none() {
        let mains: Vec<&String> = c.out.run_configs.iter().filter(|r| r.kind == "java").filter_map(|r| r.main_class.as_ref()).collect();
        if mains.len() == 1 {
            c.out.main_class = Some(mains[0].clone());
        }
    }
    c.out.warnings.truncate(30);
    c.out
}

// ---------------------------------------------------------------------------------------------
// Context & helpers
// ---------------------------------------------------------------------------------------------

struct Ctx {
    root: PathBuf,
    out: ImportedProject,
}

fn push_unique(v: &mut Vec<String>, s: String) {
    if !v.iter().any(|x| x.eq_ignore_ascii_case(&s)) {
        v.push(s);
    }
}

impl Ctx {
    fn ide(&mut self, name: &str) {
        push_unique(&mut self.out.ides, name.to_string());
    }
    fn rel(&self, p: &Path) -> String {
        rel_or_abs(&self.root, p)
    }
    fn dir(&mut self, which: u8, p: PathBuf) {
        let p = norm(&p);
        if !p.is_dir() {
            let w = format!("Folder not found: {}", self.rel(&p));
            push_unique(&mut self.out.warnings, w);
            return;
        }
        let r = self.rel(&p);
        match which {
            0 => push_unique(&mut self.out.source_dirs, r),
            1 => push_unique(&mut self.out.test_dirs, r),
            _ => push_unique(&mut self.out.resource_dirs, r),
        }
    }
    fn src(&mut self, p: PathBuf) {
        self.dir(0, p)
    }
    fn test(&mut self, p: PathBuf) {
        self.dir(1, p)
    }
    fn res(&mut self, p: PathBuf) {
        self.dir(2, p)
    }
    fn lib(&mut self, p: PathBuf) {
        let p = norm(&p);
        if p.exists() {
            push_unique(&mut self.out.libraries, p.display().to_string());
        } else {
            let w = format!("Library not found: {}", p.display());
            push_unique(&mut self.out.warnings, w);
        }
    }
    fn output(&mut self, p: PathBuf) {
        if self.out.output_dir.is_none() {
            self.out.output_dir = Some(self.rel(&norm(&p)));
        }
    }
    fn run(&mut self, rc: RunConfig) {
        if rc.name.trim().is_empty() {
            return;
        }
        if !self.out.run_configs.iter().any(|r| r.name == rc.name && r.kind == rc.kind) {
            self.out.run_configs.push(rc);
        }
    }
    fn sub(&mut self, name: String, path: PathBuf, kind: &str) {
        let path = norm(&path).display().to_string();
        if !self.out.sub_projects.iter().any(|s| s.path.eq_ignore_ascii_case(&path)) {
            self.out.sub_projects.push(SubProject { name, path, kind: kind.into() });
        }
    }
}

fn read(p: &Path) -> Option<String> {
    let bytes = fs::read(p).ok()?;
    if bytes.len() > 16 * 1024 * 1024 {
        return None;
    }
    let s = String::from_utf8_lossy(&bytes).to_string();
    Some(s.trim_start_matches('\u{feff}').to_string())
}

/// Lexically normalise a path (resolve `.` and `..`).
fn norm(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn abs(base: &Path, p: &str) -> PathBuf {
    let p = p.trim();
    let pb = PathBuf::from(p.replace('/', std::path::MAIN_SEPARATOR_STR));
    norm(&if pb.is_absolute() { pb } else { base.join(pb) })
}

fn rel_or_abs(root: &Path, p: &Path) -> String {
    let rs = root.display().to_string().replace('\\', "/").trim_end_matches('/').to_lowercase();
    let ps = p.display().to_string().replace('\\', "/");
    let pl = ps.to_lowercase();
    if pl == rs {
        return ".".into();
    }
    if pl.starts_with(&(rs.clone() + "/")) {
        return ps[rs.len() + 1..].to_string();
    }
    p.display().to_string()
}

fn files_with_ext(dir: &Path, exts: &[&str]) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = fs::read_dir(dir)
        .map(|rd| {
            rd.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file())
                .filter(|p| {
                    let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
                    exts.iter().any(|x| *x == ext)
                })
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

fn stem(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default()
}

fn home() -> PathBuf {
    dirs::home_dir().unwrap_or_default()
}

fn unescape_xml(s: &str) -> String {
    s.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#10;", "\n")
        .replace("&#xA;", "\n")
        .replace("&#13;", "")
        .replace("&#xD;", "")
        .replace("&#9;", "\t")
        .replace("&amp;", "&")
}

/// Attribute value from an opening tag's text.
fn attr(tag: &str, name: &str) -> Option<String> {
    let pat = format!(r#"(?:^|[\s<]){}\s*=\s*(?:"([^"]*)"|'([^']*)')"#, regex::escape(name));
    let r = Regex::new(&pat).ok()?;
    r.captures(tag).map(|c| unescape_xml(c.get(1).or_else(|| c.get(2)).map(|m| m.as_str()).unwrap_or("")))
}

/// Opening (or self-closing) tags with this name.
fn tags<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let r = Regex::new(&format!(r"<{}\b[^>]*>", regex::escape(name))).unwrap();
    r.find_iter(xml).map(|m| m.as_str()).collect()
}

/// Elements with this name: (opening tag, inner xml). Not nesting-aware (fine for project files).
fn elements(xml: &str, name: &str) -> Vec<(String, String)> {
    let n = regex::escape(name);
    let r = Regex::new(&format!(r"(?s)<{n}\b([^>]*?)(?:/>|>(.*?)</{n}\s*>)")).unwrap();
    r.captures_iter(xml)
        .map(|c| (format!("<{} {}>", name, c.get(1).map(|m| m.as_str()).unwrap_or("")), c.get(2).map(|m| m.as_str().to_string()).unwrap_or_default()))
        .collect()
}

fn element_text(xml: &str, name: &str) -> Option<String> {
    elements(xml, name).into_iter().map(|(_, t)| unescape_xml(t.trim())).find(|t| !t.is_empty() && !t.contains('<'))
}

/// Java .properties (also Eclipse .prefs): `key=value`, `\` continuations, `#` comments.
fn parse_props(text: &str) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let mut logical = String::new();
    for raw in text.lines() {
        let line = if logical.is_empty() { raw.trim_start() } else { raw.trim() };
        if logical.is_empty() && (line.starts_with('#') || line.starts_with('!') || line.is_empty()) {
            continue;
        }
        if let Some(stripped) = line.strip_suffix('\\') {
            if !stripped.ends_with('\\') {
                logical.push_str(stripped);
                continue;
            }
        }
        logical.push_str(line);
        let l = std::mem::take(&mut logical);
        let mut key = String::new();
        let mut chars = l.chars().peekable();
        while let Some(ch) = chars.next() {
            match ch {
                '\\' => {
                    if let Some(n) = chars.next() {
                        key.push(n);
                    }
                }
                '=' | ':' => break,
                _ => key.push(ch),
            }
        }
        let rest: String = chars.collect();
        let mut val = String::new();
        let mut it = rest.trim_start().chars();
        while let Some(ch) = it.next() {
            if ch == '\\' {
                match it.next() {
                    Some('n') => val.push('\n'),
                    Some('t') => val.push('\t'),
                    Some(n) => val.push(n),
                    None => {}
                }
            } else {
                val.push(ch);
            }
        }
        map.insert(key.trim().to_string(), val.trim_end().to_string());
    }
    map
}

/// INI file → section → key → value.
fn parse_ini(text: &str) -> BTreeMap<String, BTreeMap<String, String>> {
    let mut out: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
    let mut section = String::new();
    for line in text.lines() {
        let l = line.trim();
        if l.starts_with(';') || l.starts_with('#') || l.is_empty() {
            continue;
        }
        if l.starts_with('[') && l.ends_with(']') {
            section = l[1..l.len() - 1].to_string();
            continue;
        }
        if let Some((k, v)) = l.split_once('=') {
            out.entry(section.clone()).or_default().insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    out
}

/// Split a command line into arguments, honouring "double" and 'single' quotes.
pub fn split_args(s: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut has = false;
    for ch in s.chars() {
        match quote {
            Some(q) if ch == q => quote = None,
            Some(_) => cur.push(ch),
            None if ch == '"' || ch == '\'' => {
                quote = Some(ch);
                has = true;
            }
            None if ch.is_whitespace() => {
                if has || !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                    has = false;
                }
            }
            None => cur.push(ch),
        }
    }
    if has || !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// Strip `//` and `/* */` comments and trailing commas from JSONC, then parse.
fn jsonc(text: &str) -> Option<Value> {
    let mut s = String::with_capacity(text.len());
    let b: Vec<char> = text.chars().collect();
    let mut i = 0;
    let mut in_str = false;
    while i < b.len() {
        let ch = b[i];
        if in_str {
            s.push(ch);
            if ch == '\\' && i + 1 < b.len() {
                s.push(b[i + 1]);
                i += 2;
                continue;
            }
            if ch == '"' {
                in_str = false;
            }
            i += 1;
            continue;
        }
        if ch == '"' {
            in_str = true;
            s.push(ch);
            i += 1;
        } else if ch == '/' && i + 1 < b.len() && b[i + 1] == '/' {
            while i < b.len() && b[i] != '\n' {
                i += 1;
            }
        } else if ch == '/' && i + 1 < b.len() && b[i + 1] == '*' {
            i += 2;
            while i + 1 < b.len() && !(b[i] == '*' && b[i + 1] == '/') {
                i += 1;
            }
            i += 2;
        } else {
            s.push(ch);
            i += 1;
        }
    }
    // trailing commas
    let c: Vec<char> = s.chars().collect();
    let mut t = String::with_capacity(c.len());
    let mut in_str = false;
    let mut i = 0;
    while i < c.len() {
        let ch = c[i];
        if in_str {
            t.push(ch);
            if ch == '\\' && i + 1 < c.len() {
                t.push(c[i + 1]);
                i += 2;
                continue;
            }
            if ch == '"' {
                in_str = false;
            }
        } else if ch == '"' {
            in_str = true;
            t.push(ch);
        } else if ch == ',' {
            let mut j = i + 1;
            while j < c.len() && c[j].is_whitespace() {
                j += 1;
            }
            if !(j < c.len() && (c[j] == '}' || c[j] == ']')) {
                t.push(ch);
            }
        } else {
            t.push(ch);
        }
        i += 1;
    }
    serde_json::from_str(&t).ok()
}

/// Expand a simple glob (`*`, `**`, `?`) relative to root into existing files.
fn glob_files(root: &Path, pattern: &str) -> Vec<PathBuf> {
    let pat = pattern.replace('\\', "/");
    let full = if Path::new(&pat).is_absolute() { pat } else { format!("{}/{}", root.display().to_string().replace('\\', "/").trim_end_matches('/'), pat.trim_start_matches("./")) };
    let Some(idx) = full.find(['*', '?', '[']) else {
        let p = PathBuf::from(&full);
        return if p.exists() { vec![norm(&p)] } else { vec![] };
    };
    let base = &full[..full[..idx].rfind('/').unwrap_or(0)];
    let mut rx = String::from("(?i)^");
    let chars: Vec<char> = full.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '*' if i + 1 < chars.len() && chars[i + 1] == '*' => {
                // "**/" matches zero or more folders
                if i + 2 < chars.len() && chars[i + 2] == '/' {
                    rx.push_str("(?:.*/)?");
                    i += 3;
                } else {
                    rx.push_str(".*");
                    i += 2;
                }
                continue;
            }
            '*' => rx.push_str("[^/]*"),
            '?' => rx.push_str("[^/]"),
            ch => rx.push_str(&regex::escape(&ch.to_string())),
        }
        i += 1;
    }
    rx.push('$');
    let Ok(r) = Regex::new(&rx) else { return vec![] };
    let mut out = vec![];
    for e in ignore::WalkBuilder::new(base).hidden(false).require_git(false).max_depth(Some(12)).build().flatten() {
        if out.len() >= 2000 {
            break;
        }
        if e.file_type().map(|t| t.is_file()).unwrap_or(false) {
            let s = e.path().display().to_string().replace('\\', "/");
            if r.is_match(&s) {
                out.push(e.path().to_path_buf());
            }
        }
    }
    out
}

fn jars_in(dir: &Path, recursive: bool) -> Vec<PathBuf> {
    if recursive {
        glob_files(dir, "**/*.jar")
    } else {
        files_with_ext(dir, &["jar"])
    }
}

fn has_main(java_file: &Path) -> bool {
    read(java_file).map(|t| re!(r"\bvoid\s+main\s*\(").is_match(&t)).unwrap_or(false)
}

// ---------------------------------------------------------------------------------------------
// Eclipse
// ---------------------------------------------------------------------------------------------

fn eclipse(c: &mut Ctx) {
    let root = c.root.clone();
    // An Eclipse *workspace* folder: .metadata + child projects.
    if root.join(".metadata").is_dir() {
        if let Ok(rd) = fs::read_dir(&root) {
            let mut kids: Vec<PathBuf> = rd.flatten().map(|e| e.path()).filter(|p| p.join(".project").is_file()).collect();
            kids.sort();
            for k in kids {
                let name = read(&k.join(".project")).and_then(|t| element_text(&t, "name")).unwrap_or_else(|| stem(&k));
                c.sub(name, k, "eclipse");
            }
        }
        if !c.out.sub_projects.is_empty() {
            c.ide("Eclipse");
        }
    }
    let Some(project) = read(&root.join(".project")) else { return };
    c.ide("Eclipse");
    let name = re!(r"(?s)<projectDescription>\s*<name>(.*?)</name>").captures(&project).map(|m| unescape_xml(m[1].trim()));
    if c.out.name.is_none() {
        c.out.name = name.clone();
    }
    if let Some(cp) = read(&root.join(".classpath")) {
        for (open, inner) in elements(&cp, "classpathentry") {
            let kind = attr(&open, "kind").unwrap_or_default();
            let Some(path) = attr(&open, "path") else { continue };
            match kind.as_str() {
                "src" => {
                    if path.starts_with('/') {
                        continue; // a reference to another workspace project
                    }
                    let is_test = re!(r#"name="test"\s+value="true""#).is_match(&inner) || path.contains("test");
                    let p = root.join(&path);
                    if path.contains("resources") {
                        c.res(p);
                    } else if is_test {
                        c.test(p);
                    } else {
                        c.src(p);
                    }
                }
                "lib" => {
                    let p = eclipse_path(c, &path, name.as_deref());
                    c.lib(p);
                }
                "var" => {
                    let (var, rest) = path.split_once('/').unwrap_or((&path, ""));
                    match var {
                        "M2_REPO" => c.lib(abs(&home().join(".m2").join("repository"), rest)),
                        _ => {
                            let w = format!("Eclipse classpath variable {var} is not defined here ({path})");
                            push_unique(&mut c.out.warnings, w);
                        }
                    }
                }
                "output" => c.output(root.join(&path)),
                _ => {}
            }
        }
    }
    if let Some(prefs) = read(&root.join(".settings").join("org.eclipse.jdt.core.prefs")) {
        let p = parse_props(&prefs);
        c.out.java_version = p
            .get("org.eclipse.jdt.core.compiler.source")
            .or_else(|| p.get("org.eclipse.jdt.core.compiler.compliance"))
            .cloned()
            .or(c.out.java_version.take());
    }
    if let Some(prefs) = read(&root.join(".settings").join("org.eclipse.core.resources.prefs")) {
        let p = parse_props(&prefs);
        if let Some(e) = p.get("encoding/<project>") {
            c.out.encoding = Some(e.clone());
        }
    }
    // Launch configurations: shared ones in the project, private ones in the workspace metadata.
    let mut launches: Vec<(PathBuf, bool)> = vec![];
    for d in [root.clone(), root.join(".settings"), root.join(".launches"), root.join("launch")] {
        launches.extend(files_with_ext(&d, &["launch"]).into_iter().map(|p| (p, false)));
    }
    if let Some(parent) = root.parent() {
        let meta = parent.join(".metadata").join(".plugins").join("org.eclipse.debug.core").join(".launches");
        launches.extend(files_with_ext(&meta, &["launch"]).into_iter().map(|p| (p, true)));
    }
    for (p, filter) in launches {
        eclipse_launch(c, &p, if filter { name.as_deref().or(Some("")) } else { None });
    }
}

/// Eclipse paths starting with "/" are workspace-relative: "/Project/lib/x.jar".
fn eclipse_path(c: &Ctx, p: &str, project: Option<&str>) -> PathBuf {
    if p.starts_with('/') && !p.contains(':') {
        let rest = p.trim_start_matches('/');
        let (proj, tail) = rest.split_once('/').unwrap_or((rest, ""));
        if Some(proj) == project {
            return abs(&c.root, tail);
        }
        let parent = c.root.parent().unwrap_or(&c.root);
        return abs(&parent.join(proj), tail);
    }
    abs(&c.root, p)
}

fn eclipse_vars(c: &Ctx, s: &str) -> String {
    let parent = c.root.parent().unwrap_or(&c.root).display().to_string();
    let root = c.root.display().to_string();
    let s = re!(r"\$\{workspace_loc:/?([^}/]+)([^}]*)\}").replace_all(s, |m: &regex::Captures| {
        let tail = m[2].replace('/', "\\");
        if c.out.name.as_deref() == Some(&m[1]) {
            format!("{root}{tail}")
        } else {
            format!("{parent}\\{}{tail}", &m[1])
        }
    });
    let s = re!(r"\$\{project_loc(?::[^}]*)?\}").replace_all(&s, root.as_str());
    let s = re!(r"\$\{workspace_loc\}").replace_all(&s, parent.as_str());
    let s = re!(r"\$\{env_var:([^}]+)\}").replace_all(&s, |m: &regex::Captures| std::env::var(&m[1]).unwrap_or_default());
    s.to_string()
}

fn eclipse_launch(c: &mut Ctx, path: &Path, project: Option<&str>) {
    let Some(xml) = read(path) else { return };
    let ty = tags(&xml, "launchConfiguration").first().and_then(|t| attr(t, "type")).unwrap_or_default();
    let mut strings: HashMap<String, String> = HashMap::new();
    for t in tags(&xml, "stringAttribute") {
        if let (Some(k), Some(v)) = (attr(t, "key"), attr(t, "value")) {
            strings.insert(k, v);
        }
    }
    let get = |k: &str| strings.get(&format!("org.eclipse.jdt.launching.{k}")).cloned();
    if let (Some(want), Some(p)) = (project, get("PROJECT_ATTR")) {
        if p != want {
            return;
        }
    }
    let Some(main) = get("MAIN_TYPE") else { return };
    if !(ty.contains("localJavaApplication") || ty.contains("javaApplication") || ty.is_empty()) {
        return;
    }
    let mut env = BTreeMap::new();
    for (open, inner) in elements(&xml, "mapAttribute") {
        if attr(&open, "key").map(|k| k.contains("environmentVariables")).unwrap_or(false) {
            for e in tags(&inner, "mapEntry") {
                if let (Some(k), Some(v)) = (attr(e, "key"), attr(e, "value")) {
                    env.insert(k, eclipse_vars(c, &v));
                }
            }
        }
    }
    let rc = RunConfig {
        name: stem(path),
        kind: "java".into(),
        main_class: Some(main),
        args: split_args(&eclipse_vars(c, &get("PROGRAM_ARGUMENTS").unwrap_or_default())),
        vm_args: split_args(&eclipse_vars(c, &get("VM_ARGUMENTS").unwrap_or_default())),
        cwd: get("WORKING_DIRECTORY").map(|w| eclipse_vars(c, &w)).filter(|w| !w.is_empty()),
        env,
        from: "Eclipse".into(),
        ..Default::default()
    };
    c.run(rc);
}

// ---------------------------------------------------------------------------------------------
// IntelliJ IDEA / Android Studio
// ---------------------------------------------------------------------------------------------

fn idea_path(url: &str, project_dir: &Path, module_dir: &Path) -> PathBuf {
    let mut u = url.trim().to_string();
    for p in ["file://", "jar://"] {
        if let Some(rest) = u.strip_prefix(p) {
            u = rest.to_string();
        }
    }
    if let Some(i) = u.find("!/") {
        u.truncate(i);
    }
    let m2 = home().join(".m2").join("repository");
    let u = u
        .replace("$PROJECT_DIR$", &project_dir.display().to_string())
        .replace("$MODULE_DIR$", &module_dir.display().to_string())
        .replace("$USER_HOME$", &home().display().to_string())
        .replace("$MAVEN_REPOSITORY$", &m2.display().to_string());
    abs(project_dir, &u)
}

fn idea_language_level(l: &str) -> String {
    // JDK_1_8 -> 1.8, JDK_17 -> 17, JDK_21_PREVIEW -> 21
    let l = l.trim_start_matches("JDK_").trim_end_matches("_PREVIEW");
    l.replace('_', ".")
}

fn idea_classes(c: &mut Ctx, xml: &str, project_dir: &Path, module_dir: &Path) {
    for (_, inner) in elements(xml, "CLASSES") {
        for r in tags(&inner, "root") {
            if let Some(u) = attr(r, "url") {
                c.lib(idea_path(&u, project_dir, module_dir));
            }
        }
    }
    for j in tags(xml, "jarDirectory") {
        if let Some(u) = attr(j, "url") {
            let dir = idea_path(&u, project_dir, module_dir);
            let rec = attr(j, "recursive").as_deref() == Some("true");
            for jar in jars_in(&dir, rec) {
                c.lib(jar);
            }
        }
    }
}

fn intellij(c: &mut Ctx) {
    let root = c.root.clone();
    let idea = root.join(".idea");
    let iprs = files_with_ext(&root, &["ipr"]);
    let mut imls: Vec<PathBuf> = vec![];
    let mut module_xmls: Vec<String> = vec![];
    if idea.is_dir() {
        let android = ["build.gradle", "build.gradle.kts", "app/build.gradle", "app/build.gradle.kts"]
            .iter()
            .filter_map(|f| read(&root.join(f)))
            .any(|t| t.contains("com.android"));
        c.ide(if android { "Android Studio" } else { "IntelliJ IDEA" });
        if c.out.name.is_none() {
            c.out.name = read(&idea.join(".name")).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        }
        for f in ["misc.xml", "modules.xml", "encodings.xml"] {
            if let Some(t) = read(&idea.join(f)) {
                module_xmls.push(t);
            }
        }
        for lib in files_with_ext(&idea.join("libraries"), &["xml"]) {
            if let Some(t) = read(&lib) {
                idea_classes(c, &t, &root, &root);
            }
        }
        let mut runs: Vec<String> = files_with_ext(&idea.join("runConfigurations"), &["xml"]).iter().filter_map(|p| read(p)).collect();
        if let Some(ws) = read(&idea.join("workspace.xml")) {
            runs.push(ws);
        }
        for t in runs {
            idea_runs(c, &t, &root);
        }
    }
    for ipr in &iprs {
        c.ide("IntelliJ IDEA");
        if let Some(t) = read(ipr) {
            idea_classes(c, &t, &root, &root);
            idea_runs(c, &t, &root);
            module_xmls.push(t);
        }
        if let Some(iws) = read(&ipr.with_extension("iws")) {
            idea_runs(c, &iws, &root);
        }
    }
    for t in &module_xmls {
        for comp in tags(t, "component") {
            if attr(comp, "name").as_deref() == Some("ProjectRootManager") {
                if let Some(l) = attr(comp, "languageLevel") {
                    c.out.java_version.get_or_insert(idea_language_level(&l));
                }
            }
        }
        for m in tags(t, "module") {
            if let Some(fp) = attr(m, "filepath").or_else(|| attr(m, "fileurl")) {
                let p = idea_path(&fp, &root, &root);
                if !imls.contains(&p) {
                    imls.push(p);
                }
            }
        }
        for f in tags(t, "file") {
            if attr(f, "url").as_deref() == Some("PROJECT") {
                if let Some(cs) = attr(f, "charset") {
                    c.out.encoding.get_or_insert(cs);
                }
            }
        }
        // project-level output
        for (open, inner) in elements(t, "component") {
            if attr(&open, "name").as_deref() == Some("ProjectRootManager") {
                if let Some(u) = tags(&inner, "output").first().and_then(|o| attr(o, "url")) {
                    c.output(idea_path(&u, &root, &root));
                }
            }
        }
    }
    for iml in files_with_ext(&root, &["iml"]) {
        if !imls.iter().any(|p| p.eq(&iml)) {
            imls.push(iml);
        }
    }
    if !imls.is_empty() && !c.out.ides.iter().any(|i| i == "Android Studio") {
        c.ide("IntelliJ IDEA");
    }
    let multi = imls.iter().filter(|p| p.is_file()).count() > 1;
    for iml in imls {
        let Some(t) = read(&iml) else { continue };
        let module_dir = iml.parent().unwrap_or(&root).to_path_buf();
        for sf in tags(&t, "sourceFolder") {
            let Some(u) = attr(sf, "url") else { continue };
            let p = idea_path(&u, &root, &module_dir);
            let ty = attr(sf, "type").unwrap_or_default();
            if ty.contains("resource") {
                c.res(p);
            } else if attr(sf, "isTestSource").as_deref() == Some("true") {
                c.test(p);
            } else {
                c.src(p);
            }
        }
        idea_classes(c, &t, &root, &module_dir);
        if let Some(u) = tags(&t, "output").first().and_then(|o| attr(o, "url")) {
            c.output(idea_path(&u, &root, &module_dir));
        }
        if multi {
            c.sub(stem(&iml), module_dir, "module");
        }
    }
}

fn idea_runs(c: &mut Ctx, xml: &str, root: &Path) {
    for (open, inner) in elements(xml, "configuration") {
        if attr(&open, "default").as_deref() == Some("true") {
            continue;
        }
        let Some(name) = attr(&open, "name") else { continue };
        let ty = attr(&open, "type").unwrap_or_default();
        let opts: HashMap<String, String> = tags(&inner, "option").iter().filter_map(|o| Some((attr(o, "name")?, attr(o, "value")?))).collect();
        let opt = |k: &str| opts.get(k).cloned().filter(|v| !v.is_empty());
        let subst = |s: String| s.replace("$PROJECT_DIR$", &root.display().to_string()).replace("$MODULE_DIR$", &root.display().to_string()).replace("$MODULE_WORKING_DIR$", &root.display().to_string());
        let mut env = BTreeMap::new();
        for (_, envs) in elements(&inner, "envs") {
            for e in tags(&envs, "env") {
                if let (Some(k), Some(v)) = (attr(e, "name"), attr(e, "value")) {
                    env.insert(k, subst(v));
                }
            }
        }
        let rc = match ty.as_str() {
            "Application" => RunConfig {
                kind: "java".into(),
                main_class: opt("MAIN_CLASS_NAME"),
                args: split_args(&subst(opt("PROGRAM_PARAMETERS").unwrap_or_default())),
                vm_args: split_args(&subst(opt("VM_PARAMETERS").unwrap_or_default())),
                cwd: opt("WORKING_DIRECTORY").map(subst),
                ..Default::default()
            },
            "JarApplication" => RunConfig {
                kind: "java".into(),
                program: opt("JAR_PATH").map(subst),
                args: split_args(&subst(opt("PROGRAM_PARAMETERS").unwrap_or_default())),
                vm_args: split_args(&subst(opt("VM_PARAMETERS").unwrap_or_default())),
                cwd: opt("WORKING_DIRECTORY").map(subst),
                ..Default::default()
            },
            "PythonConfigurationType" => {
                let module = opt("MODULE_MODE").as_deref() == Some("true");
                let script = opt("SCRIPT_NAME").map(subst);
                let mut args = split_args(&subst(opt("PARAMETERS").unwrap_or_default()));
                let program = if module {
                    if let Some(s) = script {
                        args.splice(0..0, ["-m".to_string(), s]);
                    }
                    None
                } else {
                    script
                };
                RunConfig { kind: "python".into(), program, args, cwd: opt("WORKING_DIRECTORY").map(subst), ..Default::default() }
            }
            "NodeJSConfigurationType" => RunConfig {
                kind: "node".into(),
                program: attr(&open, "path-to-js-file").map(|p| abs(root, &subst(p)).display().to_string()),
                args: split_args(&attr(&open, "application-parameters").unwrap_or_default()),
                vm_args: split_args(&attr(&open, "node-parameters").unwrap_or_default()),
                cwd: attr(&open, "working-dir").map(subst),
                ..Default::default()
            },
            _ => continue,
        };
        if rc.main_class.is_none() && rc.program.is_none() && rc.args.is_empty() {
            continue;
        }
        c.run(RunConfig { name, env, from: "IntelliJ IDEA".into(), ..rc });
    }
}

// ---------------------------------------------------------------------------------------------
// VS Code
// ---------------------------------------------------------------------------------------------

fn vs_subst(c: &Ctx, s: &str) -> Option<String> {
    if s.contains("${file") || s.contains("${relativeFile") || s.contains("${command:") || s.contains("${input:") {
        return None; // depends on the current editor / a prompt
    }
    let root = c.root.display().to_string();
    let base = c.root.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let s = s
        .replace("${workspaceFolder}", &root)
        .replace("${workspaceRoot}", &root)
        .replace("${workspaceFolderBasename}", &base)
        .replace("${userHome}", &home().display().to_string())
        .replace("${pathSeparator}", "\\")
        .replace("${/}", "\\");
    let s = re!(r"\$\{workspaceFolder:[^}]*\}").replace_all(&s, root.as_str());
    let s = re!(r"\$\{env:([^}]+)\}").replace_all(&s, |m: &regex::Captures| std::env::var(&m[1]).unwrap_or_default());
    Some(s.to_string())
}

fn str_list(c: &Ctx, v: Option<&Value>) -> Vec<String> {
    match v {
        Some(Value::String(s)) => vs_subst(c, s).map(|s| split_args(&s)).unwrap_or_default(),
        Some(Value::Array(a)) => a
            .iter()
            .filter_map(|x| match x {
                Value::String(s) => vs_subst(c, s),
                Value::Object(o) => o.get("value").and_then(|v| v.as_str()).and_then(|s| vs_subst(c, s)),
                _ => None,
            })
            .collect(),
        _ => vec![],
    }
}

fn str_map(c: &Ctx, v: Option<&Value>) -> BTreeMap<String, String> {
    v.and_then(|v| v.as_object())
        .map(|o| o.iter().filter_map(|(k, v)| Some((k.clone(), vs_subst(c, v.as_str()?)?))).collect())
        .unwrap_or_default()
}

fn vscode(c: &mut Ctx) {
    let root = c.root.clone();
    for ws in files_with_ext(&root, &["code-workspace"]) {
        c.ide("VS Code");
        if let Some(folders) = read(&ws).and_then(|t| jsonc(&t)).and_then(|v| v.get("folders").cloned()).and_then(|f| f.as_array().cloned()) {
            for f in folders {
                if let Some(p) = f.get("path").and_then(|p| p.as_str()) {
                    let path = abs(&root, p);
                    let name = f.get("name").and_then(|n| n.as_str()).map(String::from).unwrap_or_else(|| stem(&path));
                    if norm(&path) != norm(&root) {
                        c.sub(name, path, "folder");
                    }
                }
            }
        }
    }
    let vs = root.join(".vscode");
    if !vs.is_dir() {
        return;
    }
    c.ide("VS Code");
    if let Some(s) = read(&vs.join("settings.json")).and_then(|t| jsonc(&t)) {
        for p in str_list(c, s.get("java.project.sourcePaths")) {
            c.src(abs(&root, &p));
        }
        let libs = match s.get("java.project.referencedLibraries") {
            Some(Value::Object(o)) => str_list(c, o.get("include")),
            other => str_list(c, other),
        };
        for g in libs {
            for f in glob_files(&root, &g) {
                c.lib(f);
            }
        }
        if let Some(o) = s.get("java.project.outputPath").and_then(|v| v.as_str()) {
            c.output(abs(&root, o));
        }
        if let Some(py) = s.get("python.defaultInterpreterPath").or_else(|| s.get("python.pythonPath")).and_then(|v| v.as_str()).and_then(|p| vs_subst(c, p)) {
            c.out.python_interpreter = Some(abs(&root, &py).display().to_string());
        }
        if let Some(e) = s.get("files.encoding").and_then(|v| v.as_str()) {
            c.out.encoding.get_or_insert(e.to_string());
        }
    }
    if let Some(cfgs) = read(&vs.join("launch.json")).and_then(|t| jsonc(&t)).and_then(|v| v.get("configurations").cloned()).and_then(|v| v.as_array().cloned()) {
        for cfg in cfgs {
            let s = |k: &str| cfg.get(k).and_then(|v| v.as_str()).map(String::from);
            let Some(name) = s("name") else { continue };
            if s("request").as_deref() == Some("attach") {
                continue;
            }
            let ty = s("type").unwrap_or_default();
            let cwd = s("cwd").and_then(|w| vs_subst(c, &w));
            let env = str_map(c, cfg.get("env"));
            let args = str_list(c, cfg.get("args"));
            let rc = match ty.as_str() {
                "java" => {
                    let Some(main) = s("mainClass").and_then(|m| vs_subst(c, &m)) else { continue };
                    let main = main.rsplit('/').next().unwrap_or(&main).to_string();
                    RunConfig { kind: "java".into(), main_class: Some(main), args, vm_args: str_list(c, cfg.get("vmArgs")), cwd, env, ..Default::default() }
                }
                "python" | "debugpy" => {
                    let mut args = args;
                    let program = if let Some(m) = s("module") {
                        args.splice(0..0, ["-m".to_string(), m]);
                        None
                    } else {
                        let Some(p) = s("program").and_then(|p| vs_subst(c, &p)) else { continue };
                        Some(abs(&root, &p).display().to_string())
                    };
                    RunConfig { kind: "python".into(), program, args, cwd, env, ..Default::default() }
                }
                "node" | "pwa-node" => {
                    if let Some(p) = s("program").and_then(|p| vs_subst(c, &p)) {
                        RunConfig { kind: "node".into(), program: Some(abs(&root, &p).display().to_string()), args, vm_args: str_list(c, cfg.get("runtimeArgs")), cwd, env, ..Default::default() }
                    } else if let Some(rt) = s("runtimeExecutable") {
                        // e.g. "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"]
                        let mut a = str_list(c, cfg.get("runtimeArgs"));
                        a.extend(args);
                        RunConfig { kind: "command".into(), program: Some(rt), args: a, cwd, env, shell: true, ..Default::default() }
                    } else {
                        continue;
                    }
                }
                "cppdbg" | "cppvsdbg" | "lldb" | "codelldb" => {
                    let Some(p) = s("program").and_then(|p| vs_subst(c, &p)) else { continue };
                    RunConfig { kind: "command".into(), program: Some(abs(&root, &p).display().to_string()), args, cwd, env, ..Default::default() }
                }
                "coreclr" | "dotnet" => {
                    let Some(p) = s("program").and_then(|p| vs_subst(c, &p)) else { continue };
                    RunConfig { kind: "dotnet".into(), program: Some(abs(&root, &p).display().to_string()), args, cwd, env, ..Default::default() }
                }
                _ => continue,
            };
            c.run(RunConfig { name, from: "VS Code".into(), ..rc });
        }
    }
    if let Some(tasks) = read(&vs.join("tasks.json")).and_then(|t| jsonc(&t)).and_then(|v| v.get("tasks").cloned()).and_then(|v| v.as_array().cloned()) {
        for t in tasks {
            let s = |k: &str| t.get(k).and_then(|v| v.as_str()).map(String::from);
            let ty = s("type").unwrap_or_else(|| "process".into());
            let (program, mut args, shell) = if ty == "npm" {
                let Some(script) = s("script") else { continue };
                ("npm".to_string(), vec!["run".to_string(), script], true)
            } else {
                let Some(cmd) = s("command").and_then(|x| vs_subst(c, &x)) else { continue };
                (cmd, vec![], ty == "shell")
            };
            args.extend(str_list(c, t.get("args")));
            let name = s("label").unwrap_or_else(|| format!("{program} {}", args.join(" ")));
            let opts = t.get("options");
            let cwd = opts.and_then(|o| o.get("cwd")).and_then(|v| v.as_str()).and_then(|w| vs_subst(c, w));
            let env = str_map(c, opts.and_then(|o| o.get("env")));
            c.run(RunConfig { name, kind: "command".into(), program: Some(program), args, cwd, env, shell, from: "VS Code task".into(), ..Default::default() });
        }
    }
}

// ---------------------------------------------------------------------------------------------
// NetBeans
// ---------------------------------------------------------------------------------------------

fn expand_props(v: &str, props: &BTreeMap<String, String>, depth: u8) -> String {
    if depth > 10 || !v.contains("${") {
        return v.to_string();
    }
    let out = re!(r"\$\{([^}]+)\}").replace_all(v, |m: &regex::Captures| match props.get(&m[1]) {
        Some(x) => x.clone(),
        None => m[0].to_string(),
    });
    if out == v {
        return out.to_string();
    }
    expand_props(&out, props, depth + 1)
}

fn netbeans(c: &mut Ctx) {
    let root = c.root.clone();
    let nb = root.join("nbproject");
    let Some(text) = read(&nb.join("project.properties")) else {
        if nb.is_dir() {
            c.ide("NetBeans");
        }
        return;
    };
    c.ide("NetBeans");
    let mut props = parse_props(&text);
    if let Some(private) = read(&nb.join("private").join("private.properties")) {
        props.extend(parse_props(&private));
    }
    if c.out.name.is_none() {
        c.out.name = read(&nb.join("project.xml")).and_then(|t| element_text(&t, "name"));
    }
    let get = |k: &str| props.get(k).map(|v| expand_props(v, &props, 0)).filter(|v| !v.is_empty() && !v.contains("${"));
    for (k, _) in props.iter() {
        let is_src = k == "src.dir" || (k.starts_with("src.") && k.ends_with(".dir"));
        let is_test = k == "test.src.dir" || (k.starts_with("test.") && k.ends_with(".dir"));
        if let Some(v) = get(k) {
            if is_src {
                c.src(abs(&root, &v));
            } else if is_test {
                c.test(abs(&root, &v));
            }
        }
    }
    if let Some(m) = get("main.class") {
        c.out.main_class = Some(m);
    }
    if let Some(v) = get("javac.source") {
        c.out.java_version = Some(v);
    }
    if let Some(v) = get("source.encoding") {
        c.out.encoding.get_or_insert(v);
    }
    if let Some(v) = get("build.classes.dir") {
        c.output(abs(&root, &v));
    }
    for key in ["javac.classpath", "run.classpath"] {
        let Some(raw) = props.get(key) else { continue };
        // Split before expanding so Windows drive letters ("C:\...") survive.
        for tok in raw.split([':', ';']).map(str::trim).filter(|t| !t.is_empty()) {
            let v = expand_props(tok, &props, 0);
            if v.contains("${") {
                if v.contains("libs.") {
                    let w = format!("NetBeans global library not imported: {v}");
                    push_unique(&mut c.out.warnings, w);
                }
                continue;
            }
            // expanded value may itself be a list
            for part in v.split(';').filter(|p| !p.trim().is_empty()) {
                let p = abs(&root, part);
                if p.extension().map(|e| e.eq_ignore_ascii_case("jar")).unwrap_or(false) {
                    c.lib(p);
                }
            }
        }
    }
    if let Some(main) = c.out.main_class.clone() {
        c.run(RunConfig {
            name: format!("{} (NetBeans)", main.rsplit('.').next().unwrap_or(&main)),
            kind: "java".into(),
            main_class: Some(main),
            args: split_args(&get("application.args").unwrap_or_default()),
            vm_args: split_args(&get("run.jvmargs").unwrap_or_default()),
            cwd: get("work.dir").map(|w| abs(&root, &w).display().to_string()),
            from: "NetBeans".into(),
            ..Default::default()
        });
    }
}

// ---------------------------------------------------------------------------------------------
// Visual Studio / .NET
// ---------------------------------------------------------------------------------------------

fn visual_studio(c: &mut Ctx) {
    let root = c.root.clone();
    let mut projects: Vec<PathBuf> = vec![];
    for sln in files_with_ext(&root, &["sln", "slnx"]) {
        c.ide("Visual Studio");
        let Some(text) = read(&sln) else { continue };
        let dir = sln.parent().unwrap_or(&root).to_path_buf();
        for m in re!(r#"(?m)^Project\("\{[^}]+\}"\)\s*=\s*"([^"]+)",\s*"([^"]+)""#).captures_iter(&text) {
            let p = abs(&dir, &m[2].replace('\\', "/"));
            let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if ["csproj", "vbproj", "fsproj", "vcxproj"].contains(&ext.as_str()) {
                c.sub(m[1].to_string(), p.clone(), &ext);
                projects.push(p);
            }
        }
        for t in tags(&text, "Project") {
            // .slnx (XML)
            if let Some(p) = attr(t, "Path") {
                let p = abs(&dir, &p.replace('\\', "/"));
                let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
                c.sub(stem(&p), p.clone(), &ext);
                projects.push(p);
            }
        }
    }
    for p in files_with_ext(&root, &["csproj", "vbproj", "fsproj", "vcxproj"]) {
        if !projects.contains(&p) {
            projects.push(p);
        }
    }
    let many = projects.len() > 1;
    for p in projects {
        let Some(text) = read(&p) else { continue };
        let ext = p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
        let dir = p.parent().unwrap_or(&root).to_path_buf();
        if ext == "vcxproj" {
            c.ide("Visual Studio");
            let sources: Vec<String> = tags(&text, "ClCompile").iter().filter_map(|t| attr(t, "Include")).map(|s| abs(&dir, &s.replace('\\', "/")).display().to_string()).collect();
            if !sources.is_empty() {
                let cpp = sources.iter().any(|s| !s.to_lowercase().ends_with(".c"));
                c.run(RunConfig { name: stem(&p), kind: "cpp".into(), program: Some(if cpp { "g++" } else { "gcc" }.into()), sources, cwd: Some(dir.display().to_string()), from: "Visual Studio".into(), ..Default::default() });
            }
            continue;
        }
        if !c.out.ides.iter().any(|i| i == "Visual Studio") {
            c.ide(".NET");
        }
        let out_type = element_text(&text, "OutputType").unwrap_or_default().to_lowercase();
        let web = text.contains("Microsoft.NET.Sdk.Web") || text.contains("Microsoft.NET.Sdk.BlazorWebAssembly");
        let exe = out_type == "exe" || out_type == "winexe" || web;
        if exe {
            c.run(RunConfig {
                name: if many { stem(&p) } else { format!("{} (dotnet)", stem(&p)) },
                kind: "dotnet".into(),
                program: Some(p.display().to_string()),
                cwd: Some(dir.display().to_string()),
                from: "Visual Studio".into(),
                ..Default::default()
            });
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Dev-C++ and Code::Blocks
// ---------------------------------------------------------------------------------------------

fn is_c_source(p: &str) -> bool {
    let l = p.to_lowercase();
    [".c", ".cpp", ".cc", ".cxx", ".c++"].iter().any(|e| l.ends_with(e))
}

fn devcpp(c: &mut Ctx) {
    let root = c.root.clone();
    for dev in files_with_ext(&root, &["dev"]) {
        let Some(text) = read(&dev) else { continue };
        let ini = parse_ini(&text);
        let Some(proj) = ini.get("Project") else { continue };
        c.ide("Dev-C++");
        let dir = dev.parent().unwrap_or(&root).to_path_buf();
        let name = proj.get("Name").cloned().unwrap_or_else(|| stem(&dev));
        let is_cpp = proj.get("IsCpp").map(|v| v == "1").unwrap_or(true);
        let sources: Vec<String> = ini
            .iter()
            .filter(|(k, _)| k.starts_with("Unit"))
            .filter_map(|(_, u)| u.get("FileName"))
            .filter(|f| is_c_source(f))
            .map(|f| abs(&dir, &f.replace('\\', "/")).display().to_string())
            .collect();
        let split = |k: &str| -> Vec<String> { proj.get(k).map(|v| v.split("_@@_").flat_map(split_args).filter(|s| !s.is_empty()).collect()).unwrap_or_default() };
        let mut flags = split(if is_cpp { "CppCompiler" } else { "Compiler" });
        flags.extend(split("Linker"));
        // Dev-C++ "Type": 0 = Win32 GUI, 1 = console
        if proj.get("Type").map(|t| t == "0").unwrap_or(false) {
            flags.push("-mwindows".into());
        }
        if c.out.name.is_none() {
            c.out.name = Some(name.clone());
        }
        c.run(RunConfig { name, kind: "cpp".into(), program: Some(if is_cpp { "g++" } else { "gcc" }.into()), sources, flags, cwd: Some(dir.display().to_string()), from: "Dev-C++".into(), ..Default::default() });
    }
}

fn codeblocks(c: &mut Ctx) {
    let root = c.root.clone();
    for cbp in files_with_ext(&root, &["cbp"]) {
        let Some(text) = read(&cbp) else { continue };
        c.ide("Code::Blocks");
        let dir = cbp.parent().unwrap_or(&root).to_path_buf();
        let name = tags(&text, "Option").iter().find_map(|t| attr(t, "title")).unwrap_or_else(|| stem(&cbp));
        let sources: Vec<String> = tags(&text, "Unit").iter().filter_map(|t| attr(t, "filename")).filter(|f| is_c_source(f)).map(|f| abs(&dir, &f).display().to_string()).collect();
        let mut flags: Vec<String> = vec![];
        let mut add = |v: Vec<String>| {
            for f in v {
                if !flags.contains(&f) {
                    flags.push(f);
                }
            }
        };
        // Only the first build target's options plus the project-wide ones.
        for (_, inner) in elements(&text, "Compiler") {
            add(tags(&inner, "Add").iter().filter_map(|t| attr(t, "option").or_else(|| attr(t, "directory").map(|d| format!("-I{d}")))).flat_map(|s| split_args(&s)).collect());
        }
        for (_, inner) in elements(&text, "Linker") {
            add(tags(&inner, "Add")
                .iter()
                .filter_map(|t| {
                    attr(t, "option").or_else(|| attr(t, "library").map(|l| if l.contains('/') || l.contains('\\') || l.contains('.') { l } else { format!("-l{l}") })).or_else(|| attr(t, "directory").map(|d| format!("-L{d}")))
                })
                .flat_map(|s| split_args(&s))
                .collect());
        }
        let cpp = sources.iter().any(|s| !s.to_lowercase().ends_with(".c"));
        if c.out.name.is_none() {
            c.out.name = Some(name.clone());
        }
        c.run(RunConfig { name, kind: "cpp".into(), program: Some(if cpp { "g++" } else { "gcc" }.into()), sources, flags, cwd: Some(dir.display().to_string()), from: "Code::Blocks".into(), ..Default::default() });
    }
}

// ---------------------------------------------------------------------------------------------
// BlueJ
// ---------------------------------------------------------------------------------------------

fn bluej(c: &mut Ctx) {
    let root = c.root.clone();
    let pkg = ["package.bluej", "bluej.pkg"].iter().map(|f| root.join(f)).find(|p| p.is_file());
    let Some(pkg) = pkg else { return };
    c.ide("BlueJ");
    c.src(root.clone());
    let props = read(&pkg).map(|t| parse_props(&t)).unwrap_or_default();
    let mut classes: Vec<String> = props.iter().filter(|(k, _)| k.starts_with("target") && k.ends_with(".name")).map(|(_, v)| v.clone()).collect();
    classes.sort();
    if c.out.main_class.is_none() {
        c.out.main_class = classes.into_iter().find(|n| has_main(&root.join(format!("{n}.java"))));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jsonc_parses() {
        let v = jsonc("{ // c\n \"a\": [1,2,], /* x */ \"b\": \"//not\", }").unwrap();
        assert_eq!(v["b"], "//not");
        assert_eq!(v["a"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn args_split() {
        assert_eq!(split_args(r#"-Xmx1g "a b" 'c d' e"#), vec!["-Xmx1g", "a b", "c d", "e"]);
    }

    #[test]
    fn props_parse() {
        let p = parse_props("a=1\nb = x\\\n  y\n# c\nc\\:d=e\\:f\n");
        assert_eq!(p["a"], "1");
        assert_eq!(p["b"], "xy");
        assert_eq!(p["c:d"], "e:f");
    }

    fn fixture(name: &str, files: &[(&str, &str)]) -> PathBuf {
        let d = std::env::temp_dir().join(format!("puirkle-import-{name}"));
        let _ = fs::remove_dir_all(&d);
        for (p, body) in files {
            let f = d.join(p);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, body).unwrap();
        }
        d
    }

    #[test]
    fn eclipse_project() {
        let d = fixture("eclipse", &[
            (".project", "<projectDescription><name>Demo</name><natures><nature>org.eclipse.jdt.core.javanature</nature></natures></projectDescription>"),
            (".classpath", r#"<classpath><classpathentry kind="src" path="src"/><classpathentry kind="src" path="test"><attributes><attribute name="test" value="true"/></attributes></classpathentry><classpathentry kind="lib" path="lib/a.jar"/><classpathentry kind="output" path="bin"/></classpath>"#),
            ("src/Main.java", "class Main{}"),
            ("test/T.java", ""),
            ("lib/a.jar", ""),
            (".settings/org.eclipse.jdt.core.prefs", "org.eclipse.jdt.core.compiler.source=17\n"),
            ("Run Main.launch", r#"<launchConfiguration type="org.eclipse.jdt.launching.localJavaApplication"><stringAttribute key="org.eclipse.jdt.launching.MAIN_TYPE" value="app.Main"/><stringAttribute key="org.eclipse.jdt.launching.PROGRAM_ARGUMENTS" value="a &quot;b c&quot;"/></launchConfiguration>"#),
        ]);
        let p = scan(&d.display().to_string());
        assert_eq!(p.ides, vec!["Eclipse"]);
        assert_eq!(p.source_dirs, vec!["src"]);
        assert_eq!(p.test_dirs, vec!["test"]);
        assert_eq!(p.libraries.len(), 1);
        assert_eq!(p.output_dir.as_deref(), Some("bin"));
        assert_eq!(p.java_version.as_deref(), Some("17"));
        assert_eq!(p.run_configs[0].args, vec!["a", "b c"]);
        assert_eq!(p.main_class.as_deref(), Some("app.Main"));
    }

    #[test]
    fn intellij_project() {
        let d = fixture("idea", &[
            (".idea/misc.xml", r#"<project><component name="ProjectRootManager" version="2" languageLevel="JDK_1_8" project-jdk-name="1.8"><output url="file://$PROJECT_DIR$/out" /></component></project>"#),
            (".idea/modules.xml", r#"<project><component name="ProjectModuleManager"><modules><module fileurl="file://$PROJECT_DIR$/Demo.iml" filepath="$PROJECT_DIR$/Demo.iml" /></modules></component></project>"#),
            ("Demo.iml", r#"<module type="JAVA_MODULE"><component name="NewModuleRootManager"><content url="file://$MODULE_DIR$"><sourceFolder url="file://$MODULE_DIR$/src" isTestSource="false" /></content><orderEntry type="module-library"><library><CLASSES><root url="jar://$MODULE_DIR$/lib/x.jar!/" /></CLASSES><SOURCES /></library></orderEntry></component></module>"#),
            ("src/A.java", ""),
            ("lib/x.jar", ""),
            (".idea/runConfigurations/Main.xml", r#"<component name="ProjectRunConfigurationManager"><configuration name="Main" type="Application" factoryName="Application"><option name="MAIN_CLASS_NAME" value="com.x.Main" /><option name="VM_PARAMETERS" value="-Xmx1g" /></configuration></component>"#),
        ]);
        let p = scan(&d.display().to_string());
        assert_eq!(p.ides, vec!["IntelliJ IDEA"]);
        assert_eq!(p.source_dirs, vec!["src"]);
        assert_eq!(p.libraries.len(), 1, "{:?}", p.warnings);
        assert_eq!(p.java_version.as_deref(), Some("1.8"));
        assert_eq!(p.output_dir.as_deref(), Some("out"));
        assert_eq!(p.run_configs[0].vm_args, vec!["-Xmx1g"]);
    }

    #[test]
    fn vscode_netbeans_devcpp() {
        let d = fixture("mixed", &[
            (".vscode/settings.json", "{ \"java.project.sourcePaths\": [\"src\"], // c\n \"java.project.referencedLibraries\": [\"lib/**/*.jar\",], }"),
            (".vscode/launch.json", "{\"configurations\":[{\"type\":\"java\",\"name\":\"App\",\"request\":\"launch\",\"mainClass\":\"p.App\",\"args\":\"1 2\"},{\"type\":\"python\",\"name\":\"Cur\",\"request\":\"launch\",\"program\":\"${file}\"}]}"),
            (".vscode/tasks.json", "{\"tasks\":[{\"label\":\"build\",\"type\":\"shell\",\"command\":\"make\",\"args\":[\"all\"]}]}"),
            ("src/A.java", ""),
            ("lib/deep/y.jar", ""),
            ("nbproject/project.properties", "src.dir=src\nmain.class=p.App\nfile.reference.z.jar=lib/deep/y.jar\njavac.classpath=\\\n    ${file.reference.z.jar}:\\\n    ${libs.junit.classpath}\n"),
            ("game.dev", "[Project]\nName=Game\nIsCpp=1\nLinker=-lm_@@_\n[Unit1]\nFileName=main.cpp\n[Unit2]\nFileName=util.h\n"),
            ("main.cpp", ""),
        ]);
        let p = scan(&d.display().to_string());
        assert_eq!(p.ides, vec!["VS Code", "NetBeans", "Dev-C++"]);
        assert_eq!(p.libraries.len(), 1);
        let names: Vec<&str> = p.run_configs.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, vec!["App", "build", "App (NetBeans)", "Game"]);
        assert_eq!(p.run_configs[1].shell, true);
        assert_eq!(p.run_configs[3].sources.len(), 1);
        assert_eq!(p.run_configs[3].flags, vec!["-lm"]);
        assert!(p.warnings.iter().any(|w| w.contains("libs.junit")));
    }

    #[test]
    fn xml_helpers() {
        let x = r#"<classpath><classpathentry kind="src" path="src"/><classpathentry kind="lib" path="lib/a.jar"><attributes><attribute name="test" value="true"/></attributes></classpathentry></classpath>"#;
        let e = elements(x, "classpathentry");
        assert_eq!(e.len(), 2);
        assert_eq!(attr(&e[1].0, "path").as_deref(), Some("lib/a.jar"));
        assert!(e[1].1.contains("test"));
    }
}
