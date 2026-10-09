#!/usr/bin/env node
/**
 * Verifies hard delete: row removed from platform_games (studio list uses owner_id only).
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

async function studioGamesForOwner(db, ownerId) {
  return db`
    select id, title, slug
    from platform_games
    where owner_id = ${ownerId}
    order by updated_at desc
  `;
}

const db = postgres(url, { max: 1 });
let tempGameId = null;
let tempOwnerId = null;

try {
  const [owner] = await db`select id from platform_users order by created_at asc limit 1`;
  if (!owner) {
    console.error("No platform_users row; cannot verify hard delete.");
    process.exit(1);
  }
  tempOwnerId = owner.id;
  tempGameId = `verify_delete_${Date.now()}`;
  await db`
    insert into platform_games (id, owner_id, title, slug, description, updated_at)
    values (
      ${tempGameId},
      ${tempOwnerId},
      'Verify hard delete',
      ${`verify-delete-${Date.now()}`},
      'Temporary row for verify-studio-delete.mjs',
      now()
    )
  `;

  const before = await studioGamesForOwner(db, tempOwnerId);
  if (!before.some((g) => g.id === tempGameId)) {
    console.error(`Game ${tempGameId} missing from studio list before delete.`);
    process.exit(1);
  }

  await db`delete from platform_games where id = ${tempGameId}`;

  const after = await studioGamesForOwner(db, tempOwnerId);
  if (after.some((g) => g.id === tempGameId)) {
    console.error(`Game ${tempGameId} still present after hard delete.`);
    process.exit(1);
  }

  const row = await db`select id from platform_games where id = ${tempGameId}`;
  if (row.length) {
    console.error(`Game row ${tempGameId} still exists in platform_games.`);
    process.exit(1);
  }

  console.log("verify-studio-delete: PASS");
} finally {
  if (tempGameId) {
    await db`delete from platform_games where id = ${tempGameId}`.catch(() => undefined);
  }
  await db.end();
}
