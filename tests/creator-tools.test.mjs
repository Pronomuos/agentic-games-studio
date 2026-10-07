import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packageBuild } from "../packages/creator-tools/src/index.js";
import { extractArchive, validateWebBuild } from "../apps/worker/src/creator-deploy.ts";
import { releaseContentHeaders } from "../packages/shared/src/release-mime.js";

test("external web build packages and validates without source files", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    const build = join(root, "dist");
    const unpacked = join(root, "unpacked");
    await mkdir(build);
    await mkdir(unpacked);
    await writeFile(join(build, "index.html"), '<script src="main.js"></script>');
    await writeFile(join(build, "main.js"), "console.log('ready')");
    const packaged = await packageBuild(build);
    assert.equal(packaged.engine, "html5");
    assert.match(packaged.sha256, /^[a-f0-9]{64}$/);
    await extractArchive(packaged.archive, unpacked);
    await validateWebBuild(unpacked, "html5");
    assert.equal(await readFile(join(unpacked, "main.js"), "utf8"), "console.log('ready')");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("missing assets and root-relative paths return actionable failures", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await writeFile(join(root, "index.html"), '<script src="missing.js"></script>');
    await assert.rejects(validateWebBuild(root, "html5"), /missing file/);
    await writeFile(join(root, "index.html"), '<script src="/main.js"></script>');
    await assert.rejects(validateWebBuild(root, "html5"), /Root-relative asset/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("creator packaging rejects symlinked content and missing index", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await assert.rejects(packageBuild(root), /index.html/);
    await writeFile(join(root, "index.html"), "ok");
    await symlink(join(root, "index.html"), join(root, "linked.html"));
    await assert.rejects(packageBuild(root), /Forbidden link/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("creator packaging rejects accidental credential files", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await writeFile(join(root, "index.html"), "ok");
    await writeFile(join(root, "service-account.json"), "{}" );
    await assert.rejects(packageBuild(root), /Forbidden build path/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Unity and Godot compressed assets have correct HTTP metadata", () => {
  assert.deepEqual(releaseContentHeaders("game.wasm.br"), { contentType: "application/wasm", contentEncoding: "br" });
  assert.deepEqual(releaseContentHeaders("game.data.gz"), { contentType: "application/octet-stream", contentEncoding: "gzip" });
  assert.deepEqual(releaseContentHeaders("game.pck"), { contentType: "application/octet-stream" });
});
