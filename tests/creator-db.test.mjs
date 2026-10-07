import assert from "node:assert/strict";
import { copyFile, mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  approveCreatorPairing, claimCreatorPairing, createCreatorDeployment,
  createCreatorPairing, createDb, createExternalGame,
  findOrCreateUserByTelegram, finishCreatorDeployment,
  getCreatorDeviceByToken, markCreatorDeploymentUploaded,
  markCreatorDeploymentValidating, pollCreatorClaim, revokeCreatorDevice,
  getCreatorDeployment, getGameById,
} from "../packages/db/dist/index.js";
import { packageBuild } from "../packages/creator-tools/dist/index.js";

const url = process.env.TEST_CREATOR_DATABASE_URL;
test("external game, pairing, idempotent deployment and revocation", { skip: !url }, async (t) => {
  if (!new URL(url).pathname.includes("flumen_test")) throw new Error("Refusing to run creator integration test outside a flumen_test database");
  const db = createDb(url);
  t.after(() => db.$client.end());
  const user = await findOrCreateUserByTelegram(db, `test-${Date.now()}`, { firstName: "Creator" });
  const key = `test-${Date.now()}`;
  const game = await createExternalGame(db, user.id, "Creator Test", key);
  assert.ok(game);
  assert.equal(game.id, (await createExternalGame(db, user.id, "Creator Test", key)).id);
  assert.equal(game.origin, "external");

  const pairing = await createCreatorPairing(db, user.id);
  assert.equal(await claimCreatorPairing(db, "0000000000000000", "Test Agent"), null);
  const claim = await claimCreatorPairing(db, pairing.code, "Test Agent");
  assert.ok(claim);
  assert.equal(await approveCreatorPairing(db, pairing.id, user.id), true);
  const first = await pollCreatorClaim(db, claim.id, claim.claimToken);
  const replay = await pollCreatorClaim(db, claim.id, claim.claimToken);
  assert.equal(first.status, "approved");
  assert.equal(first.token, replay.token);
  assert.equal(first.deviceId, replay.deviceId);
  assert.ok(await getCreatorDeviceByToken(db, first.token));

  const input = { gameId: game.id, userId: user.id, deviceId: first.deviceId, engine: "html5", sha256: "a".repeat(64), idempotencyKey: "test-1" };
  const deployment = await createCreatorDeployment(db, input);
  assert.ok(deployment);
  const stranger = await findOrCreateUserByTelegram(db, `stranger-${Date.now()}`, { firstName: "Other" });
  assert.equal(await createCreatorDeployment(db, { ...input, userId: stranger.id, idempotencyKey: "foreign" }), null);
  assert.equal((await createCreatorDeployment(db, input)).id, deployment.id);
  await assert.rejects(createCreatorDeployment(db, { ...input, idempotencyKey: "test-2" }), /deployment_in_progress/);
  await markCreatorDeploymentUploaded(db, deployment.id);
  assert.equal((await markCreatorDeploymentValidating(db, deployment.id)).status, "validating");
  assert.equal(await markCreatorDeploymentValidating(db, deployment.id), undefined);
  const ready = await finishCreatorDeployment(db, deployment.id, `https://play.example.test/releases/${deployment.id}/index.html`);
  assert.equal(ready.status, "ready");
  assert.equal((await finishCreatorDeployment(db, deployment.id, "unused")).releaseId, ready.releaseId);
  assert.ok(await createCreatorDeployment(db, { ...input, idempotencyKey: "test-2" }));
  assert.equal(await revokeCreatorDevice(db, first.deviceId, user.id), true);
  assert.equal(await getCreatorDeviceByToken(db, first.token), undefined);
});

test("worker validates ZIP and installs an immutable local draft", { skip: !url }, async (t) => {
  if (!new URL(url).pathname.includes("flumen_test")) throw new Error("Refusing to run outside flumen_test");
  const root = await mkdtemp(join(tmpdir(), "flumen-worker-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.RELEASE_STORAGE = "local";
  process.env.LOCAL_CREATOR_UPLOADS_ROOT = join(root, "uploads");
  process.env.LOCAL_RELEASES_ROOT = join(root, "releases");
  process.env.CREATOR_PLAY_BASE_URL = "http://localhost:3000/static/releases";
  await mkdir(process.env.LOCAL_CREATOR_UPLOADS_ROOT);
  await mkdir(process.env.LOCAL_RELEASES_ROOT);
  const { processCreatorDeployment } = await import("../apps/worker/dist/creator-deploy.js");
  const db = createDb(url);
  t.after(() => db.$client.end());
  const user = await findOrCreateUserByTelegram(db, `worker-${Date.now()}`, { firstName: "Worker" });
  const game = await createExternalGame(db, user.id, "Web game", `worker-${Date.now()}`);
  const pairing = await createCreatorPairing(db, user.id);
  const claim = await claimCreatorPairing(db, pairing.code, "Test Agent");
  await approveCreatorPairing(db, pairing.id, user.id);
  const device = await pollCreatorClaim(db, claim.id, claim.claimToken);
  const build = join(root, "build");
  await mkdir(build);
  await writeFile(join(build, "index.html"), '<script src="game.js"></script>');
  await writeFile(join(build, "game.js"), "console.log('play')");
  const archive = await packageBuild(build);
  t.after(() => rm(archive.temp, { recursive: true, force: true }));
  const deployment = await createCreatorDeployment(db, {
    gameId: game.id, userId: user.id, deviceId: device.deviceId,
    engine: "html5", sha256: archive.sha256, idempotencyKey: "worker-test",
  });
  await copyFile(archive.archive, join(process.env.LOCAL_CREATOR_UPLOADS_ROOT, `${deployment.id}.zip`));
  await markCreatorDeploymentUploaded(db, deployment.id);
  await processCreatorDeployment(db, deployment.id);
  const ready = await getCreatorDeployment(db, deployment.id);
  assert.equal(ready.status, "ready");
  assert.equal((await getGameById(db, game.id)).draftReleaseId, ready.releaseId);
  assert.equal(await readFile(join(process.env.LOCAL_RELEASES_ROOT, ready.releaseId, "index.html"), "utf8"), '<script src="game.js"></script>');
  await assert.rejects(stat(join(process.env.LOCAL_CREATOR_UPLOADS_ROOT, `${deployment.id}.zip`)), { code: "ENOENT" });
});
