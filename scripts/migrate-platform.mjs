import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = join(root, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trimStart().startsWith("#") || process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
  }
}
const url = process.env.PLATFORM_DATABASE_URL ?? "postgresql://flumen:flumen@localhost:5433/flumen_platform";
const directory = join(root, "packages/platform-db/drizzle");
const files = readdirSync(directory).filter((file) => file.endsWith(".sql")).sort();
const db = postgres(url, { max: 1 });
try {
  await db`select pg_advisory_lock(hashtext('flumen_platform_migrations'))`;
  await db`create table if not exists "_flumen_migrations" ("name" text primary key, "applied_at" timestamptz not null default now())`;
  const applied = new Set((await db`select "name" from "_flumen_migrations"`).map((row) => row.name));
  for (const file of files) {
    if (applied.has(file)) continue;
    await db.begin(async (tx) => { await tx.unsafe(readFileSync(join(directory, file), "utf8")); await tx`insert into "_flumen_migrations" ("name") values (${file})`; });
    console.log(`Applied ${file}`);
  }
  console.log("Flumen platform migrations finished.");
} finally {
  await db`select pg_advisory_unlock(hashtext('flumen_platform_migrations'))`.catch(() => undefined);
  await db.end();
}
