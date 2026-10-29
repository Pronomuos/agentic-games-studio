import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { packageBuild, packageSourceDir, uploadGame } from "../packages/games-publish/src/index.js";
import { packageFromVirtualFiles } from "../packages/games-publish/src/archive.js";
import { packageArchiveFile } from "../packages/games-publish/src/archive.js";
import { runWithAuthToken } from "../packages/games-publish/src/auth-context.js";
import { extractArchive, validateWebBuild } from "../apps/platform-worker/src/deploy.ts";
import { buildSourceArchive } from "../apps/platform-worker/src/build.ts";
import { releaseContentHeaders } from "../packages/shared/src/release-mime.js";
import { detectDeployKind } from "../packages/shared/src/deploy-kind.js";
import { inspectPublishArchive } from "../packages/platform-publish/src/archive.ts";
import yazl from "../apps/platform-worker/node_modules/yazl/index.js";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import * as gamesSdk from "../packages/games-publish/src/index.js";

test("SDK exposes only explicit game upload and draft publication names", () => {
  for (const name of ["uploadGame", "getGameDraft", "publishGameDraft"]) assert.equal(typeof gamesSdk[name], "function");
  for (const name of ["uploadWorld", "getWorldDraft", "publishWorldDraft", "publishGame"]) assert.equal(name in gamesSdk, false);
});

async function fixtureZip(path, files) {
  const zip = new yazl.ZipFile();
  for (const [name, content] of Object.entries(files)) zip.addBuffer(Buffer.from(content), name);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(path));
}

test("GitHub ZIP wrapper is detected and removed for static and source projects", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-github-zip-"));
  try {
    for (const source of [false, true]) {
      const files = { "repo-commit/index.html": '<script src="main.js"></script>', "repo-commit/main.js": "console.log('ready')",
        ...(source ? { "repo-commit/package.json": '{"scripts":{"build":"vite build"}}', "repo-commit/flumen.json": '{"client":{"rootDirectory":"."}}' } : {}) };
      const archive = join(root, `${source}.zip`), unpacked = join(root, String(source));
      await mkdir(unpacked);
      await fixtureZip(archive, files);
      assert.equal(detectDeployKind(Object.keys(files)), source ? "source" : "static");
      assert.equal((await inspectPublishArchive(archive)).kind, source ? "source" : "static");
      assert.equal((await packageArchiveFile(archive)).kind, source ? "source" : "static");
      await extractArchive(archive, unpacked, { requireIndex: !source });
      await validateWebBuild(unpacked, "html5");
      assert.equal(await readFile(join(unpacked, "main.js"), "utf8"), "console.log('ready')");
      if (source) assert.ok(await readFile(join(unpacked, "flumen.json"), "utf8"));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("draft help works before authentication and never treats --help as a world ID", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-cli-help-"));
  try {
    for (const subcommand of ["draft", "update"]) {
      const { stdout } = await promisify(execFile)(process.execPath, ["packages/games-publish/dist/cli.js", "games", subcommand, "--help"], {
        env: { ...process.env, XDG_CONFIG_HOME: root, FLUMEN_API_URL: "http://127.0.0.1:1" },
      });
      assert.match(stdout, new RegExp(`games ${subcommand} <game-id>`));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("account checks preserve network failures instead of reporting a missing login", async () => {
  await assert.rejects(promisify(execFile)(process.execPath, [
    "--import", 'data:text/javascript,globalThis.fetch=async()=>{throw new Error("simulated_network_unreachable")}',
    "packages/games-publish/dist/cli.js", "whoami",
  ], { env: { ...process.env, FLUMEN_TOKEN: "test-token" } }), error => {
    assert.match(error.stderr, /simulated_network_unreachable/);
    assert.doesNotMatch(error.stderr, /Not logged in/);
    return true;
  });
});

test("ambiguous ZIP roots are not guessed and wrapped secrets are still rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-github-zip-"));
  try {
    const archive = join(root, "ambiguous.zip"), unpacked = join(root, "unpacked");
    await mkdir(unpacked);
    await fixtureZip(archive, { "one/index.html": "one", "two/index.html": "two" });
    await assert.rejects(extractArchive(archive, unpacked), /index.html must be at the build root/);
    const forbidden = join(root, "forbidden.zip"), secretRoot = join(root, "secret");
    await mkdir(secretRoot);
    await fixtureZip(forbidden, { "repo/index.html": "ok", "repo/.env": "secret" });
    await assert.rejects(inspectPublishArchive(forbidden), /forbidden_path/);
    await assert.rejects(extractArchive(forbidden, secretRoot), /Forbidden path/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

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
    await assert.rejects(validateWebBuild(root, "html5"), /Missing asset/);
    await writeFile(join(root, "index.html"), '<script src="/main.js"></script>');
    await assert.rejects(validateWebBuild(root, "html5", { rootRelativeAssets: false }), /Root-relative assets/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("default Vite source builds produce working assets below a versioned game path", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-vite-source-"));
  let packaged;
  try {
    const source = join(root, "source"), build = join(root, "build"), output = join(root, "output");
    await mkdir(source); await mkdir(build); await mkdir(output);
    await writeFile(join(source, "package.json"), JSON.stringify({ name: "vite-fixture", private: true, scripts: { build: "vite build" } }));
    await writeFile(join(source, "index.html"), '<script type="module" src="/main.js"></script>');
    await writeFile(join(source, "main.js"), "document.body.textContent='Vite fixture ready';");
    packaged = await packageSourceDir(source);
    // Reuse the real Vite package, not pnpm's non-relocatable .bin shell shim.
    const vite = await realpath(new URL("../apps/web/node_modules/vite", import.meta.url));
    const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
    const install = `import {mkdirSync,symlinkSync} from 'node:fs'; mkdirSync('node_modules/.bin',{recursive:true}); symlinkSync(${JSON.stringify(vite)},'node_modules/vite'); symlinkSync(${JSON.stringify(join(vite,'bin/vite.js'))},'node_modules/.bin/vite');`;
    const built = await buildSourceArchive(packaged.archive, build, { installCommand: `${quote(process.execPath)} --input-type=module -e ${quote(install)}` });
    await extractArchive(built.artifactPath, output);
    await validateWebBuild(output, "html5");
    assert.match(await readFile(join(output, "index.html"), "utf8"), /src="\.\/assets\//);
    assert.match(built.buildLog, /--base=\.\//);
  } finally {
    if (packaged) await rm(packaged.temp, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test("relative dot asset paths from Vite builds are accepted", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await mkdir(join(root, "assets"));
    await writeFile(join(root, "index.html"), '<script src="./assets/main.js"></script>');
    await writeFile(join(root, "assets", "main.js"), "console.log('ready')");
    await validateWebBuild(root, "html5");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("creator packaging rejects symlinked content and missing index", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await assert.rejects(packageBuild(root), /index.html/);
    await writeFile(join(root, "index.html"), "ok");
    await symlink(join(root, "index.html"), join(root, "linked.html"));
    await assert.rejects(packageBuild(root), /symbolic links and special files/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("virtual source upload allows .gitignore", async () => {
  const packaged = await packageFromVirtualFiles([
    { path: "package.json", content: JSON.stringify({ name: "demo", scripts: { build: "vite build" } }) },
    { path: ".gitignore", content: "node_modules\ndist\n" },
    { path: "src/main.js", content: "export {};" },
  ], "source");
  assert.equal(packaged.kind, "source");
  assert.match(packaged.sha256, /^[a-f0-9]{64}$/);
});

test("virtual Vite project with index.html is detected as source", async () => {
  const packaged = await packageFromVirtualFiles([
    { path: "package.json", content: JSON.stringify({ name: "vite-demo", scripts: { build: "vite build" } }) },
    { path: "index.html", content: '<script type="module" src="/src/main.js"></script>' },
    { path: "src/main.js", content: "export {};" },
  ]);
  assert.equal(packaged.kind, "source");
  await rm(packaged.temp, { recursive: true, force: true });
  await rm(packaged.materializedRoot, { recursive: true, force: true });
});

test("identical ready publication returns the current game without another upload", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", body: init.body });
    if (url.endsWith("/api/games-upload/publish") && init.method === "POST") {
      return Response.json({ gameId: "game_existing", requestKey: JSON.parse(String(init.body)).requestKey, status: "ready", editorUrl: "https://games.flumen.tech/workspace/worlds/game_existing/draft", publicUrl: null, errorCode: null, errorMessage: null, buildLog: null });
    }
    return Response.json({ error: "unexpected_request" }, { status: 500 });
  };
  try {
    const result = await runWithAuthToken("mcp-test-token", () => uploadGame({
      gameId: "game_existing",
      title: "Existing world",
      kind: "static",
      files: [{ path: "index.html", content: "<h1>Ready</h1>" }],
    }));
    assert.deepEqual(result, { gameId: "game_existing", editorUrl: "https://games.flumen.tech/workspace/worlds/game_existing/draft", previewUrl: null, previewExpiresAt: null, progress: null, status: "draft" });
    assert.deepEqual(calls.map(({ method }) => method), ["POST"]);
    assert.equal("generation" in result, false);
    assert.equal("deploymentId" in result, false);
    assert.equal("releaseId" in result, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("publish sends thumbnail fields in POST /publish body", async () => {
  const originalFetch = globalThis.fetch;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const root = await mkdtemp(join(tmpdir(), "flumen-thumb-test-"));
  const thumbPath = join(root, "cover.png");
  await writeFile(thumbPath, png);
  await writeFile(join(root, "index.html"), "<h1>ok</h1>");
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.endsWith("/api/games-upload/publish") && init.method === "POST") {
      const body = JSON.parse(String(init.body));
      assert.equal(body.thumbnailContentType, "image/png");
      assert.match(body.thumbnailBase64, /^[A-Za-z0-9+/=]+$/);
      return Response.json({ gameId: "game_thumb", requestKey: body.requestKey, status: "ready", editorUrl: "https://games.flumen.tech/workspace/worlds/game_thumb/draft", publicUrl: null, errorCode: null, errorMessage: null, buildLog: null });
    }
    if (url.endsWith("/draft") && (init.method === "PATCH" || !init.method)) return Response.json({ version: 2 });
    if (url.endsWith("/draft/cover") && init.method === "PUT") {
      assert.equal(init.headers["Content-Type"], "image/png");
      assert.deepEqual(Buffer.from(init.body), png);
      return Response.json({ version: 3 });
    }
    return Response.json({ error: "unexpected_request" }, { status: 500 });
  };
  try {
    await runWithAuthToken("mcp-test-token", () => uploadGame({
      title: "With Cover",
      buildDir: root,
      thumbnailPath: thumbPath,
    }));
  } finally {
    globalThis.fetch = originalFetch;
    await rm(root, { recursive: true, force: true });
  }
});

test("upload world creates, uploads, validates, and returns a private draft", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, method: init.method ?? "GET", body: init.body });
    if (url.endsWith("/api/games-upload/publish") && init.method === "POST") {
      return Response.json({ gameId: "game_created", requestKey: JSON.parse(String(init.body)).requestKey, status: "uploading", publicUrl: null, errorCode: null, errorMessage: null, buildLog: null, upload: { method: "PUT", url: "/api/games-upload/games/game_created/publish/archive", contentType: "application/zip", direct: false } });
    }
    if (url.endsWith("/api/games-upload/games/game_created/publish/archive") && init.method === "PUT") {
      return Response.json({ gameId: "game_created", requestKey: "mock-request-key", status: "ready", editorUrl: "https://games.flumen.tech/workspace/worlds/game_created/draft", publicUrl: null, errorCode: null, errorMessage: null, buildLog: null });
    }
    return Response.json({ error: "unexpected_request" }, { status: 500 });
  };
  try {
    const result = await runWithAuthToken("mcp-test-token", () => uploadGame({ title: "One Call", files: [{ path: "index.html", content: "<h1>Ready</h1>" }] }));
    assert.equal(result.gameId, "game_created");
    assert.equal(result.editorUrl, "https://games.flumen.tech/workspace/worlds/game_created/draft");
    assert.equal("publicUrl" in result, false);
    assert.equal(result.status, "draft");
    assert.deepEqual(calls.map(({ method }) => method), ["POST", "PUT"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("failed publication returns a cause, corrective action, and build log", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.endsWith("/api/games-upload/publish") && init.method === "POST") {
      return Response.json({ gameId: "game_existing", requestKey: JSON.parse(String(init.body)).requestKey, status: "failed", publicUrl: "https://games.flumen.tech/games/game_existing/old", errorCode: "build_failed", errorMessage: "npm run build exited with code 1", buildLog: "Missing module: pixi.js" });
    }
    return Response.json({ error: "unexpected_request" }, { status: 500 });
  };
  try {
    await assert.rejects(runWithAuthToken("mcp-test-token", () => uploadGame({
      gameId: "game_existing",
      title: "Existing world",
      files: [{ path: "index.html", content: "<h1>Published</h1>" }],
    })), /build_failed[\s\S]*pixi\.js[\s\S]*previously published game.*still available/i);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("source directory packaging skips generated local directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-source-test-"));
  try {
    await mkdir(join(root, "src"));
    await mkdir(join(root, "node_modules"));
    await mkdir(join(root, ".git"));
    await mkdir(join(root, "dist"));
    await writeFile(join(root, "package.json"), JSON.stringify({ name: "demo" }));
    await writeFile(join(root, "src", "main.js"), "export {};");
    await writeFile(join(root, "node_modules", "ignored.js"), "ignored");
    await writeFile(join(root, "dist", "index.html"), "ignored");
    await writeFile(join(root, ".flumen-cache"), "ignored");
    const packaged = await packageSourceDir(root);
    assert.equal(packaged.fileCount, 2);
    await rm(packaged.temp, { recursive: true, force: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("static directory packaging ignores generated local directories", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-static-test-"));
  try {
    await mkdir(join(root, "node_modules"));
    await mkdir(join(root, ".git"));
    await mkdir(join(root, ".turbo"));
    await writeFile(join(root, "index.html"), "<h1>Ready</h1>");
    await writeFile(join(root, "node_modules", "ignored.js"), "ignored");
    await writeFile(join(root, ".turbo", "cache"), "ignored");
    const packaged = await packageBuild(root);
    assert.equal(packaged.fileCount, 1);
    await rm(packaged.temp, { recursive: true, force: true });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("creator packaging rejects accidental credential files", async () => {
  const root = await mkdtemp(join(tmpdir(), "flumen-creator-test-"));
  try {
    await writeFile(join(root, "index.html"), "ok");
    await writeFile(join(root, "service-account.json"), "{}" );
    await assert.rejects(packageBuild(root), /hidden or sensitive file/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("Unity and Godot compressed assets have correct HTTP metadata", () => {
  assert.deepEqual(releaseContentHeaders("game.wasm.br"), { contentType: "application/wasm", contentEncoding: "br" });
  assert.deepEqual(releaseContentHeaders("game.data.gz"), { contentType: "application/octet-stream", contentEncoding: "gzip" });
  assert.deepEqual(releaseContentHeaders("game.pck"), { contentType: "application/octet-stream" });
});


test("CLI upload sends confirmed metadata in one command without a separate metadata update", async t => {
  const root = await mkdtemp(join(tmpdir(), "flumen-upload-metadata-"));
  await writeFile(join(root, "index.html"), "<h1>Garden</h1>");
  const calls = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "{}");
    calls.push({ path: req.url, method: req.method, body });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ gameId: "game_abc", status: "ready", requestKey: body.requestKey,
      editorUrl: "https://example.com/workspace/worlds/game_abc/draft", publicUrl: null }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); });
  const env = { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "test-token" };
  const cli = new URL("../packages/games-publish/src/cli.ts", import.meta.url).pathname;
  const run = args => promisify(execFile)(process.execPath, ["--import", "tsx", cli, "games", "upload", "--dir", root, "--title", "A garden", "--no-open", ...args], { env, timeout: 10000 });
  const { stdout } = await run(["--description", "Walk through my garden.", "--category", "nature", "--tags", "garden, relaxing", "--engine", "threejs", "--visibility", "public"]);
  assert.equal(JSON.parse(stdout).status, "draft");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, "/api/games-upload/publish");
  assert.equal(calls[0].method, "POST");
  for (const [key, value] of Object.entries({ title: "A garden", description: "Walk through my garden.", category: "nature", engine: "threejs", visibility: "public" })) assert.equal(calls[0].body[key], value);
  assert.deepEqual(calls[0].body.tags, ["garden", "relaxing"]);
  await run(["--game", "game_abc"]);
  assert.equal(calls.length, 2);
  assert.equal("visibility" in calls[1].body, false, "omitted audience must be preserved on updates");
  assert.equal("description" in calls[1].body, false);
});

test("ZIP streams declare their exact size for direct object-storage uploads", async t => {
  let received;
  let requestKey;
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    res.setHeader("Content-Type", "application/json");
    if (req.method === "PUT") {
      received = { length: req.headers["content-length"], transfer: req.headers["transfer-encoding"], bytes: bytes.length, authorization: req.headers.authorization };
      res.end("{}");
    } else if (req.method === "POST") {
      requestKey = JSON.parse(bytes).requestKey;
      res.end(JSON.stringify({ gameId: "game_size", generation: 1, requestKey, status: "uploading", upload: { direct: true, url: `http://127.0.0.1:${server.address().port}/object.zip` } }));
    } else res.end(JSON.stringify({ gameId: "game_size", requestKey, status: "ready", editorUrl: "https://example.test/draft" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = await mkdtemp(join(tmpdir(), "flumen-upload-size-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<h1>Exact size</h1>");
  await promisify(execFile)(process.execPath, ["--import", "tsx", new URL("../packages/games-publish/src/cli.ts", import.meta.url).pathname, "games", "upload", "--dir", root, "--title", "Size fixture", "--no-open"], { env: { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "private-flumen-token" }, timeout: 10000 });
  assert.ok(received.bytes > 0); assert.equal(received.length, String(received.bytes));
  assert.equal(received.transfer, undefined); assert.equal(received.authorization, undefined);
});

test("CLI can force a prebuilt ZIP containing package.json to static, matching MCP kind", async t => {
  const root = await mkdtemp(join(tmpdir(), "flumen-static-kind-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archive = join(root, "prebuilt.zip");
  await fixtureZip(archive, { "index.html": '<script src="dist/game.js"></script>', "package.json": '{"scripts":{"build":"esbuild game.js --outdir=dist"}}', "dist/game.js": "document.body.textContent='ready';" });
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    calls.push(JSON.parse(Buffer.concat(chunks)));
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ gameId: "game_static_kind", status: "ready", editorUrl: "https://example.test/draft" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const cli = new URL("../packages/games-publish/src/cli.ts", import.meta.url).pathname;
  const env = { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "test-token" };
  const run = args => promisify(execFile)(process.execPath, ["--import", "tsx", cli, "games", "upload", "--archive", archive, "--title", "Static fixture", "--no-open", ...args], { env, timeout: 10000 });
  await run(["--kind", "static"]); assert.equal(calls[0].kind, "static");
  await run([]); assert.equal(calls[1].kind, "source", "automatic detection remains compatible");
  await assert.rejects(run(["--kind", "invalid"]), /Kind must be static or source/);
  assert.equal(calls.length, 2);
});

test("direct uploads notify the API immediately with the exact generation before polling", async t => {
  const calls = []; let requestKey, completed = false;
  const completePath = "/api/games-upload/games/game_notify/publish/complete";
  const server = createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks); calls.push({ method: req.method, path: req.url, authorization: req.headers.authorization });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/games-upload/publish") {
      requestKey = JSON.parse(body).requestKey;
      res.end(JSON.stringify({ gameId: "game_notify", generation: 7, requestKey, status: "uploading", upload: { direct: true, completePath, url: `http://127.0.0.1:${server.address().port}/object.zip` } }));
    } else if (req.url === completePath) {
      assert.deepEqual(JSON.parse(body), { generation: 7 }); completed = true; res.end("{}");
    } else if (req.method === "PUT") res.end("{}");
    else {
      assert.equal(completed, true);
      res.end(JSON.stringify({ gameId: "game_notify", requestKey, status: "ready", editorUrl: "https://example.test/draft" }));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const root = await mkdtemp(join(tmpdir(), "flumen-upload-notify-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "index.html"), "<h1>Notify</h1>");
  await promisify(execFile)(process.execPath, ["--import", "tsx", new URL("../packages/games-publish/src/cli.ts", import.meta.url).pathname, "games", "upload", "--dir", root, "--title", "Notify fixture", "--no-open"], { env: { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "private-flumen-token" }, timeout: 10000 });
  assert.deepEqual(calls.map(c => c.method), ["POST", "PUT", "POST", "GET"]);
  assert.equal(calls[1].authorization, undefined);
  assert.equal(calls[2].authorization, "Bearer private-flumen-token");
});

test("CLI publication requires a reviewed version, returns the public URL, and never retries changed drafts", async t => {
  const calls = [];
  let changed = false;
  const server = createServer(async (req, res) => {
    let raw = ""; for await (const chunk of req) raw += chunk;
    calls.push({ path: req.url, method: req.method, body: JSON.parse(raw || "{}") });
    res.writeHead(changed ? 409 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(changed ? { error: "draft_conflict" } : { gameId: "game_abc", publicUrl: "https://example.com/worlds/game_abc/garden" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { ...process.env, FLUMEN_API_URL: `http://127.0.0.1:${server.address().port}`, FLUMEN_TOKEN: "test-token" };
  const cli = new URL("../packages/games-publish/src/cli.ts", import.meta.url).pathname;
  const run = args => promisify(execFile)(process.execPath, ["--import", "tsx", cli, "games", "publish", "game_abc", ...args], { env, timeout: 10000 });
  for (const args of [[], ["--version", "0"], ["--version", "1.5"]]) await assert.rejects(run(args), /reviewed draft version/);
  assert.equal(calls.length, 0);
  const { stdout } = await run(["--version", "4"]);
  assert.equal(JSON.parse(stdout).publicUrl, "https://example.com/worlds/game_abc/garden");
  assert.deepEqual(calls, [{ path: "/api/games-upload/games/game_abc/draft/publish", method: "POST", body: { version: 4 } }]);
  changed = true;
  await assert.rejects(run(["--version", "4"]), /draft_conflict/);
  assert.equal(calls.length, 2, "a conflict cannot silently select or publish a newer draft");
});
