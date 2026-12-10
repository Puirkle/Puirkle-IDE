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

let config = load();
let status: AiStatus = { busy: 0, error: null };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function getAiConfig() {
  return config;
}
export function setAiConfig(p: Partial<AiConfig> | ((c: AiConfig) => Partial<AiConfig>)) {
  config = { ...config, ...(typeof p === "function" ? p(config) : p) };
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
