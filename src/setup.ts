// "Auto-config": detect toolchains and install missing ones with winget in the integrated terminal.
import { runInTerminal } from "./terminals";
import { confirmDialog } from "./dialogs";

export interface Toolchain {
  id: string;
  name: string;
  detect: string[]; // any of these executables present => installed
  winget: string;
  note?: string;
}

export const TOOLCHAINS: Toolchain[] = [
  { id: "java", name: "Java JDK 21 (Temurin)", detect: ["javac"], winget: "EclipseAdoptium.Temurin.21.JDK" },
  { id: "python", name: "Python 3", detect: ["python", "py"], winget: "Python.Python.3.13" },
  { id: "node", name: "Node.js LTS", detect: ["node"], winget: "OpenJS.NodeJS.LTS", note: "Needed for most auto-installed language servers" },
  { id: "rust", name: "Rust (rustup)", detect: ["cargo"], winget: "Rustlang.Rustup" },
  { id: "go", name: "Go", detect: ["go"], winget: "GoLang.Go" },
  { id: "cpp", name: "C/C++ (LLVM clang)", detect: ["clang", "gcc", "cl"], winget: "LLVM.LLVM" },
  { id: "dotnet", name: ".NET SDK (C#)", detect: ["dotnet"], winget: "Microsoft.DotNet.SDK.9" },
  { id: "maven", name: "Apache Maven", detect: ["mvn"], winget: "Apache.Maven" },
  { id: "gradle", name: "Gradle", detect: ["gradle"], winget: "Gradle.Gradle" },
  { id: "git", name: "Git", detect: ["git"], winget: "Git.Git" },
  { id: "php", name: "PHP", detect: ["php"], winget: "PHP.PHP.8.4" },
  { id: "ruby", name: "Ruby", detect: ["ruby"], winget: "RubyInstallerTeam.Ruby.3.3" },
  { id: "lua", name: "Lua", detect: ["lua"], winget: "DEVCOM.Lua" },
  { id: "kotlin", name: "Kotlin compiler", detect: ["kotlinc"], winget: "JetBrains.Kotlin.Compiler" },
  { id: "sqlite", name: "SQLite", detect: ["sqlite3"], winget: "SQLite.SQLite", note: "Runs .sql files" },
  { id: "r", name: "R", detect: ["Rscript"], winget: "RProject.R" },
  { id: "swift", name: "Swift", detect: ["swift"], winget: "Swift.Toolchain", note: "Also needs the Visual Studio C++ build tools" },
  { id: "mongosh", name: "MongoDB Shell (mongosh)", detect: ["mongosh"], winget: "MongoDB.Shell", note: "Scripts also need a MongoDB server (winget: MongoDB.Server)" },
];

export async function installTool(id: string) {
  const t = TOOLCHAINS.find((x) => x.id === id);
  if (!t) return;
  const choice = await confirmDialog(
    `Install ${t.name}?`,
    `This runs "winget install ${t.winget}" in the terminal. Windows may ask for permission. Restart Puirkle IDE afterwards so it picks up the new PATH.`,
    ["Install", "Cancel"],
  );
  if (choice !== "Install") return;
  await runInTerminal(`winget install -e --id ${t.winget} --accept-source-agreements --accept-package-agreements`);
}
