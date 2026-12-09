// RustRover-style tool windows: Cargo (targets, commands, toolchains) and Crates (dependencies + crates.io search).
import { useState } from "react";
import { registerTool } from "../editions";
import { basename, join } from "../ipc";
import { getState, toast } from "../store";
import { openFile } from "../workspace";
import { capture, locate, readText, runTask, useLive, usePersist } from "./nativeUtil";
import { Btn, Empty, IconBtn, Loading, Row, Section } from "./nativeUi";

interface Target { name: string; kind: string[]; src_path: string }
interface Pkg { name: string; version: string; manifest_path: string; targets: Target[] }
interface CargoInfo { dir: string; packages: Pkg[]; workspace: boolean; toolchain: string; toolchains: string[] }

async function loadCargo(): Promise<CargoInfo | null> {
  const dir = await locate("Cargo.toml");
  if (!dir) return null;
  // The workspace root (if any) is where cargo metadata is most useful.
  const [meta, active, list] = await Promise.all([
    capture("cargo", ["metadata", "--format-version", "1", "--no-deps"], dir, 60),
    capture("rustup", ["show", "active-toolchain"], dir, 20),
    capture("rustup", ["toolchain", "list"], dir, 20),
  ]);
  let packages: Pkg[] = [];
  let workspace = false;
  let wsDir = dir;
  if (meta.ok) {
    try {
      const j = JSON.parse(meta.out);
      packages = j.packages ?? [];
      workspace = (j.workspace_members?.length ?? 0) > 1;
      if (j.workspace_root) wsDir = j.workspace_root;
    } catch {
      /* fall through */
    }
  }
  if (!packages.length) {
    // cargo missing or manifest broken: show at least the package name.
    const toml = (await readText(join(dir, "Cargo.toml"))) ?? "";
    const name = /\[package\][^[]*?name\s*=\s*"([^"]+)"/s.exec(toml)?.[1] ?? basename(dir);
    packages = [{ name, version: "", manifest_path: join(dir, "Cargo.toml"), targets: [] }];
  }
  const strip = (s: string) => s.trim().split(/\s+/)[0];
  return {
    dir: wsDir,
    packages,
    workspace,
    toolchain: active.ok ? strip(active.out.split(/\r?\n/)[0] ?? "") : "",
    toolchains: list.out.split(/\r?\n/).map(strip).filter(Boolean),
  };
}

function CargoTool() {
  const { data, loading } = useLive(loadCargo);
  const [release, setRelease] = usePersist("puirkle.cargo.release", false);
  const [features, setFeatures] = usePersist("puirkle.cargo.features", "");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (data === undefined) return <Loading />;
  if (!data)
    return (
      <Empty>
        No <code>Cargo.toml</code> found in this project.
        <div style={{ marginTop: 8 }}>
          <Btn icon="add" label="cargo init" onClick={() => { const r = getState().root; if (r) runTask("cargo init", [{ program: "cargo", args: ["init"], cwd: r }]); }} />
        </div>
      </Empty>
    );

  const cwd = data.dir;
  const extra = () => [...(release ? ["--release"] : []), ...(features.trim() ? ["--features", features.trim()] : [])];
  const cargo = (title: string, args: string[], withExtra = true) =>
    runTask(`cargo ${title}`, [{ program: "cargo", args: [...args, ...(withExtra ? extra() : [])], cwd }]);

  const targetAction = (p: Pkg, t: Target) => {
    const pk = data.packages.length > 1 ? ["-p", p.name] : [];
    const k = t.kind[0];
    if (k === "bin") return { icon: "play", title: "Run", go: () => cargo(`run ${t.name}`, ["run", ...pk, "--bin", t.name]) };
    if (k === "example") return { icon: "play", title: "Run example", go: () => cargo(`run ${t.name}`, ["run", ...pk, "--example", t.name]) };
    if (k === "test") return { icon: "beaker", title: "Run test", go: () => cargo(`test ${t.name}`, ["test", ...pk, "--test", t.name]) };
    if (k === "bench") return { icon: "dashboard", title: "Run bench", go: () => cargo(`bench ${t.name}`, ["bench", ...pk, "--bench", t.name]) };
    return { icon: "beaker", title: "Test library", go: () => cargo(`test ${p.name}`, ["test", ...pk, "--lib"]) };
  };
  const kindIcon: Record<string, string> = { bin: "terminal", lib: "library", example: "lightbulb", test: "beaker", bench: "dashboard" };

  return (
    <>
      <div className="tw-toolbar">
        <IconBtn icon="tools" title="cargo build" onClick={() => cargo("build", ["build"])} />
        <IconBtn icon="play" title="cargo run" onClick={() => cargo("run", ["run"])} />
        <IconBtn icon="beaker" title="cargo test" onClick={() => cargo("test", ["test"])} />
        <IconBtn icon="check" title="cargo check" onClick={() => cargo("check", ["check"])} />
        <IconBtn icon="lightbulb" title="cargo clippy" onClick={() => cargo("clippy", ["clippy"])} />
        <IconBtn icon="symbol-ruler" title="cargo fmt" onClick={() => cargo("fmt", ["fmt"], false)} />
        <IconBtn icon="book" title="cargo doc --open" onClick={() => cargo("doc", ["doc", "--open"])} />
        <IconBtn icon="sync" title="cargo update" onClick={() => cargo("update", ["update"], false)} />
        <IconBtn icon="trash" title="cargo clean" onClick={() => cargo("clean", ["clean"], false)} />
        {loading && <i className="codicon codicon-loading codicon-modifier-spin" />}
      </div>
      <div className="tw-section" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={release} onChange={(e) => setRelease(e.target.checked)} /> Release (--release)
        </label>
        <input className="tw-input" placeholder="Features (comma separated)" value={features} onChange={(e) => setFeatures(e.target.value)} />
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ color: "var(--fg-muted)" }}>Toolchain</span>
          <select
            className="tw-select"
            style={{ flex: 1 }}
            value={data.toolchain}
            onChange={async (e) => {
              const tc = e.target.value;
              const r = await capture("rustup", ["override", "set", tc], cwd);
              toast(r.ok ? "info" : "error", r.ok ? `Toolchain for ${basename(cwd)} set to ${tc}` : r.err || "rustup failed");
              window.dispatchEvent(new CustomEvent("puirkle:task-done", { detail: { id: "rustup" } }));
            }}
          >
            {!data.toolchains.includes(data.toolchain) && <option value={data.toolchain}>{data.toolchain || "(rustup not found)"}</option>}
            {data.toolchains.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
        </label>
      </div>
      <Section title={data.workspace ? "Workspace members" : "Package"}>
        {data.packages.map((p) => {
          const collapsed = open[p.name] === false;
          return (
            <div key={p.manifest_path}>
              <Row
                icon={collapsed ? "chevron-right" : "chevron-down"}
                label={<b>{p.name}</b>}
                detail={p.version || undefined}
                onClick={() => setOpen({ ...open, [p.name]: collapsed })}
                actions={<IconBtn className="row-action" icon="go-to-file" title="Open Cargo.toml" onClick={() => openFile(p.manifest_path)} />}
              />
              {!collapsed &&
                p.targets.map((t) => {
                  const a = targetAction(p, t);
                  return (
                    <Row
                      key={t.kind.join() + t.name}
                      indent={1}
                      icon={kindIcon[t.kind[0]] ?? "file-code"}
                      label={t.name}
                      detail={t.kind.join(", ")}
                      title={t.src_path}
                      onClick={() => openFile(t.src_path)}
                      actions={<IconBtn icon={a.icon} title={a.title} onClick={a.go} />}
                    />
                  );
                })}
            </div>
          );
        })}
        {!data.packages.some((p) => p.targets.length) && <Empty>Install Rust (cargo) to see targets.</Empty>}
      </Section>
    </>
  );
}

// ---------------- Crates ----------------

interface Dep { name: string; version: string; kind: "normal" | "dev" | "build" }

export function parseCargoDeps(toml: string): Dep[] {
  const deps: Dep[] = [];
  let section: Dep["kind"] | null = null;
  let tableDep: Dep | null = null;
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const head = /^\[([^\]]+)\]$/.exec(line);
    if (head) {
      tableDep = null;
      const h = head[1].trim();
      const m = /(?:^|\.)(dependencies|dev-dependencies|build-dependencies)(?:\.(.+))?$/.exec(h);
      if (!m) {
        section = null;
        continue;
      }
      const kind: Dep["kind"] = m[1] === "dev-dependencies" ? "dev" : m[1] === "build-dependencies" ? "build" : "normal";
      if (m[2]) {
        tableDep = { name: m[2].replace(/"/g, ""), version: "", kind };
        deps.push(tableDep);
        section = null;
      } else section = kind;
      continue;
    }
    if (tableDep) {
      const v = /^version\s*=\s*"([^"]*)"/.exec(line);
      if (v) tableDep.version = v[1];
      else if (!tableDep.version && /^(path|git)\s*=/.test(line)) tableDep.version = line.split("=")[0].trim();
      continue;
    }
    if (!section) continue;
    const kv = /^([A-Za-z0-9_\-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const val = kv[2];
    const version = /^"([^"]*)"/.exec(val)?.[1] ?? /version\s*=\s*"([^"]*)"/.exec(val)?.[1] ?? (/path\s*=/.test(val) ? "path" : /git\s*=/.test(val) ? "git" : "");
    deps.push({ name: kv[1], version, kind: section });
  }
  return deps;
}

interface CrateHit { name: string; max_version?: string; newest_version?: string; description?: string; downloads?: number }

async function searchCrates(q: string, cwd: string): Promise<CrateHit[]> {
  try {
    const r = await fetch("https://crates.io/api/v1/crates?q=" + encodeURIComponent(q) + "&per_page=15");
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    return j.crates ?? [];
  } catch {
    // Fallback (offline CORS issues etc.): `cargo search`.
    const r = await capture("cargo", ["search", q, "--limit", "15"], cwd, 30);
    return r.out
      .split(/\r?\n/)
      .map((l) => /^([A-Za-z0-9_\-]+)\s*=\s*"([^"]+)"\s*(?:#\s*(.*))?$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => ({ name: m[1], max_version: m[2], description: m[3] }));
  }
}

function CratesTool() {
  const { data } = useLive(async () => {
    const dir = await locate("Cargo.toml");
    if (!dir) return null;
    const toml = (await readText(join(dir, "Cargo.toml"))) ?? "";
    return { dir, deps: parseCargoDeps(toml) };
  });
  const [q, setQ] = useState("");
  const [dev, setDev] = useState(false);
  const [hits, setHits] = useState<CrateHit[] | null>(null);
  const [searching, setSearching] = useState(false);

  if (data === undefined) return <Loading />;
  if (!data) return <Empty>No <code>Cargo.toml</code> found in this project.</Empty>;
  const cwd = data.dir;
  const doSearch = async () => {
    if (!q.trim()) return setHits(null);
    setSearching(true);
    setHits(await searchCrates(q.trim(), cwd));
    setSearching(false);
  };
  const add = (name: string) => runTask(`cargo add ${name}`, [{ program: "cargo", args: ["add", name, ...(dev ? ["--dev"] : [])], cwd }]);
  const remove = (d: Dep) =>
    runTask(`cargo remove ${d.name}`, [{ program: "cargo", args: ["remove", d.name, ...(d.kind === "dev" ? ["--dev"] : d.kind === "build" ? ["--build"] : [])], cwd }]);
  const installed = new Set(data.deps.map((d) => d.name));
  const groups: [Dep["kind"], string][] = [["normal", "Dependencies"], ["dev", "Dev dependencies"], ["build", "Build dependencies"]];

  return (
    <>
      <div className="tw-section" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", gap: 4 }}>
          <input
            className="tw-input"
            placeholder="Search crates.io…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && doSearch()}
          />
          <Btn icon="search" onClick={doSearch} title="Search" />
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={dev} onChange={(e) => setDev(e.target.checked)} /> Add as dev-dependency
        </label>
      </div>
      {searching && <Loading />}
      {hits && !searching && (
        <Section title={`Results (${hits.length})`} right={<IconBtn icon="close" title="Clear" onClick={() => setHits(null)} />}>
          {hits.map((h) => (
            <Row
              key={h.name}
              icon="package"
              label={
                <span title={h.description}>
                  <b>{h.name}</b> <span style={{ color: "var(--fg-muted)" }}>{h.description}</span>
                </span>
              }
              detail={h.max_version ?? h.newest_version}
              actions={installed.has(h.name) ? <span className="tw-tag ok">added</span> : <IconBtn icon="add" title={`cargo add ${h.name}`} onClick={() => add(h.name)} />}
            />
          ))}
          {!hits.length && <Empty>No crates found.</Empty>}
        </Section>
      )}
      {groups.map(([kind, title]) => {
        const list = data.deps.filter((d) => d.kind === kind);
        if (!list.length && kind !== "normal") return null;
        return (
          <Section key={kind} title={`${title} (${list.length})`}>
            {list.map((d) => (
              <Row
                key={kind + d.name}
                icon="package"
                label={d.name}
                detail={d.version || undefined}
                onClick={() => openFile(join(cwd, "Cargo.toml"))}
                actions={
                  <>
                    <IconBtn className="row-action" icon="link-external" title="docs.rs" onClick={() => window.open(`https://docs.rs/${d.name}`, "_blank")} />
                    <IconBtn className="row-action" icon="trash" title={`cargo remove ${d.name}`} onClick={() => remove(d)} />
                  </>
                }
              />
            ))}
            {!list.length && <Empty>No dependencies yet. Search above to add one.</Empty>}
          </Section>
        );
      })}
    </>
  );
}

registerTool({ id: "rust.cargo", title: "Cargo", icon: "gear", component: CargoTool });
registerTool({ id: "rust.crates", title: "Crates", icon: "package", component: CratesTool });

