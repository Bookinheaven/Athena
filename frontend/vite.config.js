import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from "path"
import fs from "fs"
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Allow ?raw CSS imports (used by themeCatalog) to resolve in Vitest without full CSS compilation.
const vitestRawCssPlugin = {
  name: "vitest-raw-css",
  enforce: "pre",
  resolveId(source, importer) {
    if (process.env.VITEST && source.endsWith(".css?raw") && importer) {
      const target = path.resolve(path.dirname(importer), source.slice(0, -4));
      return `\0vitest-raw-css:${target}::raw`;
    }
  },
  load(id) {
    if (process.env.VITEST && id.startsWith("\0vitest-raw-css:") && id.endsWith("::raw")) {
      const filePath = id.slice("\0vitest-raw-css:".length, -"::raw".length);
      return `export default ${JSON.stringify(fs.readFileSync(filePath, "utf8"))};`;
    }
  },
};

// https://vite.dev/config/
export default defineConfig({
  base: process.env.ELECTRON_BUILD === "true" ? "./" : (process.env.VITE_BASE_PATH || "/"),
  plugins: [react(), tailwindcss(), vitestRawCssPlugin],
  server: {
    proxy: {
      "/api": {
        target: process.env.VITE_DEV_API_PROXY || "http://localhost:5000",
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@services": path.resolve(__dirname, "./services"),
      "@contexts": path.resolve(__dirname, "./contexts"),
    },
  },
})
