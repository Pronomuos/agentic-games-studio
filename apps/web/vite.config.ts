import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

function loadLocalGameRoots(): Record<string, string> {
  for (const name of ["local-games.manifest.json", "local-games.manifest.example.json"]) {
    try {
      return JSON.parse(readFileSync(join(repoRoot, name), "utf8")) as Record<string, string>;
    } catch {
      /* try fallback manifest */
    }
  }
  return {};
}

function contentType(path: string) {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".json")) return "application/json; charset=utf-8";
  if (path.endsWith(".wasm")) return "application/wasm";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".webp")) return "image/webp";
  if (path.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function localPlayPlugin(enabled: boolean): Plugin {
  const roots = enabled ? loadLocalGameRoots() : {};
  const attach = (server: { middlewares: { use: (handler: (request: { url?: string }, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: (chunk?: string) => void; write: (chunk: unknown) => void }, next: () => void) => void) => void } }) => {
    if (!enabled || !Object.keys(roots).length) return;
    server.middlewares.use((request, response, next) => {
      const pathname = request.url?.split("?", 1)[0] ?? "";
      const match = pathname.match(/^\/local-play\/([^/]+)\/?(.*)$/);
      if (!match) return next();
      const slug = match[1];
      let rel = match[2] ?? "";
      if (!rel || rel.endsWith("/")) rel += "index.html";
      const root = roots[slug];
      if (!root) {
        response.statusCode = 404;
        response.end("Unknown local game slug");
        return;
      }
      const absRoot = normalize(root);
      const file = normalize(join(absRoot, rel));
      if (!file.startsWith(`${absRoot}${sep}`)) {
        response.statusCode = 403;
        response.end("Forbidden");
        return;
      }
      if (!existsSync(file) || !statSync(file).isFile()) {
        response.statusCode = 404;
        response.end("File not found");
        return;
      }
      response.statusCode = 200;
      response.setHeader("Content-Type", contentType(file));
      createReadStream(file).pipe(response as unknown as NodeJS.WritableStream);
    });
  };
  return {
    name: "flumen-local-play",
    configureServer: attach,
    configurePreviewServer: attach,
  };
}

const disabledMockModuleId = "\0flumen-mock-data-disabled";

function optionalMockData(enabled: boolean): Plugin {
  const mockPlayHtml = new URL("../../packages/mock_data/src/platform/assets/mock-play.html", import.meta.url);
  const mockWorldHtml = new URL("../../packages/mock_data/src/platform/assets/mock-world.html", import.meta.url);
  const serveMockPlay = (server: { middlewares: { use: (handler: (request: { url?: string }, response: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body?: string) => void }, next: () => void) => void) => void } }) => {
    if (!enabled) return;
    server.middlewares.use((request, response, next) => {
      const pathname = request.url?.split("?", 1)[0];
      if (pathname !== "/mock-play.html" && pathname !== "/mock-world.html") return next();
      response.statusCode = 200;
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(readFileSync(pathname === "/mock-world.html" ? mockWorldHtml : mockPlayHtml, "utf8"));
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

  const mockPlatformEntry = fileURLToPath(
    new URL("../../packages/mock_data/src/platform/index.ts", import.meta.url),
  );

  return {
    plugins: [optionalMockData(mockDataEnabled), localPlayPlugin(mockDataEnabled), react()],
    resolve: mockDataEnabled
      ? {
          alias: {
            "@flumen/mock-data/platform": mockPlatformEntry,
          },
        }
      : undefined,
    server: {
      port: 5175,
      strictPort: true,
      proxy: { "/api": "http://127.0.0.1:3200", "/platform-assets": "http://127.0.0.1:3200" },
    },
  };
});
