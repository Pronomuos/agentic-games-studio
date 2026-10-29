import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { renderGamePlayer } from "../platform-api/src/services/game-player";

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

/** Use the production HTML player with the same fixtures as the mock feed. */
function mockSharing(enabled: boolean): Plugin {
  return {
    name: "flumen-mock-sharing",
    configureServer(server) {
      if (!enabled) return;
      server.middlewares.use(async (request, response, next) => {
        const pathname = request.url?.split("?", 1)[0] ?? "";
        const match = pathname.match(/^\/(share|embed)\/([^/]+)$/);
        const playMatch = request.method === "POST" ? pathname.match(/^\/api\/games\/([^/]+)\/plays$/) : null;
        if (!match && !playMatch) return next();
        const { mockPlatformApi } = await import("../../packages/mock_data/src/platform/mock-api");
        if (playMatch) {
          response.setHeader("Content-Type", "application/json");
          try { response.end(JSON.stringify(mockPlatformApi(pathname, { method: "POST", body: "{}" }))); }
          catch { response.statusCode = 404; response.end('{"error":"not_found"}'); }
          return;
        }
        type MockSharedGame = { id: string; title: string; description: string; thumbnailUrl: string | null; playUrl: string; visibility: string; publishedAt: string | null };
        let game: MockSharedGame | undefined;
        try { game = mockPlatformApi<MockSharedGame>(`/api/games/${match![2]}`); }
        catch { /* Unknown or private fixtures return the same 404 as production. */ }
        const webUrl = `http://${request.headers.host ?? "127.0.0.1:5175"}`;
        const thumbnailUrl = game?.thumbnailUrl?.startsWith("file:")
          ? `/@fs${fileURLToPath(game.thumbnailUrl)}` : game?.thumbnailUrl ?? null;
        const result = game && renderGamePlayer({ ...game, thumbnailUrl, artifactUrl: game.playUrl }, {
          webUrl, playBaseUrl: `${webUrl}/`, embedded: match![1] === "embed", playerCardsEnabled: true,
        });
        response.statusCode = result ? 200 : 404;
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        if (result) response.setHeader("Content-Security-Policy", result.csp);
        response.end(result?.html ?? "Game not found");
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const mockDataEnabled = env.VITE_USE_MOCK_DATA === "true";

  const mockPlatformEntry = fileURLToPath(
    new URL("../../packages/mock_data/src/platform/index.ts", import.meta.url),
  );

  return {
    plugins: [optionalMockData(mockDataEnabled), localPlayPlugin(mockDataEnabled), mockSharing(mockDataEnabled), react()],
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
      proxy: { "/api": "http://127.0.0.1:3200", "/platform-assets": "http://127.0.0.1:3200", ...(!mockDataEnabled ? { "/share": "http://127.0.0.1:3200", "/embed": "http://127.0.0.1:3200" } : {}) },
    },
  };
});
