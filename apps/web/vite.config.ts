import fs from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Read root `.env` in local development if present, otherwise default to current dir
const rootEnvPath = path.resolve(__dirname, "../../.env");
const envDir = fs.existsSync(rootEnvPath) ? "../../" : ".";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir,
  server: {
    host: true,
    port: 5173,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8000",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: "./src/test/setup.ts",
    globals: true,
  },
});
