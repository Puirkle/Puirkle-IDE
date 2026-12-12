// Talks to the user's AI provider: Claude (official Anthropic SDK), any OpenAI-compatible
// server (OpenAI, OpenRouter, Gemini, Groq, LM Studio, llama.cpp…) or Ollama.
// All HTTP goes through the Rust `ai_http` bridge (no CORS issues with local servers).
import Anthropic from "@anthropic-ai/sdk";
import { invoke } from "@tauri-apps/api/core";
import { getAiConfig, setAiStatus, type AiConfig } from "./config";

interface HttpResult {
  status: number;
  body: string;
}

function http(url: string, opts: { method?: string; headers?: Record<string, string>; body?: string; timeoutSecs?: number } = {}) {
  return invoke<HttpResult>("ai_http", {
    url,
    method: opts.method ?? null,
    headers: opts.headers ?? null,
    body: opts.body ?? null,
    timeoutSecs: opts.timeoutSecs ?? 60,
  });
}

/** fetch() replacement for the Anthropic SDK that routes through the Rust bridge. */
const bridgeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
  delete headers["content-length"];
  const body = typeof init?.body === "string" ? init.body : undefined;
  const r = await http(url, { method: init?.method, headers, body, timeoutSecs: 120 });
  return new Response(r.body, { status: r.status, headers: { "content-type": "application/json" } });
}) as typeof fetch;

let anthropicClient: { key: string; client: Anthropic } | null = null;
function anthropic(key: string) {
  if (anthropicClient?.key !== key)
    anthropicClient = { key, client: new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, fetch: bridgeFetch, maxRetries: 1 }) };
  return anthropicClient.client;
}

export interface AskOpts {
  system: string;
  user: string;
  /** Autocomplete requests: low effort, short output. */
  fast?: boolean;
  maxTokens?: number;
  stop?: string[];
}

function errorText(status: number, body: string): string {
  try {
    const j = JSON.parse(body);
    const m = j?.error?.message ?? j?.error ?? j?.message;
    if (m) return `${status}: ${typeof m === "string" ? m : JSON.stringify(m)}`;
  } catch {
    /* not JSON */
  }
  return `${status}: ${body.slice(0, 200)}`;
}

function modelFor(c: AiConfig, fast?: boolean) {
  const p = c.provider;
  return (fast && c.completionModel[p]) || c.model[p] || c.completionModel[p];
}

/** One chat-style request; returns the reply text. */
export async function ask(o: AskOpts): Promise<string> {
  const c = getAiConfig();
  const model = modelFor(c, o.fast);
  if (!model) throw new Error("Choose a model in Settings → AI Assistant");
  setAiStatus({ busy: 1 });
  try {
    const text = await askRaw(c, model, o);
    setAiStatus({ busy: 0, error: null });
    return text;
  } catch (e) {
    setAiStatus({ busy: 0, error: String((e as Error)?.message ?? e) });
    throw e;
  }
}

async function askRaw(c: AiConfig, model: string, o: AskOpts): Promise<string> {
  if (c.provider === "anthropic") {
    if (!c.apiKey.anthropic) throw new Error("Add your Anthropic API key in Settings → AI Assistant");
    // Haiku has no server-side refusal fallback; the others route a declined request to a fallback model.
    const fallback = model.includes("haiku") ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
    const res = await anthropic(c.apiKey.anthropic).beta.messages.create({
      model,
      max_tokens: o.maxTokens ?? (o.fast ? 4000 : 16000),
      output_config: { effort: o.fast ? "low" : "medium" },
      system: o.system,
      messages: [{ role: "user", content: o.user }],
      ...(o.stop?.length ? { stop_sequences: o.stop } : {}),
      ...fallback,
    });
    if (res.stop_reason === "refusal") throw new Error("The model declined this request");
    return res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  }

  if (c.provider === "openai") {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (c.apiKey.openai) headers.authorization = `Bearer ${c.apiKey.openai}`;
    const r = await http(c.baseUrl.openai.replace(/\/+$/, "") + "/chat/completions", {
      headers,
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: o.system },
          { role: "user", content: o.user },
        ],
        max_tokens: o.maxTokens ?? (o.fast ? 400 : 4000),
        temperature: o.fast ? 0.1 : 0.2,
        ...(o.stop?.length ? { stop: o.stop.slice(0, 4) } : {}),
        stream: false,
      }),
    });
    if (r.status >= 400) throw new Error(errorText(r.status, r.body));
    return JSON.parse(r.body)?.choices?.[0]?.message?.content ?? "";
  }

  // Ollama
  const r = await http(c.baseUrl.ollama.replace(/\/+$/, "") + "/api/chat", {
    headers: { "content-type": "application/json" },
    timeoutSecs: 180,
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: o.system },
        { role: "user", content: o.user },
      ],
      options: { temperature: o.fast ? 0.1 : 0.2, num_predict: o.maxTokens ?? (o.fast ? 256 : 4096), ...(o.stop?.length ? { stop: o.stop } : {}) },
    }),
  });
  if (r.status >= 400) throw new Error(errorText(r.status, r.body));
  return JSON.parse(r.body)?.message?.content ?? "";
}

/** Ollama fill-in-the-middle (for code models like qwen2.5-coder, codellama, starcoder2). null = not supported. */
export async function ollamaFim(prefix: string, suffix: string, maxTokens: number): Promise<string | null> {
  const c = getAiConfig();
  const model = modelFor(c, true);
  const r = await http(c.baseUrl.ollama.replace(/\/+$/, "") + "/api/generate", {
    headers: { "content-type": "application/json" },
    timeoutSecs: 60,
    body: JSON.stringify({
      model,
      prompt: prefix,
      suffix,
      stream: false,
      options: { temperature: 0.1, num_predict: maxTokens, stop: ["\n\n\n"] },
    }),
  });
  if (r.status >= 400) {
    if (/does not support insert|suffix/i.test(r.body)) return null;
    throw new Error(errorText(r.status, r.body));
  }
  return JSON.parse(r.body)?.response ?? "";
}

/** Models offered by the configured server (for the settings dropdown). */
export async function listModels(c: AiConfig): Promise<string[]> {
  if (c.provider === "ollama") {
    const r = await http(c.baseUrl.ollama.replace(/\/+$/, "") + "/api/tags", { timeoutSecs: 5 });
    if (r.status >= 400) throw new Error(errorText(r.status, r.body));
    return (JSON.parse(r.body)?.models ?? []).map((m: { name: string }) => m.name);
  }
  if (c.provider === "openai") {
    const headers: Record<string, string> = {};
    if (c.apiKey.openai) headers.authorization = `Bearer ${c.apiKey.openai}`;
    const r = await http(c.baseUrl.openai.replace(/\/+$/, "") + "/models", { headers, timeoutSecs: 10 });
    if (r.status >= 400) throw new Error(errorText(r.status, r.body));
    return (JSON.parse(r.body)?.data ?? []).map((m: { id: string }) => m.id).sort();
  }
  return [];
}

// ---------------------------------------------------------------------------------- chat + tools

export interface ChatTool {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties?: Record<string, unknown>; required?: string[] };
}
export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}
export type ChatMsg =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; calls: ToolCall[]; raw?: unknown; provider?: string }
  | { role: "tool"; results: { id: string; name: string; text: string; isError?: boolean }[] };

export interface ChatReply {
  text: string;
  calls: ToolCall[];
  raw?: unknown;
  provider: string;
}

const parseArgs = (a: unknown): Record<string, unknown> => {
  if (a && typeof a === "object") return a as Record<string, unknown>;
  try {
    return JSON.parse(String(a || "{}"));
  } catch {
    return {};
  }
};

/** One model turn of a chat that may call tools. */
/** Assistant tool calls for an OpenAI-compatible server, sent back as the server gave them. */
function openAiToolCalls(m: Extract<ChatMsg, { role: "assistant" }>, gemini: boolean): unknown[] {
  const raw = m.provider === "openai" && Array.isArray(m.raw) ? (m.raw as Record<string, unknown>[]) : [];
  return m.calls.map((t, i) => {
    const r = raw.find((x) => x.id === t.id) ?? raw[i];
    if (r) return { ...r, id: t.id, type: "function" };
    const call: Record<string, unknown> = { id: t.id, type: "function", function: { name: t.name, arguments: JSON.stringify(t.args) } };
    // A call Gemini didn't make (older chat, other AI): Google's documented stand-in signature.
    if (gemini) call.extra_content = { google: { thought_signature: "skip_thought_signature_validator" } };
    return call;
  });
}

export async function chatOnce(system: string, history: ChatMsg[], tools: ChatTool[]): Promise<ChatReply> {
  const c = getAiConfig();
  const model = modelFor(c, false);
  if (!model) throw new Error("Choose a model in Settings → AI Assistant");
  setAiStatus({ busy: 1 });
  try {
    const r = await chatRaw(c, model, system, history, tools);
    setAiStatus({ busy: 0, error: null });
    return r;
  } catch (e) {
    setAiStatus({ busy: 0, error: String((e as Error)?.message ?? e) });
    throw e;
  }
}

async function chatRaw(c: AiConfig, model: string, system: string, history: ChatMsg[], tools: ChatTool[]): Promise<ChatReply> {
  if (c.provider === "anthropic") {
    if (!c.apiKey.anthropic) throw new Error("Add your Anthropic API key in Settings → AI Assistant");
    const messages: Anthropic.MessageParam[] = history.map((m): Anthropic.MessageParam => {
      if (m.role === "user") return { role: "user", content: m.text };
      if (m.role === "tool")
        return { role: "user", content: m.results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.text, is_error: !!r.isError })) };
      // Send Claude's own reply back unchanged (it carries thinking blocks that must stay with tool calls).
      if (m.provider === "anthropic" && m.raw) return { role: "assistant", content: m.raw as Anthropic.ContentBlockParam[] };
      return {
        role: "assistant",
        content: [
          ...(m.text ? [{ type: "text" as const, text: m.text }] : []),
          ...m.calls.map((t) => ({ type: "tool_use" as const, id: t.id, name: t.name, input: t.args })),
        ],
      };
    });
    const res = await anthropic(c.apiKey.anthropic).messages.create({
      model,
      max_tokens: 16000,
      system,
      messages,
      ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Tool.InputSchema })) } : {}),
    });
    if (res.stop_reason === "refusal") throw new Error("The model declined this request");
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, args: parseArgs(b.input) }));
    return { text: res.stop_reason === "max_tokens" ? text + "\n\n(The reply was cut off: it hit the length limit.)" : text, calls, raw: res.content, provider: "anthropic" };
  }

  if (c.provider === "openai") {
    const gemini = /generativelanguage\.googleapis\.com/.test(c.baseUrl.openai);
    const messages: unknown[] = [{ role: "system", content: system }];
    for (const m of history) {
      if (m.role === "user") messages.push({ role: "user", content: m.text });
      else if (m.role === "tool") for (const r of m.results) messages.push({ role: "tool", tool_call_id: r.id, content: r.text });
      else
        messages.push({
          role: "assistant",
          content: m.text || null,
          ...(m.calls.length ? { tool_calls: openAiToolCalls(m, gemini) } : {}),
        });
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (c.apiKey.openai) headers.authorization = `Bearer ${c.apiKey.openai}`;
    const r = await http(c.baseUrl.openai.replace(/\/+$/, "") + "/chat/completions", {
      headers,
      timeoutSecs: 300,
      body: JSON.stringify({
        model,
        messages,
        max_tokens: 8000,
        temperature: 0.2,
        stream: false,
        ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
      }),
    });
    if (r.status >= 400) throw new Error(errorText(r.status, r.body));
    const msg = JSON.parse(r.body)?.choices?.[0]?.message ?? {};
    const calls = (msg.tool_calls ?? []).map((t: { id?: string; function: { name: string; arguments: unknown } }, i: number) => ({
      id: t.id || `call_${Date.now()}_${i}`,
      name: t.function.name,
      args: parseArgs(t.function.arguments),
    }));
    // Keep the tool calls exactly as sent: Gemini puts a thought_signature in them that must come back.
    return { text: typeof msg.content === "string" ? msg.content : "", calls, raw: msg.tool_calls, provider: "openai" };
  }

  // Ollama
  const messages: unknown[] = [{ role: "system", content: system }];
  for (const m of history) {
    if (m.role === "user") messages.push({ role: "user", content: m.text });
    else if (m.role === "tool") for (const r of m.results) messages.push({ role: "tool", content: r.text, tool_name: r.name });
    else messages.push({ role: "assistant", content: m.text, ...(m.calls.length ? { tool_calls: m.calls.map((t) => ({ function: { name: t.name, arguments: t.args } })) } : {}) });
  }
  const r = await http(c.baseUrl.ollama.replace(/\/+$/, "") + "/api/chat", {
    headers: { "content-type": "application/json" },
    timeoutSecs: 600,
    body: JSON.stringify({
      model,
      stream: false,
      messages,
      options: { temperature: 0.2, num_predict: 4096 },
      ...(tools.length ? { tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
    }),
  });
  if (r.status >= 400) {
    if (tools.length && /does not support tools/i.test(r.body)) return chatRaw(c, model, system, history, []);
    throw new Error(errorText(r.status, r.body));
  }
  const msg = JSON.parse(r.body)?.message ?? {};
  const calls = (msg.tool_calls ?? []).map((t: { function: { name: string; arguments: unknown } }, i: number) => ({
    id: `call_${Date.now()}_${i}`,
    name: t.function.name,
    args: parseArgs(t.function.arguments),
  }));
  return { text: msg.content ?? "", calls, provider: "ollama" };
}
