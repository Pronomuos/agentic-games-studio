import postgres from "postgres";

const url =
  process.env.DATABASE_URL ??
  "postgresql://flumen:flumen@localhost:5433/flumen_games";

const maxAttempts = 30;
for (let i = 0; i < maxAttempts; i++) {
  try {
    const db = postgres(url, { max: 1, connect_timeout: 2 });
    await db`select 1`;
    await db.end();
    console.log("Postgres is ready.");
    process.exit(0);
  } catch {
    await new Promise((r) => setTimeout(r, 1000));
  }
}
console.error("Postgres did not become ready in time.");
process.exit(1);
