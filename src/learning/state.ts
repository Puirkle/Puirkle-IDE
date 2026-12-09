// Learning mode state: whether the Learn space is open, where the student is, and saved progress.
// Kept apart from the main store so Learn never touches tabs, projects or the user's files.
// Progress and drafts live in localStorage.
import { useSyncExternalStore } from "react";
import type { Course } from "./types";

export type LearnStep = "teach" | "type" | "try" | "challenge" | "done";
export const STEPS: LearnStep[] = ["teach", "type", "try", "challenge"];

interface LearnState {
  open: boolean;
  courseId: string | null;
  lessonId: string | null;
  step: LearnStep;
}

interface Progress {
  /** courseId -> ids of lessons whose challenge was passed */
  done: Record<string, string[]>;
  /** courseId -> last lesson opened */
  last: Record<string, string>;
}

const PROGRESS_KEY = "puirkle.learn.progress";
const DRAFT_KEY = "puirkle.learn.drafts";
const POS_KEY = "puirkle.learn.position";

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? { ...fallback, ...JSON.parse(v) } : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage full or unavailable: progress just isn't kept */
  }
}

const pos = read<Omit<LearnState, "open">>(POS_KEY, { courseId: null, lessonId: null, step: "teach" });
let state: LearnState = { open: false, ...pos };
let progress: Progress = read<Progress>(PROGRESS_KEY, { done: {}, last: {} });
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version++;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function getLearn(): LearnState {
  return state;
}

export function setLearn(p: Partial<LearnState>) {
  state = { ...state, ...p };
  const { courseId, lessonId, step } = state;
  write(POS_KEY, { courseId, lessonId, step: step === "done" ? "teach" : step });
  if (courseId && lessonId && (p.lessonId || p.courseId)) {
    progress = { ...progress, last: { ...progress.last, [courseId]: lessonId } };
    write(PROGRESS_KEY, progress);
  }
  emit();
}

export function useLearn<T>(sel: (s: LearnState) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

/** Re-render when progress changes (returns a counter). */
export function useProgressVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export function isDone(courseId: string, lessonId: string): boolean {
  return progress.done[courseId]?.includes(lessonId) ?? false;
}

export function markDone(courseId: string, lessonId: string) {
  if (isDone(courseId, lessonId)) return;
  progress = { ...progress, done: { ...progress.done, [courseId]: [...(progress.done[courseId] ?? []), lessonId] } };
  write(PROGRESS_KEY, progress);
  emit();
}

export function resetCourse(courseId: string) {
  const done = { ...progress.done };
  delete done[courseId];
  progress = { ...progress, done };
  write(PROGRESS_KEY, progress);
  try {
    const drafts = read<Record<string, string>>(DRAFT_KEY, {});
    for (const k of Object.keys(drafts)) if (k.startsWith(courseId + "/")) delete drafts[k];
    write(DRAFT_KEY, drafts);
  } catch {
    /* ignore */
  }
  emit();
}

export function doneCount(course: Course): number {
  const d = progress.done[course.id] ?? [];
  return course.lessons.filter((l) => d.includes(l.id)).length;
}

/** A lesson is open when it's the first one or the one before it was passed. */
export function isUnlocked(course: Course, index: number): boolean {
  return index === 0 || isDone(course.id, course.lessons[index - 1].id) || isDone(course.id, course.lessons[index].id);
}

/** The lesson to continue with: the last one opened if still unlocked, else the first not done. */
export function resumeLesson(course: Course): string {
  const last = progress.last[course.id];
  const i = course.lessons.findIndex((l) => l.id === last);
  if (i >= 0 && isUnlocked(course, i) && !isDone(course.id, last)) return last;
  const next = course.lessons.find((l) => !isDone(course.id, l.id));
  return (next ?? course.lessons[0]).id;
}

// ---- drafts: what the student typed, per course/lesson/step ----

export function loadDraft(courseId: string, lessonId: string, kind: "type" | "try" | "challenge"): string | null {
  const drafts = read<Record<string, string>>(DRAFT_KEY, {});
  return drafts[`${courseId}/${lessonId}/${kind}`] ?? null;
}

let draftTimer = 0;
const pending: Record<string, string> = {};
export function saveDraft(courseId: string, lessonId: string, kind: "type" | "try" | "challenge", text: string) {
  pending[`${courseId}/${lessonId}/${kind}`] = text;
  clearTimeout(draftTimer);
  draftTimer = window.setTimeout(() => {
    const drafts = read<Record<string, string>>(DRAFT_KEY, {});
    Object.assign(drafts, pending);
    for (const k of Object.keys(pending)) delete pending[k];
    write(DRAFT_KEY, drafts);
  }, 400);
}
