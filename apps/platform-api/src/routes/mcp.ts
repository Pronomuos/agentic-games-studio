import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createMcpHandler, McpServer, type CallToolResult, type Tool } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { z } from "zod/v4";
import type { PlatformDb, McpPublishInput } from "@flumen/platform-db";
import { createPublishService, validateVirtualFiles, validateDownloadUrl } from "@flumen/platform-publish";
import { env } from "../env.js";
import { authIssuer } from "../auth-forward.js";
import { canonicalMcpResourceUrl } from "../games-upload-resource.js";
import { verifyResourceAccessToken, type GamesUploadScope } from "../games-upload-auth.js";
import { enqueueArtifactCleanup, enqueuePublish, enqueueMcpIngest } from "../queue.js";
import { and, eq } from "drizzle-orm";
import { mcpIngestJobs } from "@flumen/platform-db";

const FileInput = z.object({
  download_url: z.string().max(16_384), file_id: z.string().min(1).max(512),
  mime_type: z.string().max(200).optional(), file_name: z.string().max(512).optional(),
}).strict();
export const PublishInput = z.object({
  gameId: z.string().max(128).optional(), title: z.string().min(1).max(100).optional(),
  description: z.string().max(10_000).optional(), category: z.string().max(40).optional(),
  tags: z.array(z.string().max(80)).max(12).optional(),
  engine: z.enum(["html5", "threejs", "unity_web", "godot_web"]).optional(),
  kind: z.enum(["source", "static"]).optional(), visibility: z.enum(["public", "unlisted"]).default("public"),
  archive: FileInput.optional(), thumbnail: FileInput.optional(),
  files: z.array(z.object({ path: z.string().max(1024), content: z.string(), encoding: z.enum(["utf8", "base64"]).optional() }).strict()).max(10_000).optional(),
}).strict();
const service = createPublishService(env, enqueuePublish, enqueueArtifactCleanup);
type Principal = NonNullable<Awaited<ReturnType<typeof verifyResourceAccessToken>>>;

export function mcpChallenge(scope: string, error = "invalid_token") {
  return `Bearer resource_metadata="${new URL("/.well-known/oauth-protected-resource/mcp", canonicalMcpResourceUrl())}", scope="${scope}", error="${error}", error_description="Sign in to Flumen with the required permissions"`;
}
function result(value: unknown): CallToolResult {
  const structuredContent = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : { result: value };
  return { content: [{ type: "text", text: JSON.stringify(value) }], structuredContent };
}
function failure(code: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: code }] };
}
export function mcpRequestKey(input: z.infer<typeof PublishInput>) {
  const { archive, thumbnail, files, ...metadata } = input;
  // Signed URLs may rotate; file identity and actual inline bytes remain stable.
  const value = { ...metadata, archive: archive?.file_id, thumbnail: thumbnail?.file_id,
    files: files?.map(file => ({ path: file.path, content: Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8").toString("base64") })).sort((a,b) => a.path.localeCompare(b.path)) };
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function createFlumenMcpServer(db: PlatformDb, authenticate: () => Promise<Principal | null>) {
  const server = new McpServer({ name: "flumen-games", version: "1.0.0" }, { maxToolInputElements: 60_000 });
  const descriptors: Tool[] = [];
  function register(name: string, title: string, description: string, schema: z.ZodObject, scope: GamesUploadScope,
    run: (args: Record<string, unknown>, principal: Principal) => Promise<unknown>, extra: Record<string, unknown> = {}) {
    const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
    const annotations = { readOnlyHint: scope === "games:read", destructiveHint: scope !== "games:read", openWorldHint: scope !== "games:read", idempotentHint: true };
    const meta = { securitySchemes, ...extra };
    server.registerTool(name, { title, description, inputSchema: schema, annotations, _meta: meta }, async args => {
      const principal = await authenticate();
      if (!principal || !principal.scopes.includes(scope)) {
        return { ...failure("Sign in to Flumen to use this tool."), _meta: { "mcp/www_authenticate": [mcpChallenge(scope, principal ? "insufficient_scope" : "invalid_token")] } };
      }
      try { return result(await run(args, principal)); }
      catch (error) {
        const code = error instanceof Error && /^[a-z_]{1,80}$/.test(error.message) ? error.message : "request_failed";
        return failure(code);
      }
    });
    descriptors.push({ name, title, description, inputSchema: z.toJSONSchema(schema) as Tool["inputSchema"], annotations, _meta: meta, securitySchemes } as Tool);
  }
  register("get_account", "Flumen account", "Get the connected Flumen account.", z.object({}).strict(), "games:read",
    async (_args, principal) => {
      const account = await service.getAccount(db, principal.device.userId);
      if (!account) throw new Error("account_not_found");
      return { ...account, id: account.userId };
    }, { "openai/profile": true });
  register("list_games", "Your Flumen games", "List your games. Optionally filter by title or ID.", z.object({ query: z.string().max(200).optional() }).strict(), "games:read",
    async (args, principal) => ({ games: await service.listGames(db, principal.device.userId, args.query as string | undefined) }));
  register("get_publish_status", "Publication status", "Check a game's publication. Poll while uploading or processing; return its URL when ready or report build errors.", z.object({ gameId: z.string().min(1).max(128) }).strict(), "games:read",
    async (args, principal) => {
      const status = await service.getPublishStatus(db, principal.device.userId, String(args.gameId));
      if (!status) throw new Error("game_not_found");
      const { requestKey: _key, ...visible } = status;
      return visible;
    });
  register("publish_game", "Publish a Flumen game", "Publish a ZIP attachment or inline files. Supply exactly one of archive or files. Supply title for a new game or gameId to update your game. flumen.json configures client and server builds. Public by default; use unlisted for a private link. Returns immediately: poll get_publish_status until ready or failed.", PublishInput, "games:publish",
    async (args, principal) => {
      const input = PublishInput.parse(args);
      if (Boolean(input.archive) === Boolean(input.files)) throw new Error("provide_archive_or_files");
      if (!input.gameId && !input.title?.trim()) throw new Error("title_required");
      if (input.files) validateVirtualFiles(input.files);
      if (input.archive) validateDownloadUrl(input.archive.download_url);
      if (input.thumbnail) validateDownloadUrl(input.thumbnail.download_url);
      const ingestInput: McpPublishInput = { archive: input.archive, files: input.files, thumbnail: input.thumbnail, kind: input.kind, engine: input.engine };
      const game = await service.resolvePublishGame(db, principal.device.userId, principal.device.id, input);
      if (!game) throw new Error("game_not_found");
      const started = await service.startPublishForGame(db, game.id, principal.device.userId, {
        ...input, engine: input.engine ?? "html5", requestKey: mcpRequestKey(input), ingestInput,
      });
      if ("error" in started) throw new Error(started.error);
      const job = await db.query.mcpIngestJobs.findFirst({ where: and(eq(mcpIngestJobs.gameId, game.id), eq(mcpIngestJobs.generation, started.game.publishGeneration), eq(mcpIngestJobs.state, "pending")) });
      // The database record is the outbox; the reconciler retries a Redis outage.
      if (job) void enqueueMcpIngest(job.id).catch(() => undefined);
      const { requestKey: _key, ...visible } = service.publishDto(started.game);
      return { ...visible, publicUrl: visible.publicUrl ?? `${env.webPublicUrl.replace(/\/$/, "")}/games/${started.game.id}/${started.game.slug}` };
    }, { "openai/fileParams": ["archive", "thumbnail"] });
  // SDK v2 does not yet surface ChatGPT's top-level securitySchemes extension.
  server.server.setRequestHandler("tools/list", async () => ({ tools: descriptors }));
  return server;
}

export function registerMcpRoutes(app: FastifyInstance, db: PlatformDb) {
  const resource = canonicalMcpResourceUrl();
  const metadata = { resource, resource_name: "Flumen Games", authorization_servers: [authIssuer()],
    scopes_supported: ["games:read", "games:publish", "offline_access"], bearer_methods_supported: ["header"] };
  for (const url of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(url, async () => metadata);
  app.route({ method: ["GET", "POST", "DELETE"], url: "/mcp", bodyLimit: 16 * 1024 * 1024,
    config: { rateLimit: { max: 120, timeWindow: "1 minute", keyGenerator: request => createHash("sha256").update(request.headers.authorization ?? request.ip).digest("hex") } },
    handler: async (request: FastifyRequest, reply) => {
      const hosts = new Set([new URL(resource).hostname, "localhost", "127.0.0.1", "[::1]"]);
      if (!hosts.has(request.hostname)) return reply.code(403).send({ error: "invalid_host" });
      const origin = request.headers.origin;
      if (origin && ![new URL(resource).origin, new URL(env.webPublicUrl).origin, "https://chatgpt.com", "https://chat.openai.com"].includes(origin)) return reply.code(403).send({ error: "invalid_origin" });
      let principal: Promise<Principal | null> | undefined;
      const authenticate = () => principal ??= verifyResourceAccessToken(request, db, resource);
      if (!request.headers.authorization) {
        reply.header("WWW-Authenticate", mcpChallenge("games:read games:publish"));
        if (request.method === "GET") return reply.code(401).send({ error: "authorization_required" });
      }
      const handler = createMcpHandler(() => createFlumenMcpServer(db, authenticate), { legacy: "stateless", maxRequestBodySize: 16 * 1024 * 1024 });
      const node = toNodeHandler(handler, { maxRequestBodySize: 16 * 1024 * 1024 });
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) reply.raw.setHeader(name, value);
      try { await node(request.raw, reply.raw, request.body); }
      finally { await handler.close(); }
    },
  });
}
