import { relations } from "drizzle-orm";
import {
  boolean,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

export const engineEnum = pgEnum("game_engine", ["threejs"]);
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
  "succeeded",
  "failed",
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
  ownerId: text("owner_id")
    .notNull()
    .references(() => users.id),
  title: text("title").notNull().default("Untitled"),
  engine: engineEnum("engine").notNull(),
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

export const agentRuns = pgTable("agent_runs", {
  id: text("id").primaryKey(),
  gameId: text("game_id")
    .notNull()
    .references(() => games.id),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  prompt: text("prompt").notNull(),
  status: agentRunStatusEnum("status").notNull().default("queued"),
  error: text("error"),
  creditsCharged: integer("credits_charged").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const gameDraftSnapshots = pgTable("game_draft_snapshots", {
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
});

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
