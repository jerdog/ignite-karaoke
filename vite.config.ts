import { defineConfig } from "vite";

export default defineConfig({
  root: "src/client",
  // Preact JSX via Vite's built-in Oxc transform. No @preact/preset-vite: its HMR and
  // prerender features go unused here (dev is `vite build --watch` + `wrangler dev`).
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        admin: "admin/index.html",
        show: "show/index.html",
        play: "play/index.html",
      },
    },
  },
});
