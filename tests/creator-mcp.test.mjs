import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "../packages/creator-tools/node_modules/@modelcontextprotocol/client/dist/index.mjs";
import { StdioClientTransport } from "../packages/creator-tools/node_modules/@modelcontextprotocol/client/dist/stdio.mjs";

test("local MCP server exposes the Flumen publishing workflow over stdio", async () => {
  const client = new Client({ name: "flumen-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["packages/creator-tools/dist/cli.js", "mcp"],
    cwd: process.cwd(),
  });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.deepEqual(names.sort(), [
      "connect_flumen", "deploy_preview", "deployment_status", "finish_connection", "list_games", "publish_game", "update_game",
    ]);
  } finally {
    await client.close();
  }
});
