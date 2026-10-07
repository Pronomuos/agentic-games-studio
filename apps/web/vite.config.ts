import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const disabledMockModuleId = "\0flumen-mock-data-disabled";

function optionalMockData(enabled: boolean): Plugin {
  const mockPlayHtml = new URL("../../packages/mock_data/src/platform/assets/mock-play.html", import.meta.url);
  const serveMockPlay = (server: { middlewares: { use: (handler: (request: { url?: string }, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }, next: () => void) => void) => void } }) => {
    if (!enabled) return;
    server.middlewares.use((request, response, next) => {
      if (request.url?.split("?", 1)[0] !== "/mock-play.html") return next();
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(readFileSync(mockPlayHtml, "utf8"));
    });
  };
  return {
    name: "flumen-optional-mock-data",
    enforce: "pre",
    resolveId(source) {
      if (!enabled && (source === "@flumen/mock-data" || source.startsWith("@flumen/mock-data/"))) {
        return disabledMockModuleId;
      }
      return null;
    },
    load(id) {
      if (id !== disabledMockModuleId) return null;
      return [
        "export const MOCK_CATALOG_GAMES = [];",
        "export const MOCK_CREATOR_HANDLES = [];",
        "export function mockPlatformApi() { return undefined; }",
      ].join("\n");
    },
    configureServer: serveMockPlay,
    configurePreviewServer: serveMockPlay,
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const mockDataEnabled = env.VITE_USE_MOCK_DATA === "true";

  return {
    plugins: [optionalMockData(mockDataEnabled), react()],
    server: {
      port: 5175,
      proxy: { "/api": "http://127.0.0.1:3200", "/platform-assets": "http://127.0.0.1:3200" },
    },
  };
});
