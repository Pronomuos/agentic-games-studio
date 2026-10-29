import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { deleteGame } from "../packages/games-publish/src/client.js";
import { runWithAuthToken } from "../packages/games-publish/src/auth-context.js";

const exec = promisify(execFile);
const cli = new URL("../packages/games-publish/dist/cli.js", import.meta.url).pathname;

test("deletion refuses missing confirmation and invalid targets before credentials or network", async () => {
  const fetch = mock.method(globalThis, "fetch", () => { throw new Error("unexpected network"); });
  try {
    await assert.rejects(deleteGame("game_owned", {}), /explicit approval/);
    for (const id of ["", "../other", "game_one/game_two", "game_one game_two"]) await assert.rejects(deleteGame(id, { confirm: true }), /exact game ID/);
    await assert.rejects(exec(process.execPath, [cli, "--json", "games", "delete", "game_owned"]), error => /needs confirmation/.test(error.stderr));
    await assert.rejects(exec(process.execPath, [cli, "games", "delete", "game_owned", "game_other", "--yes"]), error => /Provide one exact ID/.test(error.stderr));
    assert.equal(fetch.mock.callCount(), 0);
  } finally { fetch.mock.restore(); }
});

test("CLI sends exactly one confirmed owned-game deletion and prints a machine-readable receipt", async t => {
  const received = [];
  const server = createServer(async (request, response) => {
    let body = ""; for await (const chunk of request) body += chunk;
    received.push({ method: request.method, path: request.url, body: JSON.parse(body), auth: request.headers.authorization });
    response.writeHead(200, { "Content-Type": "application/json" }); response.end(JSON.stringify({ gameId: "game_owned", deleted: true }));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const result = await exec(process.execPath, [cli, "--json", "games", "delete", "game_owned", "--yes"], {
    env: { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "fixture-token" },
  });
  assert.deepEqual(JSON.parse(result.stdout), { gameId: "game_owned", deleted: true });
  assert.deepEqual(received, [{ method: "DELETE", path: "/api/games-upload/games/game_owned", body: { confirm: true }, auth: "Bearer fixture-token" }]);
});

test("SDK reports rejected deletions without automatic mutation retries", async () => {
  let calls = 0;
  const fetch = mock.method(globalThis, "fetch", async () => { calls++; return new Response(JSON.stringify({ error: "not_found" }), { status: 404 }); });
  try {
    await assert.rejects(runWithAuthToken("fixture", () => deleteGame("game_missing", { confirm: true })), error => error.code === "not_found");
    assert.equal(calls, 1);
  } finally { fetch.mock.restore(); }
});

const databaseUrl = process.env.TEST_GAME_DELETE_DATABASE_URL;
test("REST, Studio and MCP delete only confirmed owned games with durable storage and runtime cleanup", { skip: !databaseUrl, timeout: 30_000 }, async t => {
  const url = new URL(databaseUrl);
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname) && /^\/flumen_test_delete/.test(url.pathname), "Refusing non-disposable database");
  process.env.PLATFORM_DATABASE_URL = databaseUrl;
  process.env.PLATFORM_WEB_PUBLIC_URL = "https://delete.example.test";
  mock.module(new URL("../apps/platform-api/src/auth.ts", import.meta.url), { namedExports: {
    productUser: async request => request.headers.cookie === "owner-session" ? { id: "delete-owner" } : null,
  } });
  mock.module(new URL("../apps/platform-api/src/games-upload-auth.ts", import.meta.url), { namedExports: {
    GAMES_UPLOAD_SCOPES: ["games:read", "games:write", "games:publish", "offline_access"],
    gamesUploadClient: async (request, _db, scope) => request.headers.authorization === "Bearer owner-publisher" && scope === "games:publish" ? { id: "fixture", userId: "delete-owner" } : null,
    verifyResourceAccessToken: async () => null,
  } });
  mock.module(new URL("../apps/platform-api/src/queue.ts", import.meta.url), { namedExports: {
    enqueuePublish: async () => {}, enqueueArtifactCleanup: async () => {}, enqueueMcpIngest: async () => {},
  } });
  const { createPlatformDb } = await import("../packages/platform-db/dist/index.js");
  const { registerStudioRoutes } = await import("../apps/platform-api/src/routes/studio.ts");
  const { registerGamesUploadRoutes } = await import("../apps/platform-api/src/routes/games-upload.ts");
  const { createFlumenMcpServer } = await import("../apps/platform-api/src/routes/mcp.ts");
  const { createMcpHandler } = await import("../apps/platform-api/node_modules/@modelcontextprotocol/server/dist/index.mjs");
  const require = createRequire(new URL("../apps/platform-api/package.json", import.meta.url));
  const app = require("fastify")(); const db = createPlatformDb(databaseUrl); const sql = db.$client;
  t.after(async () => { await app.close(); await db.$client.end(); });
  registerStudioRoutes(app, db, {}); registerGamesUploadRoutes(app, db, {});
  await sql`insert into platform_auth_users(id,name,email,email_verified) values ('delete-auth','Owner','delete-owner@example.invalid',true), ('delete-foreign-auth','Other','delete-foreign@example.invalid',true)`;
  await sql`insert into platform_users(id,auth_user_id) values ('delete-owner','delete-auth'),('delete-foreign','delete-foreign-auth')`;
  for (const id of ["game_delete_cli", "game_delete_studio", "game_delete_mcp", "game_keep_foreign"]) {
    const owner = id === "game_keep_foreign" ? "delete-foreign" : "delete-owner";
    await sql`insert into platform_games(id,owner_id,title,slug,visibility,artifact_prefix,published_at) values (${id},${owner},'Deletion fixture',${id},'public',${`games/${id}/1`},now())`;
    await sql`insert into platform_comments(id,game_id,user_id,body) values (${`comment_${id}`},${id},${owner},'Remove with game')`;
    await sql`insert into platform_runtime_services(game_id,owner_id,mode,encrypted_secrets) values (${id},${owner},'auto','fixture-ciphertext')`;
    await sql`insert into platform_runtime_versions(id,game_id,generation,artifact_url,artifact_prefix,desired,state,serving,logs) values (${`srv_${id}`},${id},1,'https://example.invalid/game',${`runtime/${id}/1`},'running','running',true,'fixture log')`;
  }
  const cliHeaders = { authorization: "Bearer owner-publisher" };
  const studioHeaders = { cookie: "owner-session", origin: "https://delete.example.test" };
  const rest = (id, payload = { confirm: true }, headers = cliHeaders, base = "games-upload") => app.inject({ method: "DELETE", url: `/api/${base}/games/${id}`, headers, payload });
  for (const headers of [{}, { authorization: "Bearer read-only" }]) assert.equal((await rest("game_delete_cli", { confirm: true }, headers)).statusCode, 401);
  assert.equal((await rest("game_delete_cli", {})).statusCode, 400);
  assert.equal((await rest("game_keep_foreign")).statusCode, 404);
  assert.equal((await rest("game_delete_studio", { confirm: true }, { ...studioHeaders, origin: "https://foreign.invalid" }, "studio")).statusCode, 403);
  assert.equal((await rest("game_delete_studio", { confirm: true }, { cookie: "owner-session" }, "studio")).statusCode, 403);
  assert.equal((await rest("game_delete_studio", {}, studioHeaders, "studio")).statusCode, 400);
  assert.equal((await sql`select count(*)::int n from platform_privacy_game_deletions`)[0].n, 0);

  let scopes = ["games:read"];
  const handler = createMcpHandler(() => createFlumenMcpServer(db, async () => ({ device: { id: "fixture", userId: "delete-owner" }, scopes })));
  t.after(() => handler.close());
  async function rpc(method, params) {
    const response = await handler.fetch(new Request("https://example.test/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
    const text = await response.text(); return JSON.parse(text.split("\n").find(line => line.startsWith("data: "))?.slice(6) ?? text);
  }
  const call = args => rpc("tools/call", { name: "delete_game", arguments: args });
  const descriptor = (await rpc("tools/list", {})).result.tools.find(tool => tool.name === "delete_game");
  assert.equal(descriptor.annotations.readOnlyHint, false); assert.equal(descriptor.annotations.destructiveHint, true); assert.equal(descriptor.annotations.openWorldHint, false);
  assert.deepEqual(descriptor.inputSchema.required, ["gameId", "confirm"]);
  assert.equal((await call({ gameId: "game_delete_mcp", confirm: true })).result.isError, true);
  scopes = ["games:publish"];
  const unconfirmed = await call({ gameId: "game_delete_mcp", confirm: false });
  assert.ok(unconfirmed.error || unconfirmed.result?.isError);
  assert.equal((await call({ gameId: "game_keep_foreign", confirm: true })).result.isError, true);
  assert.deepEqual((await rest("game_delete_cli")).json(), { gameId: "game_delete_cli", deleted: true });
  assert.deepEqual((await rest("game_delete_studio", { confirm: true }, studioHeaders, "studio")).json(), { deleted: true });
  assert.deepEqual((await call({ gameId: "game_delete_mcp", confirm: true })).result.structuredContent, { gameId: "game_delete_mcp", deleted: true });
  assert.equal((await rest("game_delete_cli")).statusCode, 404);
  for (const id of ["game_delete_cli", "game_delete_studio", "game_delete_mcp"]) {
    assert.equal((await sql`select count(*)::int n from platform_games where id=${id}`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from platform_comments where game_id=${id}`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from platform_privacy_game_deletions where game_id=${id}`)[0].n, 1);
    assert.equal((await sql`select mode from platform_runtime_services where game_id=${id}`)[0].mode, "deleted");
    const runtime = (await sql`select desired, serving, logs from platform_runtime_versions where game_id=${id}`)[0];
    assert.deepEqual(runtime, { desired: "deleted", serving: false, logs: "" });
    const prefixes = (await sql`select prefix from platform_privacy_storage_cleanup where prefix like ${`%${id}%`}`).map(row => row.prefix);
    for (const prefix of ["games", "uploads", "drafts", "previews", "thumbnails", "runtime"]) assert.ok(prefixes.includes(`${prefix}/${id}`));
  }
  assert.equal((await sql`select count(*)::int n from platform_games where id='game_keep_foreign'`)[0].n, 1);
  assert.equal((await sql`select desired from platform_runtime_versions where game_id='game_keep_foreign'`)[0].desired, "running");
});
