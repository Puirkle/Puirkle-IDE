// Promise-based modal dialogs and VS Code-style quick input, rendered by <Overlays/>.
import { useSyncExternalStore, type ReactNode } from "react";

export interface QuickItem {
  label: string;
  description?: string;
  detail?: string;
  icon?: string;
  value?: unknown;
  keybinding?: string;
}

export type Overlay =
  | { kind: "confirm"; title: string; detail?: string; buttons: string[]; resolve: (v: string | null) => void }
  | {
      kind: "pick";
      placeholder: string;
      items: QuickItem[] | ((query: string) => Promise<QuickItem[]> | QuickItem[]);
      initial?: string;
      resolve: (v: QuickItem | null) => void;
    }
  | { kind: "custom"; render: (done: (v: unknown) => void) => ReactNode; resolve: (v: unknown) => void }
  | {
      kind: "input";
      placeholder: string;
      prompt?: string;
      value?: string;
      selection?: [number, number];
      validate?: (v: string) => string | null;
      resolve: (v: string | null) => void;
    };

let current: Overlay | null = null;
const listeners = new Set<() => void>();
function set(o: Overlay | null) {
  current = o;
  listeners.forEach((l) => l());
}
export function useOverlay() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
export function closeOverlay() {
  if (!current) return;
  const c = current;
  set(null);
  if (c.kind === "confirm") c.resolve(null);
  else c.resolve(null as never);
}
export function finishOverlay(v: unknown) {
  if (!current) return;
  const c = current;
  set(null);
  (c.resolve as (v: unknown) => void)(v);
}

export function confirmDialog(title: string, detail?: string, buttons = ["OK", "Cancel"]): Promise<string | null> {
  return new Promise((resolve) => set({ kind: "confirm", title, detail, buttons, resolve }));
}

export function quickPick(
  placeholder: string,
  items: QuickItem[] | ((query: string) => Promise<QuickItem[]> | QuickItem[]),
  initial?: string,
): Promise<QuickItem | null> {
  return new Promise((resolve) => set({ kind: "pick", placeholder, items, initial, resolve }));
}

export function inputBox(opts: {
  placeholder: string;
  prompt?: string;
  value?: string;
  selection?: [number, number];
  validate?: (v: string) => string | null;
}): Promise<string | null> {
  return new Promise((resolve) => set({ kind: "input", ...opts, resolve }));
}

/** Show a custom modal form; it calls done(value) to finish, or done(null) to cancel. */
export function customDialog<T>(render: (done: (v: T | null) => void) => ReactNode): Promise<T | null> {
  return new Promise((resolve) => set({ kind: "custom", render: render as (done: (v: unknown) => void) => ReactNode, resolve: resolve as (v: unknown) => void }));
}
