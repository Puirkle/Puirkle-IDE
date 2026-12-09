// Web edition tool windows (WebStorm-style): npm Scripts, Packages, Live Preview.
import { useEffect, useMemo, useRef, useState } from "react";
import { registerTool } from "../editions";
import { api, basename, dirname, extname, join, normPath, samePath } from "../ipc";
import { useStore, getState, toast } from "../store";
import { modelForPath, openFile } from "../workspace";
import { monaco } from "../monacoSetup";
import { runTask, sh, useFsChange, terminalWith } from "./toolkit";

type PM = "npm" | "pnpm" | "yarn" | "bun";
interface PkgJson {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function NoFolder() {
  return <div className="tw-empty">Open a folder to use the web tools.</div>;
}

const isPkgJson = (root: string, p: string) => samePath(p, join(root, "package.json"));
const LOCKS: [string, PM][] = [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"], ["package-lock.json", "npm"]];

/** package.json, package manager and node_modules state, kept live. */
function useNodeProject() {
  const root = useStore((s) => s.root);
  const [pkg, setPkg] = useState<PkgJson | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [pm, setPm] = useState<PM>("npm");
  const [hasModules, setHasModules] = useState(true);

  const load = async () => {
    if (!root) return;
    const path = join(root, "package.json");
    // Prefer the editor's live text so unsaved edits show too.
    const live = modelForPath(path)?.getValue();
    try {
      const text = live ?? (await api.readFile(path));
      setPkg(JSON.parse(text));
      setError(null);
    } catch (e) {
      const missing = !(await api.pathExists(path).catch(() => false));
      if (missing) setPkg(null);
      else setError(String(e).replace(/^SyntaxError: /, ""));
    }
    let found: PM = "npm";
    for (const [f, m] of LOCKS) {
      if (await api.pathExists(join(root, f)).catch(() => false)) {
        found = m;
        break;
      }
    }
    setPm(found);
    setHasModules(await api.pathExists(join(root, "node_modules")).catch(() => true));
  };
  useEffect(() => {
    setPkg(undefined);
    void load();
  }, [root]); // eslint-disable-line react-hooks/exhaustive-deps
  useFsChange(
    (p) => !!root && (isPkgJson(root, p) || LOCKS.some(([f]) => samePath(p, join(root, f))) || samePath(p, join(root, "node_modules"))),
    () => void load(),
    [root],
    300,
  );
  // Live while typing in package.json.
  useEffect(() => {
    if (!root) return;
    const path = join(root, "package.json");
    let timer: number | undefined;
    const subs: monaco.IDisposable[] = [];
    const watch = (m: monaco.editor.ITextModel) => {
      if (m.uri.scheme === "file" && samePath(m.uri.fsPath, path))
        subs.push(m.onDidChangeContent(() => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), 300); }));
    };
    monaco.editor.getModels().forEach(watch);
    const created = monaco.editor.onDidCreateModel(watch);
    return () => {
      created.dispose();
      subs.forEach((d) => d.dispose());
      window.clearTimeout(timer);
    };
  }, [root]); // eslint-disable-line react-hooks/exhaustive-deps

  return { root, pkg, error, pm, hasModules, reload: load };
}

const installCmd = (pm: PM) => `${pm} install`;

function NoPackageJson({ root }: { root: string }) {
  return (
    <div className="tw-empty">
      No <code>package.json</code> in this folder.
      <div style={{ marginTop: 8 }}>
        <button className="btn small primary" onClick={() => void terminalWith("npm init", "npm init -y", root)}>Create package.json</button>
      </div>
    </div>
  );
}

function InstallBanner({ root, pm }: { root: string; pm: PM }) {
  return (
    <div className="tw-section" style={{ background: "color-mix(in srgb, var(--warning, #d29922) 14%, transparent)", padding: "8px 12px" }}>
      <i className="codicon codicon-warning" /> Dependencies aren't installed (no <code>node_modules</code>).
      <div style={{ marginTop: 6 }}>
        <button className="btn small primary" onClick={() => void terminalWith(`${pm} install`, installCmd(pm), root)}>
          <i className="codicon codicon-cloud-download" /> {installCmd(pm)}
        </button>
      </div>
    </div>
  );
}

// ================= npm Scripts =================
function ScriptsTool() {
  const { root, pkg, error, pm, hasModules } = useNodeProject();
  if (!root) return <NoFolder />;
  if (pkg === undefined && !error) return <div className="tw-empty"><i className="codicon codicon-loading codicon-modifier-spin" /> Reading package.json…</div>;
  if (pkg === null) return <NoPackageJson root={root} />;
  const scripts = Object.entries(pkg?.scripts ?? {});
  const run = (name: string) => void terminalWith(name, `${pm} run ${name}`, root);
  return (
    <>
      <div className="tw-toolbar">
        <span className="tw-tag" title="Detected from the lockfile">{pm}</span>
        <span className="grow" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{pkg?.name}</span>
        <button className="btn small" onClick={() => void terminalWith(`${pm} install`, installCmd(pm), root)} title={installCmd(pm)}>
          <i className="codicon codicon-cloud-download" /> Install
        </button>
        <button className="icon-btn" title="Open package.json" onClick={() => void openFile(join(root, "package.json"))}>
          <i className="codicon codicon-go-to-file" />
        </button>
      </div>
      {error && <div className="tw-output" style={{ color: "var(--error)" }}>package.json: {error}</div>}
      {!hasModules && <InstallBanner root={root} pm={pm} />}
      {scripts.length === 0 && !error && <div className="tw-empty">No scripts in package.json. Add a <code>"scripts"</code> section and it shows up here.</div>}
      {scripts.map(([name, cmd]) => (
        <div key={name} className="tw-row" style={{ cursor: "pointer", padding: "3px 12px" }} onDoubleClick={() => run(name)} title={`Double-click to run: ${cmd}`}>
          <button className="icon-btn" title={`${pm} run ${name}`} onClick={() => run(name)}>
            <i className="codicon codicon-play" style={{ color: "#3fb950" }} />
          </button>
          <div className="grow">
            <div><b>{name}</b></div>
            <div style={{ color: "var(--fg-muted)", fontSize: 11, fontFamily: "var(--mono, Consolas, monospace)", overflow: "hidden", textOverflow: "ellipsis" }}>{cmd}</div>
          </div>
        </div>
      ))}
    </>
  );
}

// ================= Packages =================
interface Outdated { current?: string; wanted?: string; latest?: string }
interface NpmHit { name: string; version: string; description?: string }

function pmArgs(pm: PM, op: "add" | "addDev" | "remove", pkgs: string[]): string[] {
  switch (op) {
    case "add": return pm === "npm" ? ["install", ...pkgs] : ["add", ...pkgs];
    case "addDev": return pm === "npm" ? ["install", "-D", ...pkgs] : pm === "bun" ? ["add", "-d", ...pkgs] : ["add", "-D", ...pkgs];
    case "remove": return pm === "npm" ? ["uninstall", ...pkgs] : ["remove", ...pkgs];
  }
}

function WebPackagesTool() {
  const { root, pkg, pm, hasModules } = useNodeProject();
  const [outdated, setOutdated] = useState<Record<string, Outdated>>({});
  const [installed, setInstalled] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<NpmHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [dev, setDev] = useState(false);
  const seq = useRef(0);

  const deps = useMemo(
    () => [
      ...Object.entries(pkg?.dependencies ?? {}).map(([name, spec]) => ({ name, spec, dev: false })),
      ...Object.entries(pkg?.devDependencies ?? {}).map(([name, spec]) => ({ name, spec, dev: true })),
    ],
    [pkg],
  );
  const depKey = deps.map((d) => d.name + d.spec).join();

  // Installed versions from node_modules, then latest versions from the registry.
  useEffect(() => {
    if (!root || !deps.length) return;
    const my = ++seq.current;
    void Promise.all(
      deps.map(async (d) => {
        try {
          return [d.name, (JSON.parse(await api.readFile(join(root, "node_modules", ...d.name.split("/"), "package.json"))) as { version: string }).version] as const;
        } catch {
          return [d.name, ""] as const;
        }
      }),
    ).then((v) => my === seq.current && setInstalled(Object.fromEntries(v)));
    setChecking(true);
    void sh("npm", ["outdated", "--json"], root, 90).then((r) => {
      if (my !== seq.current) return;
      setChecking(false);
      try {
        setOutdated(r.stdout.trim() ? JSON.parse(r.stdout) : {});
      } catch { /* offline */ }
    });
  }, [root, depKey, hasModules]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live npm registry search.
  useEffect(() => {
    const q = query.trim();
    if (!q) return setHits([]);
    const ctrl = new AbortController();
    const t = window.setTimeout(async () => {
      setSearching(true);
      try {
        const r = await fetch("https://registry.npmjs.org/-/v1/search?text=" + encodeURIComponent(q) + "&size=15", { signal: ctrl.signal });
        const j = (await r.json()) as { objects: { package: NpmHit }[] };
        setHits(j.objects.map((o) => o.package));
      } catch { /* aborted/offline */ }
      setSearching(false);
    }, 250);
    return () => {
      ctrl.abort();
      window.clearTimeout(t);
    };
  }, [query]);

  if (!root) return <NoFolder />;
  if (pkg === null) return <NoPackageJson root={root} />;

  const task = async (title: string, args: string[]) => {
    setBusy(title);
    await runTask(title, [{ program: pm, args, cwd: root }]);
    setBusy(null);
  };
  const upgradable = deps.filter((d) => outdated[d.name]?.latest && outdated[d.name].latest !== (installed[d.name] || outdated[d.name].current));

  return (
    <>
      <div className="tw-toolbar" style={{ flexDirection: "column", alignItems: "stretch" }}>
        <input className="tw-input" placeholder="Search npm to add a package" value={query} onChange={(e) => setQuery(e.target.value)} />
        <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
          <input type="checkbox" checked={dev} onChange={(e) => setDev(e.target.checked)} /> Add as dev dependency
          {searching && <i className="codicon codicon-loading codicon-modifier-spin" />}
        </label>
      </div>
      {hits.length > 0 && (
        <div style={{ borderBottom: "1px solid var(--border)", maxHeight: "45%", overflow: "auto" }}>
          {hits.map((h) => {
            const already = deps.some((d) => d.name === h.name);
            return (
              <div key={h.name} className="tw-row" style={{ alignItems: "flex-start", padding: "4px 12px" }} title={h.description}>
                <div className="grow">
                  <div><b>{h.name}</b> <span className="tw-tag">{h.version}</span></div>
                  {h.description && <div style={{ color: "var(--fg-muted)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis" }}>{h.description}</div>}
                </div>
                <button
                  className="btn small"
                  disabled={!!busy || already}
                  onClick={() => void task(`${pm} add ${h.name}`, pmArgs(pm, dev ? "addDev" : "add", [h.name])).then(() => setQuery(""))}
                >
                  {already ? "Added" : "Add"}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {busy && <div className="tw-section"><span className="tw-tag"><i className="codicon codicon-loading codicon-modifier-spin" /> {busy} — output in the Output panel</span></div>}
      {!hasModules && <InstallBanner root={root} pm={pm} />}
      <div className="tw-section" style={{ paddingBottom: 0, display: "flex", alignItems: "center", gap: 8 }}>
        <h4 style={{ flex: 1 }}>{deps.length} dependencies {checking && <span style={{ textTransform: "none" }}>· checking for updates…</span>}</h4>
        {upgradable.length > 0 && (
          <button className="btn small" disabled={!!busy} onClick={() => void task("Upgrade all", pmArgs(pm, "add", upgradable.filter((d) => !d.dev).map((d) => `${d.name}@latest`))).then(() => {
            const devs = upgradable.filter((d) => d.dev).map((d) => `${d.name}@latest`);
            if (devs.length) return task("Upgrade dev", pmArgs(pm, "addDev", devs));
          })}>
            Upgrade all ({upgradable.length})
          </button>
        )}
      </div>
      {deps.length === 0 && <div className="tw-empty">No dependencies yet — search above to add one.</div>}
      {deps.map((d) => {
        const o = outdated[d.name];
        const cur = installed[d.name] || o?.current;
        const newer = o?.latest && o.latest !== cur ? o.latest : null;
        return (
          <div key={(d.dev ? "D:" : "") + d.name} className="tw-row" title={`${d.name} ${d.spec}`}>
            <span className="grow">{d.name} {d.dev && <span className="tw-tag">dev</span>}</span>
            <span className={`tw-tag ${cur ? "" : "bad"}`} title={cur ? `installed ${cur} (wants ${d.spec})` : "not installed"}>{cur || d.spec}</span>
            {newer && <span className="tw-tag ok" title="Latest version">→ {newer}</span>}
            {newer && (
              <button className="icon-btn row-action" title={`Upgrade to ${newer}`} disabled={!!busy} onClick={() => void task(`Upgrade ${d.name}`, pmArgs(pm, d.dev ? "addDev" : "add", [`${d.name}@latest`]))}>
                <i className="codicon codicon-arrow-up" />
              </button>
            )}
            <button className="icon-btn row-action" title="Remove" disabled={!!busy} onClick={() => void task(`Remove ${d.name}`, pmArgs(pm, "remove", [d.name]))}>
              <i className="codicon codicon-trash" />
            </button>
          </div>
        );
      })}
    </>
  );
}

// ================= Live Preview =================
let lastHtml: string | null = null;
const isHttp = (u: string) => /^(https?:)?\/\//i.test(u) || /^(data|blob):/i.test(u);

function resolveLocal(htmlPath: string, ref: string): string {
  const clean = ref.split(/[?#]/)[0];
  const parts = (clean.startsWith("/") ? (getState().root ?? dirname(htmlPath)) : dirname(htmlPath)).split(/[\\/]/);
  for (const seg of clean.replace(/^\//, "").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(decodeURIComponent(seg));
  }
  return parts.join("\\");
}

async function readLive(path: string): Promise<string | null> {
  const m = modelForPath(path);
  if (m) return m.getValue();
  try {
    return await api.readFile(path);
  } catch {
    return null;
  }
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((x) => x != null) ?? null;

/** Inline local stylesheets and scripts so the srcdoc iframe is self-contained. Returns the html and the files it used. */
async function buildPreview(htmlPath: string, scrollY: number): Promise<{ html: string; deps: string[] }> {
  let html = (await readLive(htmlPath)) ?? "";
  const deps = [htmlPath];
  const replacements: [string, Promise<string>][] = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const href = attr(tag, "href");
    if (!href || isHttp(href) || !/stylesheet/i.test(attr(tag, "rel") ?? "")) continue;
    const p = resolveLocal(htmlPath, href);
    deps.push(p);
    replacements.push([tag, readLive(p).then((css) => (css == null ? tag : `<style data-src="${href}">\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`))]);
  }
  for (const m of html.matchAll(/<script\b([^>]*)>\s*<\/script>/gi)) {
    const tag = m[0];
    const src = attr(m[1], "src");
    if (!src || isHttp(src)) continue;
    const p = resolveLocal(htmlPath, src);
    deps.push(p);
    const rest = m[1].replace(/\bsrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, "");
    replacements.push([tag, readLive(p).then((js) => (js == null ? tag : `<script${rest} data-src="${src}">\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>`))]);
  }
  for (const [tag, rep] of replacements) {
    const r = await rep;
    html = html.replace(tag, () => r);
  }
  // Error reporting + scroll keeping, injected first so it sees every error.
  const probe = `<script>(function(){var P=function(k,m){try{parent.postMessage({__puirklePreview:1,kind:k,msg:String(m)},"*")}catch(e){}};
window.addEventListener("error",function(e){P("error",(e.message||"Error")+(e.lineno?" (line "+e.lineno+")":""))});
window.addEventListener("unhandledrejection",function(e){P("error","Unhandled rejection: "+(e.reason&&e.reason.message||e.reason))});
var ce=console.error,cw=console.warn;console.error=function(){P("error",[].slice.call(arguments).join(" "));ce.apply(console,arguments)};
console.warn=function(){P("warn",[].slice.call(arguments).join(" "));cw.apply(console,arguments)};
addEventListener("scroll",function(){P("scroll",scrollY)},{passive:true});
addEventListener("load",function(){scrollTo(0,${Math.round(scrollY)})});
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(a&&!/^#/.test(a.getAttribute("href"))){e.preventDefault();P("link",a.getAttribute("href"))}},true);})();</script>`;
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + probe) : probe + html;
  return { html, deps };
}

const DEVICES = [
  { id: "desktop", label: "Desktop", icon: "device-desktop", width: 0 },
  { id: "tablet", label: "Tablet", icon: "device-mobile", width: 768 },
  { id: "phone", label: "Phone", icon: "device-mobile", width: 375 },
];

function PreviewTool() {
  const active = useStore((s) => s.active);
  if (active && extname(active) === "html" && !active.includes("://")) lastHtml = active;
  const target = lastHtml;
  const [doc, setDoc] = useState<string>("");
  const [deps, setDeps] = useState<string[]>([]);
  const [device, setDevice] = useState("desktop");
  const [logs, setLogs] = useState<{ kind: string; msg: string }[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);
  const scroll = useRef(0);
  const timer = useRef<number | undefined>(undefined);

  const rebuild = () => {
    if (!target) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const r = await buildPreview(target, scroll.current);
      setLogs([]);
      setDoc(r.html);
      setDeps((d) => (d.join("|") === r.deps.join("|") ? d : r.deps));
    }, 150);
  };
  useEffect(() => {
    scroll.current = 0;
    rebuild();
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-render on every keystroke in the html file or any file it pulls in.
  useEffect(() => {
    const want = new Set(deps.map(normPath));
    const subs: monaco.IDisposable[] = [];
    const watch = (m: monaco.editor.ITextModel) => {
      if (m.uri.scheme === "file" && want.has(normPath(m.uri.fsPath))) subs.push(m.onDidChangeContent(rebuild));
    };
    monaco.editor.getModels().forEach(watch);
    const created = monaco.editor.onDidCreateModel(watch);
    return () => {
      created.dispose();
      subs.forEach((d) => d.dispose());
    };
  }, [deps]); // eslint-disable-line react-hooks/exhaustive-deps
  // …and when those files change on disk.
  useFsChange((p) => deps.some((d) => samePath(d, p)), rebuild, [deps], 150);

  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || !e.data?.__puirklePreview) return;
      const { kind, msg } = e.data as { kind: string; msg: string };
      if (kind === "scroll") scroll.current = Number(msg) || 0;
      else if (kind === "link") {
        if (isHttp(msg)) void api.runSteps(`open-${Date.now()}`, [{ program: "cmd", args: ["/c", "start", "", msg], cwd: dirname(target!) }]);
        else if (target) void openFile(resolveLocal(target, msg));
      } else setLogs((l) => [...l.slice(-49), { kind, msg }]);
    };
    window.addEventListener("message", h);
    return () => window.removeEventListener("message", h);
  }, [target]);

  if (!target)
    return (
      <div className="tw-empty">
        Open an <code>.html</code> file to see it here. The preview updates as you type — in the HTML and in the CSS and JS files it links.
      </div>
    );

  const width = DEVICES.find((d) => d.id === device)!.width;
  const openInBrowser = () => {
    void api.runSteps(`open-${Date.now()}`, [{ program: "cmd", args: ["/c", "start", "", target], cwd: dirname(target) }]).catch((e) => toast("error", String(e)));
  };
  const errors = logs.filter((l) => l.kind === "error").length;
  return (
    <>
      <div className="tw-toolbar">
        <span className="grow" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={target}>
          <i className="codicon codicon-file-code" /> {basename(target)}
        </span>
        {DEVICES.map((d) => (
          <button key={d.id} className="icon-btn" title={d.width ? `${d.label} (${d.width}px)` : d.label} onClick={() => setDevice(d.id)}
            style={device === d.id ? { background: "color-mix(in srgb, var(--accent) 25%, transparent)" } : undefined}>
            <i className={`codicon codicon-${d.icon}`} style={d.id === "tablet" ? { transform: "scale(1.25)" } : undefined} />
          </button>
        ))}
        <button className="icon-btn" title="Open in browser (saved file)" onClick={openInBrowser}><i className="codicon codicon-link-external" /></button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", justifyContent: "center", background: width ? "var(--bg)" : undefined, overflow: "auto" }}>
        <iframe
          ref={frame}
          className="tw-preview"
          title="Live preview"
          sandbox="allow-scripts allow-forms allow-modals allow-popups"
          srcDoc={doc}
          style={width ? { width, flex: "none", boxShadow: "0 0 0 1px var(--border)" } : undefined}
        />
      </div>
      {logs.length > 0 && (
        <div style={{ maxHeight: 120, overflow: "auto", borderTop: "1px solid var(--border)" }}>
          <div className="tw-toolbar" style={{ borderBottom: "none" }}>
            <span className={`tw-tag ${errors ? "bad" : ""}`}>{errors} error(s)</span>
            <span style={{ flex: 1 }} />
            <button className="icon-btn" title="Clear" onClick={() => setLogs([])}><i className="codicon codicon-clear-all" /></button>
          </div>
          {logs.map((l, i) => (
            <div key={i} className="tw-output" style={{ padding: "1px 12px", color: l.kind === "error" ? "var(--error)" : "var(--warning, #d29922)" }}>{l.msg}</div>
          ))}
        </div>
      )}
    </>
  );
}

registerTool({ id: "web.scripts", title: "npm Scripts", label: "Scripts", icon: "run-all", component: ScriptsTool });
registerTool({ id: "web.packages", title: "Packages", icon: "package", component: WebPackagesTool });
registerTool({ id: "web.preview", title: "Live Preview", label: "Preview", icon: "preview", component: PreviewTool });
