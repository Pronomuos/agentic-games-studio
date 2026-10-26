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
export const publishStatusEnum = pgEnum("platform_publish_status", ["idle", "uploading", "building", "validating", "ready", "failed"]);
export const publishKindEnum = pgEnum("platform_publish_kind", ["source", "static"]);
export const authorizationStatusEnum = pgEnum("platform_authorization_status", ["pending", "approved", "consumed", "expired"]);
export const notificationTypeEnum = pgEnum("platform_notification_type", ["game_comment", "comment_reply", "new_follower", "creator_published", "game_like"]);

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

/** Better Auth JWT plugin (`jwt()`). */
export const authJwks = pgTable("platform_auth_jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  alg: text("alg"),
  crv: text("crv"),
});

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

export type GamesUploadProjectSettings = {
  framework?: string;
  installCommand?: string;
  buildCommand?: string;
  outputDirectory?: string;
  rootDirectory?: string;
};

/** Unpublished revision of the same world; never exposed in public DTOs. */
export type WorldDraft = {
  version: number; generation: number; title: string; description: string;
  category?: string; tags?: string[];
  visibility: "public" | "unlisted"; engine: "threejs" | "unity_web" | "godot_web" | "html5";
  artifactPrefix: string | null;
  video: { key: string; contentType: string; duration: number; name: string } | null;
  coverKey: string | null; published: boolean;
};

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
  previewVideoUrl: text("preview_video_url"),
  draftRevision: jsonb("draft_revision").$type<WorldDraft>(),
  uploadToDraft: boolean("upload_to_draft").notNull().default(false),
  artifactUrl: text("artifact_url"),
  artifactPrefix: text("artifact_prefix"),
  publishGeneration: integer("publish_generation").notNull().default(0),
  publishStatus: publishStatusEnum("publish_status").notNull().default("idle"),
  publishKind: publishKindEnum("publish_kind"),
  publishEngine: engineEnum("publish_engine"),
  publishVisibility: visibilityEnum("publish_visibility"),
  publishSha256: text("publish_sha256"),
  publishSettings: jsonb("publish_settings").$type<GamesUploadProjectSettings>(),
  publishRequestKey: text("publish_request_key"),
  publishErrorCode: text("publish_error_code"),
  publishErrorMessage: text("publish_error_message"),
  publishBuildLog: text("publish_build_log"),
  publishProgress: jsonb("publish_progress").$type<{
    phase: string; phaseStartedAt: string; updatedAt: string; timingsMs: Record<string, number>;
    warnings?: string[];
    buildPlan?: import("@flumen/shared").BuildPlan;
    sourceFiles?: number; sourceBytes?: number; resultFiles?: number; resultBytes?: number; errorPhase?: string;
  }>(),
  publishStartedAt: timestamp("publish_started_at", { withTimezone: true }),
  publishUpdatedAt: timestamp("publish_updated_at", { withTimezone: true }),
  playCount: integer("play_count").notNull().default(0),
  likeCount: integer("like_count").notNull().default(0),
  commentCount: integer("comment_count").notNull().default(0),
  trendingScore: real("trending_score").notNull().default(0),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("platform_games_owner_updated_idx").on(table.ownerId, table.updatedAt),
  index("platform_games_visibility_new_idx").on(table.visibility, table.publishedAt),
  index("platform_games_visibility_trending_idx").on(table.visibility, table.trendingScore),
]);

export const gamesUploadClients = pgTable("platform_games_upload_clients", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  oauthClientId: text("oauth_client_id"),
  tokenHash: text("token_hash"),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("platform_games_upload_clients_user_idx").on(table.userId),
  uniqueIndex("platform_games_upload_clients_oauth_client_unique").on(table.userId, table.oauthClientId),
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

export {
  deviceCodes,
  oauthAccessTokens,
  oauthClientAssertions,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  oauthResources,
} from "./oauth-schema.js";
