import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const databaseUrl = process.env.TEST_DEVICE_DATABASE_URL;
test("CLI device login survives repeated lookups while retaining a short rate limit", { skip: !databaseUrl }, async () => {
  assert.match(new URL(databaseUrl).pathname, /flumen_test/);
  process.env.PLATFORM_DATABASE_URL = databaseUrl;
  process.env.REDIS_URL = process.env.TEST_DEVICE_REDIS_URL ?? "redis://127.0.0.1:16380";
  process.env.PLATFORM_API_PUBLIC_URL = "http://127.0.0.1:23203";
  process.env.PLATFORM_WEB_PUBLIC_URL = process.env.PLATFORM_API_PUBLIC_URL;
  process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL = `${process.env.PLATFORM_API_PUBLIC_URL}/api/games-upload`;
  process.env.PLATFORM_RUNTIME_ENABLED = "false";
  const { createPlatformDb, authUsers } = await import("../packages/platform-db/src/index.ts");
  const { eq } = await import("../packages/platform-db/node_modules/drizzle-orm/index.js");
  const { betterAuth } = await import("../apps/platform-api/node_modules/better-auth/dist/index.mjs");
  const { createAuth } = await import("../apps/platform-api/src/auth.ts");
  const { ensureFlumenCliOAuthClient } = await import("../apps/platform-api/src/ensure-flumen-cli-client.ts");
  const queues = await import("../apps/platform-api/src/queue.ts");
  const db = createPlatformDb(databaseUrl);
  await ensureFlumenCliOAuthClient(db);
  const configured = createAuth(db);
  // Production rate limiting is explicitly enabled in this local integration test.
  const auth = betterAuth({ ...configured.options, rateLimit: { ...configured.options.rateLimit, enabled: true } });
  const origin = process.env.PLATFORM_API_PUBLIC_URL;
  const resource = process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL;
  const ip = "203.0.113.22";
  const identity = randomUUID(); const email = `device-${identity}@example.com`; const password = `device-${identity}`;
  let cookie = "";
  const request = (path, init = {}) => auth.handler(new Request(`${origin}/api/auth${path}`, {
    ...init, headers: { Origin: origin, "X-Forwarded-For": ip, ...(cookie ? { Cookie: cookie } : {}), ...init.headers },
  }));
  try {
    const signedUp = await request("/sign-up/email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, name: "Device test" }) });
    assert.equal(signedUp.status, 200, await signedUp.clone().text());
    const user = (await signedUp.json()).user;
    await db.update(authUsers).set({ emailVerified: true }).where(eq(authUsers.id, user.id));
    const signedIn = await request("/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
    assert.equal(signedIn.status, 200, await signedIn.clone().text());
    cookie = signedIn.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
    const created = await request("/device/code", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: "flumen-cli", scope: "games:read games:write games:publish offline_access", resource }).toString() });
    assert.equal(created.status, 200, await created.clone().text());
    const device = await created.json();
    for (let index = 0; index < 30; index++) {
      const checked = await request(`/device?user_code=${device.user_code}`);
      assert.equal(checked.status, 200, `lookup ${index + 1}: ${await checked.clone().text()}`);
      assert.equal((await checked.json()).status, "pending");
    }
    const limited = await request(`/device?user_code=${device.user_code}`);
    assert.equal(limited.status, 429);
    const retryAfter = Number(limited.headers.get("X-Retry-After") ?? limited.headers.get("Retry-After"));
    assert.ok(retryAfter > 0 && retryAfter <= 60, `Unexpected delay ${retryAfter}`);
    // Approval still requires authentication, even when a caller knows the code.
    const anonymous = await auth.handler(new Request(`${origin}/api/auth/device/approve`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.23" }, body: JSON.stringify({ userCode: device.user_code }) }));
    assert.equal(anonymous.status, 401);
    // A lookup limit must not prevent the owner from approving the pending request.
    const approved = await request("/device/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userCode: device.user_code }) });
    assert.equal(approved.status, 200, await approved.clone().text());
    const token = await request("/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: "flumen-cli", device_code: device.device_code, resource }).toString() });
    assert.equal(token.status, 200, await token.clone().text());
    const tokens = await token.json(); assert.ok(tokens.access_token); assert.ok(tokens.refresh_token);
    const claims = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url"));
    assert.equal(claims.sub, user.id); assert.ok([claims.aud].flat().includes(resource));

  } finally {
    await Promise.all([queues.emailQueue, queues.publishQueue, queues.artifactCleanupQueue, queues.mcpIngestQueue].map(queue => queue.close()));
    await db.$client.end();
  }
});
