#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { beginConnection, defaultDeviceName, deploymentStatus, deployPreview, finishConnection, listGames, publishGame, updateGame } from "./index.js";

function result(value: unknown) { return { content: [{ type: "text" as const, text: JSON.stringify(value) }] }; }
function errorResult(error: unknown) { return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] }; }
function tool<T>(action: () => Promise<T>) { return action().then(result).catch(errorResult); }

function buildServer() {
  const server = new McpServer({ name: "flumen-creator", version: "0.2.0" });
  server.registerTool("connect_flumen", { description: "Start secure Flumen browser authorization. Give verificationUrl to the user and never approve it on their behalf.", inputSchema: z.object({ device_name: z.string().optional() }) }, ({ device_name }) => tool(() => beginConnection(device_name ?? defaultDeviceName())));
  server.registerTool("finish_connection", { description: "Finish a Flumen connection after the user approved it in the browser.", inputSchema: z.object({}) }, () => tool(finishConnection));
  server.registerTool("list_games", { description: "List games owned by the connected Flumen creator.", inputSchema: z.object({ query: z.string().optional() }) }, ({ query }) => tool(() => listGames(query)));
  server.registerTool("update_game", { description: "Update a Flumen game card without uploading another build.", inputSchema: z.object({ game_id: z.string(), title: z.string().optional(), description: z.string().optional(), category: z.string().optional(), tags: z.array(z.string()).optional(), thumbnail_path: z.string().optional() }) }, ({ game_id, thumbnail_path, ...metadata }) => tool(() => updateGame(game_id, { ...metadata, thumbnailPath: thumbnail_path })));
  server.registerTool("deploy_preview", { description: "Upload a static browser build as a private draft preview. The directory must contain index.html and no source secrets.", inputSchema: z.object({ game_id: z.string(), build_dir: z.string(), engine: z.enum(["threejs", "unity_web", "godot_web", "html5"]).optional() }) }, ({ game_id, build_dir, engine }) => tool(() => deployPreview({ gameId: game_id, buildDir: build_dir, engine })));
  server.registerTool("deployment_status", { description: "Read validation progress and preview URL for a deployment.", inputSchema: z.object({ deployment_id: z.string() }) }, ({ deployment_id }) => tool(() => deploymentStatus(deployment_id)));
  server.registerTool("publish_game", { description: "Create or update, validate, and publish a browser game. Call only when the user explicitly asks to publish. Omit game_id for a new game.", inputSchema: z.object({ game_id: z.string().optional(), build_dir: z.string(), title: z.string().optional(), description: z.string().optional(), category: z.string().optional(), tags: z.array(z.string()).optional(), thumbnail_path: z.string().optional(), visibility: z.enum(["public", "unlisted"]).optional(), engine: z.enum(["threejs", "unity_web", "godot_web", "html5"]).optional() }) }, ({ game_id, build_dir, thumbnail_path, ...metadata }) => tool(() => publishGame({ gameId: game_id, buildDir: build_dir, thumbnailPath: thumbnail_path, ...metadata })));
  return server;
}

export function startMcpServer() { return serveStdio(buildServer); }
if (process.argv[1]?.endsWith("mcp.js")) startMcpServer();
