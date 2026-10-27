import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";
import * as mcpSchema from "./mcp-schema.js";
import * as runtimeSchema from "./runtime-schema.js";
import * as privacySchema from "./privacy-schema.js";

export function createPlatformDb(connectionString: string) {
  const client = postgres(connectionString, { max: 10 });
  return drizzle(client, { schema: { ...schema, ...runtimeSchema, ...mcpSchema, ...privacySchema } });
}

export type PlatformDb = ReturnType<typeof createPlatformDb>;
