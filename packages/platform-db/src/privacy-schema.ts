import { integer, pgTable, text, timestamp, index } from "drizzle-orm/pg-core";

// No cascading FKs: cleanup must survive deletion of the account and game.
export const privacyStorageCleanup = pgTable("platform_privacy_storage_cleanup", {
  prefix: text("prefix").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  verifyUntil: timestamp("verify_until", { withTimezone: true }).notNull(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  lastError: text("last_error"),
}, table => [index("platform_privacy_cleanup_due_idx").on(table.nextAttemptAt)]);

// Minimal deletion ledger, without email, name or content. Export separately from backups.
export const privacyAccountDeletions = pgTable("platform_privacy_account_deletions", {
  authUserId: text("auth_user_id").primaryKey(),
  emailHash: text("email_hash").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
});

export const privacyGameDeletions = pgTable("platform_privacy_game_deletions", {
  gameId: text("game_id").primaryKey(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
});
