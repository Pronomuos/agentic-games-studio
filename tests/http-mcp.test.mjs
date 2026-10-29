import assert from "node:assert/strict";
import { randomBytes, createHash, randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import { pipeline } from "node:stream/promises";
import test, { after } from "node:test";

process.env.PLATFORM_DATABASE_URL = process.env.TEST_MCP_DATABASE_URL ?? "postgresql://flumen:flumen@127.0.0.1:1/unused";
process.env.REDIS_URL = process.env.TEST_MCP_REDIS_URL ?? "redis://127.0.0.1:16380";
process.env.PLATFORM_API_PUBLIC_URL = "http://127.0.0.1:23201";
process.env.PLATFORM_WEB_PUBLIC_URL = process.env.PLATFORM_API_PUBLIC_URL;
process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL = `${process.env.PLATFORM_API_PUBLIC_URL}/api/games-upload`;
process.env.PLATFORM_RELEASE_STORAGE = "local";
process.env.PLATFORM_RUNTIME_ENABLED = "false";
const temp = await mkdtemp(join(tmpdir(), "flumen-mcp-test-"));
process.env.PLATFORM_LOCAL_UPLOADS_ROOT = join(temp, "uploads");
process.env.PLATFORM_LOCAL_RELEASES_ROOT = join(temp, "releases");
process.env.npm_config_cache = join(temp, "npm-cache");
const { createMcpHandler } = await import("../apps/platform-api/node_modules/@modelcontextprotocol/server/dist/index.mjs");
const { createFlumenMcpServer, mcpRequestKey, PublishInput, DirectUploadInput, registerMcpRoutes } = await import("../apps/platform-api/src/routes/mcp.ts");
const { validateVirtualFiles, writeVirtualArchive, inspectPublishArchive, isPublicAddress, resolvePublicDownloadUrl, validateDownloadUrl, createPublishService } = await import("../packages/platform-publish/src/index.ts");
const queues = await import("../apps/platform-api/src/queue.ts");
after(async () => { await Promise.all([queues.publishQueue, queues.emailQueue, queues.artifactCleanupQueue, queues.mcpIngestQueue].map(q => q.close())); await rm(temp, { recursive: true, force: true }); });

async function rpc(handler, method, params = {}) {
  const response = await handler.fetch(new Request("http://localhost/mcp", {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  }));
  const text = await response.text();
  const data = text.startsWith("event:") || text.startsWith("data:") ? text.split("\n").find(line => line.startsWith("data: "))?.slice(6) : text;
  assert.equal(response.status, 200, text);
  return JSON.parse(data);
}

test("anonymous discovery advertises draft workflow tools, OAuth policies and complete file schemas", async () => {
  const handler = createMcpHandler(() => createFlumenMcpServer({}, async () => null));
  try {
    const { result } = await rpc(handler, "tools/list");
    assert.deepEqual(result.tools.map(t => t.name), ["get_account", "list_games", "get_publish_status", "get_build_plan", "check_game_preview", "get_game_logs", "upload_game", "upload_world", "publish_game", "prepare_game_upload", "prepare_world_upload", "complete_game_upload", "complete_world_upload", "get_game_draft", "get_world_draft", "update_game_draft", "update_world_draft", "publish_game_draft", "publish_world_draft", "delete_game"]);
    for (const tool of result.tools) assert.equal(tool.securitySchemes[0].type, "oauth2");
    for (const [canonical, aliases] of Object.entries({ upload_game: ["upload_world", "publish_game"], prepare_game_upload: ["prepare_world_upload"], complete_game_upload: ["complete_world_upload"], get_game_draft: ["get_world_draft"], update_game_draft: ["update_world_draft"], publish_game_draft: ["publish_world_draft"] })) {
      const primary = result.tools.find(t => t.name === canonical);
      for (const name of aliases) {
        const alias = result.tools.find(t => t.name === name);
        assert.deepEqual(alias.inputSchema, primary.inputSchema);
        assert.deepEqual(alias.securitySchemes, primary.securitySchemes);
        assert.deepEqual(alias.annotations, primary.annotations);
        assert.deepEqual(alias._meta, primary._meta);
      }
    }
    for (const name of ["publish_game_draft", "publish_world_draft"]) {
      assert.match(result.tools.find(t => t.name === name).description, /video is optional/);
    }
    const publish = result.tools.find(t => t.name === "publish_game");
    assert.deepEqual(publish._meta["openai/fileParams"], ["archive", "thumbnail"]);
    for (const name of ["archive", "thumbnail"]) {
      const schema = publish.inputSchema.properties[name];
      assert.deepEqual(schema.required, ["download_url", "file_id"]);
      assert.deepEqual(Object.keys(schema.properties), ["download_url", "file_id", "mime_type", "file_name"]);
    }
    const direct = result.tools.find(t => t.name === "prepare_game_upload");
    assert.equal(direct.inputSchema.properties.sizeBytes.maximum, 1024 ** 3);
    assert.equal(publish.inputSchema.properties.files.maxItems, 15_000);
    assert.match(publish.inputSchema.properties.files.description, /10 MiB.*prepare_game_upload/);
    const call = await rpc(handler, "tools/call", { name: "get_account", arguments: {} });
    assert.equal(call.result.isError, true);
    assert.match(call.result._meta["mcp/www_authenticate"][0], /resource_metadata=.*oauth-protected-resource\/mcp/);
  } finally { await handler.close(); }
});

test("read-only build inspection shares static/source and package-manager decisions", async () => {
  const handler = createMcpHandler(() => createFlumenMcpServer({}, async () => ({ device: { userId: "u" }, scopes: ["games:read"] })));
  try {
    const inspect = async args => (await rpc(handler, "tools/call", { name: "get_build_plan", arguments: args })).result;
    const source = await inspect({ rootFiles: ["package.json", "bun.lock"], packageJson: JSON.stringify({scripts:{build:"vite build"}}) });
    assert.equal(source.structuredContent.buildPlan.packageManager, "bun");
    assert.equal(source.structuredContent.kind, "source");
    const built = await inspect({ rootFiles: ["package.json", "index.html"], packageJson: "{}" });
    assert.equal(built.structuredContent.kind, "static");
    const invalid = await inspect({ rootFiles: ["package.json"], packageJson: "{" });
    assert.equal(invalid.isError, true);
  } finally { await handler.close(); }
});

test("unknown MCP names are rejected instead of silently redirected", async () => {
  let authCalls = 0;
  const handler = createMcpHandler(() => createFlumenMcpServer({}, async () => { authCalls++; return null; }));
  try {
    for (const name of ["delete_world", "remove_game", "publish_anything"]) {
      const response = await rpc(handler, "tools/call", { name, arguments: {} });
      assert.match(JSON.stringify(response), /not found|unknown|not registered/i, name);
    }
    assert.equal(authCalls, 0);
  } finally { await handler.close(); }
});

test("MCP game upload checks ownership and retains request identity on retry", async () => {
  const requests = [];
  const game = { id: "game_alias", publishGeneration: 1 };
  const db = { query: { mcpIngestJobs: { findFirst: async () => null } } };
  const publishing = {
    resolvePublishGame: async (_db, userId, deviceId, input) => {
      assert.equal(userId, "owner"); assert.equal(deviceId, "device"); assert.equal(input.title, "Alias test"); return game;
    },
    startPublishForGame: async (_db, gameId, userId, input) => {
      assert.equal(gameId, game.id); assert.equal(userId, "owner"); requests.push(input); return { game };
    },
    publishDto: () => ({ gameId: game.id, status: "uploading", draft: true, publicUrl: null }),
  };
  const handler = createMcpHandler(() => createFlumenMcpServer(db, async () => ({ device: { id: "device", userId: "owner" }, scopes: ["games:publish"] }), publishing));
  try {
    const call = async name => (await rpc(handler, "tools/call", { name, arguments: { title: "Alias test", files: [{ path: "index.html", content: "ok" }] } })).result;
    const first = await call("upload_game"), current = await call("upload_game");
    assert.equal(current.isError, undefined); assert.deepEqual(first, current);
    assert.equal(requests.length, 2); assert.equal(requests[0].requestKey, requests[1].requestKey);
  } finally { await handler.close(); }
});

test("MCP publishes an approved ready draft without video and promotes its actual files", async () => {
  const { mkdir } = await import("node:fs/promises");
  const prefix = "drafts/game_without_video/1/build";
  await mkdir(join(temp, "uploads", prefix), { recursive: true });
  await writeFile(join(temp, "uploads", prefix, "index.html"), "<h1>Video is optional</h1>");
  let row = { id: "game_without_video", ownerId: "owner", publishStatus: "ready", publishGeneration: 1,
    publishedAt: null, visibility: "private", previewVideoUrl: null,
    draftRevision: { version: 1, generation: 1, title: "No video", description: "", visibility: "unlisted",
      engine: "html5", artifactPrefix: prefix, video: null, coverKey: null, published: false } };
  const { PgDialect } = createRequire(new URL("../apps/platform-api/package.json", import.meta.url))("drizzle-orm/pg-core");
  const dialect = new PgDialect();
  const tx = { execute: async () => {}, query: {
    games: { findFirst: async ({ where }) => {
      const { params } = dialect.sqlToQuery(where);
      return params.includes(row.id) && params.includes(row.ownerId) ? row : undefined;
    } }, runtimeVersions: { findFirst: async () => undefined },
  }, update: () => ({ set: values => ({ where: async () => { row = { ...row, ...values }; } }) }) };
  const db = { transaction: run => run(tx) };
  const handler = createMcpHandler(() => createFlumenMcpServer(db, async () => ({ device: { userId: "owner" }, scopes: ["games:publish"] })));
  try {
    const publish = async () => (await rpc(handler, "tools/call", { name: "publish_game_draft", arguments: { gameId: row.id, version: 1 } })).result;
    const result = await publish();
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.match(result.structuredContent.publicUrl, /\/worlds\/game_without_video\/no-video$/);
    assert.equal(row.draftRevision.published, true);
    assert.equal(row.previewVideoUrl, null);
    assert.equal(await readFile(join(temp, "releases/games/game_without_video/1/index.html"), "utf8"), "<h1>Video is optional</h1>");
    assert.deepEqual((await publish()).structuredContent, result.structuredContent);
  } finally { await handler.close(); }
});

test("preview check requires games:read and passes only the authenticated owner and bounded paths", async () => {
  let calls=0;
  for (const scopes of [["games:publish"], ["games:read"]]) {
    const handler=createMcpHandler(()=>createFlumenMcpServer({},async()=>({device:{userId:"owner"},scopes}),{
      checkGamePreview:async(_db,userId,gameId,paths)=>{calls++;assert.equal(userId,"owner");assert.equal(gameId,"game_a");assert.deepEqual(paths,["/assets/main.js"]);return {gameId,passed:true,browserGameplay:"not_run",checks:[]};},
    }));
    try {
      const {result}=await rpc(handler,"tools/call",{name:"check_game_preview",arguments:{gameId:"game_a",paths:["/assets/main.js"]}});
      if(scopes.includes("games:read")){assert.equal(result.isError,undefined);assert.equal(result.structuredContent.passed,true);}
      else {assert.equal(result.isError,true);assert.match(result._meta["mcp/www_authenticate"][0],/insufficient_scope/);assert.equal(calls,0);}
    } finally {await handler.close();}
  }
  assert.equal(calls,1);
});

test("read-only token cannot publish", async () => {
  const handler = createMcpHandler(() => createFlumenMcpServer({}, async () => ({ device: { userId: "u" }, scopes: ["games:read"] })));
  try {
    for (const [name, args] of [
      ["publish_game", { title: "Test", files: [{ path: "index.html", content: "ok" }] }],
      ["upload_world", { title: "Test", files: [{ path: "index.html", content: "ok" }] }],
      ["upload_game", { title: "Test", files: [{ path: "index.html", content: "ok" }] }],
      ["prepare_game_upload", { title: "Test", kind: "static", sha256: "a".repeat(64), sizeBytes: 12 * 1024 ** 2 }],
      ["complete_game_upload", { gameId: "game_a", generation: 1 }],
      ["update_game_draft", { gameId: "game_a", version: 1, description: "edit" }],
      ["publish_game_draft", { gameId: "game_a", version: 1 }],
      ["prepare_world_upload", { title: "Test", kind: "static", sha256: "a".repeat(64), sizeBytes: 12 * 1024 ** 2 }],
      ["complete_world_upload", { gameId: "game_a", generation: 1 }],
      ["update_world_draft", { gameId: "game_a", version: 1, description: "edit" }],
      ["publish_world_draft", { gameId: "game_a", version: 1 }],
    ]) {
      const call = await rpc(handler, "tools/call", { name, arguments: args });
      assert.equal(call.result.isError, true);
      assert.match(call.result._meta["mcp/www_authenticate"][0], /insufficient_scope/);
    }
  } finally { await handler.close(); }
});

test("direct ZIP uploads accept a 1 GiB descriptor without including archive bytes", async () => {
  const args = { title: "Large game", kind: "static", sha256: "a".repeat(64), sizeBytes: 1024 ** 3 };
  assert.equal(DirectUploadInput.safeParse(args).success, true);
  for (const sizeBytes of [0, -1, 1.5, 1024 ** 3 + 1]) assert.equal(DirectUploadInput.safeParse({ ...args, sizeBytes }).success, false);
  const { env } = await import("../apps/platform-api/src/env.ts");
  const previousStorage = env.releaseStorage;
  env.releaseStorage = "r2";
  let accepted;
  const handler = createMcpHandler(() => createFlumenMcpServer({}, async () => ({ device: { id: "client", userId: "owner" }, scopes: ["games:publish"] }), {
    resolvePublishGame: async () => ({ id: "large_game" }),
    startPublishForGame: async (_db, _id, owner, input) => {
      assert.equal(owner, "owner"); accepted = input;
      return { game: { id: "large_game", publishGeneration: 3 }, upload: { url: "https://storage.example/signed-put" } };
    },
    publishDto: () => ({ gameId: "large_game", draft: true, publicUrl: null, requestKey: "private" }),
  }));
  try {
    const { result } = await rpc(handler, "tools/call", { name: "prepare_game_upload", arguments: args });
    assert.equal(result.isError, undefined, JSON.stringify(result));
    assert.equal(result.structuredContent.generation, 3);
    assert.equal(result.structuredContent.upload.headers["Content-Length"], String(1024 ** 3));
    assert.equal(result.structuredContent.limits.archiveBytes, 1024 ** 3);
    assert.equal(result.structuredContent.requestKey, undefined);
    assert.equal(accepted.archiveBytes, 1024 ** 3);
    assert.equal(accepted.saveAsDraft, true); assert.equal(accepted.mcpDirectUpload, true);
    assert.equal(accepted.ingestInput, undefined);
    assert.ok(JSON.stringify(accepted).length < 1000, "only descriptor metadata enters the model/queue path");
  } finally { await handler.close(); env.releaseStorage = previousStorage; }
});

test("the file limit accepts 15,000 entries and rejects the next file", () => {
  const files = Array.from({ length: 15_000 }, (_, n) => ({ path: `file-${n}.txt`, content: "x" }));
  assert.equal(validateVirtualFiles(files).length, 15_000);
  assert.throws(() => validateVirtualFiles([...files, { path: "extra.txt", content: "x" }]), /invalid_file_count/);
});

test("CLI archive limits agree with the server and reject oversized files before reading them", async () => {
  const server = await import("../packages/shared/src/publish-limits.ts");
  const cli = await import("../packages/games-publish/src/limits.ts");
  assert.equal(cli.MAX_ARCHIVE_BYTES, server.DEFAULT_GAME_ARCHIVE_BYTES);
  assert.equal(cli.MAX_EXTRACTED_BYTES, server.DEFAULT_GAME_EXTRACTED_BYTES);
  assert.equal(cli.MAX_GAME_FILES, server.DEFAULT_GAME_FILE_COUNT);
  const { packageArchiveFile } = await import("../packages/games-publish/src/archive.ts");
  const archive = join(temp, "oversized-cli.zip");
  await writeFile(archive, "");
  await assert.rejects(packageArchiveFile(archive), /empty/);
  await truncate(archive, server.DEFAULT_GAME_ARCHIVE_BYTES + 1);
  await assert.rejects(packageArchiveFile(archive), /1 GiB/);
});

test("inline paths, duplicate names, encoding and decoded size are checked before acceptance", () => {
  for (const path of ["../x", "/x", "C:/x", "a/../x", "a/.env", "a\\b", "node_modules/x", ".ssh/key", "a//b"]) {
    assert.throws(() => validateVirtualFiles([{ path, content: "x" }]), /forbidden_path/);
  }
  assert.throws(() => validateVirtualFiles([{ path: "x", content: "1" }, { path: "x", content: "2" }]), /duplicate_path/);
  assert.throws(() => validateVirtualFiles([{ path: "x", content: "@@@@", encoding: "base64" }]), /invalid_base64/);
  assert.throws(() => validateVirtualFiles([{ path: "x", content: "x".repeat(10 * 1024 ** 2 + 1) }]), /inline_files_too_large/);
});

test("ZIP detection supports static, source and flumen.json; invalid archives fail", async () => {
  for (const [name, files, expected] of [
    ["static", [{ path: "index.html", content: "ok" }], "static"],
    ["source", [{ path: "package.json", content: '{"scripts":{"build":"vite build"}}' }, { path: "index.html", content: "ok" }], "source"],
    ["server", [{ path: "flumen.json", content: '{"version":1}' }], "source"],
  ]) {
    const file = join(temp, `${name}.zip`); await writeVirtualArchive(files, file);
    assert.equal((await inspectPublishArchive(file)).kind, expected);
  }
  await assert.rejects(inspectPublishArchive(join(import.meta.dirname, "http-mcp.test.mjs")), /invalid_zip/);
});

test("file downloads reject local, private, mapped and rebound addresses", async () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "172.16.1.1", "::1", "::ffff:127.0.0.1", "fc00::1", "fe80::1", "0.0.0.0"]) assert.equal(isPublicAddress(ip), false, ip);
  assert.equal(isPublicAddress("1.1.1.1"), true);
  for (const url of ["http://example.com/a", "https://user:pass@example.com/a", "https://example.com:8443/a"]) assert.throws(() => validateDownloadUrl(url));
  await assert.rejects(resolvePublicDownloadUrl("https://files.example/a", async () => [{ address: "1.1.1.1", family: 4 }, { address: "10.0.0.1", family: 4 }]), /forbidden_download_address/);
});

test("rotated signed URLs and alternate inline encodings preserve idempotency", () => {
  const first = PublishInput.parse({ title: "Game", archive: { file_id: "file_1", download_url: "https://files.example/a?token=1" } });
  assert.equal(mcpRequestKey(first), mcpRequestKey({ ...first, archive: { ...first.archive, download_url: "https://files.example/a?token=2" } }));
  assert.equal(mcpRequestKey(PublishInput.parse({ title: "Game", files: [{ path: "index.html", content: "ok" }] })), mcpRequestKey(PublishInput.parse({ title: "Game", files: [{ path: "index.html", content: "b2s=", encoding: "base64" }] })));
});

test("Fastify serves MCP and protected-resource discovery and rejects hostile Origin", async () => {
  const { default: Fastify } = await import("../apps/platform-api/node_modules/fastify/fastify.js");
  const app = Fastify(); registerMcpRoutes(app, {});
  try {
    const metadata = await app.inject("/.well-known/oauth-protected-resource/mcp");
    assert.equal(metadata.statusCode, 200); assert.equal(metadata.json().resource, "http://127.0.0.1:23201/mcp");
    const response = await app.inject({ method: "POST", url: "/mcp", headers: { accept: "application/json, text/event-stream" }, payload: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
    assert.equal(response.statusCode, 200, response.body); assert.match(response.body, /upload_game/);
    const hostile = await app.inject({ method: "POST", url: "/mcp", headers: { origin: "https://evil.example" }, payload: {} });
    assert.equal(hostile.statusCode, 403);
  } finally { await app.close(); }
});

test("OAuth, MCP publishing, recovery, ownership, revocation and CLI compatibility", { skip: !process.env.TEST_MCP_DATABASE_URL }, async t => {
  assert.match(new URL(process.env.TEST_MCP_DATABASE_URL).pathname, /flumen_test/);
  const { createPlatformDb, authUsers, users, games, gamesUploadClients, mcpIngestJobs, oauthClients } = await import("../packages/platform-db/src/index.ts");
  const { eq } = await import("../packages/platform-db/node_modules/drizzle-orm/index.js");
  const { createPlatformApp } = await import("../apps/platform-api/src/app.ts");
  const { processMcpIngest, reconcileMcpIngest } = await import("../apps/platform-worker/src/mcp-ingest.ts");
  const { processPublish } = await import("../apps/platform-worker/src/deploy.ts");
  const db = createPlatformDb(process.env.TEST_MCP_DATABASE_URL);
  const app = await createPlatformApp(); await app.listen({ host: "127.0.0.1", port: 23201 });
  t.after(async () => { await app.close(); await db.$client.end(); });
  const base = process.env.PLATFORM_API_PUBLIC_URL;
  const identifier = randomUUID(); const email = `mcp-${identifier}@example.com`; const password = `test-${identifier}`;
  const request = (path, options = {}) => fetch(base + path, { ...options, redirect: "manual" });
  let cookie;
  {
    const signUp = await request("/api/auth/sign-up/email", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ name: "MCP Test", email, password }) });
    assert.equal(signUp.status, 200, await signUp.clone().text());
    const user = (await signUp.json()).user;
    await db.update(authUsers).set({ emailVerified: true }).where(eq(authUsers.id, user.id));
    const signIn = await request("/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json", Origin: base }, body: JSON.stringify({ email, password }) });
    assert.equal(signIn.status, 200, await signIn.clone().text());
    cookie = signIn.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    const metadata = await (await request("/.well-known/oauth-authorization-server/api/auth")).json();
    assert.equal(metadata.issuer, `${base}/api/auth`);
    const registration = await request(new URL(metadata.registration_endpoint).pathname, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_name: "MCP integration", redirect_uris: ["https://chatgpt.com/connector_platform/oauth_redirect"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], scope: "games:read games:publish offline_access" }) });
    assert.equal(registration.status, 201, await registration.clone().text());
    const client = await registration.json();
    async function tokenFor(resource, scopes = "games:read games:publish offline_access") {
      const verifier = randomBytes(48).toString("base64url");
      const params = new URLSearchParams({ client_id: client.client_id, redirect_uri: "https://chatgpt.com/connector_platform/oauth_redirect", response_type: "code", scope: scopes, state: identifier, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource });
      let response = await request(new URL(metadata.authorization_endpoint).pathname + "?" + params, { headers: { Cookie: cookie, Accept: "text/html" } });
      let redirect = response.headers.get("location");
      if (!redirect && response.status === 200) { const body = await response.clone().json(); redirect = body.url ?? body.redirect_uri; }
      if (redirect?.includes("/oauth/consent")) {
        const search = new URL(redirect).searchParams;
        const oauth_query = search.get("oauth_query") ?? search.toString();
        response = await request("/api/auth/oauth2/consent", { method: "POST", headers: { "Content-Type": "application/json", Origin: base, Cookie: cookie }, body: JSON.stringify({ accept: true, oauth_query }) });
        assert.equal(response.status, 200, await response.clone().text());
        const consent = await response.json(); redirect = consent.url ?? consent.redirect_uri;
      }
      assert.ok(redirect, "OAuth did not return a redirect");
      const code = new URL(redirect).searchParams.get("code"); assert.ok(code, redirect);
      const token = await request(new URL(metadata.token_endpoint).pathname, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", client_id: client.client_id, redirect_uri: "https://chatgpt.com/connector_platform/oauth_redirect", code, code_verifier: verifier, resource }) });
      assert.equal(token.status, 200, await token.clone().text());
      return token.json();
    }
    const mcpToken = await tokenFor(`${base}/mcp`);
    const mcpCall = async (name, args, token = mcpToken.access_token) => {
      const response = await request("/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`, "MCP-Protocol-Version": "2025-06-18" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
      const text = await response.text(); const data = text.split("\n").find(line => line.startsWith("data: "))?.slice(6) ?? text;
      assert.equal(response.status, 200, text); return JSON.parse(data).result;
    };
    let account;
    await t.test("real OAuth token grants MCP access and rejects wrong audience", async () => {
      account = await mcpCall("get_account", {}); assert.equal(account.isError, undefined, JSON.stringify(account));
      assert.equal(account.structuredContent.email, email);
      const wrong = await request("/api/games-upload/me", { headers: { Authorization: `Bearer ${mcpToken.access_token}` } }); assert.equal(wrong.status, 401);
    });
    let gameId;
    await t.test("inline publication is durable, idempotent and reaches ready", async () => {
      const args = { title: `MCP ${identifier}`, visibility: "unlisted", files: [{ path: "index.html", content: "<h1>MCP ready</h1>" }] };
      const [publication, concurrent] = await Promise.all([mcpCall("upload_game", args), mcpCall("upload_game", args)]);
      assert.equal(publication.isError, undefined, JSON.stringify(publication)); assert.equal(concurrent.structuredContent.gameId, publication.structuredContent.gameId);
      gameId = publication.structuredContent.gameId; assert.equal(publication.structuredContent.status, "uploading");
      const replay = await mcpCall("upload_game", args); assert.equal(replay.structuredContent.gameId, gameId);
      let game = await db.query.games.findFirst({ where: eq(games.id, gameId) }); assert.equal(game.publishGeneration, 1);
      const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, gameId) });
      const recovered = []; await reconcileMcpIngest(db, async id => { recovered.push(id); }); assert.ok(recovered.includes(job.id));
      await processMcpIngest(db, job.id, async () => {});
      assert.equal((await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.id, job.id) })).input, null);
      await processPublish(db, gameId, 1);
      const status = await mcpCall("get_publish_status", { gameId }); assert.equal(status.structuredContent.status, "ready", JSON.stringify(status));
      assert.equal(status.structuredContent.publicUrl, null); assert.equal(status.structuredContent.draft, true);
      assert.match(status.structuredContent.previewUrl, /draft-preview/);
      assert.ok(Date.parse(status.structuredContent.previewExpiresAt) > Date.now());
      assert.equal(status.structuredContent.progress.phase, "ready");
      assert.equal(status.structuredContent.readiness.automatedLaunchCheck, "not_run");
      const preview = new URL(status.structuredContent.previewUrl);
      assert.equal((await request(preview.pathname)).status, 200);
      const logs = await mcpCall("get_game_logs", { gameId, type: "build", lines: 10 });
      assert.equal(logs.isError, undefined); assert.match(logs.structuredContent.text, /validate:|activate:/);
      assert.equal((await mcpCall("get_game_logs", { gameId: "game_not_owned" })).isError, true);
      const review = await mcpCall("get_game_draft", { gameId });
      assert.match(review.structuredContent.previewUrl, /draft-preview/); assert.equal(review.structuredContent.visibility, "unlisted");
      game = await db.query.games.findFirst({ where: eq(games.id, gameId) }); assert.equal(game.visibility, "private"); assert.equal(game.publishedAt, null);
      assert.match(await readFile(join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, game.draftRevision.artifactPrefix, "index.html"), "utf8"), /MCP ready/);
    });
    await t.test("draft review, versioned edits and publication without video preserve live content until approval", async () => {
      let review = (await mcpCall("get_game_draft", { gameId })).structuredContent;
      assert.equal((await mcpCall("get_game_draft", { gameId: "game_not_owned" })).isError, true);
      assert.equal(review.video, null);
      const edited = await mcpCall("update_game_draft", { gameId, version: review.version, description: "Reviewed story", visibility: "unlisted" });
      assert.equal(edited.isError, undefined, JSON.stringify(edited));
      const forbiddenMedia = await mcpCall("update_game_draft", { gameId, version: edited.structuredContent.version, video: { file_id: "private-media", download_url: "https://127.0.0.1/secret" } });
      assert.equal(forbiddenMedia.isError, true);
      assert.equal((await mcpCall("get_game_draft", { gameId })).structuredContent.version, edited.structuredContent.version);
      assert.equal((await mcpCall("update_game_draft", { gameId, version: review.version, title: "Stale" })).content[0].text, "draft_conflict");
      assert.equal((await mcpCall("publish_game_draft", { gameId, version: review.version })).content[0].text, "draft_conflict");
      const approved = await mcpCall("publish_game_draft", { gameId, version: edited.structuredContent.version });
      assert.equal(approved.isError, undefined, JSON.stringify(approved)); assert.match(approved.structuredContent.publicUrl, /\/worlds\//);
      const repeated = await mcpCall("publish_game_draft", { gameId, version: edited.structuredContent.version });
      assert.deepEqual(repeated.structuredContent, approved.structuredContent);
      const status = (await mcpCall("get_publish_status", { gameId })).structuredContent;
      assert.equal(status.draft, false); assert.equal(status.publicUrl, approved.structuredContent.publicUrl);
      review = (await mcpCall("get_game_draft", { gameId })).structuredContent;
      assert.equal(review.published, true); assert.equal(review.description, "Reviewed story");
      assert.equal(review.video, null);
      assert.equal((await db.query.games.findFirst({ where: eq(games.id, gameId) })).previewVideoUrl, null);
    });
    await t.test("published origins check actual database visibility and version on every request", async () => {
      const { env } = await import("../apps/platform-api/src/env.ts");
      const previousDomain = env.gamePreviewDomain;
      const original = await db.query.games.findFirst({ where: eq(games.id, gameId) });
      env.gamePreviewDomain = "preview.example";
      const generation = original.artifactPrefix.split("/").at(-1);
      const host = `p-${gameId.slice(5)}-${generation}.preview.example`;
      try {
        const detail = await app.inject(`/api/games/${gameId}`);
        assert.equal(detail.statusCode, 200); assert.equal(detail.json().playUrl, `https://${host}/`); assert.equal(detail.json().playIsolated, true);
        assert.equal((await app.inject({ url: "/isolated-assets/", headers: { host } })).statusCode, 200);
        const wrong = `p-${gameId.slice(5)}-999.preview.example`;
        assert.equal((await app.inject({ url: "/isolated-assets/", headers: { host: wrong } })).statusCode, 404);
        await db.update(games).set({ visibility: "private" }).where(eq(games.id, gameId));
        assert.equal((await app.inject({ url: "/isolated-assets/", headers: { host } })).statusCode, 404);
        await db.update(games).set({ visibility: original.visibility, artifactPrefix: null }).where(eq(games.id, gameId));
        assert.equal((await app.inject({ url: "/isolated-assets/", headers: { host } })).statusCode, 404);
      } finally {
        await db.update(games).set({ visibility: original.visibility, artifactPrefix: original.artifactPrefix }).where(eq(games.id, gameId));
        env.gamePreviewDomain = previousDomain;
      }
    });
    await t.test("failed replacement keeps live artifact and sanitizes URL errors", async () => {
      const original = await db.query.games.findFirst({ where: eq(games.id, gameId) });
      await mcpCall("upload_game", { gameId, title: `MCP ${identifier}`, archive: { file_id: "expired-file", download_url: "https://127.0.0.1/archive?secret=hidden" } });
      const jobs = await db.query.mcpIngestJobs.findMany({ where: eq(mcpIngestJobs.gameId, gameId) });
      await processMcpIngest(db, jobs.find(j => j.generation === 2).id, async () => {});
      const status = await mcpCall("get_publish_status", { gameId }); assert.equal(status.structuredContent.status, "failed"); assert.doesNotMatch(JSON.stringify(status), /hidden|127\.0\.0\.1\/archive/);
      const current = await db.query.games.findFirst({ where: eq(games.id, gameId) }); assert.equal(current.artifactPrefix, original.artifactPrefix);
    });
    await t.test("overlapping requests cannot commit a superseded job", async () => {
      await mcpCall("upload_game", { gameId, title: `MCP ${identifier}`, files: [{ path: "index.html", content: "older" }] });
      await mcpCall("upload_game", { gameId, title: `MCP ${identifier}`, files: [{ path: "index.html", content: "newer" }] });
      const jobs = await db.query.mcpIngestJobs.findMany({ where: eq(mcpIngestJobs.gameId, gameId) });
      await processMcpIngest(db, jobs.find(j => j.generation === 3).id, async () => {});
      assert.equal((await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.generation, 3) })).state, "superseded");
      await processMcpIngest(db, jobs.find(j => j.generation === 4).id, async () => {}); await processPublish(db, gameId, 4);
      const current = await db.query.games.findFirst({ where: eq(games.id, gameId) }); assert.equal(current.publishStatus, "ready");
      assert.equal(await readFile(join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, current.draftRevision.artifactPrefix, "index.html"), "utf8"), "newer");
    });
    await t.test("refresh token works, CLI resource remains supported and is rejected by MCP", async () => {
      const refresh = await request(new URL(metadata.token_endpoint).pathname, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", client_id: client.client_id, refresh_token: mcpToken.refresh_token, resource: `${base}/mcp` }) });
      assert.equal(refresh.status, 200, await refresh.clone().text());
      assert.equal((await mcpCall("get_account", {}, (await refresh.json()).access_token)).isError, undefined);
      const cli = await tokenFor(`${base}/api/games-upload`);
      const me = await request("/api/games-upload/me", { headers: { Authorization: `Bearer ${cli.access_token}` } }); assert.equal(me.status, 200, await me.clone().text());
      assert.equal((await mcpCall("get_account", {}, cli.access_token)).isError, true);
      assert.equal((await mcpCall("get_publish_status", { gameId: "game_not_owned" })).isError, true);
    });
    await t.test("ZIP and thumbnail attachments use the durable ingest path", async () => {
      const publication = await mcpCall("upload_game", { title: `ZIP ${identifier}`, visibility: "unlisted",
        archive: { file_id: "zip-fixture", download_url: "https://files.example/archive.zip" }, thumbnail: { file_id: "png-fixture", download_url: "https://files.example/cover.png" } });
      const zipGameId = publication.structuredContent.gameId;
      const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, zipGameId) });
      await processMcpIngest(db, job.id, async () => {}, async (url, destination) => {
        if (url.endsWith("cover.png")) await writeFile(destination, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
        else await copyFile(join(temp, "static.zip"), destination);
      });
      await processPublish(db, zipGameId, 1);
      assert.equal((await mcpCall("get_publish_status", { gameId: zipGameId })).structuredContent.status, "ready");
      const row = await db.query.games.findFirst({ where: eq(games.id, zipGameId) });
      assert.equal(row.thumbnailUrl, null); assert.match(row.draftRevision.coverKey, /^drafts\/.*\.png$/);
      assert.ok((await readFile(join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, row.draftRevision.coverKey))).length > 0);
    });
    await t.test("expired inputs fail and discard their file references", async () => {
      const publication = await mcpCall("upload_game", { title: `Expired ${identifier}`, files: [{ path: "index.html", content: "expired" }] });
      const id = publication.structuredContent.gameId;
      const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, id) });
      await db.update(mcpIngestJobs).set({ expiresAt: new Date(0) }).where(eq(mcpIngestJobs.id, job.id));
      await processMcpIngest(db, job.id, async () => {});
      const finished = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.id, job.id) });
      assert.equal(finished.input, null); assert.equal(finished.state, "failed");
      assert.equal((await mcpCall("get_publish_status", { gameId: id })).structuredContent.errorCode, "input_expired");
    });
    await t.test("source projects build through the existing worker", async () => {
      const publication = await mcpCall("upload_game", { title: `Source ${identifier}`, visibility: "unlisted", files: [
        { path: "package.json", content: JSON.stringify({ name: "mcp-source-test", version: "1.0.0", scripts: { build: "node build.mjs" } }) },
        { path: "build.mjs", content: "import{mkdirSync,writeFileSync}from'node:fs';mkdirSync('dist',{recursive:true});writeFileSync('dist/index.html','<h1>Source ready</h1>')" },
      ] });
      const id = publication.structuredContent.gameId;
      const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, id) });
      await processMcpIngest(db, job.id, async () => {}); await processPublish(db, id, 1);
      const status = await mcpCall("get_publish_status", { gameId: id }); assert.equal(status.structuredContent.status, "ready", JSON.stringify(status));
    });
    await t.test("flumen.json client/server input reaches the existing source-build queue", async () => {
      const publication = await mcpCall("upload_game", { title: `Server ${identifier}`, visibility: "unlisted", files: [
        { path: "flumen.json", content: JSON.stringify({ version: 1, client: { rootDirectory: "client" }, server: { rootDirectory: "server" } }) },
        { path: "client/package.json", content: "{}" }, { path: "server/package.json", content: "{}" },
      ] });
      const id = publication.structuredContent.gameId;
      const job = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, id) });
      const enqueued = []; await processMcpIngest(db, job.id, async (gameId, generation) => { enqueued.push({ gameId, generation }); });
      assert.deepEqual(enqueued, [{ gameId: id, generation: 1 }]);
      const game = await db.query.games.findFirst({ where: eq(games.id, id) }); assert.equal(game.publishKind, "source"); assert.equal(game.publishStatus, "building");
    });
    await t.test("CLI REST upload still builds a private draft", async () => {
      const cli = await tokenFor(`${base}/api/games-upload`);
      const bytes = await readFile(join(temp, "static.zip"));
      const headers = { Authorization: `Bearer ${cli.access_token}`, "Content-Type": "application/json" };
      const start = await request("/api/games-upload/publish", { method: "POST", headers, body: JSON.stringify({ title: `CLI ${identifier}`, visibility: "unlisted", engine: "html5", kind: "static", sha256: createHash("sha256").update(bytes).digest("hex"), requestKey: identifier }) });
      assert.equal(start.status, 200, await start.clone().text()); const publication = await start.json();
      const uploaded = await request(publication.upload.url, { method: "PUT", headers: { Authorization: headers.Authorization, "Content-Type": "application/zip" }, body: bytes });
      assert.equal(uploaded.status, 200, await uploaded.clone().text());
      await processPublish(db, publication.gameId, 1);
      const status = await request(`/api/games-upload/games/${publication.gameId}/publish`, { headers });
      assert.equal((await status.json()).status, "ready");
    });
    await t.test("upload completion checks generation, ownership, scope and stored bytes before queueing", async () => {
      const cli = await tokenFor(`${base}/api/games-upload`);
      const readOnly = await tokenFor(`${base}/api/games-upload`, "games:read");
      const bytes = await readFile(join(temp, "static.zip"));
      const headers = { Authorization: `Bearer ${cli.access_token}`, "Content-Type": "application/json" };
      const start = await request("/api/games-upload/publish", { method: "POST", headers, body: JSON.stringify({ title: `Complete ${identifier}`, engine: "html5", kind: "static", sha256: createHash("sha256").update(bytes).digest("hex"), requestKey: `complete-${identifier}` }) });
      assert.equal(start.status, 200, await start.clone().text());
      const publication = await start.json();
      const path = `/api/games-upload/games/${publication.gameId}/publish/complete`;
      const complete = (generation, customHeaders = headers, customPath = path) => request(customPath, { method: "POST", headers: customHeaders, body: JSON.stringify({ generation }) });
      assert.equal((await complete(0)).status, 400);
      assert.equal((await complete(1)).status, 409, "missing archive must never start a build");
      assert.equal((await complete(2)).status, 409, "a stale or future generation cannot be queued");
      assert.equal((await complete(1, { ...headers, Authorization: `Bearer ${readOnly.access_token}` })).status, 403);
      const foreignId = `foreign_${identifier}`;
      await db.insert(authUsers).values({ id: foreignId, name: "Foreign", email: `${foreignId}@example.com` });
      await db.insert(users).values({ id: foreignId, authUserId: foreignId });
      await db.insert(games).values({ id: foreignId, ownerId: foreignId, title: "Foreign", slug: foreignId });
      assert.equal((await complete(1, headers, `/api/games-upload/games/${foreignId}/publish/complete`)).status, 404);
      assert.equal((await complete(1, headers, "/api/games-upload/games/game_not_owned/publish/complete")).status, 404);
      const target = join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, `${publication.gameId}.1.artifact.zip`);
      await writeFile(target, Buffer.alloc(0));
      assert.equal((await complete(1)).status, 409, "an empty archive must never start a build");
      await truncate(target, 1024 ** 3 + 1);
      assert.equal((await complete(1)).status, 409, "an oversized archive must never start a build");
      await copyFile(join(temp, "static.zip"), target);
      assert.equal((await complete(1)).status, 200);
      assert.equal((await complete(1)).status, 200, "completion retries are idempotent");
      await processPublish(db, publication.gameId, 1);
      assert.equal((await (await complete(1)).json()).status, "ready");
    });
    await t.test("a local ZIP above the inline limit uses metadata-only MCP and preserves the live game on a bad replacement", async () => {
      const { default: yazl } = await import("../packages/platform-publish/node_modules/yazl/index.js");
      const zip = new yazl.ZipFile();
      zip.addBuffer(Buffer.from("<h1>Large direct upload</h1>"), "index.html");
      zip.addBuffer(Buffer.alloc(12 * 1024 ** 2, 90), "assets/large.bin", { compress: false });
      zip.end();
      const path = join(temp, "large-direct.zip");
      await pipeline(zip.outputStream, createWriteStream(path));
      const bytes = await readFile(path);
      const input = { title: `Direct ${identifier}`, kind: "static", sha256: createHash("sha256").update(bytes).digest("hex"), sizeBytes: bytes.length };
      assert.ok(input.sizeBytes > 10 * 1024 ** 2);
      assert.ok(JSON.stringify(input).length < 400);
      const { env } = await import("../apps/platform-api/src/env.ts");
      const saved = Object.fromEntries(["releaseStorage", "r2AccountId", "r2AccessKeyId", "r2SecretAccessKey"].map(key => [key, env[key]]));
      async function prepare(args) {
        Object.assign(env, { releaseStorage: "r2", r2AccountId: "a".repeat(32), r2AccessKeyId: "test-key", r2SecretAccessKey: "test-secret" });
        try { return await mcpCall("prepare_game_upload", args); }
        finally { Object.assign(env, saved); }
      }
      const prepared = await prepare(input);
      assert.equal(prepared.isError, undefined);
      const direct = prepared.structuredContent;
      assert.equal(direct.draft, true); assert.equal(direct.publicUrl, null);
      assert.match(new URL(direct.upload.url).searchParams.get("X-Amz-SignedHeaders"), /content-length/);
      assert.equal((await prepare(input)).structuredContent.generation, direct.generation);
      const receipt = await db.query.mcpIngestJobs.findFirst({ where: eq(mcpIngestJobs.gameId, direct.gameId) });
      assert.equal(receipt.state, "done"); assert.equal(receipt.input, null);
      const complete = () => mcpCall("complete_game_upload", { gameId: direct.gameId, generation: direct.generation });
      assert.equal((await complete()).content[0].text, "upload_not_ready");
      assert.equal((await mcpCall("complete_game_upload", { gameId: direct.gameId, generation: direct.generation + 1 })).content[0].text, "publish_superseded");
      assert.equal((await mcpCall("complete_game_upload", { gameId: `foreign_${identifier}`, generation: 1 })).content[0].text, "game_not_found");
      const target = join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, `${direct.gameId}.${direct.generation}.artifact.zip`);
      await copyFile(path, target);
      assert.equal((await complete()).isError, undefined);
      assert.equal((await complete()).isError, undefined, "repeated completion is idempotent");
      await processPublish(db, direct.gameId, direct.generation);
      assert.equal((await mcpCall("get_publish_status", { gameId: direct.gameId })).structuredContent.status, "ready");
      const original = await db.query.games.findFirst({ where: eq(games.id, gameId) });
      const replacement = (await prepare({ ...input, gameId, sha256: "e".repeat(64) })).structuredContent;
      await copyFile(path, join(process.env.PLATFORM_LOCAL_UPLOADS_ROOT, `${gameId}.${replacement.generation}.artifact.zip`));
      assert.equal((await mcpCall("complete_game_upload", { gameId, generation: replacement.generation })).isError, undefined);
      await processPublish(db, gameId, replacement.generation);
      const failed = await db.query.games.findFirst({ where: eq(games.id, gameId) });
      assert.equal(failed.publishErrorCode, "checksum_mismatch");
      assert.equal(failed.artifactPrefix, original.artifactPrefix);
      assert.equal(failed.artifactUrl, original.artifactUrl);
      const limited = await prepare({ ...input, gameId, sha256: "f".repeat(64) });
      assert.equal(limited.content[0].text, "publish_rate_limit", "direct transfers share the existing ten-per-hour publication allowance");
    });
    await t.test("disabled clients, read-only tokens and tampered tokens cannot publish", async () => {
      const readOnly = await tokenFor(`${base}/mcp`, "games:read");
      const denied = await mcpCall("upload_game", { title: "Forbidden", files: [{ path: "index.html", content: "x" }] }, readOnly.access_token);
      assert.match(denied._meta["mcp/www_authenticate"][0], /insufficient_scope/);
      assert.equal((await mcpCall("get_account", {}, `${mcpToken.access_token}tampered`)).isError, true);
      await db.update(oauthClients).set({ disabled: true }).where(eq(oauthClients.clientId, client.client_id));
      assert.equal((await mcpCall("get_account", {})).isError, true);
      await db.update(oauthClients).set({ disabled: false }).where(eq(oauthClients.clientId, client.client_id));
      assert.equal((await mcpCall("get_account", {})).isError, undefined);
    });
    await t.test("revoked connection stays revoked", async () => {
      const clientRow = await db.query.gamesUploadClients.findFirst({ where: eq(gamesUploadClients.oauthClientId, client.client_id) });
      await db.update(gamesUploadClients).set({ revokedAt: new Date() }).where(eq(gamesUploadClients.id, clientRow.id));
      assert.equal((await mcpCall("get_account", {})).isError, true);
      assert.equal((await mcpCall("get_game_logs", { gameId })).isError, true);
      assert.ok((await db.query.gamesUploadClients.findFirst({ where: eq(gamesUploadClients.id, clientRow.id) })).revokedAt);
    });
  }
});
