import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const engineEnum = pgEnum("platform_game_engine", ["threejs", "unity_web", "godot_web", "html5"]);
export const visibilityEnum = pgEnum("platform_game_visibility", ["private", "unlisted", "public"]);
export const deploymentStatusEnum = pgEnum("platform_deployment_status", ["created", "uploaded", "validating", "ready", "failed"]);
export const authorizationStatusEnum = pgEnum("platform_authorization_status", ["pending", "approved", "consumed", "expired"]);
export const notificationTypeEnum = pgEnum("platform_notification_type", ["game_comment", "comment_reply", "new_follower", "creator_published"]);

// Better Auth tables. They are deliberately isolated from product profiles.
export const authUsers = pgTable("platform_auth_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const authSessions = pgTable("platform_auth_sessions", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("platform_auth_sessions_user_idx").on(table.userId)]);

export const authAccounts = pgTable("platform_auth_accounts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_auth_accounts_provider_unique").on(table.providerId, table.accountId),
  index("platform_auth_accounts_user_idx").on(table.userId),
]);

export const authVerifications = pgTable("platform_auth_verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("platform_auth_verifications_identifier_idx").on(table.identifier)]);

export const users = pgTable("platform_users", {
  id: text("id").primaryKey(),
  authUserId: text("auth_user_id").notNull().unique().references(() => authUsers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const profiles = pgTable("platform_profiles", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  handle: text("handle").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  bio: text("bio").notNull().default(""),
  followerCount: integer("follower_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const games = pgTable("platform_games", {
  id: text("id").primaryKey(),
  ownerId: text("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  creationKey: text("creation_key").unique(),
  title: text("title").notNull(),
  slug: text("slug").notNull(),
  description: text("description").notNull().default(""),
  category: text("category").notNull().default("other"),
  tags: jsonb("tags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  engine: engineEnum("engine").notNull().default("html5"),
  visibility: visibilityEnum("visibility").notNull().default("private"),
  thumbnailUrl: text("thumbnail_url"),
  draftReleaseId: text("draft_release_id"),
  liveReleaseId: text("live_release_id"),
  playCount: integer("play_count").notNull().default(0),
  likeCount: integer("like_count").notNull().default(0),
  commentCount: integer("comment_count").notNull().default(0),
  trendingScore: real("trending_score").notNull().default(0),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("platform_games_owner_updated_idx").on(table.ownerId, table.updatedAt),
  index("platform_games_visibility_new_idx").on(table.visibility, table.publishedAt),
  index("platform_games_visibility_trending_idx").on(table.visibility, table.trendingScore),
]);

export const gameReleases = pgTable("platform_game_releases", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  artifactUrl: text("artifact_url").notNull(),
  sourceHash: text("source_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("platform_releases_game_created_idx").on(table.gameId, table.createdAt)]);

export const creatorAuthorizations = pgTable("platform_creator_authorizations", {
  id: text("id").primaryKey(),
  codeHash: text("code_hash").notNull().unique(),
  claimTokenHash: text("claim_token_hash").notNull().unique(),
  deviceName: text("device_name").notNull(),
  requestedScopes: jsonb("requested_scopes").$type<string[]>().notNull(),
  status: authorizationStatusEnum("status").notNull().default("pending"),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  deviceId: text("device_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const creatorDevices = pgTable("platform_creator_devices", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("platform_creator_devices_user_idx").on(table.userId)]);

export const creatorDeployments = pgTable("platform_creator_deployments", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  deviceId: text("device_id").notNull().references(() => creatorDevices.id, { onDelete: "cascade" }),
  engine: engineEnum("engine").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  sha256: text("sha256").notNull(),
  archiveKey: text("archive_key").notNull(),
  status: deploymentStatusEnum("status").notNull().default("created"),
  releaseId: text("release_id").references(() => gameReleases.id),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_deployments_device_idempotency_unique").on(table.deviceId, table.idempotencyKey),
  index("platform_deployments_game_created_idx").on(table.gameId, table.createdAt),
]);

export const gameLikes = pgTable("platform_game_likes", {
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.gameId, table.userId] })]);

export const creatorFollows = pgTable("platform_creator_follows", {
  creatorId: text("creator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  followerId: text("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.creatorId, table.followerId] }),
  index("platform_follows_follower_created_idx").on(table.followerId, table.createdAt),
]);

export const comments = pgTable("platform_comments", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  clientRequestId: text("client_request_id"),
  parentId: text("parent_id"),
  body: text("body").notNull(),
  likeCount: integer("like_count").notNull().default(0),
  replyCount: integer("reply_count").notNull().default(0),
  editedAt: timestamp("edited_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_comments_user_request_unique").on(table.userId, table.clientRequestId),
  index("platform_comments_game_created_idx").on(table.gameId, table.createdAt),
  index("platform_comments_parent_created_idx").on(table.parentId, table.createdAt),
]);

export const commentLikes = pgTable("platform_comment_likes", {
  commentId: text("comment_id").notNull().references(() => comments.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [primaryKey({ columns: [table.commentId, table.userId] })]);

export const gamePlaySessions = pgTable("platform_game_play_sessions", {
  id: text("id").primaryKey(),
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
  viewerKeyHash: text("viewer_key_hash").notNull(),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("platform_play_sessions_dedupe_unique").on(table.gameId, table.viewerKeyHash, table.windowStartedAt),
  index("platform_play_sessions_game_created_idx").on(table.gameId, table.createdAt),
]);

export const gameDailyMetrics = pgTable("platform_game_daily_metrics", {
  gameId: text("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
  plays: integer("plays").notNull().default(0),
  likes: integer("likes").notNull().default(0),
  comments: integer("comments").notNull().default(0),
}, (table) => [primaryKey({ columns: [table.gameId, table.day] })]);

export const notifications = pgTable("platform_notifications", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: notificationTypeEnum("type").notNull(),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  gameId: text("game_id").references(() => games.id, { onDelete: "cascade" }),
  commentId: text("comment_id").references(() => comments.id, { onDelete: "cascade" }),
  dedupeKey: text("dedupe_key").notNull().unique(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("platform_notifications_user_read_idx").on(table.userId, table.readAt, table.createdAt)]);

export const legacyImports = pgTable("platform_legacy_imports", {
  sourceGameId: text("source_game_id").primaryKey(),
  targetGameId: text("target_game_id").notNull().unique().references(() => games.id, { onDelete: "cascade" }),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
});
