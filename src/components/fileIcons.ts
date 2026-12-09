import { extname, basename } from "../ipc";

const byExt: Record<string, [string, string]> = {
  java: ["coffee", "#E76F00"], class: ["coffee", "#B07219"], jar: ["package", "#B07219"],
  py: ["symbol-namespace", "#3572A5"], js: ["symbol-event", "#E8C547"], mjs: ["symbol-event", "#E8C547"], cjs: ["symbol-event", "#E8C547"],
  ts: ["symbol-type-parameter", "#3178C6"], tsx: ["symbol-type-parameter", "#3178C6"], jsx: ["symbol-event", "#61DAFB"],
  rs: ["gear", "#DEA584"], go: ["symbol-interface", "#00ADD8"], c: ["symbol-structure", "#A8B9CC"], h: ["symbol-structure", "#A074C4"],
  cpp: ["symbol-structure", "#F34B7D"], hpp: ["symbol-structure", "#F34B7D"], cs: ["symbol-class", "#9B4F96"],
  kt: ["symbol-class", "#A97BFF"], kts: ["symbol-class", "#A97BFF"], php: ["symbol-namespace", "#777BB4"], rb: ["ruby", "#CC342D"],
  lua: ["symbol-constant", "#5B7FD6"], html: ["code", "#E34C26"], htm: ["code", "#E34C26"], css: ["symbol-color", "#8A6FC7"],
  scss: ["symbol-color", "#C6538C"], less: ["symbol-color", "#4A7AB8"], json: ["json", "#CBCB41"], xml: ["code", "#E37933"],
  yml: ["list-tree", "#CB4B4B"], yaml: ["list-tree", "#CB4B4B"], toml: ["settings", "#C0703A"], md: ["markdown", "#519ABA"],
  txt: ["file", "#A0A0A0"], sh: ["terminal", "#89E051"], ps1: ["terminal-powershell", "#4A90D9"], bat: ["terminal-cmd", "#C1F12E"],
  sql: ["database", "#E38C00"], gradle: ["symbol-misc", "#5BA4B5"], properties: ["settings", "#A0A0A0"],
  png: ["file-media", "#A074C4"], jpg: ["file-media", "#A074C4"], gif: ["file-media", "#A074C4"], svg: ["file-media", "#FFB13B"],
  zip: ["file-zip", "#A0A0A0"], pdf: ["file-pdf", "#E44D26"], lock: ["lock", "#A0A0A0"], swift: ["symbol-class", "#F05138"],
  dart: ["symbol-class", "#00B4AB"], gd: ["symbol-namespace", "#478CBF"], vue: ["code", "#41B883"], svelte: ["code", "#FF3E00"],
  sass: ["symbol-color", "#C6538C"], r: ["graph", "#276DC3"], rmd: ["graph", "#276DC3"], db: ["database", "#5E8FB8"],
  mongodb: ["database", "#47A248"], xsd: ["code", "#E37933"], xsl: ["code", "#E37933"],
};
const byName: Record<string, [string, string]> = {
  "pom.xml": ["package", "#E0526B"], "build.gradle": ["package", "#5BA4B5"], "cargo.toml": ["package", "#DEA584"],
  "package.json": ["package", "#CB3837"], "dockerfile": ["vm", "#2496ED"], ".gitignore": ["git-commit", "#F05032"],
  "readme.md": ["book", "#519ABA"], "license": ["law", "#D0B344"], "makefile": ["tools", "#6D8086"], "go.mod": ["package", "#00ADD8"],
  "mvnw": ["terminal", "#E0526B"], "mvnw.cmd": ["terminal", "#E0526B"], "gradlew": ["terminal", "#5BA4B5"], "gradlew.bat": ["terminal", "#5BA4B5"],
};

export function fileIcon(path: string): { icon: string; color: string } {
  const n = basename(path).toLowerCase();
  const [icon, color] = byName[n] ?? byExt[extname(path)] ?? ["file", "var(--fg-muted)"];
  return { icon, color };
}
