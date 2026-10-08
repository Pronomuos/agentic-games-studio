import postgres from "postgres";

const adminUrl =
  process.env.PLATFORM_ADMIN_DATABASE_URL ??
  process.env.DATABASE_URL?.replace(/\/[^/]+$/, "/postgres") ??
  "postgresql://flumen:flumen@localhost:5433/postgres";

const dbName = process.env.PLATFORM_DB_NAME ?? "flumen_platform";
const db = postgres(adminUrl, { max: 1 });

try {
  const rows = await db`
    select 1 from pg_database where datname = ${dbName}
  `;
  if (rows.length) {
    console.log(`Database ${dbName} already exists.`);
  } else {
    await db.unsafe(`create database "${dbName}"`);
    console.log(`Created database ${dbName}.`);
  }
} finally {
  await db.end();
}
