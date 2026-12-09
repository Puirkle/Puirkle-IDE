// Open VSX registry (https://open-vsx.org): search and extension details. Requests go through the
// Rust side (ext_api_get), which only allows https://open-vsx.org/api/ URLs.
import { api } from "../ipc";

export const OPEN_VSX_API = "https://open-vsx.org/api";

export interface OvsxSummary {
  namespace: string;
  name: string;
  version: string;
  displayName: string;
  description: string;
  downloadCount: number;
  iconUrl?: string;
}

export interface OvsxDetails extends OvsxSummary {
  downloadUrl: string;
  sha256Url: string | null;
  manifestUrl: string | null;
  /** Download size in bytes (null if Open VSX doesn't say). */
  size: number | null;
  publisher: string;
}

async function getJson(url: string): Promise<any> {
  const text = await api.extApiGet(url);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Open VSX sent an answer Puirkle could not read.");
  }
}

function summary(e: any): OvsxSummary {
  return {
    namespace: String(e.namespace ?? ""),
    name: String(e.name ?? ""),
    version: String(e.version ?? ""),
    displayName: String(e.displayName || e.name || ""),
    description: String(e.description ?? ""),
    downloadCount: Number(e.downloadCount ?? 0),
    iconUrl: typeof e.files?.icon === "string" ? e.files.icon : undefined,
  };
}

/** Search Open VSX. An empty query lists the most downloaded extensions (of a category, e.g. "Themes"). */
export async function searchOpenVsx(query: string, size = 30, offset = 0, category?: string): Promise<{ total: number; items: OvsxSummary[] }> {
  const q = query.trim();
  const params = new URLSearchParams({
    query: q,
    size: String(size),
    offset: String(offset),
    sortBy: q ? "relevance" : "downloadCount",
    sortOrder: "desc",
  });
  if (category) params.set("category", category);
  const j = await getJson(`${OPEN_VSX_API}/-/search?${params}`);
  const items = Array.isArray(j.extensions) ? j.extensions.map(summary).filter((s: OvsxSummary) => s.namespace && s.name) : [];
  return { total: Number(j.totalSize ?? items.length), items };
}

const safe = (s: string) => encodeURIComponent(s);

/** Full details of the latest version, with the .vsix to download. */
export async function openVsxDetails(namespace: string, name: string): Promise<OvsxDetails> {
  const j = await getJson(`${OPEN_VSX_API}/${safe(namespace)}/${safe(name)}`);
  if (j.error) throw new Error(String(j.error));
  // Platform-specific extensions have one .vsix per platform; their data files are the same,
  // so any one will do. Prefer the universal one.
  const downloads: Record<string, string> = j.downloads ?? {};
  const sizes: Record<string, number> = j.downloadSizes ?? {};
  const platform = ["universal", "web", "win32-x64", "linux-x64", "darwin-arm64"].find((p) => downloads[p]) ?? Object.keys(downloads)[0];
  const downloadUrl: string | undefined = (platform && downloads[platform]) || j.files?.download;
  if (!downloadUrl) throw new Error("Open VSX has no download for this extension.");
  const sha = j.files?.sha256;
  return {
    ...summary(j),
    downloadUrl,
    sha256Url: platform === "universal" || !platform ? (typeof sha === "string" ? sha : null) : null,
    manifestUrl: typeof j.files?.manifest === "string" ? j.files.manifest : null,
    size: (platform && typeof sizes[platform] === "number" ? sizes[platform] : null) ?? null,
    publisher: String(j.namespaceDisplayName || j.publishedBy?.loginName || j.namespace || ""),
  };
}

/** The extension's package.json (to see what it contributes before installing). */
export async function openVsxManifest(d: OvsxDetails): Promise<any | null> {
  if (!d.manifestUrl) return null;
  try {
    return await getJson(d.manifestUrl);
  } catch {
    return null;
  }
}

export function formatBytes(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "?";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}
