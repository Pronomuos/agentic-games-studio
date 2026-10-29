import assert from "node:assert/strict";
const resource = (process.argv[2] ?? "https://games.flumen.tech/mcp").replace(/\/$/, "");
const origin = new URL(resource).origin;
const get = async path => {
  const response = await fetch(new URL(path, origin), { signal: AbortSignal.timeout(20_000) });
  assert.equal(response.status, 200, path); return response.json();
};
const metadata = await get("/.well-known/oauth-protected-resource/mcp");
assert.equal(metadata.resource, resource);
const issuer = metadata.authorization_servers[0];
const authorization = await get(`/.well-known/oauth-authorization-server${new URL(issuer).pathname}`);
assert.equal(authorization.issuer, issuer);
assert.ok(authorization.registration_endpoint);
assert.ok(authorization.code_challenge_methods_supported.includes("S256"));
const probe = await fetch(resource, { signal: AbortSignal.timeout(20_000) });
assert.equal(probe.status, 401); assert.match(probe.headers.get("www-authenticate"), /oauth-protected-resource\/mcp/);
async function rpc(method, params) {
  const response = await fetch(resource, { method: "POST", signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-06-18" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await response.text(); assert.equal(response.status, 200, text.slice(0,300));
  const value = JSON.parse(text.split("\n").find(line => line.startsWith("data: "))?.slice(6) ?? text);
  assert.ok(value.result, JSON.stringify(value)); return value.result;
}
const initialized = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "flumen-production-smoke", version: "1.0.0" } });
assert.equal(initialized.serverInfo.name, "flumen-games");
const { tools } = await rpc("tools/list", {});
assert.deepEqual(tools.map(tool => tool.name).sort(), ["check_game_preview", "complete_game_upload", "complete_world_upload", "delete_game", "get_account", "get_build_plan", "get_game_draft", "get_game_logs", "get_publish_status", "get_world_draft", "list_games", "prepare_game_upload", "prepare_world_upload", "publish_game", "publish_game_draft", "publish_world_draft", "update_game_draft", "update_world_draft", "upload_game", "upload_world"]);
assert.ok(tools.find(tool => tool.name === "prepare_game_upload").inputSchema.properties.sizeBytes.maximum >= 1024 ** 3);
assert.ok(tools.find(tool => tool.name === "upload_game").inputSchema.required.includes("title"));
assert.ok(tools.find(tool => tool.name === "publish_game_draft").inputSchema.required.includes("version"));
const deletion = tools.find(tool => tool.name === "delete_game");
assert.ok(deletion.inputSchema.required.includes("confirm"));
assert.equal(deletion.inputSchema.properties.confirm.type, "boolean");
assert.equal(deletion.inputSchema.properties.confirm.const, true);
assert.equal(deletion.annotations.readOnlyHint, false);
assert.equal(deletion.annotations.destructiveHint, true);
for (const tool of tools) assert.equal(tool.securitySchemes[0].type, "oauth2");
const call = await rpc("tools/call", { name: "get_account", arguments: {} });
assert.equal(call.isError, true); assert.match(call._meta["mcp/www_authenticate"][0], /oauth-protected-resource\/mcp/);
console.log(JSON.stringify({ endpoint: resource, discovery: "ok", oauth: "PKCE + DCR", tools: tools.map(tool => tool.name), anonymousAccess: "blocked" }, null, 2));
