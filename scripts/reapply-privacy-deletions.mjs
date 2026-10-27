// After restore and before serving traffic. Input is a trusted deletion ledger, not arbitrary SQL.
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createPlatformDb, deleteOwnedGame, deletePlatformAccount } from "../packages/platform-db/dist/index.js";

const file = process.argv[2];
const url = process.env.PLATFORM_DATABASE_URL;
const secret = process.env.PLATFORM_AUTH_SECRET;
if (!file || !url || !secret || secret.length < 32) throw new Error("Provide ledger path, PLATFORM_DATABASE_URL and PLATFORM_AUTH_SECRET");
const rows = (await readFile(file, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
for (const row of rows) {
  const id = row.kind === "game" ? row.game_id : row.auth_user_id;
  if (![undefined, "account", "game"].includes(row.kind) || typeof id !== "string" || !id || id.length > 512 || !Number.isFinite(Date.parse(row.deleted_at))) throw new Error("Invalid deletion ledger");
}
const db = createPlatformDb(url);
const hash = email => createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("hex");
try {
  let removed = 0;
  for (const id of new Set(rows.filter(row => row.kind !== "game").map(row => row.auth_user_id))) if (await deletePlatformAccount(db, id, hash)) removed++;
  for (const id of new Set(rows.filter(row => row.kind === "game").map(row => row.game_id))) {
    const [game] = await db.$client`select owner_id from platform_games where id = ${id}`;
    if (game && await deleteOwnedGame(db, game.owner_id, id)) removed++;
  }
  console.log(JSON.stringify({ reapplied: removed }));
} finally { await db.$client.end(); }
