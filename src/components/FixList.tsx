// The Fix list: what the toolbar's "Fix N" button opens. Every proposed fix is shown with its
// plain-language explanation and a before/after preview; the student ticks what to apply. Small,
// safe fixes start ticked; anything that removes code, needs another file or can't be previewed
// does not. Nothing is changed until "Apply".
import { useEffect, useMemo, useRef, useState } from "react";
import type { monaco } from "../monacoSetup";
import { customDialog } from "../dialogs";
import { toast, dismissToast } from "../store";
import { basename } from "../ipc";
import { t } from "../i18n";
import { lsp } from "../lsp/manager";
import { preview } from "../fixAnalysis";
import { applyMany, candidatesForModel, isPlain, type FixCandidate } from "../smallFixes";

/** Safe to tick for the student: a small fix with one obvious answer that removes nothing. */
const safe = (c: FixCandidate) => !!c.kind && !c.deletes && isPlain(c);

/** Open the Fix list for a file. */
export async function reviewFixes(model: monaco.editor.ITextModel) {
  if (!lsp.clientForModel(model)) {
    toast("info", t("toast.server.none"));
    return;
  }
  const busy = toast("info", t("fix.list.looking"), undefined, { progress: true });
  let found: Awaited<ReturnType<typeof candidatesForModel>>;
  try {
    found = await candidatesForModel(model);
  } finally {
    dismissToast(busy);
  }
  if (model.isDisposed()) return;
  if (!found.list.length) {
    toast("info", t("fix.list.none"));
    return;
  }
  const version = model.getVersionId();
  const chosen = await customDialog<FixCandidate[]>((done) => <FixList model={model} list={found.list} others={found.unfixed} done={done} />);
  if (!chosen?.length || model.isDisposed()) return;
  if (model.getVersionId() !== version) {
    toast("info", t("fix.list.changed"));
    return;
  }
  const n = await applyMany(model, chosen);
  toast("info", n === 1 ? t("fix.list.done.one") : t("fix.list.done.many", { count: n }));
}

function Preview({ model, c }: { model: monaco.editor.ITextModel; c: FixCandidate }) {
  const p = useMemo(() => preview(model, c.edits, 8), [model, c]);
  if (c.needsCommand || !c.edits.length) return <div className="fxl-note">{t("fix.list.noPreview")}</div>;
  return (
    <div className="sfx-diff fxl-diff" aria-label={t("fix.prompt.label")}>
      {p.before.map((l, i) => (
        <div key={`b${i}`} className="sfx-line del" aria-label={`${t("fix.prompt.before")}: ${l}`}>
          <span className="sfx-sign">−</span>
          <code>{l || " "}</code>
        </div>
      ))}
      {p.after.map((l, i) => (
        <div key={`a${i}`} className="sfx-line add" aria-label={`${t("fix.prompt.after")}: ${l}`}>
          <span className="sfx-sign">+</span>
          <code>{l || " "}</code>
        </div>
      ))}
      {p.more && <div className="fxl-note">{t("fix.list.more")}</div>}
    </div>
  );
}

function FixList({ model, list, others, done }: { model: monaco.editor.ITextModel; list: FixCandidate[]; others: number; done: (v: FixCandidate[] | null) => void }) {
  const [ticked, setTicked] = useState<Set<number>>(() => new Set(list.map((c, i) => (safe(c) ? i : -1)).filter((i) => i >= 0)));
  const applyRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    applyRef.current?.focus();
  }, []);
  const toggle = (i: number) =>
    setTicked((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  const count = ticked.size;
  const file = basename(model.uri.fsPath);

  return (
    <div
      className="overlay-backdrop modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && done(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          done(null);
        }
      }}
    >
      <div className="modal fxl" role="dialog" aria-modal="true" aria-labelledby="fxl-title">
        <header className="fxl-head">
          <i className="codicon codicon-wand" />
          <div>
            <h2 id="fxl-title">{t("fix.list.title", { file })}</h2>
            <p>{t("fix.list.intro")}</p>
          </div>
        </header>
        <div className="fxl-tools">
          <button type="button" className="btn small" onClick={() => setTicked(new Set(list.map((c, i) => (safe(c) ? i : -1)).filter((i) => i >= 0)))}>
            {t("fix.list.selectSafe")}
          </button>
          <button type="button" className="btn small" onClick={() => setTicked(new Set(list.map((_, i) => i)))}>
            {t("fix.list.selectAll")}
          </button>
          <button type="button" className="btn small" onClick={() => setTicked(new Set())}>
            {t("fix.list.selectNone")}
          </button>
        </div>
        <ul className="fxl-list">
          {list.map((c, i) => (
            <li key={i} className={`fxl-item ${ticked.has(i) ? "on" : ""} ${c.deletes ? "removes" : ""}`}>
              <label className="fxl-row">
                <input type="checkbox" checked={ticked.has(i)} onChange={() => toggle(i)} />
                <span className="fxl-text">
                  <span className="fxl-meta">
                    <span className="fxl-line">{t("fix.list.line", { line: c.line })}</span>
                    {safe(c) && <span className="fxl-tag ok">{t("fix.list.small")}</span>}
                    {c.deletes && (
                      <span className="fxl-tag warn">
                        <i className="codicon codicon-warning" /> {t("fix.list.removes")}
                      </span>
                    )}
                    {c.elsewhere && <span className="fxl-tag">{t("fix.list.otherFiles")}</span>}
                  </span>
                  <span className="fxl-why">{c.explain}</span>
                  <span className="fxl-title">{t("fix.list.fixTitle", { title: c.title })}</span>
                </span>
              </label>
              <Preview model={model} c={c} />
            </li>
          ))}
        </ul>
        {others > 0 && <p className="fxl-note">{others === 1 ? t("fix.list.others.one") : t("fix.list.others", { count: others })}</p>}
        <div className="modal-buttons">
          <button type="button" className="btn" onClick={() => done(null)}>
            {t("fix.list.cancel")}
          </button>
          <button ref={applyRef} type="button" className="btn primary" disabled={!count} onClick={() => done(list.filter((_, i) => ticked.has(i)))}>
            {count === 1 ? t("fix.list.applyOne") : count ? t("fix.list.apply", { count }) : t("fix.list.applyNone")}
          </button>
        </div>
      </div>
    </div>
  );
}
