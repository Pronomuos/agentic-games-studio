import assert from "node:assert/strict";
import test from "node:test";

const PROD_ENV_KEYS = [
  "NODE_ENV",
  "PLATFORM_DATABASE_URL",
  "PLATFORM_RELEASE_STORAGE",
  "PLATFORM_AUTH_SECRET",
  "PLATFORM_VISITOR_SECRET",
  "FLUMEN_GAMES_UPLOAD_RESOURCE_URL",
  "FLUMEN_CLI_CLIENT_ID",
  "PLATFORM_API_PORT",
];

function saveEnv() {
  return Object.fromEntries(PROD_ENV_KEYS.map((key) => [key, process.env[key]]));
}

function restoreEnv(saved) {
  for (const key of PROD_ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
}

function setMinimalProdEnv(overrides = {}) {
  process.env.NODE_ENV = "production";
  process.env.PLATFORM_DATABASE_URL = "postgresql://flumen:flumen@127.0.0.1:5432/flumen_platform";
  process.env.PLATFORM_AUTH_SECRET = "a".repeat(32);
  process.env.PLATFORM_VISITOR_SECRET = "b".repeat(32);
  process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL = "https://games.flumen.tech/api/games-upload";
  process.env.FLUMEN_CLI_CLIENT_ID = "flumen-cli";
  process.env.PLATFORM_API_PORT = "3200";
  Object.assign(process.env, overrides);
}

test("assertPlatformConfigured rejects local storage in production", async () => {
  const saved = saveEnv();
  setMinimalProdEnv({ PLATFORM_RELEASE_STORAGE: "local" });
  try {
    const { assertPlatformConfigured } = await import("../apps/platform-api/src/env.ts");
    assert.throws(() => assertPlatformConfigured(), /PLATFORM_RELEASE_STORAGE=r2/);
  } finally {
    restoreEnv(saved);
  }
});

