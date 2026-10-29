import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { PlatformDb } from "./client.js";
import { authUsers, games } from "./schema.js";
import { runtimeVersions } from "./runtime-schema.js";
import { runtimeLock, tombstoneRuntime, type RuntimeTransaction } from "./runtime-lifecycle.js";
import { privacyAccountDeletions, privacyGameDeletions, privacyStorageCleanup } from "./privacy-schema.js";

export const PRIVACY_DAY_MS = 86_400_000;

export async function recordStorageDeletion(tx: RuntimeTransaction, prefix: string, now = new Date()) {
  await tx.insert(privacyStorageCleanup).values({ prefix, createdAt: now, nextAttemptAt: now,
    verifyUntil: new Date(now.getTime() + PRIVACY_DAY_MS),
  }).onConflictDoUpdate({ target: privacyStorageCleanup.prefix, set: { completedAt: null, nextAttemptAt: now, verifyUntil: new Date(now.getTime() + PRIVACY_DAY_MS) } });
}

async function deleteOwnedGameInTransaction(tx: RuntimeTransaction, ownerId: string, gameId: string, now: Date) {
  // Same lock as publishers: capture the latest generation before removing the row.
  await runtimeLock(tx);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${gameId}))`);
  const game = await tx.query.games.findFirst({ where: and(eq(games.id, gameId), eq(games.ownerId, ownerId)) });
  if (!game) return false;
  await tx.insert(privacyGameDeletions).values({ gameId, deletedAt: now }).onConflictDoNothing();
  await tombstoneRuntime(tx, gameId);
  const prefixes = new Set([`games/${gameId}`, `uploads/${gameId}`, `drafts/${gameId}`, `previews/${gameId}`, `thumbnails/${gameId}`, `runtime/${gameId}`]);
  if (game.artifactPrefix) prefixes.add(game.artifactPrefix);
  const versions = await tx.query.runtimeVersions.findMany({ where: eq(runtimeVersions.gameId, gameId) });
  for (const version of versions) prefixes.add(version.artifactPrefix);
  for (const prefix of prefixes) await recordStorageDeletion(tx, prefix, now);
  await tx.delete(games).where(and(eq(games.id, gameId), eq(games.ownerId, ownerId)));
  return true;
}

export async function deleteOwnedGame(db: PlatformDb, ownerId: string, gameId: string, now = new Date()) {
  return db.transaction(tx => deleteOwnedGameInTransaction(tx, ownerId, gameId, now));
}

/** Only call after verifying the account owner's deletion request. No email lookup or fuzzy matching. */
export async function deletePlatformAccount(db: PlatformDb, authUserId: string, hashEmail: (email: string) => string, now = new Date()) {
  return db.transaction(async tx => {
    await runtimeLock(tx);
    const [account] = await tx.select().from(authUsers).where(eq(authUsers.id, authUserId)).for("update");
    if (!account) return false;
    // Block new games referencing this user until every existing root has an outbox record.
    await tx.execute(sql`select id from platform_users where auth_user_id = ${authUserId} for update`);
    await tx.insert(privacyAccountDeletions).values({ authUserId, emailHash: hashEmail(account.email), deletedAt: now })
      .onConflictDoNothing();
    const owned = await tx.execute<{ id: string; owner_id: string }>(sql`select g.id, g.owner_id from platform_games g join platform_users u on u.id = g.owner_id where u.auth_user_id = ${authUserId}`);
    for (const game of owned) await deleteOwnedGameInTransaction(tx, game.owner_id, game.id, now);
    // OAuth user IDs deliberately have no cascading FK in the provider schema.
    await tx.execute(sql`delete from platform_oauth_access_tokens where user_id = ${authUserId}`);
    await tx.execute(sql`delete from platform_oauth_refresh_tokens where user_id = ${authUserId}`);
    await tx.execute(sql`delete from platform_oauth_consents where user_id = ${authUserId}`);
    await tx.execute(sql`delete from platform_device_codes where user_id = ${authUserId}`);
    // A client can have grants from other users. Disable it, rather than delete foreign grants.
    await tx.execute(sql`update platform_oauth_clients set disabled = true, user_id = null, contacts = null, name = 'Deleted client', client_secret = null, uri = null, icon = null, tos = null, policy = null, metadata = null, redirect_uris = '[]'::jsonb where user_id = ${authUserId}`);
    await tx.execute(sql`delete from platform_auth_verifications where value = ${authUserId} or identifier = ${`sign-in-otp-${account.email}`} or identifier = ${account.email} or identifier = ${`email-verification-otp-${account.email}`} or identifier = ${`forget-password-otp-${account.email}`}`);
    // Remove linkable play hashes, not just the nullable userId.
    await tx.execute(sql`delete from platform_game_play_sessions where user_id in (select id from platform_users where auth_user_id = ${authUserId})`);
    await tx.execute(sql`delete from platform_notifications where actor_user_id in (select id from platform_users where auth_user_id = ${authUserId})`);
    // Parent IDs are not a foreign key. Preserve other authors' replies as roots.
    await tx.execute(sql`update platform_comments set parent_id = null where parent_id in (select c.id from platform_comments c join platform_users u on u.id = c.user_id where u.auth_user_id = ${authUserId})`);
    await tx.delete(authUsers).where(eq(authUsers.id, authUserId));
    // Cascades remove likes, follows and comments; repair their denormalized counters.
    await tx.execute(sql`update platform_profiles p set follower_count = (select count(*)::int from platform_creator_follows f where f.creator_id = p.user_id)`);
    await tx.execute(sql`update platform_games g set like_count = (select count(*)::int from platform_game_likes l where l.game_id = g.id), comment_count = (select count(*)::int from platform_comments c where c.game_id = g.id and c.deleted_at is null)`);
    await tx.execute(sql`update platform_comments c set like_count = (select count(*)::int from platform_comment_likes l where l.comment_id = c.id), reply_count = (select count(*)::int from platform_comments r where r.parent_id = c.id and r.deleted_at is null)`);
    return true;
  });
}

/** Age-based maintenance; unaffected by queue throughput and independent of successful builds. */
export async function prunePrivacyData(db: PlatformDb, now = new Date()) {
  const timestamp = now.toISOString();
  const cutoff = new Date(now.getTime() - 30 * PRIVACY_DAY_MS).toISOString();
  const dayAgo = new Date(now.getTime() - PRIVACY_DAY_MS).toISOString();
  const ledgerCutoff = new Date(now.getTime() - 60 * PRIVACY_DAY_MS).toISOString();
  await db.transaction(async tx => {
    await tx.execute(sql`update platform_games g set publish_status = 'failed', publish_error_code = 'input_expired', publish_error_message = 'Upload input expired', publish_updated_at = ${timestamp} where g.publish_status = 'uploading' and exists (select 1 from platform_mcp_ingest_jobs j where j.game_id = g.id and j.generation = g.publish_generation and j.state = 'pending' and j.expires_at < ${timestamp})`);
    await tx.execute(sql`update platform_mcp_ingest_jobs set input = null, state = case when state = 'pending' then 'failed' else state end, updated_at = ${timestamp} where expires_at < ${timestamp} and input is not null`);
    await tx.execute(sql`delete from platform_mcp_ingest_jobs where updated_at < ${cutoff} and state <> 'pending' and input is null`);
    await tx.execute(sql`update platform_games set publish_status = 'failed', publish_error_code = 'processing_expired', publish_error_message = 'Processing timed out', publish_updated_at = ${timestamp} where publish_status in ('uploading','building','validating') and coalesce(publish_updated_at, publish_started_at, updated_at) < ${dayAgo}`);
    await tx.execute(sql`update platform_games set publish_build_log = null, publish_error_message = null where publish_updated_at < ${cutoff} and publish_status not in ('uploading','building','validating')`);
    await tx.execute(sql`delete from platform_game_play_sessions where created_at < ${cutoff}`);
    await tx.execute(sql`delete from platform_auth_sessions where expires_at < ${dayAgo}`);
    await tx.execute(sql`delete from platform_auth_verifications where expires_at < ${dayAgo}`);
    await tx.execute(sql`delete from platform_device_codes where expires_at < ${dayAgo}`);
    await tx.execute(sql`delete from platform_oauth_client_assertions where expires_at < ${dayAgo}`);
    await tx.execute(sql`delete from platform_oauth_access_tokens where coalesce(expires_at, revoked) < ${dayAgo} or revoked < ${dayAgo}`);
    await tx.execute(sql`delete from platform_oauth_refresh_tokens where coalesce(expires_at, revoked) < ${dayAgo} or revoked < ${dayAgo}`);
    await tx.execute(sql`delete from platform_privacy_storage_cleanup where completed_at < ${ledgerCutoff}`);
    await tx.execute(sql`delete from platform_privacy_account_deletions where deleted_at < ${ledgerCutoff}`);
    await tx.execute(sql`delete from platform_privacy_game_deletions where deleted_at < ${ledgerCutoff}`);
  });
  // Keep the placement lock brief so retention work does not delay agent leases.
  await db.transaction(async tx => {
    await runtimeLock(tx);
    await tx.execute(sql`update platform_runtime_versions set logs = '', error = null where coalesce(reported_at, created_at) < ${cutoff}`);
    await tx.execute(sql`delete from platform_runtime_versions v using platform_runtime_services s where v.game_id = s.game_id and s.mode = 'deleted' and s.updated_at < ${dayAgo} and not exists (select 1 from platform_games g where g.id = s.game_id)`);
    await tx.execute(sql`delete from platform_runtime_services s where s.mode = 'deleted' and s.updated_at < ${dayAgo} and not exists (select 1 from platform_runtime_versions v where v.game_id = s.game_id) and not exists (select 1 from platform_games g where g.id = s.game_id)`);
  });
}

export async function processStorageDeletions(db: PlatformDb, remove: (prefix: string) => Promise<void>, now = new Date()) {
  const due = await db.query.privacyStorageCleanup.findMany({ where: and(isNull(privacyStorageCleanup.completedAt), lte(privacyStorageCleanup.nextAttemptAt, now)), limit: 100 });
  for (const job of due) {
    try {
      await remove(job.prefix);
      // Recheck after uploads with previously issued signed URLs have expired.
      await db.update(privacyStorageCleanup).set({ attempts: job.attempts + 1, lastError: null,
        completedAt: now >= job.verifyUntil ? now : null,
        nextAttemptAt: new Date(Math.min(now.getTime() + 3_600_000, Math.max(now.getTime(), job.verifyUntil.getTime()))),
      }).where(eq(privacyStorageCleanup.prefix, job.prefix));
    } catch {
      await db.update(privacyStorageCleanup).set({ attempts: job.attempts + 1, lastError: "storage_cleanup_failed",
        nextAttemptAt: new Date(now.getTime() + Math.min(3_600_000, 60_000 * 2 ** Math.min(job.attempts, 6))),
      }).where(eq(privacyStorageCleanup.prefix, job.prefix));
    }
  }
  return due.length;
}
