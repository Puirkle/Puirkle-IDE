// Dialogs for extensions: the install confirmation (size, what Puirkle can use) and the report
// after importing a keymap (what was imported and what was skipped).
import { useEffect, useRef } from "react";
import { customDialog } from "../dialogs";
import { commands, prettyKey } from "../commands";
import { t } from "../i18n";
import type { ImportedKeymap } from "./keymaps";
import "./extensions.css";

function useEscape(done: (v: null) => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        done(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [done]);
}

function Modal(props: { title: string; icon: string; children: React.ReactNode; buttons: { label: string; value: string; primary?: boolean }[]; done: (v: string | null) => void; wide?: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  useEscape(props.done);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="overlay-backdrop modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.done(null)}>
      <div className={`modal ext-modal ${props.wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={props.title}>
        <div className="modal-body">
          <i className={`codicon codicon-${props.icon} modal-icon ext-modal-icon`} />
          <div className="ext-modal-content">
            <div className="modal-title">{props.title}</div>
            {props.children}
          </div>
        </div>
        <div className="modal-buttons">
          {props.buttons.map((b, i) => (
            <button key={b.value} ref={i === 0 ? first : undefined} className={`btn ${b.primary ? "primary" : ""}`} onClick={() => props.done(b.value)}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface InstallPrompt {
  name: string;
  size: string;
  adds: string[];
  hasCode: boolean;
}

/** Ask before downloading. Resolves true to install. */
export async function confirmInstall(p: InstallPrompt): Promise<boolean> {
  if (!p.adds.length) {
    await customDialog<string>((done) => (
      <Modal title={t("ext.install.nothing.title", { name: p.name })} icon="info" done={done} buttons={[{ label: t("ext.btn.ok"), value: "ok", primary: true }]}>
        <div className="modal-detail">{t("ext.install.nothing.detail")}</div>
      </Modal>
    ));
    return false;
  }
  const r = await customDialog<string>((done) => (
    <Modal
      title={t("ext.install.title", { name: p.name })}
      icon="package"
      done={done}
      buttons={[
        { label: t("ext.btn.install"), value: "install", primary: true },
        { label: t("ext.btn.cancel"), value: "cancel" },
      ]}
    >
      <div className="modal-detail">{t("ext.install.size", { size: p.size })}</div>
      <div className="modal-detail ext-modal-label">{t("ext.install.adds")}</div>
      <ul className="ext-modal-list">
        {p.adds.map((a) => <li key={a}>{a}</li>)}
      </ul>
      {p.hasCode && <div className="ext-note"><i className="codicon codicon-info" /> {t("ext.codeNote")}</div>}
    </Modal>
  ));
  return r === "install";
}

/** Simple yes/no question with calm (non-warning) styling. */
export async function askYesNo(title: string, detail: string, yes: string, no: string): Promise<boolean> {
  const r = await customDialog<string>((done) => (
    <Modal title={title} icon="question" done={done} buttons={[{ label: yes, value: "yes", primary: true }, { label: no, value: "no" }]}>
      {detail && <div className="modal-detail">{detail}</div>}
    </Modal>
  ));
  return r === "yes";
}

function commandTitle(id: string) {
  return commands.find((c) => c.id === id)?.title.replace(/\.\.\.$|…$/, "") ?? id;
}

/** Show what a keymap import did. Resolves true if the user wants to use the shortcuts now. */
export async function keymapReport(km: ImportedKeymap): Promise<boolean> {
  const reason = (r: ImportedKeymap["skipped"][number]["reason"]) =>
    r === "badKey" ? t("ext.keymap.reason.badKey") : r === "removed" ? t("ext.keymap.reason.removed") : t("ext.keymap.reason.unsupported");
  const r = await customDialog<string>((done) => (
    <Modal
      wide
      title={t("ext.keymap.reportTitle", { name: km.name })}
      icon="keyboard"
      done={done}
      buttons={[
        { label: t("ext.keymap.use"), value: "use", primary: true },
        { label: t("ext.theme.notNow"), value: "later" },
      ]}
    >
      <div className="ext-report">
        <div className="ext-modal-label">{t("ext.keymap.importedCount", { count: km.imported.length })}</div>
        <table className="ext-report-table">
          <tbody>
            {km.imported.map((b, i) => (
              <tr key={i}>
                <td>{commandTitle(b.command)}</td>
                <td><kbd>{prettyKey(b.keys)}</kbd></td>
              </tr>
            ))}
          </tbody>
        </table>
        {km.skipped.length > 0 && (
          <>
            <div className="ext-modal-label">{t("ext.keymap.skippedCount", { count: km.skipped.length })}</div>
            <table className="ext-report-table muted">
              <tbody>
                {km.skipped.map((s, i) => (
                  <tr key={i}>
                    <td className="ext-report-action">{s.action}</td>
                    <td>{s.keys}</td>
                    <td>{reason(s.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </Modal>
  ));
  return r === "use";
}
