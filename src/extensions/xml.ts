// A small XML reader for the settings files other IDEs write (plist/.tmTheme, JetBrains .icls and
// keymap .xml, Sublime .sublime-snippet). No DOM needed, so it also runs in headless tests.
// It does not run anything: DOCTYPEs and processing instructions are skipped, entities are only
// the five standard ones plus numeric references.

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** Text directly inside this element (CDATA included), joined. */
  text: string;
}

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (m, e: string) => {
    const l = e.toLowerCase();
    if (l === "lt") return "<";
    if (l === "gt") return ">";
    if (l === "amp") return "&";
    if (l === "quot") return '"';
    if (l === "apos") return "'";
    const n = l.startsWith("#x") ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
  });
}

/** Parse an XML document; returns a synthetic root whose children are the top-level elements. */
export function parseXml(src: string): XmlNode {
  const root: XmlNode = { name: "#root", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [root];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      stack[stack.length - 1].text += decode(src.slice(i));
      break;
    }
    if (lt > i) stack[stack.length - 1].text += decode(src.slice(i, lt));
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end < 0 ? n : end + 3;
    } else if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      stack[stack.length - 1].text += src.slice(lt + 9, end < 0 ? n : end);
      i = end < 0 ? n : end + 3;
    } else if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt + 2);
      i = end < 0 ? n : end + 2;
    } else if (src.startsWith("<!", lt)) {
      // DOCTYPE (possibly with an internal subset in [...])
      let j = lt + 2;
      let depth = 0;
      while (j < n) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
        j++;
      }
      i = j + 1;
    } else if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt);
      const name = src.slice(lt + 2, end < 0 ? n : end).trim();
      // Pop up to the matching element (tolerates small mistakes).
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      i = end < 0 ? n : end + 1;
    } else {
      // Start tag: scan to the closing '>' outside quotes.
      let j = lt + 1;
      let quote = "";
      while (j < n) {
        const c = src[j];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
        j++;
      }
      let body = src.slice(lt + 1, j);
      const selfClose = body.endsWith("/");
      if (selfClose) body = body.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(body);
      const node: XmlNode = { name: m ? m[1] : "", attrs: {}, children: [], text: "" };
      const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      const rest = body.slice(node.name.length);
      while ((a = re.exec(rest))) node.attrs[a[1]] = decode(a[3] ?? a[4] ?? "");
      stack[stack.length - 1].children.push(node);
      if (!selfClose) stack.push(node);
      i = j + 1;
    }
  }
  return root;
}

/** First element (depth-first) with this name. */
export function findFirst(node: XmlNode, name: string): XmlNode | undefined {
  for (const c of node.children) {
    if (c.name === name) return c;
    const d = findFirst(c, name);
    if (d) return d;
  }
  return undefined;
}

/** All elements (depth-first) with this name. */
export function findAll(node: XmlNode, name: string, out: XmlNode[] = []): XmlNode[] {
  for (const c of node.children) {
    if (c.name === name) out.push(c);
    findAll(c, name, out);
  }
  return out;
}

/** Parse an Apple property list (XML form), as used by .tmTheme and .tmLanguage files. */
export function parsePlist(src: string): unknown {
  const doc = parseXml(src);
  const plist = findFirst(doc, "plist");
  const top = plist ? plist.children[0] : doc.children.find((c) => c.name === "dict" || c.name === "array");
  if (!top) throw new Error("Not a property list");
  return plistValue(top);
}

function plistValue(n: XmlNode): unknown {
  switch (n.name) {
    case "dict": {
      const o: Record<string, unknown> = {};
      for (let k = 0; k < n.children.length; k++) {
        const key = n.children[k];
        if (key.name !== "key") continue;
        const val = n.children[k + 1];
        if (val && val.name !== "key") {
          o[key.text] = plistValue(val);
          k++;
        }
      }
      return o;
    }
    case "array":
      return n.children.map(plistValue);
    case "string":
    case "data":
    case "date":
      return n.text;
    case "integer":
      return parseInt(n.text, 10);
    case "real":
      return parseFloat(n.text);
    case "true":
      return true;
    case "false":
      return false;
    default:
      return n.text;
  }
}

/** Parse JSON that may contain comments and trailing commas (VS Code and Sublime files do). */
export function parseJsonc(src: string): any {
  let out = "";
  let i = 0;
  const n = src.length;
  if (src.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const c = src[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"') j += src[j] === "\\" ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  // Trailing commas before } or ] (outside strings: strings were copied verbatim above,
  // so re-scan carefully).
  let res = "";
  for (let k = 0; k < out.length; k++) {
    const c = out[k];
    if (c === '"') {
      let j = k + 1;
      while (j < out.length && out[j] !== '"') j += out[j] === "\\" ? 2 : 1;
      res += out.slice(k, j + 1);
      k = j;
    } else if (c === ",") {
      let j = k + 1;
      while (j < out.length && /\s/.test(out[j])) j++;
      if (out[j] === "}" || out[j] === "]") continue;
      res += c;
    } else res += c;
  }
  return JSON.parse(res);
}
