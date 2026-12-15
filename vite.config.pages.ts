/**
 * The GitHub Pages build: a browser-only application that shares the interface, the design system,
 * the pure calculations and the Digital Twin with the full application, and reads a synthetic dataset
 * from JSON instead of the SQLite ledger. Output: dist-pages/ (root index.html, base /socket-rocket/).
 */
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export const BASE = "/socket-rocket/";

export default defineConfig({
  root: here("./static-demo"),
  base: BASE,
  publicDir: here("./static-demo/public"),
  plugins: [tailwindcss()],
  esbuild: { jsx: "automatic" },
  define: { __ASSET_BASE__: JSON.stringify(BASE), "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production") },
  resolve: {
    alias: [
      { find: /^next\/link$/, replacement: here("./static-demo/src/shims/link.tsx") },
      { find: /^next\/navigation$/, replacement: here("./static-demo/src/shims/navigation.ts") },
      { find: /^next\/dynamic$/, replacement: here("./static-demo/src/shims/dynamic.tsx") },
      { find: /^@\/server\/analytics\/actions$/, replacement: here("./static-demo/src/shims/analytics-actions.ts") },
      { find: /^@\/server\/(control|inbound|outbound)\/actions$/, replacement: here("./static-demo/src/shims/workflow-actions.ts") },
      { find: /^@\/server\/actions$/, replacement: here("./static-demo/src/shims/actions.ts") },
      { find: /^@\//, replacement: here("./src") + "/" },
    ],
  },
  build: {
    outDir: here("./dist-pages"),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1800,
    sourcemap: false,
  },
  server: { port: 5199, host: "localhost" },
  preview: { port: 5198, host: "localhost" },
});
