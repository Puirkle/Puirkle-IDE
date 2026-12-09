// Challenge checking: compare a program's output with what the lesson expects (whitespace
// ignored), test simple code rules, and for HTML lessons check the rendered page.
import type { CodeCheck, DomCheck, OutputCheck } from "./types";

/** Lines trimmed, runs of spaces/tabs collapsed to one space, empty lines dropped. */
export function normalizeLines(s: string): string[] {
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim().replace(/[ \t]+/g, " "))
    .filter((l) => l !== "");
}

export type OutputResult =
  | { ok: true }
  /** line: 1-based line of the first difference; got/want are that line ("" when missing). */
  | { ok: false; line: number; want: string; got: string; extra?: boolean; missing?: boolean }
  | { ok: false; sample: string };

/** Output is compared ignoring capital letters: "Let's Code!" passes for "Let's code!". */
const sameText = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();

/** What kind of difference there is between an expected and an actual output line, for a hint
 *  that fits the mistake: only spaces, only punctuation, or letters/words. */
export function lineDiffKind(want: string, got: string): "spaces" | "punct" | "spelling" {
  const noSpace = (s: string) => s.toLowerCase().replace(/\s+/g, "");
  if (noSpace(want) === noSpace(got)) return "spaces";
  const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  if (letters(want) === letters(got)) return "punct";
  return "spelling";
}

export function checkOutput(expect: Exclude<OutputCheck, { kind: "dom" }>, output: string): OutputResult {
  const got = normalizeLines(output);
  if (expect.kind === "regex") {
    const flags = (expect.flags ?? "").includes("i") ? expect.flags : (expect.flags ?? "") + "i";
    const re = new RegExp(expect.pattern, flags);
    return re.test(got.join("\n")) ? { ok: true } : { ok: false, sample: expect.sample };
  }
  const want = normalizeLines(expect.text);
  for (let i = 0; i < Math.max(want.length, got.length); i++) {
    if (sameText(want[i], got[i])) continue;
    if (i >= want.length) return { ok: false, line: i + 1, want: "", got: got[i], extra: true };
    if (i >= got.length) return { ok: false, line: i + 1, want: want[i], got: "", missing: true };
    return { ok: false, line: i + 1, want: want[i], got: got[i] };
  }
  return { ok: true };
}

/** The first code rule the code breaks, or null. */
export function checkCode(checks: CodeCheck[] | undefined, code: string): CodeCheck | null {
  for (const c of checks ?? []) {
    const hit = new RegExp(c.pattern, c.flags).test(code);
    if (hit !== (c.must ?? true)) return c;
  }
  return null;
}

/** Render the page in a hidden frame and return the first DOM check that fails, or null. */
export function checkDom(checks: DomCheck[], html: string): Promise<DomCheck | null> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.style.cssText = "position:fixed;left:-10000px;top:0;width:800px;height:600px;visibility:hidden";
    let settled = false;
    const finish = (r: DomCheck | null) => {
      if (settled) return;
      settled = true;
      frame.remove();
      resolve(r);
    };
    frame.onload = () => {
      const doc = frame.contentDocument;
      const win = frame.contentWindow;
      if (!doc || !win) return finish(checks[0] ?? null);
      for (const c of checks) {
        let els: Element[] = [];
        try {
          els = Array.from(doc.querySelectorAll(c.selector));
        } catch {
          return finish(c);
        }
        const fits = (el: Element) =>
          (!c.text || new RegExp(c.text, "i").test((el.textContent ?? "").trim())) &&
          (!c.style || new RegExp(c.style.value).test(win.getComputedStyle(el).getPropertyValue(c.style.prop)));
        if (!els.some(fits)) return finish(c);
      }
      finish(null);
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
    setTimeout(() => finish(checks[0] ?? null), 4000);
  });
}
