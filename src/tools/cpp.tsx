// CLion-style C/C++ build tool window: CMake, Makefile, or single-file compiler settings.
//
// Contract for run.ts (single-file runs): localStorage "puirkle.cpp" holds JSON
//   { compiler?: string, std?: string, flags?: string }
// compiler = program name ("g++", "clang", "cl"…); std = value for -std= ("c17", "c++20"…);
// flags = extra space-separated flags (includes the -O level). On change, window event "puirkle:cpp-changed" fires.
import { useEffect, useState } from "react";
import { registerTool } from "../editions";
import { api, basename, join } from "../ipc";
import { getState, toast } from "../store";
import { openFile } from "../workspace";
import { capture, readText, runTask, useLive, usePersist } from "./nativeUtil";
import { Btn, Empty, IconBtn, Loading, Row, Section } from "./nativeUi";
import { t as tr } from "../i18n";

export interface CppSettings { compiler?: string; std?: string; flags?: string }
export const CPP_KEY = "puirkle.cpp";

export function readCppSettings(): CppSettings {
  try {
    return JSON.parse(localStorage.getItem(CPP_KEY) || "{}");
  } catch {
    return {};
  }
}
function writeCppSettings(s: CppSettings) {
  localStorage.setItem(CPP_KEY, JSON.stringify(s));
  window.dispatchEvent(new CustomEvent("puirkle:cpp-changed", { detail: s }));
}

interface CppInfo { root: string; kind: "cmake" | "make" | "plain"; makeTargets: string[]; makeProgram: string; built: boolean; sources: number }

async function loadCpp(): Promise<CppInfo | null> {
  const root = getState().root;
  if (!root) return null;
  if (await api.pathExists(join(root, "CMakeLists.txt"))) {
    return { root, kind: "cmake", makeTargets: [], makeProgram: "", built: await api.pathExists(join(root, "build", "CMakeCache.txt")), sources: 0 };
  }
  const mk = (await readText(join(root, "Makefile"))) ?? (await readText(join(root, "makefile"))) ?? (await readText(join(root, "GNUmakefile")));
  if (mk != null) {
    const targets = new Set<string>();
    for (const line of mk.split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_.\-/]+)\s*:(?!=)/.exec(line);
      if (m && !m[1].startsWith(".") && !m[1].includes("%")) targets.add(m[1]);
    }
    const hasMake = (await capture("where", ["make"], root, 10)).ok;
    const hasMingw = !hasMake && (await capture("where", ["mingw32-make"], root, 10)).ok;
    return { root, kind: "make", makeTargets: [...targets], makeProgram: hasMingw ? "mingw32-make" : "make", built: false, sources: 0 };
  }
  const files = await api.listFiles(root).catch(() => [] as string[]);
  return { root, kind: "plain", makeTargets: [], makeProgram: "", built: false, sources: files.filter((f) => /\.(c|cc|cpp|cxx)$/i.test(f)).length };
}

function CMakePanel({ info }: { info: CppInfo }) {
  const cwd = info.root;
  const [config, setConfig] = usePersist<"Debug" | "Release">("puirkle.cmake.config", "Debug");
  const [targets, setTargets] = useState<string[] | null>(null);
  const build = join(cwd, "build");
  const cmake = (title: string, args: string[]) => runTask(title, [{ program: "cmake", args, cwd }]);
  const configure = () =>
    cmake("cmake configure", ["-S", ".", "-B", "build", `-DCMAKE_BUILD_TYPE=${config}`, "-DCMAKE_EXPORT_COMPILE_COMMANDS=ON"]);
  const doBuild = (target?: string) => cmake(`cmake build${target ? " " + target : ""}`, ["--build", "build", "--config", config, ...(target ? ["--target", target] : [])]);

  const loadTargets = async () => {
    if (!info.built) return setTargets([]);
    const r = await capture("cmake", ["--build", "build", "--target", "help"], cwd, 60);
    const names = new Set<string>();
    for (const l of r.out.split(/\r?\n/)) {
      const make = /^\.\.\.\s+(\S+)/.exec(l); // Unix Makefiles / MinGW
      const ninja = /^([^\s:]+):\s+(phony|CLEAN|\S+)/.exec(l); // Ninja
      const n = make?.[1] ?? ninja?.[1];
      if (n && !/^(all|clean|depend|edit_cache|rebuild_cache|install|list_install_components|help|test)$/.test(n) && !n.includes("/") && !n.endsWith(".o") && !n.endsWith(".obj")) names.add(n);
    }
    if (!names.size) {
      // Visual Studio generator: read the .vcxproj files in the build dir.
      const files = await api.listDir(build).catch(() => []);
      for (const f of files) if (f.name.endsWith(".vcxproj") && !/^(ALL_BUILD|ZERO_CHECK|INSTALL|RUN_TESTS)\./.test(f.name)) names.add(f.name.replace(/\.vcxproj$/, ""));
    }
    setTargets([...names]);
  };
  useEffect(() => { loadTargets(); }, [info.built, info]); // eslint-disable-line react-hooks/exhaustive-deps

  const runTarget = async (t: string) => {
    for (const p of [join(build, t + ".exe"), join(build, config, t + ".exe"), join(build, "bin", t + ".exe"), join(build, t)]) {
      if (await api.pathExists(p)) {
        runTask(t, [
          { program: "cmake", args: ["--build", "build", "--config", config, "--target", t], cwd },
          { program: p, args: [], cwd },
        ]);
        return;
      }
    }
    // Not built yet: build it and try again.
    const code = await doBuild(t);
    if (code === 0) {
      for (const p of [join(build, t + ".exe"), join(build, config, t + ".exe"), join(build, "bin", t + ".exe")]) if (await api.pathExists(p)) return runTask(t, [{ program: p, args: [], cwd }]);
      toast("warning", tr("toast.noExecutable", { name: t }));
    }
  };

  return (
    <>
      <div className="tw-toolbar">
        <select className="tw-select" value={config} onChange={(e) => setConfig(e.target.value as "Debug" | "Release")}>
          <option>Debug</option>
          <option>Release</option>
        </select>
        <IconBtn icon="settings-gear" title="Configure (cmake -S . -B build)" onClick={configure} />
        <IconBtn icon="tools" title="Build all" onClick={() => doBuild()} />
        <IconBtn icon="trash" title="Clean" onClick={() => doBuild("clean")} />
        <IconBtn icon="beaker" title="ctest" onClick={() => runTask("ctest", [{ program: "ctest", args: ["--test-dir", "build", "-C", config, "--output-on-failure"], cwd }])} />
      </div>
      <Section title="CMake project">
        <Row icon="file-code" label="CMakeLists.txt" onClick={() => openFile(join(cwd, "CMakeLists.txt"))} />
        <Row
          icon={info.built ? "pass" : "warning"}
          label={info.built ? "Configured (build/)" : "Not configured yet"}
          detail={info.built ? "compile_commands.json" : undefined}
          actions={!info.built ? <Btn label="Configure" primary onClick={configure} /> : undefined}
        />
      </Section>
      <Section title="Targets">
        {targets === null && <Loading />}
        {targets?.map((t) => (
          <Row
            key={t}
            icon="symbol-method"
            label={t}
            actions={
              <>
                <IconBtn className="row-action" icon="tools" title={`Build ${t}`} onClick={() => doBuild(t)} />
                <IconBtn icon="play" title={`Build and run ${t}`} onClick={() => runTarget(t)} />
              </>
            }
          />
        ))}
        {targets?.length === 0 && <Empty>{info.built ? "No targets found." : "Configure the project to list its targets."}</Empty>}
      </Section>
      <Section title="clangd">
        <Empty>
          Configuring with <code>CMAKE_EXPORT_COMPILE_COMMANDS=ON</code> writes <code>build/compile_commands.json</code>, which clangd uses for exact
          includes and flags.
        </Empty>
      </Section>
    </>
  );
}

function MakePanel({ info }: { info: CppInfo }) {
  const make = (t?: string) => runTask(`make${t ? " " + t : ""}`, [{ program: info.makeProgram, args: t ? [t] : [], cwd: info.root }]);
  return (
    <>
      <div className="tw-toolbar">
        <IconBtn icon="tools" title={info.makeProgram} onClick={() => make()} />
        {info.makeTargets.includes("clean") && <IconBtn icon="trash" title="make clean" onClick={() => make("clean")} />}
        <span className="tw-tag">{info.makeProgram}</span>
      </div>
      <Section title={`Makefile targets (${info.makeTargets.length})`}>
        {info.makeTargets.map((t) => (
          <Row key={t} icon="symbol-event" label={t} actions={<IconBtn icon="play" title={`make ${t}`} onClick={() => make(t)} />} />
        ))}
        {!info.makeTargets.length && <Empty>No explicit targets found in the Makefile.</Empty>}
      </Section>
    </>
  );
}

const C_STDS = ["c89", "c99", "c11", "c17", "c23"];
const CPP_STDS = ["c++11", "c++14", "c++17", "c++20", "c++23"];
const COMPILERS = ["g++", "clang++", "gcc", "clang", "cl"];

function SingleFilePanel({ info }: { info: CppInfo }) {
  const { data: tools } = useLive(() => api.detectTools().catch(() => []), [], 2000);
  const [s, setS] = useState<CppSettings>(readCppSettings);
  const opt = /(^|\s)(-O[0-3sg]|\/O[12d])(\s|$)/.exec(s.flags ?? "")?.[2] ?? "-O0";
  const extra = (s.flags ?? "").replace(/(^|\s)(-O[0-3sg]|\/O[12d])(?=\s|$)/g, " ").trim();
  const update = (patch: Partial<CppSettings>) => {
    const n = { ...s, ...patch };
    for (const k of Object.keys(n) as (keyof CppSettings)[]) if (!n[k]) delete n[k];
    setS(n);
    writeCppSettings(n);
  };
  const setFlags = (o: string, e: string) => update({ flags: [o === "-O0" ? "" : o, e].filter(Boolean).join(" ") });
  const available = COMPILERS.filter((c) => tools?.some((t) => t.name === c && t.path));
  const isC = s.compiler === "gcc" || s.compiler === "clang";

  const genCMake = async () => {
    const root = info.root;
    const files = (await api.listFiles(root)).filter((f) => /\.(c|cc|cpp|cxx)$/i.test(f)).map((f) => f.slice(root.length + 1).replace(/\\/g, "/"));
    const anyCpp = files.some((f) => !f.endsWith(".c"));
    const name = basename(root).replace(/[^A-Za-z0-9_]/g, "_") || "app";
    const std = (s.std ?? (anyCpp ? "c++20" : "c17")).replace(/^c\+\+|^c/, "");
    const text = [
      "cmake_minimum_required(VERSION 3.16)",
      `project(${name} LANGUAGES ${anyCpp ? "C CXX" : "C"})`,
      "",
      `set(CMAKE_${anyCpp ? "CXX" : "C"}_STANDARD ${std})`,
      `set(CMAKE_${anyCpp ? "CXX" : "C"}_STANDARD_REQUIRED ON)`,
      "set(CMAKE_EXPORT_COMPILE_COMMANDS ON)",
      "",
      `add_executable(${name}`,
      ...files.map((f) => `    ${f}`),
      ")",
      "",
    ].join("\n");
    await api.writeFile(join(root, "CMakeLists.txt"), text);
    toast("info", tr("toast.createdFile", { name: "CMakeLists.txt" }));
    openFile(join(root, "CMakeLists.txt"));
  };

  return (
    <>
      <Section title="Single-file build settings">
        <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 8px", alignItems: "center" }}>
          <span>Compiler</span>
          <select className="tw-select" value={s.compiler ?? ""} onChange={(e) => update({ compiler: e.target.value })}>
            <option value="">Auto</option>
            {COMPILERS.map((c) => (
              <option key={c} value={c} disabled={!!tools && !available.includes(c)}>
                {c}{tools && !available.includes(c) ? " (not found)" : ""}
              </option>
            ))}
          </select>
          <span>Standard</span>
          <select className="tw-select" value={s.std ?? ""} onChange={(e) => update({ std: e.target.value })}>
            <option value="">Default</option>
            {!isC && <optgroup label="C++">{CPP_STDS.map((v) => <option key={v} value={v}>{v}</option>)}</optgroup>}
            <optgroup label="C">{C_STDS.map((v) => <option key={v} value={v}>{v}</option>)}</optgroup>
          </select>
          <span>Optimize</span>
          <select className="tw-select" value={opt} onChange={(e) => setFlags(e.target.value, extra)}>
            <option value="-O0">-O0 (debug)</option>
            <option value="-O1">-O1</option>
            <option value="-O2">-O2 (release)</option>
            <option value="-O3">-O3</option>
            <option value="-Os">-Os (size)</option>
          </select>
          <span>Flags</span>
          <input className="tw-input" placeholder="-Wall -Wextra -lm" defaultValue={extra} onBlur={(e) => setFlags(opt, e.target.value.trim())} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} />
        </div>
        <div style={{ color: "var(--fg-muted)", marginTop: 8 }}>Used by Run for single C/C++ files. Changes apply immediately.</div>
        {tools && !available.length && (
          <div style={{ marginTop: 8 }}>
            <Btn icon="cloud-download" label="Install LLVM (clang)" onClick={() => import("../setup").then((m) => m.installTool("cpp"))} />
          </div>
        )}
      </Section>
      <Section title="Project">
        <Empty>
          {info.sources} C/C++ source file{info.sources === 1 ? "" : "s"} and no build system. A CMake project gives clangd exact flags
          (<code>compile_commands.json</code>) and lets you build multi-file programs.
          <div style={{ marginTop: 8 }}>
            <Btn icon="new-file" label="Generate CMakeLists.txt" onClick={genCMake} />
          </div>
        </Empty>
      </Section>
    </>
  );
}

function CppTool() {
  const { data } = useLive(loadCpp);
  if (data === undefined) return <Loading />;
  if (!data) return <Empty>Open a folder to configure C/C++ builds.</Empty>;
  if (data.kind === "cmake") return <CMakePanel info={data} />;
  if (data.kind === "make") return <MakePanel info={data} />;
  return <SingleFilePanel info={data} />;
}

registerTool({ id: "cpp.build", title: "Build", icon: "tools", component: CppTool });
