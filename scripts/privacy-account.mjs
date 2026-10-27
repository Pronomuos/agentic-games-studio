// Run inside the platform-api container, after verifying an account owner's request.
import { createHmac } from "node:crypto";

const mode = process.argv[2];
const authUserId = process.argv[3];
if (!["inspect", "delete"].includes(mode) || !authUserId || (mode === "delete" && process.argv[4] !== "--verified-owner-request")) {
  throw new Error("Usage: node scripts/privacy-account.mjs inspect <auth-user-id> | delete <auth-user-id> --verified-owner-request");
}
const url = process.env.PLATFORM_DATABASE_URL;
const secret = process.env.PLATFORM_AUTH_SECRET;
if (!url || !secret || secret.length < 32) throw new Error("Set PLATFORM_DATABASE_URL and PLATFORM_AUTH_SECRET in the trusted server environment");
const { createPlatformDb, deletePlatformAccount } = await import("../packages/platform-db/dist/index.js");
const db = createPlatformDb(url);
try {
  // This command intentionally does not print emails, credentials or content.
  if (mode === "inspect") {
    const rows = await db.$client`select a.id, count(g.id)::int as worlds from platform_auth_users a left join platform_users u on u.auth_user_id = a.id left join platform_games g on g.owner_id = u.id where a.id = ${authUserId} group by a.id`;
    console.log(JSON.stringify(rows[0] ?? { found: false }));
  } else {
    const hash = email => createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("hex");
    console.log(JSON.stringify({ deleted: await deletePlatformAccount(db, authUserId, hash), authUserId }));
  }
} finally { await db.$client.end(); }
