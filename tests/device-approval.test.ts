import assert from "node:assert/strict";
import test from "node:test";
import { DeviceLookupError, loadDeviceStatus } from "../apps/web/src/lib/device-approval.js";

test("concurrent device checks share a request, while a later check is fresh", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  let respond!: (response: Response) => void;
  globalThis.fetch = async () => { calls++; return new Promise<Response>(resolve => { respond = resolve; }); };
  try {
    const first = loadDeviceStatus("user-1", "CODE1234");
    const second = loadDeviceStatus("user-1", "CODE1234");
    assert.equal(calls, 1);
    respond(Response.json({ user_code: "CODE1234", status: "pending" }));
    assert.equal(await first, await second);
    const next = loadDeviceStatus("user-1", "CODE1234");
    assert.equal(calls, 2);
    respond(Response.json({ user_code: "CODE1234", status: "approved" }));
    assert.equal((await next).status, "approved");
  } finally { globalThis.fetch = original; }
});

test("lookup requests are isolated by account and user code", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ status: "pending" }); };
  try {
    await Promise.all([loadDeviceStatus("user-1", "ONE"), loadDeviceStatus("user-2", "ONE"), loadDeviceStatus("user-1", "TWO")]);
    assert.equal(calls, 3);
  } finally { globalThis.fetch = original; }
});

test("rate-limit errors use the server delay and can be retried", async () => {
  const original = globalThis.fetch;
  let limited = true;
  globalThis.fetch = async () => limited
    ? Response.json({ message: "Too many requests" }, { status: 429, headers: { "X-Retry-After": "42" } })
    : Response.json({ status: "pending" });
  try {
    await assert.rejects(loadDeviceStatus("user-1", "RETRY"), error => {
      assert.ok(error instanceof DeviceLookupError); assert.equal(error.retryAfter, 42);
      assert.match(error.message, /42/); assert.doesNotMatch(error.message, /login/); return true;
    });
    limited = false;
    assert.equal((await loadDeviceStatus("user-1", "RETRY")).status, "pending");
  } finally { globalThis.fetch = original; }
});
