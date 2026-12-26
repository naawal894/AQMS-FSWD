import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const cwd = process.cwd();
  const parent = resolve(cwd, "..");
  const envDir = !existsSync(resolve(cwd, ".env")) && existsSync(resolve(parent, ".env")) ? parent : cwd;
  const env = loadEnv(mode, envDir, "");
  const proxyTarget = env.VITE_DEV_API_PROXY?.trim() || "http://127.0.0.1:8000";
  const cdn = env.VITE_ASSET_ORIGIN?.trim();
  if (cdn && (!cdn.startsWith("https://") || new URL(cdn).origin !== cdn)) {
    throw new Error("Use an HTTPS origin without a trailing slash for VITE_ASSET_ORIGIN");
  }
  return {
    base: cdn ? cdn + "/" : "/",
    envDir,
    server: { proxy: { "/api": proxyTarget } },
  };
});
