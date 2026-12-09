// The Learn space: a course picker, then lessons with four steps (Learn, Type along, Try it,
// Challenge) and a calm completion screen. Course content is data (./courses); this is only the UI.
import { Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { t, type MessageKey } from "../i18n";
import { useStore } from "../store";
import { sendInput, stopRun } from "../run";
import { parseRunErrors, type RunError } from "../explain";
import { COURSES, courseById } from "./courses";
import type { Course, Lesson } from "./types";
import {
  STEPS, doneCount, isDone, isUnlocked, loadDraft, markDone, resetCourse, resumeLesson, saveDraft, setLearn, useLearn, useProgressVersion,
  type LearnStep,
} from "./state";
import { analyze, type TypeReport } from "./typeAlong";
import { CodeBlock, CodeEditor, TypeAlongEditor, describeMistake } from "./LearnEditor";
import { checkCode, checkDom, checkOutput, lineDiffKind } from "./check";
import { runCaptured, runLive, type Captured } from "./runner";
import "./learn.css";

/** Text colour on a filled accent surface (same rule as the app shell). */
function inkOn(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return 1.05 / (L + 0.05) >= 4.5 ? "#ffffff" : "#1a1917";
}

const accentStyle = (c: Course) => ({ "--accent": c.accent, "--accent-fg": inkOn(c.accent) }) as CSSProperties;

/** Lesson text with `inline code` between backticks. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/`([^`]+)`/);
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : <Fragment key={i}>{p}</Fragment>))}</>;
}

/** t() with React nodes in the placeholders. */
function tx(key: MessageKey, vars: Record<string, ReactNode>): ReactNode {
  const marks: Record<string, string> = {};
  for (const k of Object.keys(vars)) marks[k] = `\u0001${k}\u0001`;
  const parts = t(key, marks).split("\u0001");
  return parts.map((p, i) => (i % 2 ? <Fragment key={i}>{vars[p]}</Fragment> : <Fragment key={i}>{p}</Fragment>));
}

export function LearnView() {
  const courseId = useLearn((s) => s.courseId);
  const course = courseById(courseId);
  return <div className="learn">{course ? <LessonView course={course} /> : <CoursePicker />}</div>;
}

// ---------------------------------------------------------------- course picker

function CoursePicker() {
  useProgressVersion();
  const open = (c: Course) => setLearn({ courseId: c.id, lessonId: resumeLesson(c), step: "teach" });
  return (
    <div className="learn-scroll">
      <div className="learn-picker">
        <header className="learn-picker-head">
          <h1>{t("learn.title")}</h1>
          <p>{t("learn.subtitle")}</p>
        </header>
        <div className="learn-cards">
          {COURSES.map((c) => {
            const done = doneCount(c);
            const total = c.lessons.length;
            return (
              <article key={c.id} className="learn-card" style={accentStyle(c)}>
                <div className="learn-card-top">
                  <span className="learn-card-icon"><i className={`codicon codicon-${c.icon}`} /></span>
                  <div>
                    <h2>{c.title}</h2>
                    <span className="learn-meta">{c.level === "starter" ? t("learn.course.starter", { n: total }) : t("learn.course.full", { n: total })}</span>
                  </div>
                </div>
                <p className="learn-card-blurb">{c.blurb}</p>
                {c.needs && <p className="learn-meta">{t("learn.course.needs", { tool: c.needs })}</p>}
                <div className="learn-card-foot">
                  <div className="learn-bar" aria-label={t("learn.course.progress", { done, total })}>
                    <span style={{ width: `${(done / total) * 100}%` }} />
                  </div>
                  <span className="learn-meta">{t("learn.course.progress", { done, total })}</span>
                </div>
                <div className="learn-card-actions">
                  <button className="btn primary" onClick={() => open(c)}>
                    {done === 0 ? t("learn.course.start") : done === total ? t("learn.course.review") : t("learn.course.continue")}
                  </button>
                  {done > 0 && (
                    <button className="btn learn-quiet" onClick={() => window.confirm(t("learn.course.resetConfirm")) && resetCourse(c.id)}>
                      {t("learn.course.reset")}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- lesson

function LessonView({ course }: { course: Course }) {
  useProgressVersion();
  const lessonId = useLearn((s) => s.lessonId);
  const step = useLearn((s) => s.step);
  const index = Math.max(0, course.lessons.findIndex((l) => l.id === lessonId));
  const lesson = course.lessons[index];
  // A locked lesson (e.g. after "start over") falls back to where the student can continue.
  useEffect(() => {
    if (!isUnlocked(course, index) || lesson.id !== lessonId) setLearn({ lessonId: resumeLesson(course), step: "teach" });
  }, [course, index, lesson.id, lessonId]);

  const [typed, setTyped] = useState(() => analyze(loadDraft(course.id, lesson.id, "type") ?? "", lesson.example).done);
  useEffect(() => setTyped(analyze(loadDraft(course.id, lesson.id, "type") ?? "", lesson.example).done), [course.id, lesson.id, lesson.example]);
  const passed = isDone(course.id, lesson.id);
  const canGoOn = typed || passed;
  const go = (s: LearnStep) => setLearn({ step: s });
  // Try it and Challenge open once the example has been typed (or the lesson was passed before).
  useEffect(() => {
    if ((step === "try" || step === "challenge") && !canGoOn) setLearn({ step: "type" });
  }, [step, canGoOn]);

  return (
    <div className="learn-lesson" style={accentStyle(course)}>
      <nav className="learn-rail" aria-label={t("learn.lessons")}>
        <button className="learn-back" onClick={() => setLearn({ courseId: null })}>
          <i className="codicon codicon-arrow-left" />
          {t("learn.back")}
        </button>
        <div className="learn-rail-course">
          <i className={`codicon codicon-${course.icon}`} />
          <span>{course.title}</span>
          <span className="learn-meta">{t("learn.course.progress", { done: doneCount(course), total: course.lessons.length })}</span>
        </div>
        <ol className="learn-rail-list">
          {course.lessons.map((l, i) => {
            const unlocked = isUnlocked(course, i);
            const done = isDone(course.id, l.id);
            return (
              <li key={l.id}>
                <button
                  className={`learn-rail-item ${l.id === lesson.id ? "on" : ""} ${done ? "done" : ""}`}
                  disabled={!unlocked}
                  title={unlocked ? undefined : t("learn.lesson.locked")}
                  aria-current={l.id === lesson.id ? "step" : undefined}
                  onClick={() => setLearn({ lessonId: l.id, step: "teach" })}
                >
                  <span className="learn-rail-mark">
                    {done ? <i className="codicon codicon-pass-filled" aria-label={t("learn.lesson.done")} /> : unlocked ? <span className="learn-num">{i + 1}</span> : <i className="codicon codicon-lock" />}
                  </span>
                  <span className="learn-rail-title">{l.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
      <div className="learn-scroll">
        <main className="learn-main">
          <div className="learn-kicker">{t("learn.lesson.of", { n: index + 1, total: course.lessons.length })}</div>
          <h1 className="learn-h1">{lesson.title}</h1>
          <p className="learn-objective">
            <strong>{t("learn.objective")}:</strong> {lesson.objective}
          </p>
          {step !== "done" && (
            <div className="learn-steps" role="tablist">
              {STEPS.map((s, i) => {
                const locked = (s === "try" || s === "challenge") && !canGoOn;
                return (
                  <button
                    key={s}
                    role="tab"
                    aria-selected={step === s}
                    className={`learn-step ${step === s ? "on" : ""}`}
                    disabled={locked}
                    title={locked ? t("learn.step.locked") : undefined}
                    onClick={() => go(s)}
                  >
                    <span className="learn-step-n">{i + 1}</span>
                    {t(`learn.step.${s}` as MessageKey)}
                    {locked && <i className="codicon codicon-lock" />}
                  </button>
                );
              })}
            </div>
          )}
          <section className="learn-body" key={`${lesson.id}/${step}`}>
            {step === "teach" && <TeachStep course={course} lesson={lesson} onNext={() => go("type")} />}
            {step === "type" && <TypeStep course={course} lesson={lesson} onTyped={setTyped} onNext={() => go("try")} />}
            {step === "try" && <TryStep course={course} lesson={lesson} onNext={() => go("challenge")} />}
            {step === "challenge" && <ChallengeStep course={course} lesson={lesson} onPass={() => { markDone(course.id, lesson.id); go("done"); }} />}
            {step === "done" && <DoneStep course={course} index={index} />}
          </section>
        </main>
      </div>
    </div>
  );
}

function TeachStep({ course, lesson, onNext }: { course: Course; lesson: Lesson; onNext: () => void }) {
  return (
    <>
      <div className="learn-prose">
        {lesson.teach.map((p, i) => (
          <p key={i}><Rich text={p} /></p>
        ))}
      </div>
      <h3 className="learn-h3">{t("learn.teach.example")}</h3>
      <CodeBlock code={lesson.example} language={course.monacoLanguage} />
      {lesson.exampleOutput != null && (
        <>
          <h3 className="learn-h3">{t("learn.try.expect")}</h3>
          <pre className="learn-out quiet">{lesson.exampleOutput}</pre>
        </>
      )}
      <div className="learn-actions">
        <button className="btn primary" onClick={onNext}>
          {t("learn.teach.go")}
          <i className="codicon codicon-arrow-right" />
        </button>
      </div>
    </>
  );
}

function TypeStep({ course, lesson, onTyped, onNext }: { course: Course; lesson: Lesson; onTyped: (done: boolean) => void; onNext: () => void }) {
  const [initial, setInitial] = useState(() => loadDraft(course.id, lesson.id, "type") ?? "");
  const [reset, setReset] = useState(0);
  const [report, setReport] = useState<TypeReport | null>(null);
  const pct = report ? Math.floor((report.correct / Math.max(1, report.total)) * 100) : 0;
  const first = report?.mistakes[0];
  return (
    <>
      <p className="learn-lead">{t("learn.type.intro")}</p>
      <TypeAlongEditor
        target={lesson.example}
        language={course.monacoLanguage}
        initial={initial}
        resetKey={reset}
        onReport={(r, text) => {
          setReport(r);
          saveDraft(course.id, lesson.id, "type", text);
          onTyped(r.done);
        }}
      />
      <div className="learn-typebar">
        <div className="learn-bar big" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={report?.done ? 100 : pct}>
          <span style={{ width: `${report?.done ? 100 : pct}%` }} />
        </div>
        <span className="learn-meta">{t("learn.type.progress", { percent: report?.done ? 100 : pct })}</span>
      </div>
      <div className={`learn-hint ${first ? "warn" : report?.done ? "ok" : ""}`} aria-live="polite">
        {first ? (
          <>
            <i className="codicon codicon-info" />
            <span>
              {t("learn.type.where", { line: first.line })} {first.want.length === 1 ? tx("learn.type.expected", { char: <code>{first.want}</code> }) : describeMistake(first)}
            </span>
          </>
        ) : report?.done ? (
          <>
            <i className="codicon codicon-pass" />
            <span>{t("learn.type.done")}</span>
          </>
        ) : (
          <span className="learn-meta">{t("learn.type.allGood")}</span>
        )}
      </div>
      <div className="learn-actions">
        <button className="btn primary" disabled={!report?.done} onClick={onNext}>
          {t("learn.next")}
          <i className="codicon codicon-arrow-right" />
        </button>
        <button
          className="btn learn-quiet"
          onClick={() => {
            setInitial("");
            saveDraft(course.id, lesson.id, "type", "");
            setReset((n) => n + 1);
          }}
        >
          {t("learn.type.restart")}
        </button>
      </div>
    </>
  );
}

/** Program output with the plain-language "What went wrong" explanations under it. */
function OutputBox({ text, running, sessionId, empty }: { text: string | null; running?: boolean; sessionId?: string | null; empty?: string }) {
  const [input, setInput] = useState("");
  const errors: RunError[] = useMemo(() => (text && !running ? parseRunErrors(text) : []), [text, running]);
  return (
    <div className="learn-output">
      <div className="learn-output-head">
        <span>{t("learn.try.output")}</span>
        {running && <span className="learn-meta">{t("learn.try.running")}</span>}
      </div>
      <pre className="learn-out" aria-live="polite">
        {text == null ? <span className="learn-meta">{empty ?? t("learn.try.noOutput")}</span> : text.trim() === "" && !running ? <span className="learn-meta">{t("learn.try.empty")}</span> : text}
      </pre>
      {running && sessionId && (
        <input
          className="learn-input"
          placeholder={t("learn.try.input")}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void sendInput(sessionId, input);
              setInput("");
            }
          }}
        />
      )}
      {errors.length > 0 && (
        <div className="learn-explain">
          <h4>
            <i className="codicon codicon-lightbulb" />
            {t("learn.whatWrong")}
          </h4>
          {errors.map((e, i) => (
            <div key={i} className="learn-explain-item">
              <div className="learn-explain-msg">{e.line ? `${t("learn.type.where", { line: e.line })} ` : ""}{e.message}</div>
              <div>{e.explain}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function sessionText(chunks: { text: string; meta?: boolean }[]): string {
  return chunks.filter((c) => !c.meta).map((c) => c.text).join("");
}

function HtmlPreview({ html }: { html: string }) {
  return <iframe className="learn-preview" title={t("learn.try.preview")} sandbox="" srcDoc={html} />;
}

function TryStep({ course, lesson, onNext }: { course: Course; lesson: Lesson; onNext: () => void }) {
  const [code, setCode] = useState(() => loadDraft(course.id, lesson.id, "try") ?? lesson.example);
  const [reset, setReset] = useState(0);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [local, setLocal] = useState<string | null>(null);
  const session = useStore((s) => (sessionId ? s.runs.find((r) => r.id === sessionId) : undefined));
  const html = course.language === "html";

  const run = async () => {
    setLocal(null);
    setSessionId(null);
    const r = await runLive(course, lesson, code);
    if (r.missing) setLocal(t("learn.missing", { tool: r.missing }));
    else if (r.preview) setLocal(r.preview.output);
    else if (r.id) setSessionId(r.id);
  };
  const text = session ? sessionText(session.chunks) : local;

  return (
    <>
      <p className="learn-lead">{t(html ? "learn.try.introHtml" : "learn.try.intro")}</p>
      {lesson.tryIt && (
        <p className="learn-idea">
          <strong>{t("learn.try.idea")}:</strong> <Rich text={lesson.tryIt} />
        </p>
      )}
      <CodeEditor
        value={code}
        language={course.monacoLanguage}
        label={t("learn.step.try")}
        resetKey={reset}
        onChange={(v) => {
          setCode(v);
          saveDraft(course.id, lesson.id, "try", v);
        }}
      />
      {!html && (
        <div className="learn-actions">
          {session?.running ? (
            <button className="btn learn-stop" onClick={() => void stopRun(session.id)}>
              <i className="codicon codicon-debug-stop" />
              {t("learn.try.stop")}
            </button>
          ) : (
            <button className="btn learn-run" onClick={() => void run()}>
              <i className="codicon codicon-play" />
              {t("learn.try.run")}
            </button>
          )}
          <button
            className="btn learn-quiet"
            onClick={() => {
              setCode(lesson.example);
              saveDraft(course.id, lesson.id, "try", lesson.example);
              setReset((n) => n + 1);
            }}
          >
            {t("learn.try.reset")}
          </button>
        </div>
      )}
      {html ? (
        <>
          <h3 className="learn-h3">{t("learn.try.preview")}</h3>
          <HtmlPreview html={code} />
        </>
      ) : (
        <div className="learn-two">
          <OutputBox text={text} running={session?.running} sessionId={sessionId} />
          {lesson.exampleOutput != null && (
            <div className="learn-output">
              <div className="learn-output-head"><span>{t("learn.try.expect")}</span></div>
              <pre className="learn-out quiet">{lesson.exampleOutput}</pre>
            </div>
          )}
        </div>
      )}
      <div className="learn-actions">
        <button className="btn primary" onClick={onNext}>
          {t("learn.step.challenge")}
          <i className="codicon codicon-arrow-right" />
        </button>
      </div>
    </>
  );
}

/** `hint`: a hint that fits this exact mistake; when absent the lesson's own hint is shown. */
type Feedback = { kind: "error" | "wrong"; message: ReactNode; hint?: ReactNode } | null;

function ChallengeStep({ course, lesson, onPass }: { course: Course; lesson: Lesson; onPass: () => void }) {
  const ch = lesson.challenge;
  const [code, setCode] = useState(() => loadDraft(course.id, lesson.id, "challenge") ?? ch.starter);
  const [reset, setReset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [fails, setFails] = useState(0);
  const [result, setResult] = useState<Captured | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [bigHint, setBigHint] = useState(false);
  const [answer, setAnswer] = useState(false);
  const html = course.language === "html";

  const fail = (f: Feedback) => {
    setFeedback(f);
    setFails((n) => n + 1);
  };

  const check = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      if (ch.expect.kind === "dom") {
        const bad = await checkDom(ch.expect.checks, code);
        if (bad) return fail({ kind: "wrong", message: bad.message });
        const rule = checkCode(ch.codeChecks, code);
        if (rule) return fail({ kind: "wrong", message: rule.message });
        return onPass();
      }
      const r = await runCaptured(course, lesson, code);
      setResult(r);
      if (r.missing) {
        setFeedback({ kind: "error", message: t("learn.missing", { tool: r.missing }) });
        return;
      }
      if (!r.ok || parseRunErrors(r.output).length) return fail({ kind: "error", message: t("learn.ch.errored") });
      const out = checkOutput(ch.expect, r.stdout);
      if (!out.ok) {
        const c = (s: string) => <code>{s}</code>;
        if ("sample" in out) return fail({ kind: "wrong", message: tx("learn.ch.sample", { sample: c(out.sample) }) });
        if (out.extra) return fail({ kind: "wrong", message: tx("learn.ch.lineExtra", { got: c(out.got) }), hint: t("learn.ch.hintExtra") });
        if (out.missing) return fail({ kind: "wrong", message: tx("learn.ch.lineMissing", { line: out.line, want: c(out.want) }) });
        const kind = lineDiffKind(out.want, out.got);
        const hint = kind === "spaces" ? t("learn.ch.hintSpaces") : kind === "punct" ? t("learn.ch.hintPunct") : t("learn.ch.hintSpelling");
        return fail({ kind: "wrong", message: tx("learn.ch.lineDiff", { line: out.line, want: c(out.want), got: c(out.got) }), hint });
      }
      const rule = checkCode(ch.codeChecks, code);
      if (rule) return fail({ kind: "wrong", message: rule.message });
      onPass();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="learn-lead">{t("learn.ch.intro")}</p>
      <div className="learn-task">
        <Rich text={ch.task} />
      </div>
      <CodeEditor
        value={code}
        language={course.monacoLanguage}
        label={t("learn.step.challenge")}
        resetKey={reset}
        minLines={10}
        onChange={(v) => {
          setCode(v);
          saveDraft(course.id, lesson.id, "challenge", v);
        }}
      />
      <div className="learn-actions">
        <button className="btn primary" disabled={busy} onClick={() => void check()}>
          <i className={`codicon codicon-${busy ? "loading codicon-modifier-spin" : "check"}`} />
          {busy ? t("learn.ch.checking") : t("learn.ch.check")}
        </button>
        <button
          className="btn learn-quiet"
          onClick={() => {
            setCode(ch.starter);
            saveDraft(course.id, lesson.id, "challenge", ch.starter);
            setReset((n) => n + 1);
          }}
        >
          {t("learn.ch.reset")}
        </button>
      </div>
      {feedback && (
        <div className={`learn-feedback ${feedback.kind}`} role="status">
          <h4>{t("learn.ch.notYet")}</h4>
          <p>{feedback.message}</p>
          {fails >= 1 && (
            <p className="learn-hint-line">
              <strong>{t("learn.ch.hint")}:</strong> {feedback.hint ?? <Rich text={ch.hints[0]} />}
            </p>
          )}
          {bigHint && (
            <p className="learn-hint-line">
              <strong>{t("learn.ch.hint")}:</strong> <Rich text={feedback.hint ? ch.hints[0] : ch.hints[1]} />
            </p>
          )}
          <div className="learn-feedback-actions">
            {fails >= 2 && !bigHint && (
              <button className="btn small" onClick={() => setBigHint(true)}>
                {t("learn.ch.biggerHint")}
              </button>
            )}
            {fails >= 3 && !answer && (
              <button className="btn small" onClick={() => setAnswer(true)}>
                {t("learn.ch.showAnswer")}
              </button>
            )}
          </div>
        </div>
      )}
      {answer && (
        <div className="learn-answer">
          <h3 className="learn-h3">{t("learn.ch.answer")}</h3>
          <CodeBlock code={ch.solution} language={course.monacoLanguage} />
          <p className="learn-meta">{t("learn.ch.answerNote")}</p>
          <button
            className="btn small"
            onClick={() => {
              setCode(ch.solution);
              saveDraft(course.id, lesson.id, "challenge", ch.solution);
              setReset((n) => n + 1);
            }}
          >
            {t("learn.ch.useAnswer")}
          </button>
        </div>
      )}
      {html ? (
        <>
          <h3 className="learn-h3">{t("learn.try.preview")}</h3>
          <HtmlPreview html={code} />
        </>
      ) : (
        result && <OutputBox text={result.output} />
      )}
    </>
  );
}

function DoneStep({ course, index }: { course: Course; index: number }) {
  const lesson = course.lessons[index];
  const next = course.lessons[index + 1];
  return (
    <div className="learn-done">
      <span className="learn-done-mark"><i className="codicon codicon-check" /></span>
      <h2>{t("learn.done.title")}</h2>
      <p>{t("learn.done.body", { objective: lesson.objective })}</p>
      {!next && <p className="learn-meta">{t("learn.done.course", { course: course.title })}</p>}
      <div className="learn-actions center">
        {next && (
          <button className="btn primary" onClick={() => setLearn({ lessonId: next.id, step: "teach" })}>
            {t("learn.done.next", { title: next.title })}
            <i className="codicon codicon-arrow-right" />
          </button>
        )}
        <button className="btn learn-quiet" onClick={() => setLearn({ step: "teach" })}>
          {t("learn.done.again")}
        </button>
        <button className="btn learn-quiet" onClick={() => setLearn({ courseId: null })}>
          {t("learn.done.courses")}
        </button>
      </div>
    </div>
  );
}
