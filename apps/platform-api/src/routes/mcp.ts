import { usesObjectStorage } from "@flumen/platform-publish";
import { createBuildPlan, detectDeployKind, type BuildPlanSettings } from "@flumen/shared";
import { readGameLogs } from "../services/game-logs.js";
import { deleteGameForOwner } from "../services/delete-game.js";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { createMcpHandler, McpServer, type CallToolResult, type Tool } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { z } from "zod/v4";
import type { PlatformDb, McpPublishInput } from "@flumen/platform-db";
import { createPublishService, validateVirtualFiles, validateDownloadUrl, downloadFile, INLINE_FILE_LIMIT } from "@flumen/platform-publish";
import { env } from "../env.js";
import { authIssuer } from "../auth-forward.js";
import { canonicalMcpResourceUrl } from "../games-upload-resource.js";
import { verifyResourceAccessToken, type GamesUploadScope } from "../games-upload-auth.js";
import { enqueueArtifactCleanup, enqueuePublish, enqueueMcpIngest } from "../queue.js";
import { and, eq } from "drizzle-orm";
import { games, mcpIngestJobs } from "@flumen/platform-db";
import { changeDraft, draftDto, DraftError, publishReviewedDraft, storeValidatedDraftMedia } from "../services/world-drafts.js";

const FileInput = z.object({
  download_url: z.string().max(16_384), file_id: z.string().min(1).max(512),
  mime_type: z.string().max(200).optional(), file_name: z.string().max(512).optional(),
}).strict();
const MCP_REQUEST_LIMIT = 16 * 1024 * 1024;
export const PublishInput = z.object({
  gameId: z.string().min(1).max(128).optional(), title: z.string().trim().min(1).max(100),
  description: z.string().max(5000).optional(), category: z.string().max(40).optional(),
  tags: z.array(z.string().max(80)).max(12).optional(),
  engine: z.enum(["html5", "threejs", "unity_web", "godot_web"]).optional(),
  kind: z.enum(["source", "static"]).optional(), visibility: z.enum(["public", "unlisted"]).optional(),
  archive: FileInput.optional(), thumbnail: FileInput.optional(),
  files: z.array(z.object({ path: z.string().max(1024), content: z.string(), encoding: z.enum(["utf8", "base64"]).optional() }).strict()).max(env.maxFiles)
    .describe("Small text-only projects: at most 10 MiB decoded in total, with a 16 MiB JSON request limit. Do not inline binary assets or dump base64 into model context. For local ZIPs use prepare_game_upload and stream the ZIP directly to its upload URL; ZIP attachments use archive.")
    .optional(),
}).strict();
export const DirectUploadInput = PublishInput.omit({ archive: true, files: true, thumbnail: true }).extend({
  kind: z.enum(["source", "static"]),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).describe("SHA-256 of the local ZIP, calculated with a local file tool; never include ZIP bytes."),
  sizeBytes: z.number().int().positive().max(env.archiveLimit).describe(`Exact size of the local ZIP in bytes; maximum ${env.archiveLimit}.`),
}).strict();
function uploadLimits() {
  return { archiveBytes: env.archiveLimit, extractedBytes: env.maxExtractedBytes, files: env.maxFiles, inlineBytes: INLINE_FILE_LIMIT, mcpRequestBytes: MCP_REQUEST_LIMIT };
}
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

export function createFlumenMcpServer(db: PlatformDb, authenticate: () => Promise<Principal | null>, publishing = service) {
  const service = publishing;
  const server = new McpServer({ name: "flumen-games", version: "2.4.0" }, { maxToolInputElements: 100_000 });
  const descriptors: Tool[] = [];
  function register(name: string, title: string, description: string, schema: z.ZodObject, scope: GamesUploadScope,
    run: (args: Record<string, unknown>, principal: Principal) => Promise<unknown>, extra: Record<string, unknown> = {}, annotationOverrides: Partial<NonNullable<Tool["annotations"]>> = {}) {
    const securitySchemes = [{ type: "oauth2", scopes: [scope] }];
    const annotations = { readOnlyHint: scope === "games:read", destructiveHint: scope !== "games:read", openWorldHint: scope !== "games:read", idempotentHint: name !== "update_game_draft", ...annotationOverrides };
    const meta = { securitySchemes, ...extra };
    const handler = async (args: Record<string, unknown>): Promise<CallToolResult> => {
      const principal = await authenticate();
      if (!principal || !principal.scopes.includes(scope)) {
        return { ...failure("Sign in to Flumen to use this tool."), _meta: { "mcp/www_authenticate": [mcpChallenge(scope, principal ? "insufficient_scope" : "invalid_token")] } };
      }
      try { return result(await run(args, principal)); }
      catch (error) {
        const code = error instanceof Error && /^[a-z_]{1,80}$/.test(error.message) ? error.message : "request_failed";
        return failure(code);
      }
    };
    // Retain both the deployed game names and the earlier world names.
    const aliases: Record<string, string[]> = {
      upload_game: ["upload_world", "publish_game"],
      prepare_game_upload: ["prepare_world_upload"],
      complete_game_upload: ["complete_world_upload"],
      get_game_draft: ["get_world_draft"],
      update_game_draft: ["update_world_draft"],
      publish_game_draft: ["publish_world_draft"],
    };
    for (const toolName of [name, ...(aliases[name] ?? [])]) {
      const toolDescription = toolName === name ? description : `Compatibility alias for ${name}. ${description}`;
      server.registerTool(toolName, { title, description: toolDescription, inputSchema: schema, annotations, _meta: meta }, handler);
      descriptors.push({ name: toolName, title, description: toolDescription, inputSchema: z.toJSONSchema(schema) as Tool["inputSchema"], annotations, _meta: meta, securitySchemes } as Tool);
    }
  }
  register("get_account", "Flumen account", "Get the connected Flumen account.", z.object({}).strict(), "games:read",
    async (_args, principal) => {
      const account = await service.getAccount(db, principal.device.userId);
      if (!account) throw new Error("account_not_found");
      return { ...account, id: account.userId, uploadLimits: uploadLimits() };
    }, { "openai/profile": true });
  register("list_games", "Your Flumen creations", "List your hosted browser games, interactive 3D model viewers and browser-based 3D visualizations. All use gameId. Optionally filter by title or ID.", z.object({ query: z.string().max(200).optional() }).strict(), "games:read",
    async (args, principal) => ({ games: await service.listGames(db, principal.device.userId, args.query as string | undefined) }));
  register("get_publish_status", "Upload and build status", "Poll while uploading or processing. Ready means the draft build is ready for review, not published. On ready, returns previewUrl and previewExpiresAt so the game can be opened immediately, plus editorUrl. progress contains build phases and timings; get_game_draft is for author review and the current version.", z.object({ gameId: z.string().min(1).max(128) }).strict(), "games:read",
    async (args, principal) => {
      const status = await service.getPublishStatus(db, principal.device.userId, String(args.gameId));
      if (!status) throw new Error("game_not_found");
      const { requestKey: _key, ...visible } = status;
      return visible;
    });
  register("get_build_plan", "Inspect a browser project without uploading", "Use before hosting a browser game, interactive 3D model viewer or 3D visualization. Inspect root filenames and package.json metadata. Returns static/source and the same package-manager/build plan used by the worker. Send metadata only, not source contents or an entire tree. For flumen.json send client settings and the client's package.json. No project is created; raw 3D models still need a browser viewer.",
    z.object({ rootFiles: z.array(z.string().max(256)).max(200), packageJson: z.string().max(65536).optional(), settings: z.object({ framework: z.string().max(80).optional(), rootDirectory: z.string().max(512).optional(), installCommand: z.string().max(2048).optional(), buildCommand: z.string().max(2048).optional(), outputDirectory: z.string().max(512).optional() }).strict().optional() }).strict(), "games:read",
    async args => {
      let pkg: { scripts?: { build?: string } } | undefined;
      try { if (args.packageJson) pkg = JSON.parse(String(args.packageJson)); } catch { throw new Error("invalid_package_json"); }
      const files = args.rootFiles as string[];
      const settings = (args.settings ?? {}) as BuildPlanSettings;
      const kind = detectDeployKind(files, settings.buildCommand || settings.framework && !["auto", "other", "custom"].includes(settings.framework) ? "source" : undefined, pkg);
      const buildPlan = kind === "source" ? createBuildPlan(files, pkg, settings) : null;
      return { kind, framework: buildPlan?.framework ?? "static-html", buildPlan };
    });
  register("check_game_preview", "Check an authenticated game preview", "Check a ready browser game, interactive 3D viewer or visualization draft: HTML and up to 12 same-origin resources over HTTP. Automatically uses a fresh preview grant, retains its session across redirects and handles CDN redirects. Use this instead of manually fetching previewUrl: plain requests may return 302/404 without the preview session. Optional paths select resource paths such as /assets/main.js. Returns HTTP status and errors without tokens or cookies. Does not execute JavaScript or verify gameplay, model rendering or 3D interactions.",
    z.object({ gameId: z.string().min(1).max(128), paths: z.array(z.string().min(1).max(1024)).min(1).max(12).optional() }).strict(), "games:read",
    async (args, principal) => service.checkGamePreview(db, principal.device.userId, String(args.gameId), args.paths as string[] | undefined));
  register("get_game_logs", "Read game build or server logs", "Read the retained, redacted tail of your game's build or active-server log. This does not operate the server. Build logs include progress and timings; empty logs are not proof of a successful browser launch.",
    z.object({ gameId: z.string().min(1).max(128), type: z.enum(["build", "runtime"]).default("build"), lines: z.number().int().min(1).max(1000).default(200) }).strict(), "games:read",
    async (args, principal) => readGameLogs(db, principal.device.userId, String(args.gameId), args.type as "build" | "runtime", Number(args.lines)));
  const upload = async (args: Record<string, unknown>, principal: Principal) => {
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
        ...input, saveAsDraft: true, engine: input.engine ?? "html5", requestKey: mcpRequestKey(input), ingestInput,
      });
      if ("error" in started) throw new Error(started.error);
      const job = await db.query.mcpIngestJobs.findFirst({ where: and(eq(mcpIngestJobs.gameId, game.id), eq(mcpIngestJobs.generation, started.game.publishGeneration), eq(mcpIngestJobs.state, "pending")) });
      // The database record is the outbox; the reconciler retries a Redis outage.
      if (job) void enqueueMcpIngest(job.id).catch(() => undefined);
      const { requestKey: _key, ...visible } = service.publishDto(started.game);
      return visible;
    };
  const uploadDescription = `Use when the user wants to publish, deploy, host or share a browser game or interactive web experience: Three.js, React Three Fiber, Babylon.js, Phaser, PixiJS, PlayCanvas, Unity WebGL/Godot Web exports, WebGL apps, interactive 3D models, visualizations, product configurators or architectural walkthroughs. Upload a browser project from a ZIP attachment or small inline text files as a private draft; this never publishes publicly. A raw model alone needs an HTML/JS viewer and its assets; this tool does not convert native 3D files. ZIP limit: ${env.archiveLimit} bytes; up to ${env.maxFiles} files. For a local ZIP or binary models/textures use prepare_game_upload and stream bytes directly, without file contents/base64 in model context. Inline: 10 MiB decoded total, 16 MiB JSON request. Supply exactly one of archive or files and an author-confirmed title (also for updates). Description is optional. gameId updates any of these project types while preserving its live version. flumen.json configures client/server builds. New drafts intend unlisted visibility; omission on updates preserves the audience. Poll get_publish_status, then get_game_draft for an interactive preview. Public publication separately requires a ready build and explicit approval of the exact version; video is optional.`;
  register("upload_game", "Upload a creation draft", uploadDescription, PublishInput, "games:publish", upload, { "openai/fileParams": ["archive", "thumbnail"] });
  register("prepare_game_upload", "Upload a local ZIP directly to storage",
    `Use to upload a browser game or interactive web experience on local disk, including Three.js/React Three Fiber/Babylon.js games and scenes, Unity WebGL/Godot Web exports, WebGL apps, interactive 3D models and visualizations, especially binary assets or large projects. Include the browser viewer/client and its assets, not a raw model alone. For supported source projects use kind source: Flumen detects the package manager and reports its build plan; local compilation is unnecessary. Create a ZIP, calculate SHA-256 and exact byte size, then send metadata only. Maximum ZIP ${env.archiveLimit} bytes and ${env.maxFiles} files. Reserves a private draft and returns a short-lived PUT URL. Stream ZIP bytes with returned headers using a local file/network tool; never add Flumen Authorization, print the signed URL or inline binary/base64 in model context. Keep TLS verification enabled. Call complete_game_upload with gameId/generation only after PUT success, then poll get_publish_status. Identical preparation reuses its generation and refreshes its URL. Never publishes publicly; publication requires separate author approval. Title must be author-confirmed; description and video are optional.`,
    DirectUploadInput, "games:publish", async (args, principal) => {
      const input = DirectUploadInput.parse(args);
      if (!usesObjectStorage(env.releaseStorage)) throw new Error("direct_upload_unavailable");
      const game = await service.resolvePublishGame(db, principal.device.userId, principal.device.id, input);
      if (!game) throw new Error("game_not_found");
      const started = await service.startPublishForGame(db, game.id, principal.device.userId, {
        ...input, archiveBytes: input.sizeBytes, saveAsDraft: true, mcpDirectUpload: true,
        engine: input.engine ?? "html5", requestKey: mcpRequestKey(input),
      });
      if ("error" in started) throw new Error(started.error);
      const { requestKey: _key, ...visible } = service.publishDto(started.game);
      return { ...visible, generation: started.game.publishGeneration, limits: uploadLimits(),
        upload: started.upload ? { method: "PUT", url: started.upload.url, expiresInSeconds: 900,
          headers: { "Content-Type": "application/zip", "Content-Length": String(input.sizeBytes) },
        } : null,
      };
    });
  register("complete_game_upload", "Finish a direct ZIP upload",
    "After streaming the ZIP to the PUT URL from prepare_game_upload, call this with its gameId and generation. Do not call this after a failed PUT: retry the file transfer first. Checks ownership, generation and stored size before starting the existing build pipeline. Retrying is safe. Poll get_publish_status, then get_game_draft for a playable preview. Never publishes.",
    z.object({ gameId: z.string().min(1).max(128), generation: z.number().int().positive() }).strict(), "games:publish", async (args, principal) => {
      const current = await db.query.games.findFirst({ where: and(eq(games.id, String(args.gameId)), eq(games.ownerId, principal.device.userId)) });
      if (!current) throw new Error("game_not_found");
      if (!current.uploadToDraft) throw new Error("upload_draft_first");
      const completed = await service.completeUpload(db, principal.device.userId, current.id, Number(args.generation), env.archiveLimit);
      if ("error" in completed) throw new Error(completed.error);
      const { requestKey: _key, ...visible } = service.publishDto(completed.game!);
      return visible;
    });
  const gameIdSchema = z.string().min(1).max(128);
  async function ownedDraft(gameId: string, userId: string) {
    const game = await db.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, userId)) });
    if (!game?.draftRevision) throw new DraftError("not_found", 404);
    return game;
  }
  register("get_game_draft", "Review a creation draft", "Read the current draft version, title, description, audience, playable preview, cover, video and editor URL. Preview links expire. Show final fields and audience to the author before asking for publication approval.", z.object({ gameId: gameIdSchema }).strict(), "games:read",
    async (args, principal) => draftDto(await ownedDraft(String(args.gameId), principal.device.userId)));
  register("update_game_draft", "Edit a creation draft", "Update agreed title, description or audience, or attach one video/thumbnail. Requires the exact current version; conflicts require re-reading and review. Video: MP4 H.264 or WebM, up to 60 seconds and 100 MiB. Cover: PNG/JPEG/WebP up to 10 MiB. Returns a new version. Never publishes. Send metadata and media in separate calls.", z.object({
    gameId: gameIdSchema, version: z.number().int().positive(), title: z.string().trim().min(1).max(100).optional(), description: z.string().max(5000).optional(),
    visibility: z.enum(["public", "unlisted"]).optional(), video: FileInput.optional(), thumbnail: FileInput.optional(),
  }).strict(), "games:publish", async (args, principal) => {
    const gameId = String(args.gameId), version = Number(args.version), userId = principal.device.userId;
    const current = await ownedDraft(gameId, userId);
    if (current.draftRevision!.version !== version || current.draftRevision!.published) throw new DraftError("draft_conflict");
    const video = args.video as z.infer<typeof FileInput> | undefined, thumbnail = args.thumbnail as z.infer<typeof FileInput> | undefined;
    const metadata = ["title", "description", "visibility"].some(key => args[key] !== undefined);
    if ((video && thumbnail) || ((video || thumbnail) && metadata) || (!video && !thumbnail && !metadata)) throw new Error("provide_metadata_or_one_media_file");
    if (video || thumbnail) {
      const file = (video ?? thumbnail)!;
      validateDownloadUrl(file.download_url);
      const type = file.mime_type ?? (video ? "video/mp4" : "image/png");
      if (!(video ? ["video/mp4", "video/webm"] : ["image/png", "image/jpeg", "image/webp"]).includes(type)) throw new Error("invalid_media_type");
      const temp = await mkdtemp(join(tmpdir(), "flumen-mcp-media-"));
      try {
        const path = join(temp, "input");
        await downloadFile(file.download_url, path, (video ? 100 : 10) * 1024 * 1024);
        return draftDto(await storeValidatedDraftMedia(db, userId, gameId, version, video ? "video" : "cover", path, type, file.file_name ?? "preview"));
      } finally { await rm(temp, { recursive: true, force: true }); }
    }
    return draftDto(await changeDraft(db, userId, gameId, version, d => ({ ...d,
      ...(args.title !== undefined ? { title: String(args.title) } : {}), ...(args.description !== undefined ? { description: String(args.description) } : {}),
      ...(args.visibility !== undefined ? { visibility: args.visibility as "public" | "unlisted" } : {}),
    })));
  }, { "openai/fileParams": ["video", "thumbnail"] });
  register("publish_game_draft", "Publish an approved draft", "Publish a browser game, interactive 3D model viewer or 3D visualization only after the author explicitly approves the exact version shown by get_game_draft, including final title, description, audience and any optional video. Upload/edit approval is not publication approval. Requires a ready build; video is optional. If version changes, re-read, review and obtain renewed approval; never silently fetch a newer version.", z.object({ gameId: gameIdSchema, version: z.number().int().positive() }).strict(), "games:publish",
    async (args, principal) => publishReviewedDraft(db, principal.device.userId, String(args.gameId), Number(args.version)));
  register("delete_game", "Permanently delete an owned game", "Permanently delete one owned browser game or 3D project, including its published version, draft, comments and uploaded files. Stops its game server through the runtime reconciler; storage cleanup runs in the background. This cannot be undone. Resolve the exact game ID/title and obtain the user's explicit deletion approval before calling with confirm:true. Upload, publication or testing approval is not deletion approval. Never delete another account's game or infer bulk cleanup. A missing or already-deleted game returns not_found; after an uncertain response check list_games instead of deleting another target.",
    z.object({ gameId: gameIdSchema, confirm: z.literal(true).describe("True only after the user explicitly approves permanent deletion of this exact game.") }).strict(), "games:publish",
    async (args, principal) => {
      const deleted = await deleteGameForOwner(db, principal.device.userId, String(args.gameId));
      if (!deleted) throw new Error("not_found");
      return { gameId: String(args.gameId), ...deleted };
    }, {}, { destructiveHint: true, openWorldHint: false });
  // SDK v2 does not yet surface ChatGPT's top-level securitySchemes extension.
  server.server.setRequestHandler("tools/list", async () => ({ tools: descriptors }));
  return server;
}

export function registerMcpRoutes(app: FastifyInstance, db: PlatformDb) {
  const resource = canonicalMcpResourceUrl();
  const metadata = { resource, resource_name: "Flumen Games", authorization_servers: [authIssuer()],
    scopes_supported: ["games:read", "games:publish", "offline_access"], bearer_methods_supported: ["header"] };
  for (const url of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(url, async () => metadata);
  app.route({ method: ["GET", "POST", "DELETE"], url: "/mcp", bodyLimit: MCP_REQUEST_LIMIT,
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
      const handler = createMcpHandler(() => createFlumenMcpServer(db, authenticate), { legacy: "stateless", maxRequestBodySize: MCP_REQUEST_LIMIT });
      const node = toNodeHandler(handler, { maxRequestBodySize: MCP_REQUEST_LIMIT });
      reply.hijack();
      for (const [name, value] of Object.entries(reply.getHeaders())) if (value !== undefined) reply.raw.setHeader(name, value);
      try { await node(request.raw, reply.raw, request.body); }
      finally { await handler.close(); }
    },
  });
}
