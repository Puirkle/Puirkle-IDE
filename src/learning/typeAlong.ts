// Type along: compare what the student typed with the example, character by character.
// Nothing is ever blocked; wrong characters are only marked, with a hint about what was expected.

export interface Mistake {
  /** 1-based line and column in the typed text. */
  line: number;
  col: number;
  /** Length of the marked range (at least 1). */
  len: number;
  /** The expected character, or "space" / "end" (line should end here) / "none" (no more lines). */
  want: string;
}

export interface TypeReport {
  correct: number;
  total: number;
  done: boolean;
  mistakes: Mistake[];
}

const lines = (s: string) => s.replace(/\r\n?/g, "\n").split("\n");

export function analyze(typed: string, target: string): TypeReport {
  const want = lines(target.replace(/\s+$/, ""));
  const got = lines(typed);
  let correct = 0;
  const total = want.reduce((n, l) => n + l.length, 0) + want.length - 1;
  const mistakes: Mistake[] = [];
  const lastTyped = (() => {
    for (let i = got.length - 1; i >= 0; i--) if (got[i].trim()) return i;
    return -1;
  })();
  for (let i = 0; i < got.length; i++) {
    const g = got[i];
    const w = want[i];
    if (w === undefined) {
      if (g.trim()) mistakes.push({ line: i + 1, col: 1, len: g.length, want: "none" });
      continue;
    }
    let lineOk = true;
    for (let j = 0; j < g.length; j++) {
      if (j >= w.length) {
        // Trailing spaces are harmless; anything else past the end of the line is extra.
        if (g.slice(j).trim()) mistakes.push({ line: i + 1, col: j + 1, len: g.length - j, want: "end" });
        break;
      }
      if (g[j] === w[j]) correct++;
      else {
        lineOk = false;
        mistakes.push({ line: i + 1, col: j + 1, len: 1, want: w[j] === " " ? "space" : w[j] });
      }
    }
    // A line left unfinished while the student already went on to later lines.
    if (g.length < w.length && i < lastTyped) {
      lineOk = false;
      mistakes.push({ line: i + 1, col: g.length + 1, len: 1, want: w[g.length] === " " ? "space" : w[g.length] });
    }
    if (i < want.length - 1 && i < got.length - 1 && lineOk && g.trimEnd() === w) correct++; // the line break
  }
  const done = mistakes.length === 0 && want.every((w, i) => (got[i] ?? "").trimEnd() === w);
  return { correct: Math.min(correct, total), total, done, mistakes };
}

/** The example with the parts already typed blanked out, so the ghost text only shows what's left. */
export function ghostText(typed: string, target: string): string {
  const got = lines(typed);
  return lines(target)
    .map((w, i) => {
      const n = Math.min(got[i]?.length ?? 0, w.length);
      return " ".repeat(n) + w.slice(n);
    })
    .join("\n");
}
