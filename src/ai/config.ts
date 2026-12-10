// AI assistant configuration. Stored only on this PC (localStorage), separate from the
// normal settings so API keys never end up in exported/shared settings.
import { useSyncExternalStore } from "react";

export type AiProvider = "anthropic" | "openai" | "ollama";

export interface AiConfig {
  enabled: boolean;
  /** Ghost-text autocomplete while typing (Tab accepts). */
  inline: boolean;
  provider: AiProvider;
  /** Base URL for OpenAI-compatible servers and Ollama. */
  baseUrl: { openai: string; ollama: string };
  apiKey: { anthropic: string; openai: string };
  /** Model for Ctrl+I edits and "Fix with AI". */
  model: { anthropic: string; openai: string; ollama: string };
  /** Model for autocomplete; empty = same as `model`. */
  completionModel: { anthropic: string; openai: string; ollama: string };
  /** Wait after the last keystroke before asking for a completion (ms). */
  debounceMs: number;
  /** Longest ghost-text suggestion in lines. */
  maxLines: number;
  /** Saved connections (e.g. Gemini, Groq, Claude) to switch between in the chat. */
  connections: AiConnection[];
  /** Saved API keys, several per provider; the one in `apiKey` is the one in use. */
  keys: AiKey[];
}

/** One saved API key. `baseUrl` is the OpenAI-compatible server it belongs to ("" for Claude). */
export interface AiKey {
  id: string;
  name: string;
  provider: "anthropic" | "openai";
  baseUrl: string;
  key: string;
}

/** One saved AI connection: a provider, its server and key, and the model to use. */
export interface AiConnection {
  name: string;
  provider: AiProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export const OPENAI_PRESETS: { label: string; url: string; needsKey: boolean; model: string }[] = [
  { label: "OpenAI", url: "https://api.openai.com/v1", needsKey: true, model: "" },
  { label: "OpenRouter", url: "https://openrouter.ai/api/v1", needsKey: true, model: "" },
  { label: "NVIDIA (build.nvidia.com)", url: "https://integrate.api.nvidia.com/v1", needsKey: true, model: "" },
  { label: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", needsKey: true, model: "" },
  { label: "Groq", url: "https://api.groq.com/openai/v1", needsKey: true, model: "" },
  { label: "DeepSeek", url: "https://api.deepseek.com/v1", needsKey: true, model: "deepseek-chat" },
  { label: "Mistral", url: "https://api.mistral.ai/v1", needsKey: true, model: "codestral-latest" },
  { label: "LM Studio (local)", url: "http://localhost:1234/v1", needsKey: false, model: "" },
  { label: "llama.cpp server (local)", url: "http://localhost:8080/v1", needsKey: false, model: "" },
  { label: "vLLM / other (local)", url: "http://localhost:8000/v1", needsKey: false, model: "" },
];

export const ANTHROPIC_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (best quality)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (faster)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (fastest, cheapest)" },
];

const KEY = "puirkle.ai";

const defaults: AiConfig = {
  enabled: false,
  inline: true,
  provider: "ollama",
  baseUrl: { openai: "https://api.openai.com/v1", ollama: "http://localhost:11434" },
  apiKey: { anthropic: "", openai: "" },
  model: { anthropic: "claude-opus-5-5", openai: "", ollama: "" },
  completionModel: { anthropic: "claude-haiku-5-5", openai: "", ollama: "" },
  debounceMs: 350,
  maxLines: 12,
  connections: [],
  keys: [],
};

function load(): AiConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      ...defaults,
      ...raw,
      baseUrl: { ...defaults.baseUrl, ...raw.baseUrl },
      apiKey: { ...defaults.apiKey, ...raw.apiKey },
      model: { ...defaults.model, ...raw.model },
      completionModel: { ...defaults.completionModel, ...raw.completionModel },
      connections: Array.isArray(raw.connections) ? raw.connections : [],
      keys: Array.isArray(raw.keys) ? raw.keys : [],
    };
  } catch {
    return { ...defaults };
  }
}

/** Runtime status shown in the status bar (not persisted). */
export interface AiStatus {
  busy: number;
  error: string | null;
}

let config = withKeysSaved(load());

/** A key in use that is not saved yet (typed before keys could be saved, or from a saved connection) gets saved. */
function withKeysSaved(c: AiConfig): AiConfig {
  const keys = [...c.keys];
  for (const p of ["anthropic", "openai"] as const) {
    const key = c.apiKey[p];
    if (key && !keys.some((k) => k.provider === p && k.key === key)) {
      keys.push({ id: newKeyId(), name: p === "anthropic" ? "Claude key" : `${guessConnectionName({ ...c, provider: "openai" })} key`, provider: p, baseUrl: p === "openai" ? c.baseUrl.openai : "", key });
    }
  }
  return keys.length === c.keys.length ? c : { ...c, keys };
}
let status: AiStatus = { busy: 0, error: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function getAiConfig() {
  return config;
}
export function setAiConfig(p: Partial<AiConfig> | ((c: AiConfig) => Partial<AiConfig>)) {
  config = withKeysSaved({ ...config, ...(typeof p === "function" ? p(config) : p) });
  localStorage.setItem(KEY, JSON.stringify(config));
  emit();
}
export function getAiStatus() {
  return status;
}
export function setAiStatus(p: Partial<AiStatus>) {
  status = { ...status, ...p };
  emit();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useAiConfig() {
  return useSyncExternalStore(subscribe, getAiConfig);
}
export function useAiStatus() {
  return useSyncExternalStore(subscribe, getAiStatus);
}

/** Is the active provider configured well enough to send requests? */
export function aiReady(c = config): boolean {
  if (!c.enabled) return false;
  const model = c.model[c.provider] || c.completionModel[c.provider];
  if (!model) return false;
  if (c.provider === "anthropic") return !!c.apiKey.anthropic;
  if (c.provider === "openai") {
    const preset = OPENAI_PRESETS.find((p) => p.url === c.baseUrl.openai);
    return !!c.baseUrl.openai && (!preset?.needsKey || !!c.apiKey.openai);
  }
  return !!c.baseUrl.ollama;
}

export function providerLabel(c = config): string {
  if (c.provider === "anthropic") return "Claude";
  if (c.provider === "ollama") return "Ollama";
  return OPENAI_PRESETS.find((p) => p.url === c.baseUrl.openai)?.label ?? "OpenAI-compatible";
}

// ---- saved connections ---------------------------------------------------------------------

/** The connection the settings describe right now. */
export function currentConnection(c: AiConfig = config, name = ""): AiConnection {
  const p = c.provider;
  return {
    name,
    provider: p,
    baseUrl: p === "anthropic" ? "" : c.baseUrl[p],
    apiKey: p === "ollama" ? "" : c.apiKey[p],
    model: c.model[p],
  };
}

/** A short name for the current setup ("Groq", "Claude", "Ollama"). */
export function guessConnectionName(c: AiConfig = config): string {
  if (c.provider === "anthropic") return "Claude";
  if (c.provider === "ollama") return "Ollama";
  return OPENAI_PRESETS.find((x) => x.url === c.baseUrl.openai)?.label.replace(/ \(.*\)$/, "") ?? (c.baseUrl.openai.replace(/^https?:\/\//, "").split("/")[0] || "Server");
}

export function sameConnection(a: AiConnection, b: AiConnection) {
  return a.provider === b.provider && a.baseUrl === b.baseUrl && a.apiKey === b.apiKey;
}

/** Save the current settings as a named connection (replacing one with the same name or server). */
export function saveConnection(name: string) {
  const conn = currentConnection(config, name.trim() || guessConnectionName());
  setAiConfig((c) => ({ connections: [...c.connections.filter((x) => x.name !== conn.name && !sameConnection(x, conn)), conn] }));
}

export function deleteConnection(name: string) {
  setAiConfig((c) => ({ connections: c.connections.filter((x) => x.name !== name) }));
}

/** Switch to a saved connection (and optionally a different model on it). */
export function switchConnection(conn: AiConnection, model = conn.model) {
  setAiConfig((c) => {
    const p = conn.provider;
    return {
      provider: p,
      baseUrl: p === "anthropic" ? c.baseUrl : { ...c.baseUrl, [p]: conn.baseUrl },
      apiKey: p === "ollama" ? c.apiKey : { ...c.apiKey, [p]: conn.apiKey },
      model: { ...c.model, [p]: model },
      connections: c.connections.map((x) => (x.name === conn.name ? { ...x, model } : x)),
    };
  });
}

// ---- saved API keys ------------------------------------------------------------------------

function newKeyId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/** "sk-ant-api03-abcd…wxyz" -> "sk-ant-••••••wxyz": enough to tell keys apart without showing them. */
export function maskKey(key: string): string {
  if (key.length <= 10) return "•".repeat(key.length);
  const head = /^[a-z]+-(?:[a-z]+-)?/i.exec(key)?.[0] ?? key.slice(0, 3);
  return `${head}••••••${key.slice(-4)}`;
}

/** Saved keys for a provider (all OpenAI-compatible servers together; each shows its server). */
export function keysFor(c: AiConfig, provider: AiProvider): AiKey[] {
  return provider === "ollama" ? [] : c.keys.filter((k) => k.provider === provider);
}

/** Is this saved key the one in use right now? */
export function keyInUse(c: AiConfig, k: AiKey): boolean {
  return c.apiKey[k.provider] === k.key && (k.provider === "anthropic" || !k.baseUrl || k.baseUrl === c.baseUrl.openai);
}

/** Save a new key. It is put in use when the provider has no key in use yet. Returns false for an empty or duplicate key. */
export function addKey(provider: "anthropic" | "openai", name: string, key: string): boolean {
  key = key.trim();
  if (!key) return false;
  const baseUrl = provider === "openai" ? config.baseUrl.openai : "";
  if (config.keys.some((k) => k.provider === provider && k.key === key && k.baseUrl === baseUrl)) return false;
  const count = keysFor(config, provider).length;
  const label = provider === "anthropic" ? "Claude" : guessConnectionName({ ...config, provider: "openai" });
  const entry: AiKey = { id: newKeyId(), name: name.trim() || `${label} key${count ? ` ${count + 1}` : ""}`, provider, baseUrl, key };
  setAiConfig((c) => ({ keys: [...c.keys, entry], ...(c.apiKey[provider] ? {} : { apiKey: { ...c.apiKey, [provider]: key } }) }));
  return true;
}

/** Use a saved key (for an OpenAI-compatible key, also its server). */
export function selectKey(id: string) {
  setAiConfig((c) => {
    const k = c.keys.find((x) => x.id === id);
    if (!k) return {};
    return {
      provider: k.provider,
      apiKey: { ...c.apiKey, [k.provider]: k.key },
      ...(k.provider === "openai" && k.baseUrl ? { baseUrl: { ...c.baseUrl, openai: k.baseUrl } } : {}),
    };
  });
}

export function renameKey(id: string, name: string) {
  setAiConfig((c) => ({ keys: c.keys.map((k) => (k.id === id ? { ...k, name } : k)) }));
}

/** Delete a saved key. Deleting the key in use switches to another saved key of the same provider, or none. */
export function deleteKey(id: string) {
  setAiConfig((c) => {
    const k = c.keys.find((x) => x.id === id);
    if (!k) return {};
    const keys = c.keys.filter((x) => x.id !== id);
    if (!keyInUse(c, k)) return { keys };
    const next = keys.find((x) => x.provider === k.provider && (k.provider === "anthropic" || x.baseUrl === k.baseUrl));
    return { keys, apiKey: { ...c.apiKey, [k.provider]: next?.key ?? "" } };
  });
}
