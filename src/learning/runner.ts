// Running lesson code. The code is written to a lesson folder under the app's data dir
// (never into the user's projects) and run with the same tools as the Run button:
//  - Try it streams through run.ts (startSession), so output appears live and input works;
//  - Challenge checks capture the output (api.exec) to compare it with the expected output.
// In the browser preview (npm run dev, no Tauri backend) programs can't really run: JavaScript
// is run in the page, and other languages fall back to the lesson's known outputs.
import { appLocalDataDir } from "@tauri-apps/api/path";
import { api, join, type Step } from "../ipc";
import { javaHome } from "../store";
import { resolvePython, startSession } from "../run";
import type { Course, Lesson } from "./types";
import { normalizeLines } from "./check";

let baseDir: Promise<string> | null = null;
function learningDir(): Promise<string> {
  baseDir ??= appLocalDataDir()
    .then((d) => (d ? join(d, "learning") : fallbackDir()))
    .catch(() => fallbackDir());
  return baseDir;
}
const fallbackDir = () => "C:\\PuirkleLearning";

let preview: Promise<boolean> | null = null;
/** True in the browser preview, where the dev mock answers exec with null. */
export function isPreview(): Promise<boolean> {
  preview ??= api
    .exec("cmd", ["/c", "echo", "ok"], "C:\\", undefined, 5)
    .then((r) => r == null)
    .catch(() => false);
  return preview;
}

export async function lessonFile(course: Course, lesson: Lesson, kind: "try" | "challenge"): Promise<{ dir: string; file: string }> {
  const dir = join(await learningDir(), course.id, lesson.id, kind);
  return { dir, file: join(dir, course.fileName) };
}

export interface Plan {
  steps: Step[];
  /** Set when the needed tool isn't installed (shown as a friendly message). */
  missing?: string;
}

async function hasTool(name: string): Promise<boolean> {
  const tools = await api.detectTools().catch(() => []);
  return tools.some((t) => t.name === name && t.path);
}

export async function planLesson(course: Course, dir: string, file: string): Promise<Plan> {
  const env: Record<string, string> = {};
  switch (course.language) {
    case "python": {
      const py = await resolvePython(dir);
      return { steps: [{ program: py, cwd: dir, env: { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" }, args: ["-u", file] }] };
    }
    case "javascript":
      return { steps: [{ program: "node", cwd: dir, env, args: [file] }] };
    case "java": {
      const jh = javaHome();
      if (jh) env.JAVA_HOME = jh;
      // Single-file source launch (JDK 11+): no build folder, no project needed.
      return { steps: [{ program: "java", cwd: dir, env, args: ["-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8", file] }] };
    }
    case "cpp": {
      let cc: string | null = null;
      for (const c of ["g++", "clang++"]) if (await hasTool(c)) { cc = c; break; }
      if (!cc) return { steps: [], missing: course.needs ?? "g++" };
      const exe = join(dir, "main.exe");
      return { steps: [{ program: cc, cwd: dir, env, args: ["-std=c++17", "-Wall", file, "-o", exe] }, { program: exe, cwd: dir, env, args: [] }] };
    }
    case "html":
      return { steps: [] };
  }
}

export interface Captured {
  output: string;
  /** stdout only (what's compared against the expected output). */
  stdout: string;
  ok: boolean;
  missing?: string;
  preview?: boolean;
}

/** "Failed to start python: ..." or the Windows Store python stub: the tool isn't there. */
function missingTool(text: string): boolean {
  return /^Failed to start /m.test(text) || /Microsoft Store|was not found; run without arguments/i.test(text);
}

/** Run the lesson code to completion and capture what it prints (for challenge checks). */
export async function runCaptured(course: Course, lesson: Lesson, code: string): Promise<Captured> {
  if (await isPreview()) return simulate(course, lesson, code);
  const { dir, file } = await lessonFile(course, lesson, "challenge");
  await api.writeFile(file, code);
  const plan = await planLesson(course, dir, file);
  if (plan.missing) return { output: "", stdout: "", ok: false, missing: plan.missing };
  let output = "";
  let stdout = "";
  for (const s of plan.steps) {
    let r;
    try {
      r = await api.exec(s.program, s.args, s.cwd, s.env, 10);
    } catch (e) {
      const msg = String(e);
      return { output: output + msg, stdout, ok: false, missing: missingTool(msg) ? course.needs : undefined };
    }
    output += r.stdout + (r.stderr ? (r.stdout && !r.stdout.endsWith("\n") ? "\n" : "") + r.stderr : "");
    stdout += r.stdout;
    if (r.code !== 0) {
      return { output, stdout, ok: false, missing: missingTool(r.stderr) ? course.needs : undefined };
    }
  }
  return { output, stdout, ok: true };
}

/** Start the lesson code as a live run session (Try it). Returns the session id, or a reason it couldn't start. */
export async function runLive(course: Course, lesson: Lesson, code: string): Promise<{ id?: string; missing?: string; preview?: Captured }> {
  if (await isPreview()) return { preview: await simulate(course, lesson, code) };
  const { dir, file } = await lessonFile(course, lesson, "try");
  await api.writeFile(file, code);
  const plan = await planLesson(course, dir, file);
  if (plan.missing) return { missing: plan.missing };
  const id = await startSession(`${course.title}: ${lesson.title}`, plan.steps);
  return { id };
}

export { missingTool };

// ---------------------------------------------------------------- browser preview only

const same = (a: string, b: string) => normalizeLines(a).join("\n") === normalizeLines(b).join("\n");

function simulate(course: Course, lesson: Lesson, code: string): Captured {
  if (course.language === "javascript") {
    const lines: string[] = [];
    const fmt = (v: unknown) => (typeof v === "string" ? v : Array.isArray(v) ? `[ ${v.map((x) => (typeof x === "string" ? `'${x}'` : String(x))).join(", ")} ]` : String(v));
    const fakeConsole = { log: (...a: unknown[]) => lines.push(a.map(fmt).join(" ")) };
    try {
      new Function("console", code)(fakeConsole);
      const out = lines.join("\n") + "\n";
      return { output: out, stdout: out, ok: true, preview: true };
    } catch (e) {
      const out = lines.join("\n") + (lines.length ? "\n" : "") + `Uncaught ${e}\n`;
      return { output: out, stdout: lines.join("\n"), ok: false, preview: true };
    }
  }
  const ch = lesson.challenge;
  let out: string | null = null;
  if (same(code, lesson.example) && lesson.exampleOutput != null) out = lesson.exampleOutput;
  else if (same(code, ch.solution)) out = ch.expect.kind === "exact" ? ch.expect.text : ch.expect.kind === "regex" ? ch.expect.sample : "";
  if (out == null) {
    const msg = "(Browser preview: only JavaScript really runs here. Open the desktop app to run this code.)\n";
    return { output: msg, stdout: msg, ok: true, preview: true };
  }
  return { output: out + "\n", stdout: out + "\n", ok: true, preview: true };
}
