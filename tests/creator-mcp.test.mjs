import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "../packages/creator-tools/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StdioClientTransport } from "../packages/creator-tools/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js";

test("local MCP server exposes connection and draft tools over stdio", async () => {
  const client = new Client({ name: "romax-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["packages/creator-tools/dist/cli.js", "mcp"],
    cwd: process.cwd(),
  });
  try {
    await client.connect(transport);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    assert.deepEqual(names.sort(), [
      "connect_romax", "deploy_preview", "deployment_status", "finish_connection", "list_games",
    ]);
  } finally {
    await client.close();
  }
});
