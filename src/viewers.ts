// Viewing files that aren't plain text: images, PDF, audio and video open in a viewer tab;
// compiled classes, archives and any other binary open as read-only text (javap output,
// a file list, or a hex dump).
import { api, basename } from "./ipc";
import { javaHome } from "./store";
import { t } from "./i18n";

/** Tab ids for viewer tabs: this prefix + the file path. */
export const VIEW_PREFIX = "puirkle:view:";
/** Read-only text views of binary files: this scheme + the encoded file path. */
export const BIN_SCHEME = "puirkle-bin://";

export type MediaKind = "image" | "pdf" | "audio" | "video";

const MEDIA: Record<string, [MediaKind, string]> = {
  png: ["image", "image/png"],
  jpg: ["image", "image/jpeg"],
  jpeg: ["image", "image/jpeg"],
  gif: ["image", "image/gif"],
  webp: ["image", "image/webp"],
  avif: ["image", "image/avif"],
  bmp: ["image", "image/bmp"],
  ico: ["image", "image/x-icon"],
  svg: ["image", "image/svg+xml"],
  pdf: ["pdf", "application/pdf"],
  mp3: ["audio", "audio/mpeg"],
  wav: ["audio", "audio/wav"],
  ogg: ["audio", "audio/ogg"],
  oga: ["audio", "audio/ogg"],
  flac: ["audio", "audio/flac"],
  m4a: ["audio", "audio/mp4"],
  aac: ["audio", "audio/aac"],
  opus: ["audio", "audio/ogg"],
  mp4: ["video", "video/mp4"],
  m4v: ["video", "video/mp4"],
  webm: ["video", "video/webm"],
  ogv: ["video", "video/ogg"],
  mov: ["video", "video/quicktime"],
};

const ARCHIVES = new Set(["zip", "jar", "war", "ear", "aar", "apk", "nupkg", "whl", "vsix", "docx", "xlsx", "pptx", "odt", "epub"]);

const ext = (path: string) => /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase() ?? "";

/** The media kind and MIME type for a path, or null when it isn't a viewable media file. */
export function mediaKind(path: string): [MediaKind, string] | null {
  return MEDIA[ext(path)] ?? null;
}

export const viewTabId = (path: string) => VIEW_PREFIX + path;
/** `hex` forces the byte view even for files that have a nicer one (classes, archives, media). */
export const binDocId = (path: string, hex = false) => BIN_SCHEME + (hex ? "hex/" : "") + encodeURIComponent(path);
export function parseBinDoc(id: string): { path: string; hex: boolean } {
  const rest = id.slice(BIN_SCHEME.length);
  const hex = rest.startsWith("hex/");
  return { path: decodeURIComponent(hex ? rest.slice(4) : rest), hex };
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

const HEX_LIMIT = 1024 * 1024;

/** Classic hex dump: offset, 16 bytes, printable characters. */
export function hexDump(bytes: Uint8Array): string {
  const lines: string[] = [];
  for (let off = 0; off < bytes.length; off += 16) {
    const row = bytes.subarray(off, off + 16);
    let hex = "";
    let chars = "";
    for (let i = 0; i < 16; i++) {
      if (i === 8) hex += " ";
      if (i < row.length) {
        hex += row[i].toString(16).padStart(2, "0") + " ";
        chars += row[i] >= 0x20 && row[i] < 0x7f ? String.fromCharCode(row[i]) : ".";
      } else hex += "   ";
    }
    lines.push(`${off.toString(16).padStart(8, "0")}  ${hex} |${chars}|`);
  }
  return lines.join("\n");
}

export interface ZipEntry {
  name: string;
  size: number;
  packed: number;
  modified: string;
}

/** The file list of a ZIP-format archive, read from its central directory. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let n = 0; n < count && p + 46 <= bytes.length; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const time = v.getUint16(p + 12, true);
    const date = v.getUint16(p + 14, true);
    const packed = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const pad = (x: number) => String(x).padStart(2, "0");
    const modified = `${(date >> 9) + 1980}-${pad((date >> 5) & 15)}-${pad(date & 31)} ${pad(time >> 11)}:${pad((time >> 5) & 63)}`;
    out.push({ name, size, packed, modified });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipText(path: string, bytes: Uint8Array): string | null {
  const entries = zipEntries(bytes);
  if (!entries) return null;
  const files = entries.filter((e) => !e.name.endsWith("/"));
  const [cSize, cPacked, cMod, cName] = t("view.zip.cols").split("|");
  const sizeOf = (n: number) => (n === 0xffffffff ? "?" : formatSize(n));
  const rows = [[cSize, cPacked, cMod, cName], ...files.map((e) => [sizeOf(e.size), sizeOf(e.packed), e.modified, e.name])];
  const w = [0, 1, 2].map((c) => Math.max(...rows.map((r) => r[c].length)));
  const lines = rows.map((r) => `${r[0].padStart(w[0])}  ${r[1].padStart(w[1])}  ${r[2].padEnd(w[2])}  ${r[3]}`);
  return `${t("view.zip.header", { name: basename(path), count: files.length })}\n\n${lines.join("\n")}\n`;
}

async function hexText(path: string, size: number, note?: string): Promise<string> {
  const bytes = new Uint8Array(await api.readFileBytes(path, HEX_LIMIT));
  const head = [note, t("view.hex.header", { name: basename(path), size: formatSize(size) })];
  if (size > bytes.length) head.push(t("view.hex.partial", { shown: formatSize(bytes.length), size: formatSize(size) }));
  return `${head.filter(Boolean).join("\n")}\n\n${hexDump(bytes)}\n`;
}

/** Read-only text for a binary file, and the Monaco language to show it in. */
export async function binaryText(path: string, size: number, forceHex = false): Promise<{ text: string; language: string }> {
  const e = ext(path);
  if (!forceHex && e === "class") {
    try {
      const out = await api.javap(path, javaHome());
      return { text: `// ${t("view.class.header")}\n\n${out.replace(/\r\n/g, "\n")}`, language: "java" };
    } catch (err) {
      const msg = String(err);
      return { text: await hexText(path, size, msg === "NO_JAVAP" ? t("view.class.noJavap") : msg), language: "plaintext" };
    }
  }
  if (!forceHex && ARCHIVES.has(e) && size <= 512 * 1024 * 1024) {
    const text = zipText(path, new Uint8Array(await api.readFileBytes(path)));
    if (text) return { text, language: "plaintext" };
  }
  return { text: await hexText(path, size), language: "plaintext" };
}
