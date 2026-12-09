// Which TextMate scope a token is coloured by (no Monaco import, so it can be tested headless).

/** The scope to colour a token by: the deepest one, skipping wrappers (meta.*, source.*) and
 *  using the enclosing string/comment for their own quotes and comment markers. */
export function pickScope(scopes: string[]): string {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i];
    if (s.startsWith("punctuation.definition.")) {
      for (let j = i - 1; j >= 0; j--) {
        if (/^(string|comment)(\.|$)/.test(scopes[j])) return scopes[j];
      }
      return s;
    }
    if (/^(meta|source|text)\./.test(s) && i > 0) continue;
    return s;
  }
  return scopes[scopes.length - 1] ?? "";
}
