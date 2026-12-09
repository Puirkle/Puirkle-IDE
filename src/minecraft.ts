// Minecraft mods and plugins: new projects from the newest official templates (Fabric, NeoForge,
// Forge, Paper, Spigot) and Run Client / Run Server / Build for them, on a JDK new enough for them.
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { api, join, type Step } from "./ipc";
import { dismissToast, getState, setState, toast, updateToast } from "./store";
import { inputBox, quickPick } from "./dialogs";
import { installRuntime } from "./runtimes";

export type McKind = "fabric" | "neoforge" | "forge" | "plugin";

export const MC_TEMPLATES = [
  { label: "Minecraft mod (Fabric)", description: "Newest Fabric example mod, client + server, mixins", icon: "game", value: "mc-fabric" },
  { label: "Minecraft mod (NeoForge)", description: "Newest NeoForge MDK (ModDevGradle)", icon: "game", value: "mc-neoforge" },
  { label: "Minecraft mod (Forge)", description: "Newest Forge MDK", icon: "game", value: "mc-forge" },
  { label: "Minecraft plugin (Paper)", description: "Paper server plugin with a test server (gradlew runServer)", icon: "server", value: "mc-paper" },
  { label: "Minecraft plugin (Spigot)", description: "Spigot/Bukkit plugin with a test server", icon: "server", value: "mc-spigot" },
];

/** Ask for the details and create a Minecraft project. `template` is an MC_TEMPLATES value. */
export async function newMcProject(template: string, name: string, parent: string): Promise<{ dir: string; mainFile: string } | null> {
  const loader = template.replace(/^mc-/, "");
  const pkg = await inputBox({
    placeholder: "Package",
    prompt: "Base package (your mod goes in <package>.<mod id>)",
    value: "com.example",
    validate: (v) => (/^[a-z_][\w]*(\.[a-z_][\w]*)*$/i.test(v) ? null : "Not a valid package name"),
  });
  if (pkg == null) return null;
  const tid = toast("info", "Getting the newest template…", undefined, { progress: true });
  const un = await listen<{ line: string }>("mc-progress", (e) => updateToast(tid, e.payload.line));
  try {
    const r = await invoke<{ minecraft: string; main_file: string }>("mc_new_project", { parent, name, loader, package: pkg });
    toast("info", `Created ${name} for Minecraft ${r.minecraft}. The first build downloads Minecraft, so it takes a few minutes.`);
    return { dir: join(parent, name), mainFile: r.main_file };
  } finally {
    un();
    dismissToast(tid);
  }
}

/** Is this folder a Minecraft mod or plugin project? Also the Java version its build asks for. */
export async function detectMc(root: string): Promise<{ kind: McKind; java: number } | null> {
  let text = "";
  for (const f of ["build.gradle", "build.gradle.kts"]) {
    try {
      text = await api.readFile(join(root, f));
      break;
    } catch {
      /* not there */
    }
  }
  if (!text) return null;
  const kind: McKind | null = /fabric-loom|fabricmc\.loom/.test(text)
    ? "fabric"
    : /net\.neoforged\.(moddev|gradle)/.test(text)
      ? "neoforge"
      : /net\.minecraftforge\.gradle|ForgeGradle/.test(text)
        ? "forge"
        : /paper-api|spigot-api|bukkit|run-paper/.test(text)
          ? "plugin"
          : null;
  if (!kind) return null;
  const m = text.match(/JavaLanguageVersion\.of\((\d+)\)|options\.release\s*=\s*(\d+)|VERSION_(\d+)/);
  const java = m ? Number(m[1] ?? m[2] ?? m[3]) : 21;
  return { kind, java };
}

const TASKS: Record<McKind, { label: string; description: string; icon: string; args: string[] }[]> = {
  fabric: [
    { label: "Run Client", description: "Start Minecraft with your mod", icon: "play", args: ["runClient"] },
    { label: "Run Server", description: "Start a dedicated server with your mod", icon: "server", args: ["runServer"] },
    { label: "Build mod jar", description: "build/libs/*.jar, ready for the mods folder", icon: "package", args: ["build"] },
    { label: "Generate data", description: "Run data generators", icon: "database", args: ["runDatagen"] },
  ],
  neoforge: [
    { label: "Run Client", description: "Start Minecraft with your mod", icon: "play", args: ["runClient"] },
    { label: "Run Server", description: "Start a dedicated server with your mod", icon: "server", args: ["runServer"] },
    { label: "Build mod jar", description: "build/libs/*.jar, ready for the mods folder", icon: "package", args: ["build"] },
    { label: "Generate data", description: "Run data generators", icon: "database", args: ["runData"] },
  ],
  forge: [
    { label: "Run Client", description: "Start Minecraft with your mod", icon: "play", args: ["runClient"] },
    { label: "Run Server", description: "Start a dedicated server with your mod", icon: "server", args: ["runServer"] },
    { label: "Build mod jar", description: "build/libs/*.jar, ready for the mods folder", icon: "package", args: ["build"] },
    { label: "Generate data", description: "Run data generators", icon: "database", args: ["runData"] },
  ],
  plugin: [
    { label: "Run test server", description: "Start a server with this plugin installed (accepts the EULA for you)", icon: "play", args: ["runServer"] },
    { label: "Build plugin jar", description: "build/libs/*.jar, ready for the plugins folder", icon: "package", args: ["build"] },
  ],
};

const lastTask = new Map<string, string>();

/** A JDK at least `major`, installing the IDE's own JDK if none is. */
async function jdkFor(major: number): Promise<string | null> {
  const pick = () => getState().jdks.find((j) => Number(j.major) >= major)?.home ?? null;
  let home = pick();
  if (home) return home;
  toast("info", `This project needs Java ${major}. Installing it…`);
  if (!(await installRuntime("jdk"))) return null;
  setState({ jdks: await api.detectJdks() });
  home = pick();
  if (!home) toast("error", `Java ${major} or newer is needed, and none was found.`);
  return home;
}

/** Ask which Minecraft task to run, and build its plan. */
export async function planMc(root: string, gradle: string | null, mc: { kind: McKind; java: number }): Promise<{ title: string; steps: Step[] } | null> {
  if (!gradle) {
    toast("warning", "This project has no Gradle wrapper (gradlew).");
    return null;
  }
  const tasks = TASKS[mc.kind];
  const last = lastTask.get(root);
  const ordered = last ? [...tasks.filter((t) => t.label === last), ...tasks.filter((t) => t.label !== last)] : tasks;
  const pick = await quickPick("Run which Minecraft task?", ordered.map((t) => ({ ...t, value: t.label })));
  if (!pick) return null;
  const task = tasks.find((t) => t.label === pick.value)!;
  lastTask.set(root, task.label);
  const home = await jdkFor(mc.java);
  if (!home) return null;
  const env: Record<string, string> = { JAVA_HOME: home };
  // Plugin test servers need the EULA accepted in run/eula.txt.
  if (mc.kind === "plugin" && task.args[0] === "runServer") {
    await api.writeFile(join(root, "run", "eula.txt"), "eula=true\n").catch(() => {});
  }
  return { title: task.label, steps: [{ program: gradle, cwd: root, env, args: ["--console=plain", ...task.args] }] };
}

