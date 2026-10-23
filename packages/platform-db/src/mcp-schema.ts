import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { games, users } from "./schema.js";

export type McpFile = { download_url: string; file_id: string; mime_type?: string; file_name?: string };
export type McpVirtualFile = { path: string; content: string; encoding?: "utf8" | "base64" };
export type McpPublishInput = { archive?: McpFile; files?: McpVirtualFile[]; thumbnail?: McpFile; kind?: "source" | "static"; engine?: "html5" | "threejs" | "unity_web" | "godot_web" };

// File references and source content are private, short-lived job inputs, never API DTOs.
export const mcpIngestJobs = pgTable("platform_mcp_ingest_jobs", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  generation: integer("generation").notNull(),
  state: text("state").$type<"pending" | "done" | "failed" | "superseded">().notNull().default("pending"),
  input: jsonb("input").$type<McpPublishInput>(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex("platform_mcp_ingest_generation_unique").on(table.gameId, table.generation), index("platform_mcp_ingest_pending_idx").on(table.state, table.createdAt)]);
