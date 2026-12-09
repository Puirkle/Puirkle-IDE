// Rider-style .NET tool window: solutions, projects, NuGet packages.
import { useState } from "react";
import { registerTool } from "../editions";
import { api, basename, dirname, relativeTo } from "../ipc";
import { getState } from "../store";
import { openFile } from "../workspace";
import { capture, readText, runTask, useLive } from "./nativeUtil";
import { Btn, Empty, IconBtn, Loading, Row, Section } from "./nativeUi";

interface PkgRef { name: string; version: string }
interface Proj { path: string; name: string; sdk: string; framework: string; isTest: boolean; exe: boolean; packages: PkgRef[] }
interface DotnetInfo { root: string; slns: string[]; projects: Proj[]; sdk: string }

function parseCsproj(path: string, xml: string): Proj {
  const packages: PkgRef[] = [];
  const re = /<PackageReference\s+([^>]*?)\/?>(?:([\s\S]*?)<\/PackageReference>)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const name = /Include="([^"]+)"/.exec(m[1])?.[1];
    const version = /Version="([^"]+)"/.exec(m[1])?.[1] ?? /<Version>([^<]+)<\/Version>/.exec(m[2] ?? "")?.[1] ?? "";
    if (name) packages.push({ name, version });
  }
  const framework = /<TargetFrameworks?>([^<]+)</.exec(xml)?.[1] ?? "";
  const sdk = /<Project\s+Sdk="([^"]+)"/.exec(xml)?.[1] ?? "";
  const isTest = /<IsTestProject>true/i.test(xml) || packages.some((p) => /^(Microsoft\.NET\.Test\.Sdk|xunit|NUnit|MSTest)/i.test(p.name));
  const exe = /<OutputType>\s*(Win)?Exe\s*</i.test(xml) || /Sdk\.Web/i.test(sdk);
  return { path, name: basename(path).replace(/\.(cs|fs|vb)proj$/, ""), sdk, framework, isTest, exe, packages };
}

async function loadDotnet(): Promise<DotnetInfo | null> {
  const root = getState().root;
  if (!root) return null;
  const files = await api.listFiles(root).catch(() => [] as string[]);
  const slns = files.filter((f) => /\.slnx?$/i.test(f));
  const projFiles = files.filter((f) => /\.(cs|fs|vb)proj$/i.test(f));
  if (!slns.length && !projFiles.length) return null;
  const projects = await Promise.all(projFiles.map(async (p) => parseCsproj(p, (await readText(p)) ?? "")));
  const v = await capture("dotnet", ["--version"], root, 15);
  return { root, slns, projects, sdk: v.ok ? v.out.trim() : "" };
}

function DotnetTool() {
  const { data } = useLive(loadDotnet);
  const [pkg, setPkg] = useState("");
  const [target, setTarget] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  if (data === undefined) return <Loading />;
  if (!data)
    return (
      <Empty>
        No .NET solution or project found.
        <div style={{ marginTop: 8, display: "flex", gap: 4, flexWrap: "wrap" }}>
          <Btn icon="add" label="New console app" onClick={() => { const r = getState().root; if (r) runTask("dotnet new console", [{ program: "dotnet", args: ["new", "console"], cwd: r }]); }} />
          <Btn icon="add" label="New class library" onClick={() => { const r = getState().root; if (r) runTask("dotnet new classlib", [{ program: "dotnet", args: ["new", "classlib"], cwd: r }]); }} />
        </div>
      </Empty>
    );
  const cwd = data.root;
  const main = data.slns[0] ?? data.projects[0]?.path;
  const dn = (title: string, args: string[]) => runTask(title, [{ program: "dotnet", args, cwd }]);
  const addTarget = target || data.projects[0]?.path || "";
  const addPkg = () => {
    const name = pkg.trim();
    if (!name || !addTarget) return;
    const [id, ver] = name.split("@");
    dn(`dotnet add package ${id}`, ["add", addTarget, "package", id, ...(ver ? ["--version", ver] : [])]);
    setPkg("");
  };

  return (
    <>
      <div className="tw-toolbar">
        <IconBtn icon="tools" title="dotnet build" onClick={() => dn("dotnet build", ["build", main])} />
        <IconBtn icon="beaker" title="dotnet test" onClick={() => dn("dotnet test", ["test", main])} />
        <IconBtn icon="cloud-download" title="dotnet restore" onClick={() => dn("dotnet restore", ["restore", main])} />
        <IconBtn icon="trash" title="dotnet clean" onClick={() => dn("dotnet clean", ["clean", main])} />
        <IconBtn icon="symbol-ruler" title="dotnet format" onClick={() => dn("dotnet format", ["format", main])} />
        <span className="tw-tag">{data.sdk ? `SDK ${data.sdk}` : "dotnet not found"}</span>
      </div>
      {data.slns.length > 0 && (
        <Section title="Solutions">
          {data.slns.map((s) => (
            <Row key={s} icon="symbol-namespace" label={relativeTo(cwd, s)} onClick={() => openFile(s)}
              actions={<IconBtn className="row-action" icon="tools" title="Build solution" onClick={() => dn(`build ${basename(s)}`, ["build", s])} />} />
          ))}
        </Section>
      )}
      <Section title={`Projects (${data.projects.length})`}>
        {data.projects.map((p) => {
          const expanded = open[p.path];
          return (
            <div key={p.path}>
              <Row
                icon={expanded ? "chevron-down" : "chevron-right"}
                label={<><b>{p.name}</b> <span style={{ color: "var(--fg-muted)" }}>{p.framework}</span></>}
                detail={p.isTest ? "test" : p.exe ? "app" : "lib"}
                title={p.path}
                onClick={() => setOpen({ ...open, [p.path]: !expanded })}
                actions={
                  <>
                    <IconBtn className="row-action" icon="go-to-file" title="Open project file" onClick={() => openFile(p.path)} />
                    <IconBtn className="row-action" icon="tools" title="Build" onClick={() => dn(`build ${p.name}`, ["build", p.path])} />
                    {p.isTest ? (
                      <IconBtn icon="beaker" title="Test" onClick={() => dn(`test ${p.name}`, ["test", p.path])} />
                    ) : p.exe ? (
                      <IconBtn icon="play" title="Run" onClick={() => runTask(p.name, [{ program: "dotnet", args: ["run", "--project", p.path], cwd: dirname(p.path) }])} />
                    ) : null}
                  </>
                }
              />
              {expanded &&
                p.packages.map((k) => (
                  <Row
                    key={k.name}
                    indent={1}
                    icon="package"
                    label={k.name}
                    detail={k.version || undefined}
                    actions={
                      <>
                        <IconBtn className="row-action" icon="link-external" title="nuget.org" onClick={() => window.open(`https://www.nuget.org/packages/${k.name}`, "_blank")} />
                        <IconBtn className="row-action" icon="trash" title="Remove package" onClick={() => dn(`remove ${k.name}`, ["remove", p.path, "package", k.name])} />
                      </>
                    }
                  />
                ))}
              {expanded && !p.packages.length && <div className="tw-row" style={{ paddingLeft: 40, color: "var(--fg-muted)" }}>No NuGet packages</div>}
            </div>
          );
        })}
      </Section>
      <Section title="Add NuGet package">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {data.projects.length > 1 && (
            <select className="tw-select" value={addTarget} onChange={(e) => setTarget(e.target.value)}>
              {data.projects.map((p) => <option key={p.path} value={p.path}>{p.name}</option>)}
            </select>
          )}
          <div style={{ display: "flex", gap: 4 }}>
            <input className="tw-input" placeholder="Package id (e.g. Newtonsoft.Json or Serilog@3.1.1)" value={pkg} onChange={(e) => setPkg(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPkg()} />
            <Btn icon="add" title="dotnet add package" onClick={addPkg} />
          </div>
        </div>
      </Section>
    </>
  );
}

registerTool({ id: "dotnet.tools", title: ".NET", icon: "symbol-class", component: DotnetTool });
