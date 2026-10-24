import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(new URL("../apps/platform-api/package.json", import.meta.url));
const Fastify = require("fastify");
const rateLimit = require("@fastify/rate-limit");

test("game startup assets have a bounded budget separate from the API and other clients", async t => {
  const root = await mkdtemp(join(tmpdir(), "flumen-assets-rate-"));
  Object.assign(process.env, {
    PLATFORM_DATABASE_URL: "postgresql://flumen:flumen@127.0.0.1:1/unused",
    PLATFORM_RELEASE_STORAGE: "local",
    PLATFORM_LOCAL_RELEASES_ROOT: join(root, "releases"),
    PLATFORM_LOCAL_UPLOADS_ROOT: join(root, "uploads"),
    PLATFORM_TRUSTED_PROXY_CIDRS: "127.0.0.1/32",
  });
  const { registerAssetRoutes } = await import("../apps/platform-api/src/routes/assets.ts");
  const { previewToken } = await import("../apps/platform-api/src/services/world-drafts.ts");
  const { env, assertPlatformConfigured } = await import("../apps/platform-api/src/env.ts");
  const { trustedProxy } = await import("../apps/platform-api/src/proxy-trust.ts");
  assertPlatformConfigured();
  const prefix = "drafts/game_abcdef/1/build/";
  await mkdir(join(root, "releases/releases/test"), { recursive: true });
  await mkdir(join(root, "uploads", prefix), { recursive: true });
  await writeFile(join(root, "releases/releases/test/main.js"), "console.log('public')");
  await writeFile(join(root, "uploads", prefix, "main.js"), "console.log('private')");
  const app = Fastify({ trustProxy: trustedProxy(env.trustedProxyCidrs), routerOptions: { maxParamLength: 512 } });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  await app.register(rateLimit, { max: 2, timeWindow: "1 minute" });
  registerAssetRoutes(app);
  app.get("/api/test", async req => ({ ip: req.ip }));
  const client = { "x-forwarded-for": "203.0.113.10" };
  const otherClient = { "x-forwarded-for": "203.0.113.11" };
  const asset = "/platform-assets/releases/test/main.js";
  const preview = `/platform-assets/draft-preview/${previewToken(prefix)}/main.js`;

  for (const url of [asset, preview]) {
    for (let i = 0; i < 300; i++) {
      const response = await app.inject({ url, headers: client });
      assert.equal(response.statusCode, 200, `${url.split('/')[2]} asset ${i}`);
    }
  }
  assert.equal((await app.inject({ url: "/api/test", headers: client })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/test", headers: client })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/test", headers: client })).statusCode, 429);
  assert.equal((await app.inject({ url: asset, headers: client })).statusCode, 200);

  for (let i = 301; i < 2000; i++) assert.equal((await app.inject({ url: asset, headers: client })).statusCode, 200);
  const exhausted = await app.inject({ url: asset, headers: client });
  assert.equal(exhausted.statusCode, 429);
  assert.ok(Number(exhausted.headers["retry-after"]) > 0);
  assert.equal((await app.inject({ url: asset, headers: otherClient })).statusCode, 200);
  const other = await app.inject({ url: "/api/test", headers: otherClient });
  assert.equal(other.statusCode, 200);
  assert.equal(other.json().ip, "203.0.113.11");
  const direct = await app.inject({ url: "/api/test", remoteAddress: "203.0.113.12", headers: { "x-forwarded-for": "198.51.100.99" } });
  assert.equal(direct.json().ip, "203.0.113.12", "untrusted peers cannot spoof client IP");
  const spoofed = await app.inject({ url: "/api/test", headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.10" } });
  assert.equal(spoofed.statusCode, 429, "only the rightmost forwarded hop is trusted");
  assert.equal((await app.inject({ url: "/platform-assets/draft-preview/invalid/main.js", headers: otherClient })).statusCode, 404);
  assert.equal((await app.inject({ url: "/platform-assets/uploads/secret.zip", headers: otherClient })).statusCode, 404);
});
