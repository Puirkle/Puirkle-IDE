// TextMate grammars (from VS Code extensions) as Monaco tokenizers, via vscode-textmate and the
// Oniguruma regex engine compiled to WebAssembly. Each token gets its most useful TextMate scope
// ("constant.numeric.python", "string.quoted.double.js"), which Monaco themes colour by prefix.
import { INITIAL, Registry, parseRawGrammar, type IGrammar, type IOnigLib, type StateStack } from "vscode-textmate";
import { createOnigScanner, createOnigString, loadWASM } from "vscode-oniguruma";
import onigWasmUrl from "vscode-oniguruma/release/onig.wasm?url";
import { monaco } from "../monacoSetup";
import { pickScope } from "./scopes";

export interface GrammarSource {
  scopeName: string;
  /** Returns the grammar file text and its file name (the name picks JSON vs plist parsing). */
  load: () => Promise<{ text: string; path: string }>;
  /** Scopes this grammar is injected into. */
  injectTo?: string[];
}

let onig: Promise<IOnigLib> | null = null;
function onigLib(): Promise<IOnigLib> {
  return (onig ??= (async () => {
    const res = await fetch(onigWasmUrl);
    await loadWASM(await res.arrayBuffer());
    return { createOnigScanner: (p: string[]) => createOnigScanner(p), createOnigString: (s: string) => createOnigString(s) };
  })());
}

class TmState implements monaco.languages.IState {
  constructor(public readonly stack: StateStack) {}
  clone(): TmState {
    return new TmState(this.stack.clone());
  }
  equals(other: monaco.languages.IState): boolean {
    return other instanceof TmState && other.stack.equals(this.stack);
  }
}

/** A set of grammars that can reference each other (include "source.js", injections). */
export class GrammarSet {
  private registry: Registry;
  private grammars = new Map<string, Promise<IGrammar | null>>();

  constructor(private sources: Map<string, GrammarSource>) {
    this.registry = new Registry({
      onigLib: onigLib(),
      loadGrammar: async (scopeName) => {
        const src = this.sources.get(scopeName);
        if (!src) return null;
        try {
          const { text, path } = await src.load();
          return parseRawGrammar(text, path);
        } catch (e) {
          console.warn(`[extensions] grammar ${scopeName} could not be loaded`, e);
          return null;
        }
      },
      getInjections: (scopeName) => {
        const out: string[] = [];
        for (const s of this.sources.values()) if (s.injectTo?.includes(scopeName)) out.push(s.scopeName);
        return out;
      },
    });
  }

  grammar(scopeName: string): Promise<IGrammar | null> {
    let g = this.grammars.get(scopeName);
    if (!g) {
      g = this.registry.loadGrammar(scopeName).catch((e) => {
        console.warn(`[extensions] grammar ${scopeName} failed`, e);
        return null;
      });
      this.grammars.set(scopeName, g);
    }
    return g;
  }

  /** A Monaco tokenizer for a grammar (null if it can't be loaded). */
  async tokensProvider(scopeName: string): Promise<monaco.languages.TokensProvider | null> {
    const grammar = await this.grammar(scopeName);
    if (!grammar) return null;
    return {
      getInitialState: () => new TmState(INITIAL),
      tokenize: (line: string, state: monaco.languages.IState) => {
        const r = grammar.tokenizeLine(line, (state as TmState).stack, 500);
        return {
          endState: new TmState(r.ruleStack),
          tokens: r.tokens.map((t) => ({ startIndex: t.startIndex, scopes: pickScope(t.scopes) })),
        };
      },
    };
  }
}
