import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const envPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "../../../.env",
);

function parseDotenv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

let cache: { mtimeMs: number; values: Record<string, string> } | null = null;

function loadEnvFile(): Record<string, string> {
  if (!existsSync(envPath)) return {};
  const st = statSync(envPath);
  if (cache?.mtimeMs === st.mtimeMs) return cache.values;
  const values = parseDotenv(readFileSync(envPath, "utf8"));
  cache = { mtimeMs: st.mtimeMs, values };
  return values;
}

/** Read a key from `.env` on each call (mtime cache). Used after `pnpm tunnel` updates URL. */
export function liveEnv(key: string, fallback: string): string {
  const fromFile = loadEnvFile()[key]?.trim();
  if (fromFile) return fromFile;
  return process.env[key]?.trim() || fallback;
}
