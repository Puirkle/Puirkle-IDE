import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const dict = (f: string) => fileURLToPath(new URL(`./node_modules/dictionary-en/${f}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    // dictionary-en's package "exports" hides its raw files; point straight at them.
    alias: [
      { find: /^dictionary-en\/index\.aff/, replacement: dict("index.aff") },
      { find: /^dictionary-en\/index\.dic/, replacement: dict("index.dic") },
    ],
  },
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  build: { target: "es2022", chunkSizeWarningLimit: 8000 },
});
