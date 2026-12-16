//! Project detection, templates and Java build helpers.
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct ProjectInfo {
    /// Build systems/markers found at the root, e.g. ["maven"], ["cargo"], ["npm"].
    kinds: Vec<String>,
    /// Java source roots (relative to root).
    java_src_dirs: Vec<String>,
    /// Wrapper scripts or tools available (absolute paths).
    maven: Option<String>,
    gradle: Option<String>,
    /// Extra jars/class folders (absolute) imported from another IDE's project files.
    libraries: Vec<String>,
    /// Other IDEs whose project files were found, e.g. ["Eclipse", "IntelliJ IDEA"].
    imported_from: Vec<String>,
    /// Everything the importer found (run configurations, main class, Java level, ...).
    imported: Option<crate::importer::ImportedProject>,
}

fn exists(root: &Path, rel: &str) -> bool {
    root.join(rel).exists()
}

#[tauri::command]
pub fn detect_project(root: String) -> ProjectInfo {
    let r = Path::new(&root);
    let mut kinds = vec![];
    for (marker, kind) in [
        ("pom.xml", "maven"),
        ("build.gradle", "gradle"),
        ("build.gradle.kts", "gradle"),
        ("Cargo.toml", "cargo"),
        ("package.json", "npm"),
        ("go.mod", "go"),
        ("pyproject.toml", "python"),
        ("requirements.txt", "python"),
        ("CMakeLists.txt", "cmake"),
        ("Makefile", "make"),
    ] {
        if exists(r, marker) && !kinds.contains(&kind.to_string()) {
            kinds.push(kind.to_string());
        }
    }
    let imported = crate::importer::scan(&root);
    let mut java_src_dirs: Vec<String> = vec![];
    for d in imported.source_dirs.iter().chain(imported.test_dirs.iter()) {
        if !java_src_dirs.iter().any(|x| x.eq_ignore_ascii_case(d)) {
            java_src_dirs.push(d.clone());
        }
    }
    if java_src_dirs.is_empty() {
        for d in ["src/main/java", "src/test/java", "src/main/kotlin"] {
            if exists(r, d) {
                java_src_dirs.push(d.to_string());
            }
        }
    }
    if java_src_dirs.is_empty() {
        if exists(r, "src") {
            java_src_dirs.push("src".into());
        } else {
            java_src_dirs.push(".".into());
        }
    }
    // Plain `lib/` folders are on the classpath of simple (non Maven/Gradle) projects.
    let mut libraries = imported.libraries.clone();
    if !kinds.iter().any(|k| k == "maven" || k == "gradle") {
        if let Ok(rd) = fs::read_dir(r.join("lib")) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().map(|x| x.eq_ignore_ascii_case("jar")).unwrap_or(false) {
                    let s = p.display().to_string();
                    if !libraries.iter().any(|l| l.eq_ignore_ascii_case(&s)) {
                        libraries.push(s);
                    }
                }
            }
        }
    }
    let wrapper = |names: &[&str], tool: &str| -> Option<String> {
        for n in names {
            let p = r.join(n);
            if p.is_file() {
                return Some(p.display().to_string());
            }
        }
        crate::util::find_tool(tool).map(|p| p.display().to_string())
    };
    let win = cfg!(windows);
    ProjectInfo {
        maven: wrapper(if win { &["mvnw.cmd"] } else { &["mvnw"] }, "mvn"),
        gradle: wrapper(if win { &["gradlew.bat"] } else { &["gradlew"] }, "gradle"),
        kinds,
        java_src_dirs,
        libraries,
        imported_from: imported.ides.clone(),
        imported: if imported.ides.is_empty() { None } else { Some(imported) },
    }
}

fn java_files(root: &Path, src_dirs: &[String]) -> Vec<PathBuf> {
    let mut out = vec![];
    for d in src_dirs {
        let base = root.join(d);
        for e in ignore::WalkBuilder::new(&base).hidden(false).require_git(false).build().flatten() {
            let p = e.path();
            if p.extension().map(|x| x == "java").unwrap_or(false) {
                let s = p.to_string_lossy();
                if !s.contains("\\out\\") && !s.contains("/out/") && !s.contains("\\target\\") && !s.contains("/target/") {
                    out.push(p.to_path_buf());
                }
            }
        }
    }
    out
}

/// Writes a javac @argfile listing every Java source. Returns the number of files.
#[tauri::command]
pub fn write_java_sources(root: String, src_dirs: Vec<String>, out_file: String) -> Result<usize, String> {
    let files = java_files(Path::new(&root), &src_dirs);
    let body: String = files
        .iter()
        .map(|p| format!("\"{}\"\n", p.display().to_string().replace('\\', "/")))
        .collect();
    if let Some(parent) = Path::new(&out_file).parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&out_file, body).map_err(|e| e.to_string())?;
    Ok(files.len())
}

#[derive(Serialize)]
pub struct MainClass {
    class_name: String,
    path: String,
    line: usize,
}

/// Find runnable Java classes (classic `static void main` and Java 25 instance/compact `void main()`).
#[tauri::command]
pub fn find_java_mains(root: String, src_dirs: Vec<String>) -> Vec<MainClass> {
    let pkg_re = Regex::new(r"(?m)^\s*package\s+([\w.]+)\s*;").unwrap();
    let main_re = Regex::new(r"(?m)^[ \t]*(?:public\s+)?(?:static\s+)?void\s+main\s*\(\s*(?:(?:final\s+)?String\s*(?:\[\]|\.\.\.)\s*\w+\s*(?:\[\])?)?\s*\)").unwrap();
    let mut out = vec![];
    for p in java_files(Path::new(&root), &src_dirs) {
        let Ok(text) = fs::read_to_string(&p) else { continue };
        if let Some(m) = main_re.find(&text) {
            let stem = p.file_stem().unwrap_or_default().to_string_lossy().to_string();
            let class_name = match pkg_re.captures(&text) {
                Some(c) => format!("{}.{}", &c[1], stem),
                None => stem,
            };
            let line = text[..m.start()].matches('\n').count() + 1;
            out.push(MainClass { class_name, path: p.display().to_string(), line });
        }
    }
    out
}

fn write(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    let p = root.join(rel);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(p, content).map_err(|e| e.to_string())
}

/// Lower-case, dash-separated name for package.json / project files.
fn slug(name: &str) -> String {
    let s: String = name.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let s = s.trim_matches('-').to_string();
    if s.is_empty() { "app".into() } else { s }
}

/// Create a new project from a template. Returns the project folder.
#[tauri::command]
pub fn new_project(parent: String, name: String, template: String, package: Option<String>, java_version: Option<u32>) -> Result<String, String> {
    if name.trim().is_empty() || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("Invalid project name".into());
    }
    let root = Path::new(&parent).join(&name);
    if root.exists() && fs::read_dir(&root).map(|mut d| d.next().is_some()).unwrap_or(false) {
        return Err(format!("{} already exists and is not empty", root.display()));
    }
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let pkg = package.filter(|p| !p.trim().is_empty()).unwrap_or_else(|| "com.example".into());
    let pkg_path = pkg.replace('.', "/");
    // Java version the user picked for this project (Maven / Gradle build files use it).
    let jv = java_version.filter(|v| *v >= 8).unwrap_or(21);
    let maven_java = if jv == 8 {
        "<maven.compiler.source>1.8</maven.compiler.source>\n    <maven.compiler.target>1.8</maven.compiler.target>".to_string()
    } else {
        format!("<maven.compiler.release>{jv}</maven.compiler.release>")
    };
    let java_main = format!(
        "package {pkg};\n\npublic class Main {{\n    public static void main(String[] args) {{\n        System.out.println(\"Hello from {name}!\");\n    }}\n}}\n"
    );
    match template.as_str() {
        "java" => {
            write(&root, &format!("src/{pkg_path}/Main.java"), &java_main)?;
            write(&root, ".gitignore", "out/\nbin/\n*.class\n")?;
        }
        "maven" => {
            let artifact = name.to_lowercase().replace(' ', "-");
            write(&root, "pom.xml", &format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>{pkg}</groupId>
  <artifactId>{artifact}</artifactId>
  <version>1.0-SNAPSHOT</version>
  <properties>
    {maven_java}
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
</project>
"#))?;
            write(&root, &format!("src/main/java/{pkg_path}/Main.java"), &java_main)?;
            write(&root, &format!("src/test/java/{pkg_path}/MainTest.java"), &format!(
                "package {pkg};\n\nimport org.junit.jupiter.api.Test;\nimport static org.junit.jupiter.api.Assertions.*;\n\nclass MainTest {{\n    @Test\n    void works() {{\n        assertEquals(2, 1 + 1);\n    }}\n}}\n"))?;
            write(&root, ".gitignore", "target/\nout/\n")?;
        }
        "gradle" => {
            let artifact = name.to_lowercase().replace(' ', "-");
            write(&root, "settings.gradle", &format!("rootProject.name = '{artifact}'
"))?;
            write(&root, "build.gradle", &format!(r#"plugins {{
    id 'application'
}}

group = '{pkg}'
version = '1.0-SNAPSHOT'

repositories {{
    mavenCentral()
}}

dependencies {{
    testImplementation platform('org.junit:junit-bom:5.11.4')
    testImplementation 'org.junit.jupiter:junit-jupiter'
    testRuntimeOnly 'org.junit.platform:junit-platform-launcher'
}}

java {{
    toolchain {{
        languageVersion = JavaLanguageVersion.of({jv})
    }}
}}

application {{
    mainClass = '{pkg}.Main'
}}

run {{
    standardInput = System.in
}}

tasks.withType(JavaCompile).configureEach {{
    options.encoding = 'UTF-8'
}}

test {{
    useJUnitPlatform()
}}
"#))?;
            write(&root, &format!("src/main/java/{pkg_path}/Main.java"), &java_main)?;
            write(&root, &format!("src/test/java/{pkg_path}/MainTest.java"), &format!(
                "package {pkg};

import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class MainTest {{
    @Test
    void works() {{
        assertEquals(2, 1 + 1);
    }}
}}
"))?;
            write(&root, "src/main/resources/.gitkeep", "")?;
            write(&root, ".gitignore", ".gradle/
build/
out/
")?;
        }
        "kotlin" => {
            write(&root, "src/Main.kt", &format!("fun main() {{
    println(\"Hello from {name}!\")
}}
"))?;
            write(&root, ".gitignore", "out/
*.jar
")?;
        }
        "python" => {
            write(&root, "main.py", &format!("def main() -> None:\n    print(\"Hello from {name}!\")\n\n\nif __name__ == \"__main__\":\n    main()\n"))?;
            write(&root, ".gitignore", "__pycache__/\n.venv/\n")?;
        }
        "node" => {
            write(&root, "package.json", &format!("{{\n  \"name\": \"{}\",\n  \"version\": \"1.0.0\",\n  \"type\": \"module\",\n  \"main\": \"index.js\",\n  \"scripts\": {{ \"start\": \"node index.js\" }}\n}}\n", name.to_lowercase().replace(' ', "-")))?;
            write(&root, "index.js", &format!("console.log(\"Hello from {name}!\");\n"))?;
            write(&root, ".gitignore", "node_modules/\n")?;
        }
        "rust" => {
            write(&root, "Cargo.toml", &format!("[package]\nname = \"{}\"\nversion = \"0.1.0\"\nedition = \"2021\"\n\n[dependencies]\n", name.to_lowercase().replace([' ', '-'], "_")))?;
            write(&root, "src/main.rs", &format!("fn main() {{\n    println!(\"Hello from {name}!\");\n}}\n"))?;
            write(&root, ".gitignore", "target/\n")?;
        }
        "go" => {
            write(&root, "go.mod", &format!("module {}\n\ngo 1.22\n", name.to_lowercase().replace(' ', "-")))?;
            write(&root, "main.go", &format!("package main\n\nimport \"fmt\"\n\nfunc main() {{\n\tfmt.Println(\"Hello from {name}!\")\n}}\n"))?;
        }
        "c" => {
            write(&root, "main.c", &format!("#include <stdio.h>\n\nint main(void) {{\n    printf(\"Hello from {name}!\\n\");\n    return 0;\n}}\n"))?;
        }
        "cpp" => {
            write(&root, "main.cpp", &format!("#include <iostream>\n\nint main() {{\n    std::cout << \"Hello from {name}!\" << std::endl;\n    return 0;\n}}\n"))?;
        }
        "web" => {
            write(&root, "index.html", &format!("<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <title>{name}</title>\n  <link rel=\"stylesheet\" href=\"style.css\">\n</head>\n<body>\n  <h1>Hello from {name}!</h1>\n  <script src=\"script.js\"></script>\n</body>\n</html>\n"))?;
            write(&root, "style.css", "body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n")?;
            write(&root, "script.js", "console.log(\"ready\");\n")?;
        }
        "typescript" => {
            write(&root, "main.ts", &format!("function greet(name: string): string {{\n  return `Hello from ${{name}}!`;\n}}\n\nconsole.log(greet(\"{name}\"));\n"))?;
            write(&root, "tsconfig.json", "{\n  \"compilerOptions\": {\n    \"target\": \"ES2022\",\n    \"module\": \"ESNext\",\n    \"moduleResolution\": \"Bundler\",\n    \"strict\": true\n  }\n}\n")?;
            write(&root, ".gitignore", "node_modules/\ndist/\n")?;
        }
        "react" => {
            let pkg_name = slug(&name);
            write(&root, "package.json", &format!(r#"{{
  "name": "{pkg_name}",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {{
    "dev": "vite",
    "build": "vite build"
  }},
  "dependencies": {{
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  }},
  "devDependencies": {{
    "@vitejs/plugin-react": "^5.0.0",
    "vite": "^7.0.0"
  }}
}}
"#))?;
            write(&root, "vite.config.js", "import { defineConfig } from \"vite\";\nimport react from \"@vitejs/plugin-react\";\n\nexport default defineConfig({ plugins: [react()] });\n")?;
            write(&root, "index.html", &format!("<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <title>{name}</title>\n</head>\n<body>\n  <div id=\"root\"></div>\n  <script type=\"module\" src=\"/src/main.jsx\"></script>\n</body>\n</html>\n"))?;
            write(&root, "src/main.jsx", "import { createRoot } from \"react-dom/client\";\nimport App from \"./App.jsx\";\n\ncreateRoot(document.getElementById(\"root\")).render(<App />);\n")?;
            write(&root, "src/App.jsx", &format!("import {{ useState }} from \"react\";\n\nexport default function App() {{\n  const [count, setCount] = useState(0);\n  return (\n    <main>\n      <h1>Hello from {name}!</h1>\n      <button onClick={{() => setCount(count + 1)}}>Clicked {{count}} times</button>\n    </main>\n  );\n}}\n"))?;
            write(&root, ".gitignore", "node_modules/\ndist/\n")?;
        }
        "vue" => {
            let pkg_name = slug(&name);
            write(&root, "package.json", &format!(r#"{{
  "name": "{pkg_name}",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {{
    "dev": "vite",
    "build": "vite build"
  }},
  "dependencies": {{
    "vue": "^3.5.0"
  }},
  "devDependencies": {{
    "@vitejs/plugin-vue": "^6.0.0",
    "vite": "^7.0.0"
  }}
}}
"#))?;
            write(&root, "vite.config.js", "import { defineConfig } from \"vite\";\nimport vue from \"@vitejs/plugin-vue\";\n\nexport default defineConfig({ plugins: [vue()] });\n")?;
            write(&root, "index.html", &format!("<!doctype html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"utf-8\">\n  <title>{name}</title>\n</head>\n<body>\n  <div id=\"app\"></div>\n  <script type=\"module\" src=\"/src/main.js\"></script>\n</body>\n</html>\n"))?;
            write(&root, "src/main.js", "import { createApp } from \"vue\";\nimport App from \"./App.vue\";\n\ncreateApp(App).mount(\"#app\");\n")?;
            write(&root, "src/App.vue", &format!("<script setup>\nimport {{ ref }} from \"vue\";\n\nconst count = ref(0);\n</script>\n\n<template>\n  <main>\n    <h1>Hello from {name}!</h1>\n    <button @click=\"count++\">Clicked {{{{ count }}}} times</button>\n  </main>\n</template>\n"))?;
            write(&root, ".gitignore", "node_modules/\ndist/\n")?;
        }
        "csharp" => {
            // Target the newest installed SDK, so the project runs without a separate runtime.
            let major = crate::util::find_tool("dotnet")
                .and_then(|d| crate::util::hidden_command(&d.to_string_lossy()).arg("--version").output().ok())
                .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().split('.').next().and_then(|m| m.parse::<u32>().ok()))
                .unwrap_or(8);
            let proj = slug(&name).replace('-', "_");
            write(&root, &format!("{proj}.csproj"), &format!("<Project Sdk=\"Microsoft.NET.Sdk\">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net{major}.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n"))?;
            write(&root, "Program.cs", &format!("Console.WriteLine(\"Hello from {name}!\");\n"))?;
            write(&root, ".gitignore", "bin/\nobj/\n")?;
        }
        "php" => {
            write(&root, "index.php", &format!("<?php\n\nfunction greet(string $name): string\n{{\n    return \"Hello from $name!\";\n}}\n\necho greet(\"{name}\") . PHP_EOL;\n"))?;
        }
        "ruby" => {
            write(&root, "main.rb", &format!("def greet(name)\n  \"Hello from #{{name}}!\"\nend\n\nputs greet(\"{name}\")\n"))?;
        }
        "lua" => {
            write(&root, "main.lua", &format!("local function greet(name)\n  return \"Hello from \" .. name .. \"!\"\nend\n\nprint(greet(\"{name}\"))\n"))?;
        }
        "shell" => {
            write(&root, "main.sh", &format!("#!/usr/bin/env bash\nset -euo pipefail\n\nname=\"{name}\"\necho \"Hello from $name!\"\n"))?;
        }
        "powershell" => {
            write(&root, "main.ps1", &format!("$name = '{}'\nWrite-Output \"Hello from $name!\"\n", name.replace('\'', "''")))?;
        }
        "sql" => {
            write(&root, "main.sql", "-- Runs with SQLite. The database is saved next to this file as main.db.\nDROP TABLE IF EXISTS pets;\nCREATE TABLE pets (\n  id   INTEGER PRIMARY KEY,\n  name TEXT NOT NULL,\n  kind TEXT NOT NULL\n);\n\nINSERT INTO pets (name, kind) VALUES\n  ('Milo', 'cat'),\n  ('Rex', 'dog'),\n  ('Bubbles', 'fish');\n\nSELECT * FROM pets ORDER BY name;\n")?;
            write(&root, ".gitignore", "*.db\n")?;
        }
        "r" => {
            write(&root, "main.R", &format!("greet <- function(name) paste0(\"Hello from \", name, \"!\")\n\nprint(greet(\"{name}\"))\n\nscores <- c(72, 88, 95, 64)\ncat(\"Average score:\", mean(scores), \"\\n\")\n"))?;
        }
        "swift" => {
            write(&root, "main.swift", &format!("func greet(_ name: String) -> String {{\n    return \"Hello from \\(name)!\"\n}}\n\nprint(greet(\"{name}\"))\n"))?;
        }
        other if other.starts_with("discord-") => {
            crate::discord::write_template(&root, other, &name, &pkg, write)?;
            // JDA needs Java 17 or newer.
            let gradle = root.join("build.gradle");
            if let (Some(v), Ok(text)) = (java_version, fs::read_to_string(&gradle)) {
                let _ = fs::write(&gradle, text.replace("JavaLanguageVersion.of(21)", &format!("JavaLanguageVersion.of({})", v.max(17))));
            }
        }
        other => return Err(format!("Unknown template {other}")),
    }
    Ok(root.display().to_string())
}

#[derive(Serialize)]
pub struct ToolStatus {
    name: String,
    path: Option<String>,
}

/// Which runtimes/compilers are available, for run configurations and the "Setup" view.
#[tauri::command]
pub fn detect_tools() -> Vec<ToolStatus> {
    ["java", "javac", "python", "py", "node", "npm", "cargo", "rustc", "go", "gcc", "g++", "clang", "clang++", "cl", "dotnet", "php", "ruby", "lua", "git", "mvn", "gradle", "kotlinc", "deno", "bun",
     "sqlite3", "Rscript", "swift", "mongosh"]
        .iter()
        .map(|n| ToolStatus { name: n.to_string(), path: crate::util::find_tool(n).map(|p| p.display().to_string()) })
        .collect()
}
