//! New Minecraft mod and plugin projects, from the newest official templates:
//! Fabric (FabricMC/fabric-example-mod), NeoForge (NeoForgeMDKs), Forge (the Forge MDK),
//! and Paper / Spigot plugins (generated, with the Gradle wrapper and a test-server task).
//! The template's example names (com.example, modid / examplemod, ExampleMod) become yours.
use crate::runtimes::{download, fetch_json, fetch_text, run, sys};
use crate::util::tools_dir;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Emitter;

fn progress(app: &tauri::AppHandle, line: &str) {
    #[derive(Serialize, Clone)]
    struct P<'a> {
        line: &'a str,
    }
    let _ = app.emit("mc-progress", P { line });
}

/// Sort key for versions like 1.21.11, 26.4 or 26.1.2.
fn vkey(v: &str) -> Vec<u32> {
    v.split(|c: char| !c.is_ascii_digit()).filter(|s| !s.is_empty()).map(|s| s.parse().unwrap_or(0)).collect()
}

/// `my-cool mod` → `my_cool_mod` (Minecraft mod ids: lower case, digits, underscores, starts with a letter).
fn mod_id(name: &str) -> String {
    let mut s: String = name.trim().to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
    while s.contains("__") {
        s = s.replace("__", "_");
    }
    let s = s.trim_matches('_').to_string();
    let s = if s.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) { s } else { format!("mod_{s}") };
    s.chars().take(63).collect()
}

/// `my cool mod` → `MyCoolMod`.
fn class_name(name: &str) -> String {
    let s: String = name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut c = w.chars();
            c.next().map(|f| f.to_ascii_uppercase().to_string() + c.as_str()).unwrap_or_default()
        })
        .collect();
    let s = if s.chars().next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) { s } else { format!("Mod{s}") };
    if s.ends_with("Mod") || s.ends_with("Plugin") { s } else { format!("{s}Mod") }
}

#[derive(Serialize)]
pub struct McInfo {
    /// Minecraft version the template is for.
    pub minecraft: String,
    /// Main class file, relative to the project.
    pub main_file: String,
}

/// Download an archive and put its content (without the single top folder) in `target`.
fn fetch_archive(url: &str, target: &Path) -> Result<(), String> {
    let dl = tools_dir().join("downloads");
    fs::create_dir_all(&dl).map_err(|e| e.to_string())?;
    let zip = dl.join("mc-template.zip");
    download(url, &zip)?;
    let staging = tools_dir().join("_extract_mc");
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    run(&sys("tar"), &["-xf", &zip.display().to_string(), "-C", &staging.display().to_string()])?;
    let _ = fs::remove_file(&zip);
    crate::runtimes::place(&staging, target)?;
    let _ = fs::remove_dir_all(&staging);
    Ok(())
}

/// Rewrite every text file and path in `root`, applying `subs` in order.
fn rename_all(root: &Path, subs: &[(String, String)]) -> Result<(), String> {
    let mut files: Vec<(String, Vec<u8>)> = vec![];
    for e in walkdir(root) {
        let rel = e.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
        let bytes = fs::read(&e).map_err(|x| x.to_string())?;
        files.push((rel, bytes));
    }
    let apply = |s: &str, slash: bool| -> String {
        let mut out = s.to_string();
        for (a, b) in subs {
            let (a, b) = if slash { (a.replace('.', "/"), b.replace('.', "/")) } else { (a.clone(), b.clone()) };
            out = out.replace(&a, &b);
        }
        out
    };
    for (rel, _) in &files {
        let _ = fs::remove_file(root.join(rel));
    }
    for (rel, bytes) in files {
        let text_ext = [".java", ".json", ".gradle", ".properties", ".toml", ".yml", ".yaml", ".md", ".txt", ".kts", ".mcmeta", ".cfg"];
        let new_rel = apply(&rel, true);
        let data = if text_ext.iter().any(|x| rel.ends_with(x)) {
            match String::from_utf8(bytes) {
                Ok(s) => apply(&s, false).into_bytes(),
                Err(e) => e.into_bytes(),
            }
        } else {
            bytes
        };
        let p = root.join(&new_rel);
        if let Some(d) = p.parent() {
            fs::create_dir_all(d).map_err(|e| e.to_string())?;
        }
        fs::write(&p, data).map_err(|e| e.to_string())?;
    }
    remove_empty_dirs(root);
    Ok(())
}

fn walkdir(root: &Path) -> Vec<PathBuf> {
    let mut out = vec![];
    let mut stack = vec![root.to_path_buf()];
    while let Some(d) = stack.pop() {
        if let Ok(rd) = fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_dir() {
                    if p.file_name().map(|n| n == ".git").unwrap_or(false) {
                        continue;
                    }
                    stack.push(p);
                } else {
                    out.push(p);
                }
            }
        }
    }
    out
}

fn remove_empty_dirs(dir: &Path) {
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.path().is_dir() {
                remove_empty_dirs(&e.path());
                let _ = fs::remove_dir(e.path()); // only succeeds when empty
            }
        }
    }
}

fn newest_neoforge_mdk() -> Result<String, String> {
    let repos = fetch_json("https://api.github.com/orgs/NeoForgeMDKs/repos?per_page=100")?;
    repos
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| r["name"].as_str())
        .filter(|n| n.starts_with("MDK-") && n.ends_with("-ModDevGradle"))
        .max_by_key(|n| vkey(n))
        .map(String::from)
        .ok_or_else(|| "couldn't find the NeoForge MDK".into())
}

fn newest_forge() -> Result<(String, String), String> {
    let p = fetch_json("https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json")?;
    let promos = p["promos"].as_object().ok_or("couldn't read Forge versions")?;
    let mc = promos.keys().filter_map(|k| k.strip_suffix("-latest")).max_by_key(|v| vkey(v)).ok_or("no Forge versions")?.to_string();
    let forge = promos
        .get(&format!("{mc}-recommended"))
        .or_else(|| promos.get(&format!("{mc}-latest")))
        .and_then(Value::as_str)
        .ok_or("no Forge build")?
        .to_string();
    Ok((mc, forge))
}

fn newest_paper() -> Result<(String, String), String> {
    let v = fetch_json("https://fill.papermc.io/v3/projects/paper")?;
    let mc = v["versions"].as_object().and_then(|o| o.keys().max_by_key(|k| vkey(k)).cloned()).ok_or("couldn't read Paper versions")?;
    let meta = fetch_text("https://repo.papermc.io/repository/maven-public/io/papermc/paper/paper-api/maven-metadata.xml")?;
    let api = meta
        .split("<version>")
        .skip(1)
        .filter_map(|s| s.split("</version>").next())
        .filter(|s| s.starts_with(&format!("{mc}.")) || s.starts_with(&format!("{mc}-")))
        .max_by_key(|s| vkey(s))
        .map(String::from)
        .unwrap_or_else(|| format!("{mc}-R0.1-SNAPSHOT"));
    Ok((mc, api))
}

fn newest_spigot() -> Result<(String, String), String> {
    let meta = fetch_text("https://hub.spigotmc.org/nexus/content/repositories/snapshots/org/spigotmc/spigot-api/maven-metadata.xml")?;
    let api = meta
        .split("<version>")
        .skip(1)
        .filter_map(|s| s.split("</version>").next())
        .filter(|s| s.ends_with("-R0.1-SNAPSHOT") && !s.contains("pre") && !s.contains("rc"))
        .max_by_key(|s| vkey(s))
        .map(String::from)
        .ok_or("couldn't read Spigot versions")?;
    Ok((api.trim_end_matches("-R0.1-SNAPSHOT").to_string(), api))
}

fn plugin_project(app: &tauri::AppHandle, root: &Path, name: &str, pkg: &str, cls: &str, paper: bool) -> Result<String, String> {
    progress(app, if paper { "Finding the newest Paper version…" } else { "Finding the newest Spigot version…" });
    let (mc, api) = if paper { newest_paper()? } else { newest_spigot()? };
    let run_paper = fetch_text("https://plugins.gradle.org/m2/xyz/jpenilla/run-paper/xyz.jpenilla.run-paper.gradle.plugin/maven-metadata.xml")
        .ok()
        .and_then(|m| m.split("<release>").nth(1).and_then(|s| s.split("</release>").next()).map(String::from));
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    // The Gradle wrapper, from Fabric's template (same official Gradle files).
    progress(app, "Adding the Gradle wrapper…");
    for f in ["gradlew", "gradlew.bat", "gradle/wrapper/gradle-wrapper.jar", "gradle/wrapper/gradle-wrapper.properties"] {
        let dest = root.join(f);
        fs::create_dir_all(dest.parent().unwrap()).map_err(|e| e.to_string())?;
        download(&format!("https://raw.githubusercontent.com/FabricMC/fabric-example-mod/HEAD/{f}"), &dest)?;
    }
    let slug = mod_id(name).replace('_', "-");
    let (repo, dep) = if paper {
        ("https://repo.papermc.io/repository/maven-public/", format!("io.papermc.paper:paper-api:{api}"))
    } else {
        ("https://hub.spigotmc.org/nexus/content/repositories/snapshots/", format!("org.spigotmc:spigot-api:{api}"))
    };
    let run_plugin = run_paper.as_ref().map(|v| format!("\n    id 'xyz.jpenilla.run-paper' version '{v}'")).unwrap_or_default();
    let run_task = if run_paper.is_some() {
        format!("\n// gradlew runServer starts a {} test server with this plugin installed.\ntasks.named('runServer') {{\n    minecraftVersion('{mc}')\n}}\n", if paper { "Paper" } else { "Paper (Spigot-compatible)" })
    } else {
        String::new()
    };
    let w = |rel: &str, body: String| -> Result<(), String> {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
        fs::write(p, body).map_err(|e| e.to_string())
    };
    w("settings.gradle", format!("rootProject.name = '{slug}'\n"))?;
    w("gradle.properties", "org.gradle.jvmargs=-Xmx1G\n".into())?;
    w(
        "build.gradle",
        format!(
            "plugins {{\n    id 'java'{run_plugin}\n}}\n\ngroup = '{pkg}'\nversion = '1.0.0'\n\nrepositories {{\n    mavenCentral()\n    maven {{ url = '{repo}' }}\n    maven {{ url = 'https://oss.sonatype.org/content/repositories/snapshots/' }}\n}}\n\ndependencies {{\n    compileOnly '{dep}'\n}}\n\njava {{\n    toolchain.languageVersion = JavaLanguageVersion.of(25)\n}}\n\ntasks.withType(JavaCompile).configureEach {{\n    options.encoding = 'UTF-8'\n}}\n\nprocessResources {{\n    def props = [version: version]\n    inputs.properties props\n    filesMatching(['plugin.yml', 'paper-plugin.yml']) {{\n        expand props\n    }}\n}}\n{run_task}"
        ),
    )?;
    let pkg_path = pkg.replace('.', "/");
    w(
        &format!("src/main/java/{pkg_path}/{cls}.java"),
        format!(
            "package {pkg};\n\nimport org.bukkit.command.Command;\nimport org.bukkit.command.CommandSender;\nimport org.bukkit.event.EventHandler;\nimport org.bukkit.event.Listener;\nimport org.bukkit.event.player.PlayerJoinEvent;\nimport org.bukkit.plugin.java.JavaPlugin;\n\npublic final class {cls} extends JavaPlugin implements Listener {{\n    @Override\n    public void onEnable() {{\n        getServer().getPluginManager().registerEvents(this, this);\n        getLogger().info(\"{name} is enabled!\");\n    }}\n\n    @EventHandler\n    public void onJoin(PlayerJoinEvent event) {{\n        event.getPlayer().sendMessage(\"Welcome, \" + event.getPlayer().getName() + \"!\");\n    }}\n\n    @Override\n    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {{\n        sender.sendMessage(\"Hello from {name}!\");\n        return true;\n    }}\n}}\n"
        ),
    )?;
    let api_version = mc.split('.').take(2).collect::<Vec<_>>().join(".");
    w(
        "src/main/resources/plugin.yml",
        format!("name: {cls}\nversion: '${{version}}'\nmain: {pkg}.{cls}\napi-version: '{api_version}'\ndescription: {name}\ncommands:\n  hello:\n    description: Says hello\n    usage: /hello\n"),
    )?;
    w(".gitignore", ".gradle/\nbuild/\nrun/\nout/\n*.iml\n.idea/\n".into())?;
    Ok(mc)
}

fn create(app: &tauri::AppHandle, parent: &str, name: &str, loader: &str, package: &str) -> Result<McInfo, String> {
    if name.trim().is_empty() || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
        return Err("Invalid project name".into());
    }
    let root = Path::new(parent).join(name.trim());
    if root.exists() && fs::read_dir(&root).map(|mut d| d.next().is_some()).unwrap_or(false) {
        return Err(format!("{} already exists and is not empty", root.display()));
    }
    let id = mod_id(name);
    let cls = class_name(name);
    let base = if package.trim().is_empty() { "com.example" } else { package.trim() };
    let pkg = format!("{base}.{id}");
    let pretty = name.trim().to_string();
    let main_dir = format!("src/main/java/{}", pkg.replace('.', "/"));
    let mc = match loader {
        "fabric" => {
            progress(app, "Finding the newest Fabric template…");
            let repo = fetch_json("https://api.github.com/repos/FabricMC/fabric-example-mod")?;
            let branch = repo["default_branch"].as_str().unwrap_or("HEAD").to_string();
            progress(app, &format!("Downloading the Fabric template for Minecraft {branch}…"));
            fetch_archive(&format!("https://github.com/FabricMC/fabric-example-mod/archive/refs/heads/{branch}.zip"), &root)?;
            let _ = fs::remove_file(root.join("README.md"));
            let _ = fs::remove_file(root.join("LICENSE"));
            rename_all(
                &root,
                &[
                    ("com.example".into(), pkg.clone()),
                    ("modid".into(), id.clone()),
                    ("ExampleModClient".into(), format!("{cls}Client")),
                    ("ExampleMod".into(), cls.clone()),
                    ("Example mod".into(), pretty.clone()),
                    ("Example Mod".into(), pretty.clone()),
                ],
            )?;
            // gradle.properties keeps the base group, not the full package.
            let gp = root.join("gradle.properties");
            if let Ok(s) = fs::read_to_string(&gp) {
                let _ = fs::write(&gp, s.replace(&format!("group={pkg}"), &format!("group={base}")));
            }
            branch
        }
        "neoforge" | "forge" => {
            let (url, mc) = if loader == "neoforge" {
                progress(app, "Finding the newest NeoForge MDK…");
                let repo = newest_neoforge_mdk()?;
                let mc = repo.trim_start_matches("MDK-").trim_end_matches("-ModDevGradle").to_string();
                (format!("https://api.github.com/repos/NeoForgeMDKs/{repo}/zipball"), mc)
            } else {
                progress(app, "Finding the newest Forge MDK…");
                let (mc, forge) = newest_forge()?;
                (format!("https://maven.minecraftforge.net/net/minecraftforge/forge/{mc}-{forge}/forge-{mc}-{forge}-mdk.zip"), mc)
            };
            progress(app, &format!("Downloading the {} MDK for Minecraft {mc}…", if loader == "neoforge" { "NeoForge" } else { "Forge" }));
            fetch_archive(&url, &root)?;
            for f in ["README.md", "README.txt", "TEMPLATE_LICENSE.txt", "LICENSE.txt", "CREDITS.txt", "changelog.txt"] {
                let _ = fs::remove_file(root.join(f));
            }
            rename_all(
                &root,
                &[
                    ("com.example.examplemod".into(), pkg.clone()),
                    ("examplemod".into(), id.clone()),
                    ("ExampleModClient".into(), format!("{cls}Client")),
                    ("ExampleMod".into(), cls.clone()),
                    ("Example Mod".into(), pretty.clone()),
                ],
            )?;
            mc
        }
        "paper" | "spigot" => {
            let plugin_cls = format!("{}Plugin", cls.trim_end_matches("Mod").trim_end_matches("Plugin"));
            let mc = plugin_project(app, &root, &pretty, &format!("{base}.{id}"), &plugin_cls, loader == "paper")?;
            mc
        }
        other => return Err(format!("unknown mod loader {other}")),
    };
    // Make the wrapper runnable on macOS / Linux.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(root.join("gradlew"), fs::Permissions::from_mode(0o755));
    }
    let main_file = [format!("{main_dir}/{cls}.java"), format!("{main_dir}/{}Plugin.java", cls.trim_end_matches("Mod").trim_end_matches("Plugin"))]
        .into_iter()
        .find(|f| root.join(f).is_file())
        .or_else(|| walkdir(&root.join("src/main/java")).into_iter().find(|p| p.extension().map(|e| e == "java").unwrap_or(false)).map(|p| p.strip_prefix(&root).unwrap().to_string_lossy().replace('\\', "/")))
        .unwrap_or_else(|| "build.gradle".into());
    Ok(McInfo { minecraft: mc, main_file })
}

/// Create a Minecraft mod (fabric / neoforge / forge) or plugin (paper / spigot) project.
#[tauri::command]
pub async fn mc_new_project(app: tauri::AppHandle, parent: String, name: String, loader: String, package: String) -> Result<McInfo, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let r = create(&app, &parent, &name, &loader, &package);
        if r.is_err() {
            // Don't leave a half-made project behind.
            let root = Path::new(&parent).join(name.trim());
            if root.exists() && root.join("build.gradle").is_file() && !root.join(".gradle").exists() {
                let _ = fs::remove_dir_all(&root);
            }
        }
        r
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names() {
        assert_eq!(mod_id("My Cool-Mod!"), "my_cool_mod");
        assert_eq!(mod_id("3d stuff"), "mod_3d_stuff");
        assert_eq!(class_name("my cool mod"), "MyCoolMod");
        assert_eq!(class_name("Gems"), "GemsMod");
        assert_eq!(class_name("shop plugin"), "ShopPlugin");
        assert!(vkey("26.4") > vkey("26.3.2"));
        assert!(vkey("MDK-26.4-ModDevGradle") > vkey("MDK-1.21.11-ModDevGradle"));
    }
}
