// Viewer tab for images, PDF, audio and video. The file's bytes become a blob URL, so nothing
// outside the opened file is exposed to the page.
import { useEffect, useState } from "react";
import { api, basename } from "../ipc";
import { t } from "../i18n";
import { formatSize, mediaKind } from "../viewers";
import { openBinary } from "../workspace";

export function FileViewer({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [size, setSize] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [fit, setFit] = useState(true);
  const media = mediaKind(path);

  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    setUrl(null);
    setError(null);
    setDims(null);
    (async () => {
      try {
        const buf = await api.readFileBytes(path);
        if (!alive) return;
        made = URL.createObjectURL(new Blob([buf], { type: media?.[1] ?? "application/octet-stream" }));
        setSize(buf.byteLength);
        setUrl(made);
      } catch (e) {
        if (alive) setError(String(e));
      }
    })();
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [path]);

  const name = basename(path);
  const kind = media?.[0];

  return (
    <div className="file-viewer">
      <div className="file-viewer-bar">
        <span className="file-viewer-name">{name}</span>
        <span className="file-viewer-info">
          {kind === "image" && dims ? t("view.imageInfo", { w: dims.w, h: dims.h, size: formatSize(size) }) : size ? formatSize(size) : ""}
        </span>
        <span className="file-viewer-spacer" />
        {kind === "image" && (
          <button className="btn small" onClick={() => setFit((f) => !f)}>
            {fit ? t("view.actual") : t("view.fit")}
          </button>
        )}
        <button className="btn small" onClick={() => void openBinary(path, { hex: true })}>
          {t("view.bytes")}
        </button>
        <button className="btn small" onClick={() => void api.revealInOs(path)}>
          {t("view.reveal")}
        </button>
      </div>
      <div className={`file-viewer-body ${kind ?? ""} ${fit ? "fit" : "actual"}`}>
        {error && <p className="file-viewer-error">{t("view.failed", { name, error })}</p>}
        {!error && !url && <p className="file-viewer-loading">{t("view.loading", { name })}</p>}
        {url && kind === "image" && (
          <img src={url} alt={name} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        )}
        {url && kind === "pdf" && <iframe src={url} title={name} />}
        {url && kind === "audio" && <audio src={url} controls />}
        {url && kind === "video" && <video src={url} controls />}
      </div>
    </div>
  );
}
