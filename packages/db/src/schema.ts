import { relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const engineEnum = pgEnum("game_engine", ["threejs", "unity_web", "godot_web", "html5"]);
export const gameOriginEnum = pgEnum("game_origin", ["builder", "external"]);
export const creatorPairingStatusEnum = pgEnum("creator_pairing_status", ["pending", "claimed", "approved", "consumed"]);
export const creatorDeploymentStatusEnum = pgEnum("creator_deployment_status", ["created", "uploaded", "validating", "ready", "failed"]);
export const categoryEnum = pgEnum("game_category", [
  "arcade",
  "puzzle",
  "multiplayer",
  "other",
]);
export const visibilityEnum = pgEnum("game_visibility", ["private", "public"]);
export const agentRunStatusEnum = pgEnum("agent_run_status", [
  "queued",
  "running",
  "building",
  "waiting",
  "succeeded",
  "failed",
]);
export const conversationStatusEnum = pgEnum("conversation_status", ["active", "closed"]);
export const conversationMessageDirectionEnum = pgEnum(
  "conversation_message_direction",
  ["inbound", "outbound"],
);
export const deliveryStatusEnum = pgEnum("delivery_status", [
  "pending",
  "sent",
  "failed",
]);
export const agentKindEnum = pgEnum("agent_kind", ["chat", "builder"]);
export const agentStatusEnum = pgEnum("agent_status", [
  "idle",
  "running",
  "waiting",
  "failed",
]);
export const agentInboxStatusEnum = pgEnum("agent_inbox_status", [
  "pending",
  "admitted",
  "processed",
  "failed",
]);
export const telegramOutboxStatusEnum = pgEnum("telegram_outbox_status", [
  "pending",
  "sending",
  "sent",
  "failed",
]);
export const repositoryStatusEnum = pgEnum("repository_status", [
  "provisioning",
  "ready",
  "error",
]);

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  telegramId: text("telegram_id").notNull().unique(),
  firstName: text("first_name"),
  username: text("username"),
  agentCredits: integer("agent_credits").notNull().default(100),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const games = pgTable("games", {
  id: text("id").primaryKey(),
  creationKey: text("creation_key").unique(),
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull().default("Untitled"),
  engine: engineEnum("engine").notNull(),
  origin: gameOriginEnum("origin").notNull().default("builder"),
  draftReleaseId: text("draft_release_id"),
  liveReleaseId: text("live_release_id"),
  published: boolean("published").notNull().default(false),
  visibility: visibilityEnum("visibility").notNull().default("public"),
  category: categoryEnum("category").notNull().default("other"),
  thumbnailUrl: text("thumbnail_url"),
  sandboxId: text("sandbox_id"),
  openCodeSessionId: text("opencode_session_id"),
  draftPreviewUrl: text("draft_preview_url"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const conversations = pgTable(
  "conversations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    telegramChatId: text("telegram_chat_id").notNull(),
    status: conversationStatusEnum("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [uniqueIndex("conversations_telegram_chat_unique").on(table.telegramChatId)],
);

export const conversationMessages = pgTable(
  "conversation_messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id),
    direction: conversationMessageDirectionEnum("direction").notNull(),
    telegramUpdateId: text("telegram_update_id"),
    telegramMessageId: text("telegram_message_id"),
    openCodeMessageId: text("opencode_message_id"),
    text: text("text").notNull(),
    deliveryStatus: deliveryStatusEnum("delivery_status").notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("conversation_messages_telegram_update_unique").on(table.telegramUpdateId),
    index("conversation_messages_conversation_created_idx").on(
      table.conversationId,
      table.createdAt,
    ),
  ],
);

export const agentInstances = pgTable(
  "agent_instances",
  {
    id: text("id").primaryKey(),
    kind: agentKindEnum("kind").notNull(),
    conversationId: text("conversation_id").references(() => conversations.id),
    gameId: text("game_id").references(() => games.id),
    openCodeSessionId: text("opencode_session_id"),
    sessionExportRef: text("session_export_ref"),
    status: agentStatusEnum("status").notNull().default("idle"),
    leaseOwner: text("lease_owner"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastEventSequence: integer("last_event_sequence").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_instances_chat_unique").on(table.kind, table.conversationId),
    uniqueIndex("agent_instances_builder_unique").on(table.kind, table.gameId),
    index("agent_instances_lease_idx").on(table.status, table.leaseUntil),
    check(
      "agent_instances_owner_check",
      sql`(${table.kind} = 'chat' AND ${table.conversationId} IS NOT NULL AND ${table.gameId} IS NULL) OR (${table.kind} = 'builder' AND ${table.gameId} IS NOT NULL AND ${table.conversationId} IS NULL)`,
    ),
  ],
);

export const gameReleases = pgTable("game_releases", {
  id: text("id").primaryKey(),
  gameId: text("game_id")
    .notNull()
    .references(() => games.id),
  sourceRef: text("source_ref"),
  artifactUrl: text("artifact_url").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const creatorPairings = pgTable("creator_pairings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  codeHash: text("code_hash").notNull().unique(),
  claimTokenHash: text("claim_token_hash").unique(),
  deviceName: text("device_name"),
  status: creatorPairingStatusEnum("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const creatorDevices = pgTable("creator_devices", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const creatorDeployments = pgTable("creator_deployments", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id),
  deviceId: text("device_id").notNull().references(() => creatorDevices.id),
  engine: engineEnum("engine").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  sha256: text("sha256").notNull(),
  archiveKey: text("archive_key").notNull(),
  status: creatorDeploymentStatusEnum("status").notNull().default("created"),
  releaseId: text("release_id").references(() => gameReleases.id),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("creator_deployments_game_idempotency_unique").on(table.gameId, table.idempotencyKey),
  index("creator_deployments_game_created_idx").on(table.gameId, table.createdAt),
]);

export const gameRepositories = pgTable(
  "game_repositories",
  {
    gameId: text("game_id")
      .primaryKey()
      .references(() => games.id),
    provider: text("provider").notNull().default("forgejo"),
    owner: text("owner").notNull(),
    repositoryName: text("repository_name").notNull(),
    defaultBranch: text("default_branch").notNull().default("main"),
    status: repositoryStatusEnum("status").notNull().default("provisioning"),
    headCommit: text("head_commit"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("game_repositories_owner_name_unique").on(
      table.owner,
      table.repositoryName,
    ),
  ],
);

export const agentRuns = pgTable("agent_runs", {
  id: text("id").primaryKey(),
  gameId: text("game_id").references(() => games.id),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  agentInstanceId: text("agent_instance_id").references(() => agentInstances.id),
  kind: agentKindEnum("kind").notNull().default("builder"),
  reason: text("reason").notNull().default("user_message"),
  prompt: text("prompt").notNull(),
  status: agentRunStatusEnum("status").notNull().default("queued"),
  attempt: integer("attempt").notNull().default(0),
  leaseOwner: text("lease_owner"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  baseCommit: text("base_commit"),
  resultCommit: text("result_commit"),
  targetCommit: text("target_commit"),
  error: text("error"),
  creditsCharged: integer("credits_charged").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const agentInbox = pgTable(
  "agent_inbox",
  {
    id: text("id").primaryKey(),
    recipientAgentId: text("recipient_agent_id")
      .notNull()
      .references(() => agentInstances.id),
    senderAgentId: text("sender_agent_id").references(() => agentInstances.id),
    conversationMessageId: text("conversation_message_id").references(
      () => conversationMessages.id,
    ),
    messageType: text("message_type").notNull(),
    payload: jsonb("payload").notNull(),
    correlationId: text("correlation_id"),
    dedupeKey: text("dedupe_key").notNull(),
    status: agentInboxStatusEnum("status").notNull().default("pending"),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    admittedAt: timestamp("admitted_at", { withTimezone: true }),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_inbox_dedupe_unique").on(table.dedupeKey),
    index("agent_inbox_pending_idx").on(
      table.recipientAgentId,
      table.status,
      table.availableAt,
    ),
  ],
);

export const agentEvents = pgTable(
  "agent_events",
  {
    id: text("id").primaryKey(),
    agentInstanceId: text("agent_instance_id")
      .notNull()
      .references(() => agentInstances.id),
    runId: text("run_id").references(() => agentRuns.id),
    parentEventId: text("parent_event_id").references(
      (): AnyPgColumn => agentEvents.id,
    ),
    sequence: integer("sequence").notNull(),
    eventType: text("event_type").notNull(),
    role: text("role"),
    openCodeSessionId: text("opencode_session_id"),
    openCodeMessageId: text("opencode_message_id"),
    openCodePartId: text("opencode_part_id"),
    payload: jsonb("payload").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("agent_events_sequence_unique").on(table.agentInstanceId, table.sequence),
    uniqueIndex("agent_events_opencode_part_unique").on(
      table.agentInstanceId,
      table.openCodeSessionId,
      table.openCodePartId,
    ),
    index("agent_events_run_idx").on(table.runId),
  ],
);

export const telegramOutbox = pgTable(
  "telegram_outbox",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => conversations.id),
    conversationMessageId: text("conversation_message_id").references(
      () => conversationMessages.id,
    ),
    method: text("method").notNull().default("sendMessage"),
    payload: jsonb("payload").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    status: telegramOutboxStatusEnum("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamp("available_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    telegramMessageId: text("telegram_message_id"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("telegram_outbox_dedupe_unique").on(table.dedupeKey),
    index("telegram_outbox_pending_idx").on(table.status, table.availableAt),
  ],
);

export const projectContext = pgTable("project_context", {
  gameId: text("game_id")
    .primaryKey()
    .references(() => games.id),
  summary: text("summary").notNull().default(""),
  mechanics: jsonb("mechanics").notNull().default([]),
  latestChanges: jsonb("latest_changes").notNull().default([]),
  knownIssues: jsonb("known_issues").notNull().default([]),
  currentRevision: text("current_revision"),
  currentReleaseId: text("current_release_id").references(() => gameReleases.id),
  previewUrl: text("preview_url"),
  contextVersion: integer("context_version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const usageEvents = pgTable(
  "usage_events",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id),
    agentInstanceId: text("agent_instance_id").references(() => agentInstances.id),
    runId: text("run_id").references(() => agentRuns.id),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    providerRequestId: text("provider_request_id"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 18, scale: 8 }).notNull().default("0"),
    creditsCharged: integer("credits_charged").notNull().default(0),
    billingKey: text("billing_key").notNull(),
    chargedAt: timestamp("charged_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("usage_events_billing_key_unique").on(table.billingKey),
    uniqueIndex("usage_events_provider_request_unique").on(table.providerRequestId),
    index("usage_events_user_created_idx").on(table.userId, table.createdAt),
  ],
);

export const gameDraftSnapshots = pgTable(
  "game_draft_snapshots",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id")
      .notNull()
      .references(() => games.id),
    releaseId: text("release_id")
      .notNull()
      .references(() => gameReleases.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("game_draft_snapshots_game_release_unique").on(
      table.gameId,
      table.releaseId,
    ),
  ],
);

export const gameInvites = pgTable("game_invites", {
  id: text("id").primaryKey(),
  gameId: text("game_id")
    .notNull()
    .references(() => games.id),
  createdByUserId: text("created_by_user_id")
    .notNull()
    .references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  games: many(games),
}));

export const gamesRelations = relations(games, ({ one, many }) => ({
  owner: one(users, { fields: [games.ownerId], references: [users.id] }),
  releases: many(gameReleases),
  snapshots: many(gameDraftSnapshots),
  invites: many(gameInvites),
}));

export const gameInvitesRelations = relations(gameInvites, ({ one }) => ({
  game: one(games, { fields: [gameInvites.gameId], references: [games.id] }),
  createdBy: one(users, {
    fields: [gameInvites.createdByUserId],
    references: [users.id],
  }),
}));

export const gameReleasesRelations = relations(gameReleases, ({ one }) => ({
  game: one(games, { fields: [gameReleases.gameId], references: [games.id] }),
}));

export const gameDraftSnapshotsRelations = relations(
  gameDraftSnapshots,
  ({ one }) => ({
    game: one(games, {
      fields: [gameDraftSnapshots.gameId],
      references: [games.id],
    }),
    release: one(gameReleases, {
      fields: [gameDraftSnapshots.releaseId],
      references: [gameReleases.id],
    }),
  }),
);

export const creditTransactions = pgTable("credit_transactions", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  amount: integer("amount").notNull(),
  reason: text("reason").notNull(),
  telegramPaymentChargeId: text("telegram_payment_charge_id").unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
