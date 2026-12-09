// A JSON-RPC 2.0 / LSP client that talks to a server process through the Rust bridge.
import { api } from "../ipc";
import { logServer } from "../store";

type Handler = (params: any) => any | Promise<any>;

export class LspClient {
  caps: any = {};
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void; method: string }>();
  private notificationHandlers = new Map<string, Handler>();
  private requestHandlers = new Map<string, Handler>();
  readonly open = new Map<string, number>(); // uri -> version
  disposed = false;

  constructor(
    public readonly key: string,
    public readonly serverId: string,
    public readonly root: string,
    public readonly languages: string[],
  ) {}

  onNotification(method: string, h: Handler) {
    this.notificationHandlers.set(method, h);
  }
  onRequest(method: string, h: Handler) {
    this.requestHandlers.set(method, h);
  }

  private send(obj: unknown) {
    if (this.disposed) return;
    api.lspSend(this.key, JSON.stringify(obj)).catch((e) => logServer(`[${this.serverId}] send failed: ${e}`));
  }

  request<T = any>(method: string, params: unknown, token?: { isCancellationRequested: boolean; onCancellationRequested?: (cb: () => void) => unknown }, timeoutMs = 0): Promise<T> {
    if (this.disposed) return Promise.reject(new Error("server stopped"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.send({ jsonrpc: "2.0", id, method, params });
      token?.onCancellationRequested?.(() => {
        if (this.pending.has(id)) {
          this.send({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id } });
          this.pending.delete(id);
          resolve(null as T);
        }
      });
      if (timeoutMs > 0) {
        setTimeout(() => {
          if (this.pending.delete(id)) reject(new Error(`${method} timed out`));
        }, timeoutMs);
      }
    });
  }

  notify(method: string, params: unknown) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  receive(text: string) {
    let msg: any;
    try {
      msg = JSON.parse(text);
    } catch {
      return;
    }
    if (msg.id != null && msg.method == null) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        // Cancelled / content-modified are routine; don't spam the log.
        if (msg.error.code !== -32800 && msg.error.code !== -32801) logServer(`[${this.serverId}] ${p.method} error: ${msg.error.message}`);
        p.resolve(null);
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method && msg.id != null) {
      const h = this.requestHandlers.get(msg.method);
      Promise.resolve()
        .then(() => (h ? h(msg.params) : null))
        .then(
          (result) => this.send({ jsonrpc: "2.0", id: msg.id, result: result ?? null }),
          (e) => this.send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: String(e) } }),
        );
      return;
    }
    if (msg.method) {
      const h = this.notificationHandlers.get(msg.method);
      if (h) {
        try {
          h(msg.params);
        } catch (e) {
          console.error(e);
        }
      }
    }
  }

  dispose() {
    this.disposed = true;
    for (const p of this.pending.values()) p.resolve(null);
    this.pending.clear();
  }

  /** Does the server advertise this capability? */
  has(cap: string): boolean {
    const v = this.caps?.[cap];
    return !!v;
  }
}
