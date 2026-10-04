#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  claimConnection,
  defaultDeviceName,
  deploymentStatus,
  deployPreview,
  finishConnection,
  listGames,
} from "./index.js";

function result(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }] };
}

function errorResult(error: unknown) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }],
  };
}

export async function startMcpServer() {
  const server = new McpServer({ name: "romax-creator", version: "0.1.0" });
  server.registerTool("connect_romax", {
    description: "Claim the one-time code shown in the Romax Telegram Mini App. The user must then approve this device in the Mini App.",
    inputSchema: { code: z.string(), device_name: z.string().optional() },
  }, async ({ code, device_name }) => {
    try { return result(await claimConnection(code, device_name ?? defaultDeviceName())); }
    catch (error) { return errorResult(error); }
  });
  server.registerTool("finish_connection", {
    description: "Check whether the user approved this device in the Romax Mini App and save the connection locally.",
    inputSchema: {},
  }, async () => {
    try { return result(await finishConnection()); }
    catch (error) { return errorResult(error); }
  });
  server.registerTool("list_games", {
    description: "List games owned by the connected Telegram user; use a game_id from here to update an existing game.",
    inputSchema: {},
  }, async () => {
    try { return result(await listGames()); }
    catch (error) { return errorResult(error); }
  });
  server.registerTool("deploy_preview", {
    description: "Upload a completed browser build as an unlisted Romax draft. The directory must contain index.html. Never use this tool to upload source files or secrets. Public catalog publishing requires the user in the Telegram Mini App.",
    inputSchema: {
      game_id: z.string(), build_dir: z.string(),
      engine: z.enum(["threejs", "unity_web", "godot_web", "html5"]).optional(),
    },
  }, async ({ game_id, build_dir, engine }) => {
    try { return result(await deployPreview({ gameId: game_id, buildDir: build_dir, engine })); }
    catch (error) { return errorResult(error); }
  });
  server.registerTool("deployment_status", {
    description: "Get validation progress, a private preview URL, or an actionable build error for a Romax deployment.",
    inputSchema: { deployment_id: z.string() },
  }, async ({ deployment_id }) => {
    try { return result(await deploymentStatus(deployment_id)); }
    catch (error) { return errorResult(error); }
  });
  await server.connect(new StdioServerTransport());
}

if (process.argv[1]?.endsWith("mcp.js")) {
  startMcpServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
