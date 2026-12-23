import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const proxyTarget = env.VITE_DEV_API_PROXY?.trim() || "http://127.0.0.1:8000";
  return {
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
