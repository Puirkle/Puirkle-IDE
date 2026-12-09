import { installDevMock } from "./devMock";
if (import.meta.env.DEV) installDevMock();
import "./monacoSetup";
import "@vscode/codicons/dist/codicon.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Block the webview's own context menu & reload shortcuts so the IDE feels native.
window.addEventListener("contextmenu", (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest("input, textarea, .monaco-editor, .xterm, .allow-context")) e.preventDefault();
});

createRoot(document.getElementById("root")!).render(<App />);
