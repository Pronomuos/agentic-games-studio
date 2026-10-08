#!/usr/bin/env node
/**
 * Verifies studio list filter: owner_id match + archived_at IS NULL.
 * Uses real platform Postgres; inserts a temporary game when none exist, then cleans up.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function loadEnvFile(name) {
  const path = join(root, name);
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq);
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile(".env");
loadEnvFile(".env.platform.local");

const url =
  process.env.PLATFORM_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://flumen:flumen@localhost:5433/flumen_platform";

/** Same filter as apps/platform-api/src/routes/studio.ts list handler. */
async function studioActiveGamesForOwner(db, ownerId) {
  return db`
    select id, title, slug, archived_at
    from platform_games
    where owner_id = ${ownerId} and archived_at is null
    order by updated_at desc
  `;
}

const db = postgres(url, { max: 1 });
let tempGameId = null;
let tempOwnerId = null;

try {
  let row = await db`
    select id, owner_id, archived_at
    from platform_games
    where archived_at is null
    order by updated_at desc
    limit 1
  `;

  if (!row.length) {
    const [owner] = await db`select id from platform_users order by created_at asc limit 1`;
    if (!owner) {
      console.error("No platform_users row; cannot verify archive filter.");
      process.exit(1);
    }
    tempOwnerId = owner.id;
    tempGameId = `verify_archive_${Date.now()}`;
    await db`
      insert into platform_games (id, owner_id, title, slug, description, updated_at)
      values (
        ${tempGameId},
        ${tempOwnerId},
        'Verify archive filter',
        ${`verify-archive-${Date.now()}`},
        'Temporary row for verify-studio-archive.mjs',
        now()
      )
    `;
    console.log(`Inserted temporary game ${tempGameId} for owner ${tempOwnerId}.`);
    row = [{ id: tempGameId, owner_id: tempOwnerId, archived_at: null }];
  }

  const game = row[0];
  const ownerId = game.owner_id;
  const gameId = game.id;

  const before = await studioActiveGamesForOwner(db, ownerId);
  const listedBefore = before.some((g) => g.id === gameId);
  if (!listedBefore) {
    console.error(`Game ${gameId} missing from active studio list before archive.`);
    process.exit(1);
  }
  console.log(`Before archive: ${before.length} active game(s) for owner; target ${gameId} included.`);

  const archivedAt = new Date();
  await db`
    update platform_games
    set archived_at = ${archivedAt}, visibility = 'private', updated_at = now()
    where id = ${gameId}
  `;

  const after = await studioActiveGamesForOwner(db, ownerId);
  const listedAfter = after.some((g) => g.id === gameId);
  if (listedAfter) {
    console.error(`Game ${gameId} still in active studio list after archive.`);
    process.exit(1);
  }
  console.log(`After archive: ${after.length} active game(s); target ${gameId} excluded (soft-delete filter OK).`);

  await db`
    update platform_games
    set archived_at = null, updated_at = now()
    where id = ${gameId}
  `;

  const restored = await studioActiveGamesForOwner(db, ownerId);
  if (!restored.some((g) => g.id === gameId)) {
    console.error(`Game ${gameId} not back in active list after un-archive.`);
    process.exit(1);
  }
  console.log("Restored archived_at to null; game visible in active list again.");

  if (tempGameId) {
    await db`delete from platform_games where id = ${tempGameId}`;
    console.log(`Removed temporary game ${tempGameId}.`);
  }

  console.log("verify-studio-archive: PASS");
} finally {
  await db.end();
}
