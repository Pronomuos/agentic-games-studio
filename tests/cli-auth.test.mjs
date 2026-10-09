import assert from "node:assert/strict";
import test from "node:test";
import { parseCliArgv } from "../packages/games-publish/src/cli-args.js";
import { requestJson } from "../packages/games-publish/src/client.js";
import { setSessionTokenOverride, sessionTokenOverride } from "../packages/games-publish/src/session.js";

test("parseCliArgv extracts global --token and --json", () => {
  const parsed = parseCliArgv(["--token", "abc", "--json", "login"]);
  assert.equal(parsed.command, "login");
  assert.equal(parsed.token, "abc");
  assert.equal(parsed.json, true);
});

test("parseCliArgv passes games subcommands in args", () => {
  const parsed = parseCliArgv(["games", "publish", "--dir", "./dist"]);
  assert.equal(parsed.command, "games");
  assert.deepEqual(parsed.args, ["publish", "--dir", "./dist"]);
});

test("FLUMEN_TOKEN override wins over stored session", () => {
  const prev = process.env.FLUMEN_TOKEN;
  process.env.FLUMEN_TOKEN = "env-token";
  setSessionTokenOverride(undefined);
  assert.equal(sessionTokenOverride(), "env-token");
  setSessionTokenOverride("flag-token");
  assert.equal(sessionTokenOverride(), "flag-token");
  if (prev === undefined) delete process.env.FLUMEN_TOKEN;
  else process.env.FLUMEN_TOKEN = prev;
  setSessionTokenOverride(undefined);
});

test("API error codes include a cause and a next action", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ error: "game_not_found" }, { status: 404 });
  try {
    await assert.rejects(
      requestJson("/api/games-upload/games/missing", {}, "test-token"),
      /game no longer exists.*without `--game`.*games list.*\(game_not_found\)/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
