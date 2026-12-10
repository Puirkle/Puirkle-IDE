import { useEffect, useState } from "react";
import { ANTHROPIC_MODELS, OPENAI_PRESETS, aiReady, currentConnection, deleteConnection, guessConnectionName, sameConnection, saveConnection, setAiConfig, switchConnection, useAiConfig, type AiProvider } from "./config";
import { ask, listModels } from "./providers";
import { t } from "../i18n";
import { McpSettings } from "./McpSettings";

const PROVIDERS: { id: AiProvider; label: string; desc: string }[] = [
  { id: "ollama", label: t("settings.ai.provider.ollama"), desc: t("settings.ai.provider.ollama.desc") },
  { id: "openai", label: t("settings.ai.provider.openai"), desc: t("settings.ai.provider.openai.desc") },
  { id: "anthropic", label: "Claude (Anthropic)", desc: t("settings.ai.provider.anthropic.desc") },
];

export function AiSettings({ query }: { query: string }) {
  const c = useAiConfig();
  const [connName, setConnName] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [modelErr, setModelErr] = useState<string | null>(null);
  const [test, setTest] = useState<{ state: "idle" | "busy" | "ok" | "bad"; msg?: string }>({ state: "idle" });
  const [showKey, setShowKey] = useState(false);
  const p = c.provider;

  // Live model list from the server (Ollama tags / OpenAI-compatible /models).
  useEffect(() => {
    let alive = true;
    setModels([]);
    setModelErr(null);
    if (p === "anthropic") return;
    const timer = setTimeout(() => {
      listModels(c)
        .then((m) => alive && setModels(m))
        .catch((e) => alive && setModelErr(String(e?.message ?? e)));
    }, 400);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [p, c.baseUrl.ollama, c.baseUrl.openai, c.apiKey.openai]);

  if (query && !("ai assistant autocomplete copilot model api key ollama openai claude gemini local " + t("settings.ai.title")).toLowerCase().includes(query)) return null;

  const preset = OPENAI_PRESETS.find((x) => x.url === c.baseUrl.openai);
  const modelOptions = p === "anthropic" ? ANTHROPIC_MODELS.map((m) => ({ id: m.id, label: m.label })) : models.map((m) => ({ id: m, label: m }));

  const modelPicker = (which: "model" | "completionModel") => {
    const value = c[which][p];
    const inList = modelOptions.some((m) => m.id === value);
    return (
      <div style={{ display: "flex", gap: 6 }}>
        <select className="setting-input" value={inList ? value : value ? "__custom" : ""} onChange={(e) => {
          if (e.target.value === "__custom") return;
          setAiConfig((cur) => ({ [which]: { ...cur[which], [p]: e.target.value } }));
        }}>
          <option value="">{which === "completionModel" ? t("settings.ai.model.sameAsAbove") : t("settings.ai.model.choose")}</option>
          {modelOptions.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          {!inList && value && <option value="__custom">{value}</option>}
        </select>
        <input className="setting-input" style={{ maxWidth: 220 }} placeholder={t("settings.ai.model.typeName")} value={inList ? "" : value} spellCheck={false}
          onChange={(e) => setAiConfig((cur) => ({ [which]: { ...cur[which], [p]: e.target.value.trim() } }))} />
      </div>
    );
  };

  const runTest = async () => {
    setTest({ state: "busy" });
    try {
      const r = await ask({ fast: true, system: "Reply with exactly: OK", user: "Say OK", maxTokens: p === "anthropic" ? 2000 : 20 });
      setTest({ state: "ok", msg: t("settings.ai.test.ok", { reply: r.trim().slice(0, 40) }) });
    } catch (e) {
      setTest({ state: "bad", msg: String((e as Error)?.message ?? e) });
    }
  };

  return (
    <section className="settings-section" id="ai-settings">
      <h2>{t("settings.ai.title")}</h2>
      <div className="setting-row bool">
        <label className="setting-bool">
          <input type="checkbox" checked={c.enabled} onChange={(e) => setAiConfig({ enabled: e.target.checked })} />
          <span>
            <span className="setting-title">AI: <b>{t("settings.ai.enable")}</b></span>
            <span className="setting-desc">{t("settings.ai.enable.desc")}</span>
          </span>
        </label>
      </div>

      <div className="setting-row">
        <span className="setting-title">AI: <b>{t("settings.ai.provider")}</b></span>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "6px 0" }}>
          {PROVIDERS.map((x) => (
            <button key={x.id} className={`btn ${p === x.id ? "" : "secondary"}`} onClick={() => setAiConfig({ provider: x.id })}>{x.label}</button>
          ))}
        </div>
        <span className="setting-desc">{PROVIDERS.find((x) => x.id === p)!.desc}</span>
      </div>

      <div className="setting-row">
        <span className="setting-title">AI: <b>Saved connections</b></span>
        <span className="setting-desc">Save each AI you use (for example Gemini, Groq and Claude) and switch between them from the model menu in AI Chat. Keys stay on this computer.</span>
        {c.connections.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4, margin: "6px 0" }}>
            {c.connections.map((x) => {
              const on = sameConnection(x, currentConnection(c));
              return (
                <div key={x.name} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <i className={`codicon codicon-${on ? "pass-filled" : "circle-large-outline"}`} style={{ color: on ? "var(--accent)" : "var(--fg-muted)" }} />
                  <b>{x.name}</b>
                  <span className="setting-desc" style={{ flex: 1, margin: 0 }}>{x.model || "no model chosen"}</span>
                  {!on && <button className="btn secondary" onClick={() => switchConnection(x)}>Use</button>}
                  <button className="btn secondary" aria-label={`Delete ${x.name}`} onClick={() => deleteConnection(x.name)}><i className="codicon codicon-trash" /></button>
                </div>
              );
            })}
          </div>
        )}
        <div style={{ display: "flex", gap: 6 }}>
          <input className="setting-input" style={{ maxWidth: 220 }} placeholder={guessConnectionName(c)} value={connName} onChange={(e) => setConnName(e.target.value)} />
          <button className="btn" onClick={() => (saveConnection(connName || guessConnectionName(c)), setConnName(""))}>Save current setup</button>
        </div>
      </div>

      {p === "openai" && (
        <div className="setting-row">
          <span className="setting-title">AI: <b>{t("settings.ai.server")}</b></span>
          <span className="setting-desc">{t("settings.ai.server.desc")}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <select className="setting-input" style={{ maxWidth: 240 }} value={preset?.url ?? ""} onChange={(e) => e.target.value && setAiConfig((cur) => ({ baseUrl: { ...cur.baseUrl, openai: e.target.value } }))}>
              <option value="">{t("settings.ai.server.custom")}</option>
              {OPENAI_PRESETS.map((x) => <option key={x.url} value={x.url}>{x.label}</option>)}
            </select>
            <input className="setting-input" value={c.baseUrl.openai} spellCheck={false} onChange={(e) => setAiConfig((cur) => ({ baseUrl: { ...cur.baseUrl, openai: e.target.value.trim() } }))} />
          </div>
        </div>
      )}
      {p === "ollama" && (
        <div className="setting-row">
          <span className="setting-title">AI: <b>{t("settings.ai.ollamaUrl")}</b></span>
          <span className="setting-desc">{t("settings.ai.ollamaUrl.desc")}</span>
          <input className="setting-input" value={c.baseUrl.ollama} spellCheck={false} onChange={(e) => setAiConfig((cur) => ({ baseUrl: { ...cur.baseUrl, ollama: e.target.value.trim() } }))} />
        </div>
      )}
      {(p === "anthropic" || (p === "openai" && preset?.needsKey !== false)) && (
        <div className="setting-row">
          <span className="setting-title">AI: <b>{t("settings.ai.apiKey")}</b></span>
          <span className="setting-desc">{t("settings.ai.apiKey.desc", { host: p === "anthropic" ? "api.anthropic.com" : c.baseUrl.openai || t("settings.ai.apiKey.serverAbove") })}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <input className="setting-input" type={showKey ? "text" : "password"} autoComplete="off" spellCheck={false} placeholder={p === "anthropic" ? "sk-ant-…" : "sk-…"}
              value={c.apiKey[p as "anthropic" | "openai"]} onChange={(e) => setAiConfig((cur) => ({ apiKey: { ...cur.apiKey, [p]: e.target.value.trim() } }))} />
            <button className="btn secondary" onClick={() => setShowKey((v) => !v)}>{showKey ? t("settings.ai.hide") : t("settings.ai.show")}</button>
          </div>
        </div>
      )}

      <div className="setting-row">
        <span className="setting-title">AI: <b>{t("settings.ai.model")}</b></span>
        <span className="setting-desc">
          {t("settings.ai.model.desc")}
          {p !== "anthropic" && " " + (modelErr ? t("settings.ai.model.listError", { error: modelErr }) : models.length ? t("settings.ai.model.found", { count: models.length }) : t("settings.ai.model.looking"))}
        </span>
        {modelPicker("model")}
      </div>
      <div className="setting-row">
        <span className="setting-title">AI: <b>{t("settings.ai.completionModel")}</b></span>
        <span className="setting-desc">{t("settings.ai.completionModel.desc")}</span>
        {modelPicker("completionModel")}
      </div>

      <div className="setting-row bool">
        <label className="setting-bool">
          <input type="checkbox" checked={c.inline} onChange={(e) => setAiConfig({ inline: e.target.checked })} />
          <span>
            <span className="setting-title">AI: <b>{t("settings.ai.inline")}</b></span>
            <span className="setting-desc">{t("settings.ai.inline.desc")}</span>
          </span>
        </label>
      </div>
      <div className="setting-row">
        <span className="setting-title">AI: <b>{t("settings.ai.delay")}</b></span>
        <span className="setting-desc">{t("settings.ai.delay.desc")}</span>
        <input type="number" className="setting-input narrow" min={100} max={3000} value={c.debounceMs} onChange={(e) => setAiConfig({ debounceMs: Math.max(100, Math.min(3000, Number(e.target.value) || 350)) })} />
      </div>
      <div className="setting-row">
        <span className="setting-title">AI: <b>{t("settings.ai.maxLines")}</b></span>
        <span className="setting-desc">{t("settings.ai.maxLines.desc")}</span>
        <input type="number" className="setting-input narrow" min={1} max={60} value={c.maxLines} onChange={(e) => setAiConfig({ maxLines: Math.max(1, Math.min(60, Number(e.target.value) || 12)) })} />
      </div>

      <div className="setting-row">
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <button className="btn" disabled={!aiReady({ ...c, enabled: true }) || test.state === "busy"} onClick={runTest}>
            {test.state === "busy" ? t("settings.ai.testing") : t("settings.ai.test")}
          </button>
          {test.msg && <span style={{ color: test.state === "ok" ? "var(--ok, #3fb950)" : "var(--error)" }}>{test.msg}</span>}
          {!aiReady({ ...c, enabled: true }) && <span className="setting-desc">{p !== "ollama" ? t("settings.ai.needModelKey") : t("settings.ai.needModel")}</span>}
        </div>
      </div>
      <McpSettings />
    </section>
  );
}
