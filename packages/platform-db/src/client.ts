import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";
import * as runtimeSchema from "./runtime-schema.js";

export function createPlatformDb(connectionString: string) {
  const client = postgres(connectionString, { max: 10 });
  return drizzle(client, { schema: { ...schema, ...runtimeSchema } });
}

export type PlatformDb = ReturnType<typeof createPlatformDb>;
