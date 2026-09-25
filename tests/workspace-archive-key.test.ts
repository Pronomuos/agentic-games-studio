import assert from "node:assert/strict";
import test from "node:test";
import { gameWorkspaceArchiveKey } from "../packages/shared/src/r2.js";

test("gameWorkspaceArchiveKey is per-game sources tarball path", () => {
  assert.equal(
    gameWorkspaceArchiveKey("game_abc123"),
    "sources/game_abc123/workspace.tar.gz",
  );
});
