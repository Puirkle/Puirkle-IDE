// JetBrains-style editions: one platform, a different UI per language.
// Each edition has its own name, accent colour, icon, tool windows and project templates.
import type { ComponentType } from "react";
import { useStore, getState } from "./store";
import type { ProjectInfo } from "./ipc";

export interface ToolWindow {
  id: string;
  title: string;
  /** Short belt label (one word, fits 56px); defaults to title. */
  label?: string;
  /** codicon name */
  icon: string;
  component: ComponentType;
}

export interface Edition {
  id: string;
  /** e.g. "Puirkle Java" */
  product: string;
  /** e.g. "Java" */
  short: string;
  /** codicon name */
  icon: string;
  accent: string;
  /** Monaco language ids that strongly suggest this edition */
  languages: string[];
  /** Tool window ids shown on the right tool strip, in order */
  tools: string[];
  /** New-project template ids shown first */
  templates: string[];
  /** Score how well a project fits (higher wins) */
  detect: (p: ProjectInfo, fileExts: Record<string, number>) => number;
  tagline: string;
}

const count = (ext: Record<string, number>, ...keys: string[]) => keys.reduce((n, k) => n + (ext[k] ?? 0), 0);

export const EDITIONS: Edition[] = [
  {
    id: "java", product: "Puirkle Java", short: "Java", icon: "coffee", accent: "#E8762B",
    languages: ["java", "kotlin"], templates: ["gradle", "maven", "java", "kotlin", "discord-java"],
    tools: ["java.build", "hierarchy.type", "hierarchy.call", "java.tests", "java.deps", "todo"],
    detect: (p, e) => (p.kinds.includes("maven") || p.kinds.includes("gradle") ? 100 : 0) + count(e, "java", "kt") * 3,
    tagline: "Eclipse-grade Java with a VS Code feel",
  },
  {
    id: "python", product: "Puirkle Py", short: "Python", icon: "symbol-namespace", accent: "#4B8BBE",
    languages: ["python"], templates: ["python", "discord-py"],
    tools: ["python.env", "python.packages", "python.tests", "python.console", "hierarchy.call", "todo"],
    detect: (p, e) => (p.kinds.includes("python") ? 100 : 0) + count(e, "py") * 3,
    tagline: "Python with interpreters, packages and tests built in",
  },
  {
    id: "web", product: "Puirkle Web", short: "Web", icon: "globe", accent: "#07C3F2",
    languages: ["javascript", "typescript", "html", "css", "scss", "sass", "less", "json", "vue", "xml"], templates: ["node", "web", "discord-js"],
    tools: ["web.scripts", "web.packages", "web.preview", "hierarchy.call", "todo"],
    detect: (p, e) => (p.kinds.includes("npm") ? 100 : 0) + count(e, "js", "ts", "tsx", "jsx", "html", "css", "vue", "svelte") * 2,
    tagline: "JavaScript, TypeScript and the web, with live preview",
  },
  {
    id: "rust", product: "Puirkle Rust", short: "Rust", icon: "gear", accent: "#E0723E",
    languages: ["rust"], templates: ["rust"],
    tools: ["rust.cargo", "rust.crates", "hierarchy.call", "todo"],
    detect: (p, e) => (p.kinds.includes("cargo") ? 100 : 0) + count(e, "rs") * 3,
    tagline: "Rust with Cargo at your fingertips",
  },
  {
    id: "go", product: "Puirkle Go", short: "Go", icon: "symbol-interface", accent: "#00ADD8",
    languages: ["go"], templates: ["go"],
    tools: ["go.tools", "hierarchy.call", "todo"],
    detect: (p, e) => (p.kinds.includes("go") ? 100 : 0) + count(e, "go") * 3,
    tagline: "Go with build, test and modules in one place",
  },
  {
    id: "cpp", product: "Puirkle C/C++", short: "C/C++", icon: "symbol-structure", accent: "#21C48A",
    languages: ["c", "cpp"], templates: ["c", "cpp"],
    tools: ["cpp.build", "hierarchy.call", "hierarchy.type", "todo"],
    detect: (p, e) => (p.kinds.includes("cmake") || p.kinds.includes("make") ? 60 : 0) + count(e, "c", "cpp", "cc", "h", "hpp") * 3,
    tagline: "C and C++ with CMake and compilers detected for you",
  },
  {
    id: "csharp", product: "Puirkle C#", short: "C#", icon: "symbol-class", accent: "#A86BD1",
    languages: ["csharp"], templates: [],
    tools: ["dotnet.tools", "hierarchy.call", "todo"],
    detect: (_p, e) => count(e, "cs", "csproj", "sln") * 3,
    tagline: ".NET and C# with build, test and run",
  },
  {
    id: "general", product: "Puirkle IDE", short: "All languages", icon: "code", accent: "#0078D4",
    languages: [], templates: ["java", "maven", "python", "node", "rust", "go", "c", "cpp", "web"],
    tools: ["hierarchy.call", "hierarchy.type", "todo"],
    detect: () => 1,
    tagline: "Every language, one IDE",
  },
];

// ---- tool window registry ----
const tools = new Map<string, ToolWindow>();
export function registerTool(t: ToolWindow) {
  tools.set(t.id, t);
}
export function getTool(id: string): ToolWindow | undefined {
  return tools.get(id);
}

// ---- edition selection ----
let autoEdition = "general";
export function setAutoEdition(id: string) {
  autoEdition = id;
}

export function detectEdition(p: ProjectInfo, files: string[]): string {
  const ext: Record<string, number> = {};
  for (const f of files.slice(0, 20000)) {
    const m = /\.([a-z0-9]+)$/i.exec(f);
    if (m) ext[m[1].toLowerCase()] = (ext[m[1].toLowerCase()] ?? 0) + 1;
  }
  let best = EDITIONS[EDITIONS.length - 1];
  let bestScore = 0;
  for (const e of EDITIONS) {
    const s = e.detect(p, ext);
    if (s > bestScore) {
      best = e;
      bestScore = s;
    }
  }
  return best.id;
}

export function editionById(id: string): Edition {
  return EDITIONS.find((e) => e.id === id) ?? EDITIONS[EDITIONS.length - 1];
}

export function currentEdition(): Edition {
  const s = getState();
  return editionById(s.settings.edition === "auto" ? s.edition ?? autoEdition : s.settings.edition);
}

export function useEdition(): Edition {
  const chosen = useStore((s) => s.settings.edition);
  const auto = useStore((s) => s.edition);
  return editionById(chosen === "auto" ? auto : chosen);
}
