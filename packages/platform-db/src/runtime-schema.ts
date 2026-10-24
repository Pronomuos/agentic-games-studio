import { boolean, integer, jsonb, pgTable, text, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";

// Deliberately no game FK: tombstones survive deletion until agents stop the processes.
export const runtimeServices = pgTable("platform_runtime_services", {
  gameId: text("game_id").primaryKey(),
  ownerId: text("owner_id").notNull(),
  activeVersionId: text("active_version_id"),
  previousVersionId: text("previous_version_id"),
  mode: text("mode").notNull().default("auto"),
  encryptedSecrets: text("encrypted_secrets"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const runtimeNodes = pgTable("platform_runtime_nodes", {
  id: text("id").primaryKey(),
  publicUrl: text("public_url").notNull().default(""),
  capacity: integer("capacity").notNull().default(6),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
});
export const runtimeVersions = pgTable("platform_runtime_versions", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull(),
  generation: integer("generation").notNull(),
  artifactUrl: text("artifact_url").notNull(),
  artifactPrefix: text("artifact_prefix").notNull(),
  bundleKey: text("bundle_key"),
  bundleSha256: text("bundle_sha256"),
  startCommand: text("start_command"),
  healthPath: text("health_path").notNull().default("/health"),
  nodeId: text("node_id"),
  desired: text("desired").notNull().default("stopped"),
  state: text("state").notNull().default("stopped"),
  serving: boolean("serving").notNull().default(false),
  restartNonce: integer("restart_nonce").notNull().default(0),
  wakeRequestedAt: timestamp("wake_requested_at", { withTimezone: true }).notNull().defaultNow(),
  reportedAt: timestamp("reported_at", { withTimezone: true }),
  error: text("error"),
  logs: text("logs").notNull().default(""),
  metrics: jsonb("metrics").$type<{ memoryMiB?: number; cpuPercent?: number; connections?: number }>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("platform_runtime_version_game_idx").on(table.gameId), uniqueIndex("platform_runtime_version_generation_idx").on(table.gameId, table.generation), index("platform_runtime_version_node_idx").on(table.nodeId)]);
