// AI Chat sessions: kept outside the panel so closing the panel (or a run still going) loses
// nothing, and saved per project so chats come back after a restart. Like Cursor's chat history.
import { useSyncExternalStore } from "react";
import type { Attachment } from "./chatContext";
import type { ChatMsg, ToolCall } from "./providers";
import type { ToolResult } from "./ideTools";

export type Entry =
  | { kind: "user"; text: string; refs?: Attachment[] }
  | { kind: "ai"; text: string }
  | { kind: "tool"; label: string; result?: ToolResult; state: "asking" | "running" | "done" | "denied"; call: ToolCall; server?: string }
  | { kind: "error"; text: string }
  | { kind: "changes"; id: string; files: { path: string; before: string | null }[]; state: "kept" | "reverting" | "reverted" };

export interface ChatSession {
  id: string;
  /** Project folder the chat belongs to; null = no folder open. */
  root: string | null;
  title: string;
  updated: number;
  entries: Entry[];
  history: ChatMsg[];
  /** An outside agent answers in this chat (e.g. "antigravity"); none = the AI set up in Settings. */
  agent?: string;
  /** The agent's own session id, to pick the conversation up again after a restart. */
  agentSession?: string;
}

interface Store {
  sessions: ChatSession[];
  /** Open chat per project (key: root or ""). */
  current: Record<string, string>;
  /** Chats with an AI turn in progress (not saved). */
  busy: string[];
}

const KEY = "puirkle.chats";
const MAX_SESSIONS = 50;
const MAX_TOOL_TEXT = 20000;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const rootKey = (root: string | null) => root ?? "";

/** A chat saved while a step was waiting or running can't resume that step: settle it. */
function settle(s: ChatSession): ChatSession {
  return {
    ...s,
    entries: s.entries.map((e) =>
      e.kind === "tool" && (e.state === "asking" || e.state === "running")
        ? { ...e, state: e.state === "asking" ? "denied" : "done", result: e.result ?? { text: "Stopped (the app was closed).", isError: true } }
        : e.kind === "changes" && e.state === "reverting"
          ? { ...e, state: "kept" }
          : e,
    ),
  };
}

function load(): Store {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Store> | null;
    if (raw && Array.isArray(raw.sessions))
      return { sessions: raw.sessions.map(settle), current: raw.current ?? {}, busy: [] };
  } catch {
    /* corrupt: start fresh */
  }
  return { sessions: [], current: {}, busy: [] };
}

let store: Store = load();
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

function shrink(s: ChatSession): ChatSession {
  const cut = (t: string) => (t.length > MAX_TOOL_TEXT ? `${t.slice(0, MAX_TOOL_TEXT)}\n… (cut when saved)` : t);
  return {
    ...s,
    entries: s.entries.map((e) => (e.kind === "tool" && e.result ? { ...e, result: { ...e.result, text: cut(e.result.text) } } : e)),
    history: s.history.map((m) => (m.role === "tool" ? { ...m, results: m.results.map((r) => ({ ...r, text: cut(r.text) })) } : m)),
  };
}

function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    // Empty chats aren't worth keeping; newest first so trimming drops the oldest.
    let keep = store.sessions.filter((s) => s.entries.length).sort((a, b) => b.updated - a.updated).slice(0, MAX_SESSIONS).map(shrink);
    while (keep.length) {
      try {
        localStorage.setItem(KEY, JSON.stringify({ sessions: keep, current: store.current }));
        return;
      } catch {
        keep = keep.slice(0, -1); // storage full: drop the oldest chat and try again
      }
    }
  }, 400);
}

function emit() {
  listeners.forEach((l) => l());
  save();
}

export function useChats(): Store {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => store);
}

export function getSession(id: string): ChatSession | undefined {
  return store.sessions.find((s) => s.id === id);
}

/** The open chat for this project, made if there is none. */
export function currentSessionId(root: string | null): string {
  const id = store.current[rootKey(root)];
  if (id && getSession(id)) return id;
  // Reopen the latest chat for this project, or start one.
  const last = store.sessions.filter((s) => s.root === root).sort((a, b) => b.updated - a.updated)[0];
  if (last) {
    store = { ...store, current: { ...store.current, [rootKey(root)]: last.id } };
    return last.id;
  }
  return newSession(root, false);
}

export function newSession(root: string | null, notify = true): string {
  // Reuse an empty chat instead of piling them up.
  const empty = store.sessions.find((s) => s.root === root && !s.entries.length && !store.busy.includes(s.id));
  const s: ChatSession = empty ?? { id: newId(), root, title: "New chat", updated: Date.now(), entries: [], history: [] };
  store = {
    ...store,
    sessions: empty ? store.sessions : [...store.sessions, s],
    current: { ...store.current, [rootKey(root)]: s.id },
  };
  if (notify) emit();
  return s.id;
}

export function openSession(id: string) {
  const s = getSession(id);
  if (!s) return;
  store = { ...store, current: { ...store.current, [rootKey(s.root)]: id } };
  emit();
}

export function deleteSession(id: string) {
  const s = getSession(id);
  if (!s) return;
  const current = { ...store.current };
  if (current[rootKey(s.root)] === id) delete current[rootKey(s.root)];
  store = { ...store, sessions: store.sessions.filter((x) => x.id !== id), current };
  emit();
}

export function updateSession(id: string, fn: (s: ChatSession) => Partial<ChatSession>) {
  store = {
    ...store,
    sessions: store.sessions.map((s) => {
      if (s.id !== id) return s;
      const next = { ...s, ...fn(s), updated: Date.now() };
      if (next.title === "New chat") {
        const first = next.entries.find((e) => e.kind === "user");
        if (first) next.title = first.text.replace(/\s+/g, " ").trim().slice(0, 60) || "Chat";
      }
      return next;
    }),
  };
  emit();
}

export const setEntries = (id: string, fn: (es: Entry[]) => Entry[]) => updateSession(id, (s) => ({ entries: fn(s.entries) }));
export const pushHistory = (id: string, ...msgs: ChatMsg[]) => updateSession(id, (s) => ({ history: [...s.history, ...msgs] }));

export function setBusy(id: string, on: boolean) {
  const busy = store.busy.filter((x) => x !== id);
  store = { ...store, busy: on ? [...busy, id] : busy };
  listeners.forEach((l) => l());
}

export function whenAgo(t: number): string {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d} d ago` : new Date(t).toLocaleDateString();
}
