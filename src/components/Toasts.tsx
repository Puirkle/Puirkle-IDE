import { useStore, dismissToast } from "../store";

const ICONS = { info: "info", warning: "warning", error: "error" } as const;

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  if (!toasts.length) return null;
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`} role="status">
          {t.progress && <div className="toast-progress" />}
          <div className="toast-main">
            <i className={`codicon codicon-${ICONS[t.kind]} toast-icon`} />
            <div className="toast-msg">{t.message}</div>
            <button className="toast-close" title="Clear notification" onClick={() => dismissToast(t.id)}>
              <i className="codicon codicon-close" />
            </button>
          </div>
          {t.actions && t.actions.length > 0 && (
            <div className="toast-actions">
              {t.actions.map((a, i) => (
                <button
                  key={a.label}
                  className={`btn small ${i === 0 ? "primary" : ""}`}
                  onClick={() => {
                    dismissToast(t.id);
                    a.run();
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
