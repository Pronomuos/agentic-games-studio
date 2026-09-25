import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(root, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

const url =
  process.env.DATABASE_URL ??
  "postgresql://flumen:flumen@localhost:5433/flumen_games";

const drizzleDir = join(root, "packages/db/drizzle");
const migrationFiles = readdirSync(drizzleDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const db = postgres(url, { max: 1 });
try {
  await db`SELECT pg_advisory_lock(hashtext('flumen_games_migrations'))`;
  await db`
    CREATE TABLE IF NOT EXISTS "_flumen_migrations" (
      "name" text PRIMARY KEY,
      "applied_at" timestamptz NOT NULL DEFAULT now()
    )
  `;

  const appliedRows = await db`SELECT "name" FROM "_flumen_migrations"`;
  const applied = new Set(appliedRows.map((row) => row.name));

  // Adopt databases created by the previous journal-less runner.
  if (applied.size === 0) {
    const [{ exists }] = await db`
      SELECT to_regclass('public.users') IS NOT NULL AS "exists"
    `;
    if (exists) {
      for (const legacy of migrationFiles.filter((file) =>
        /^(0000|0001|0002)_/.test(file),
      )) {
        await db`
          INSERT INTO "_flumen_migrations" ("name")
          VALUES (${legacy})
          ON CONFLICT DO NOTHING
        `;
        applied.add(legacy);
        console.log(`Baselined ${legacy}`);
      }
    }
  }

  for (const file of migrationFiles) {
    if (applied.has(file)) {
      console.log(`Skip ${file} (already applied)`);
      continue;
    }
    const sql = readFileSync(join(drizzleDir, file), "utf8");
    await db.begin(async (tx) => {
      await tx.unsafe(sql);
      await tx`
        INSERT INTO "_flumen_migrations" ("name") VALUES (${file})
      `;
      console.log(`Applied ${file}`);
    });
  }
  console.log("Database migrations finished.");
} finally {
  await db`SELECT pg_advisory_unlock(hashtext('flumen_games_migrations'))`.catch(
    () => undefined,
  );
  await db.end();
}
