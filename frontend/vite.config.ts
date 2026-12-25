import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const cwd = process.cwd();
  const parent = resolve(cwd, "..");
  const envDir = !existsSync(resolve(cwd, ".env")) && existsSync(resolve(parent, ".env")) ? parent : cwd;
  const env = loadEnv(mode, envDir, "");
  const proxyTarget = env.VITE_DEV_API_PROXY?.trim() || "http://127.0.0.1:8000";
  return {
    envDir,
    server: { proxy: { "/api": proxyTarget } },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("/node_modules/recharts/") || id.includes("/node_modules/d3-")) return "charts";
            if (id.includes("/node_modules/leaflet/")) return "map";
          },
        },
      },
    },
  };
});
