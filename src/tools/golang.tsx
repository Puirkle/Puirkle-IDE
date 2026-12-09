// GoLand-style Go tool window: module info, common go commands, and a test explorer.
import { useState } from "react";
import { registerTool } from "../editions";
import { api, basename, dirname, join, normPath, relativeTo } from "../ipc";
import { getState } from "../store";
import { openFile } from "../workspace";
import { capture, locate, readText, runTask, useLive } from "./nativeUtil";
import { Btn, Empty, IconBtn, Loading, Row, Section } from "./nativeUi";

interface GoTest { name: string; path: string; line: number; dir: string }
interface GoInfo { dir: string; module: string; goVersion: string; requires: { path: string; version: string; indirect: boolean }[]; tests: GoTest[]; toolVersion: string }

function parseGoMod(text: string) {
  const module = /^module\s+(\S+)/m.exec(text)?.[1] ?? "";
  const goVersion = /^go\s+(\S+)/m.exec(text)?.[1] ?? "";
  const requires: GoInfo["requires"] = [];
  let inBlock = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^require\s*\($/.test(line)) { inBlock = true; continue; }
    if (inBlock && line === ")") { inBlock = false; continue; }
    const m = (inBlock ? /^(\S+)\s+(\S+)(.*)$/ : /^require\s+(\S+)\s+(\S+)(.*)$/).exec(line);
    if (m && (inBlock || line.startsWith("require"))) requires.push({ path: m[1], version: m[2], indirect: /indirect/.test(m[3]) });
  }
  return { module, goVersion, requires };
}

async function loadGo(): Promise<GoInfo | null> {
  const dir = await locate("go.mod");
  if (!dir) return null;
  const mod = parseGoMod((await readText(join(dir, "go.mod"))) ?? "");
  const [hits, ver] = await Promise.all([
    api.search(dir, "^func (Test|Benchmark|Example|Fuzz)[A-Za-z0-9_]*\\(", true, true, false).catch(() => []),
    capture("go", ["version"], dir, 15),
  ]);
  const tests = hits
    .filter((h) => h.path.endsWith("_test.go"))
    .map((h) => ({ name: /^func (\w+)/.exec(h.text.trim())?.[1] ?? "?", path: h.path, line: h.line, dir: dirname(h.path) }));
  return { dir, ...mod, tests, toolVersion: ver.out.trim().replace(/^go version /, "") };
}

type Status = "pass" | "fail" | "skip" | "run";

function GoTool() {
  const { data } = useLive(loadGo);
  const [pkg, setPkg] = useState("");
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [running, setRunning] = useState(false);

  if (data === undefined) return <Loading />;
  if (!data)
    return (
      <Empty>
        No <code>go.mod</code> found.
        <div style={{ marginTop: 8 }}>
          <Btn icon="add" label="go mod init" onClick={() => { const r = getState().root; if (r) runTask("go mod init", [{ program: "go", args: ["mod", "init", basename(r).toLowerCase()], cwd: r }]); }} />
        </div>
      </Empty>
    );
  const cwd = data.dir;
  const go = (title: string, args: string[], program = "go") => runTask(title, [{ program, args, cwd }]);
  const relPkg = (dir: string) => {
    const r = relativeTo(cwd, dir).replace(/\\/g, "/");
    return normPath(dir) === normPath(cwd) ? "." : "./" + r;
  };

  /** Run tests with -json and record pass/fail per test. */
  const runTests = async (pkgDir?: string, test?: string) => {
    setRunning(true);
    const target = pkgDir ? relPkg(pkgDir) : "./...";
    const args = ["test", "-json", ...(test ? ["-run", `^${test}$`] : []), target];
    // mark as running
    setStatus((s) => {
      const n = { ...s };
      for (const t of data.tests) if ((!pkgDir || normPath(t.dir) === normPath(pkgDir)) && (!test || t.name === test)) n[t.dir + "|" + t.name] = "run";
      return n;
    });
    // Map import paths back to directories.
    const list = await capture("go", ["list", "-f", "{{.ImportPath}}|{{.Dir}}", target], cwd, 60);
    const dirOf = new Map(list.out.split(/\r?\n/).filter(Boolean).map((l) => { const [ip, d] = l.split("|"); return [ip, d] as [string, string]; }));
    const r = await api.exec("go", args, cwd, undefined, 900).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
    const next: Record<string, Status> = {};
    let failed = 0, passed = 0;
    for (const l of r.stdout.split(/\r?\n/)) {
      if (!l.startsWith("{")) continue;
      try {
        const ev = JSON.parse(l) as { Action: string; Package?: string; Test?: string };
        if (!ev.Test || !ev.Package) continue;
        const d = dirOf.get(ev.Package);
        if (!d) continue;
        const key = d + "|" + ev.Test.split("/")[0];
        if (ev.Action === "pass" || ev.Action === "fail" || ev.Action === "skip") {
          if (ev.Test.includes("/")) continue; // subtests roll up to the parent
          next[key] = ev.Action;
          ev.Action === "fail" ? failed++ : ev.Action === "pass" && passed++;
        }
      } catch { /* ignore */ }
    }
    setStatus((s) => {
      const n = { ...s, ...next };
      for (const k of Object.keys(n)) if (n[k] === "run") delete n[k];
      return n;
    });
    setRunning(false);
    if (failed || r.code !== 0) {
      // Show the readable output for failures.
      go(`go test ${test ?? target}`, ["test", ...(test ? ["-run", `^${test}$`] : []), "-v", target]);
    }
    void passed;
  };

  const byPkg = new Map<string, GoTest[]>();
  for (const t of data.tests) byPkg.set(t.dir, [...(byPkg.get(t.dir) ?? []), t]);
  const icon = (s?: Status) =>
    s === "pass" ? <i className="codicon codicon-pass" style={{ color: "#3fb950" }} /> :
    s === "fail" ? <i className="codicon codicon-error" style={{ color: "var(--error)" }} /> :
    s === "skip" ? <i className="codicon codicon-debug-step-over" /> :
    s === "run" ? <i className="codicon codicon-loading codicon-modifier-spin" /> :
    <i className="codicon codicon-circle-outline" style={{ opacity: 0.5 }} />;

  return (
    <>
      <div className="tw-toolbar">
        <IconBtn icon="tools" title="go build ./..." onClick={() => go("go build", ["build", "./..."])} />
        <IconBtn icon="play" title="go run ." onClick={() => go("go run", ["run", "."])} />
        <IconBtn icon="beaker" title="go test ./..." onClick={() => go("go test", ["test", "./..."])} />
        <IconBtn icon="checklist" title="go vet ./..." onClick={() => go("go vet", ["vet", "./..."])} />
        <IconBtn icon="symbol-ruler" title="gofmt -l -w ." onClick={() => go("gofmt", ["-l", "-w", "."], "gofmt")} />
        <IconBtn icon="sync" title="go mod tidy" onClick={() => go("go mod tidy", ["mod", "tidy"])} />
      </div>
      <Section title="Module">
        <Row icon="symbol-interface" label={<b>{data.module || basename(cwd)}</b>} detail={data.goVersion ? `go ${data.goVersion}` : undefined} onClick={() => openFile(join(cwd, "go.mod"))} />
        <Row icon="info" label={data.toolVersion || "Go toolchain not found"} />
        <div style={{ display: "flex", gap: 4, padding: "4px 0" }}>
          <input
            className="tw-input"
            placeholder="go get <package>[@version]"
            value={pkg}
            onChange={(e) => setPkg(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && pkg.trim()) { go(`go get ${pkg.trim()}`, ["get", pkg.trim()]); setPkg(""); } }}
          />
          <Btn icon="cloud-download" title="go get" onClick={() => { if (pkg.trim()) { go(`go get ${pkg.trim()}`, ["get", pkg.trim()]); setPkg(""); } }} />
        </div>
      </Section>
      <Section
        title={`Tests (${data.tests.length})`}
        right={running ? <i className="codicon codicon-loading codicon-modifier-spin" /> : <IconBtn icon="run-all" title="Run all tests" onClick={() => runTests()} />}
      >
        {[...byPkg.entries()].map(([dir, tests]) => (
          <div key={dir}>
            <Row
              icon="package"
              label={relPkg(dir)}
              detail={tests.length}
              actions={<IconBtn className="row-action" icon="play" title="Run package tests" onClick={() => runTests(dir)} />}
            />
            {tests.map((t) => (
              <div key={t.path + t.name} className="tw-row" style={{ paddingLeft: 26, cursor: "pointer" }} onClick={() => openFile(t.path, { line: t.line })}>
                {icon(status[t.dir + "|" + t.name])}
                <span className="grow">{t.name}</span>
                {t.name.startsWith("Test") && <IconBtn className="row-action" icon="play" title="Run test" onClick={() => runTests(t.dir, t.name)} />}
              </div>
            ))}
          </div>
        ))}
        {!data.tests.length && <Empty>No tests yet. Add a <code>func TestXxx(t *testing.T)</code> in a <code>_test.go</code> file.</Empty>}
      </Section>
      <Section title={`Requires (${data.requires.length})`}>
        {data.requires.map((r) => (
          <Row
            key={r.path}
            icon={r.indirect ? "references" : "package"}
            label={<span style={{ opacity: r.indirect ? 0.65 : 1 }}>{r.path}</span>}
            detail={r.version}
            actions={<IconBtn className="row-action" icon="link-external" title="pkg.go.dev" onClick={() => window.open(`https://pkg.go.dev/${r.path}`, "_blank")} />}
          />
        ))}
      </Section>
    </>
  );
}

registerTool({ id: "go.tools", title: "Go", icon: "symbol-interface", component: GoTool });
