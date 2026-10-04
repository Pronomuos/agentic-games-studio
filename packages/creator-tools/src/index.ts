import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir, hostname, tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";

const apiUrl = (process.env.ROMAX_API_URL ?? "https://games-api.flumen.tech").replace(/\/$/, "");
const configRoot = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
const credentialFile = join(configRoot, "romax", "credentials.json");
const pendingFile = join(configRoot, "romax", "pairing.json");
const deploymentRequestsFile = join(configRoot, "romax", "deployment-requests.json");

type Credentials = { token: string; deviceId: string; apiUrl: string };
type Pending = { id: string; claimToken: string; apiUrl: string };
type DeploymentRequest = { idempotencyKey: string; deploymentId?: string };

async function readJson<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await readFile(path, "utf8")) as T; }
  catch { return null; }
}

async function savePrivate(path: string, value: unknown) {
  await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(value), { mode: 0o600 });
  await chmod(path, 0o600);
}

async function jsonRequest<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers },
  });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `Romax API error ${response.status}`);
  return data;
}

async function credentials() {
  const value = await readJson<Credentials>(credentialFile);
  if (!value || value.apiUrl !== apiUrl) throw new Error("Romax is not connected. Connect with the code shown in the Telegram Mini App.");
  return value;
}

export async function claimConnection(code: string, deviceName = hostname()) {
  const claim = await jsonRequest<Pending>("/creator/link-claims", {
    method: "POST", body: JSON.stringify({ code, deviceName }),
  });
  const pending = { id: claim.id, claimToken: claim.claimToken, apiUrl };
  await savePrivate(pendingFile, pending);
  return { status: "pending", message: "Approve this device in the Romax Telegram Mini App, then finish the connection." };
}

export async function finishConnection() {
  const pending = await readJson<Pending>(pendingFile);
  if (!pending || pending.apiUrl !== apiUrl) throw new Error("No pending Romax connection");
  const response = await jsonRequest<{ status: string; token?: string; deviceId?: string }>(
    `/creator/link-claims/${encodeURIComponent(pending.id)}`, {}, pending.claimToken,
  );
  if (response.status === "approved" && response.token && response.deviceId) {
    await savePrivate(credentialFile, { token: response.token, deviceId: response.deviceId, apiUrl });
    await rm(pendingFile, { force: true });
    return { status: "connected", deviceId: response.deviceId };
  }
  if (response.status === "expired" || response.status === "consumed") {
    await rm(pendingFile, { force: true });
    throw new Error("Pairing expired. Generate a new code in the Mini App.");
  }
  return { status: response.status, message: "Waiting for approval in the Mini App" };
}

export async function connectAndWait(code: string, deviceName?: string) {
  await claimConnection(code, deviceName);
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await finishConnection();
    if (result.status === "connected") return result;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
  }
  throw new Error("Pairing timed out. Generate a new code in the Mini App.");
}

export async function listGames() {
  return jsonRequest<Array<{ gameId: string; title: string; published: boolean }>>(
    "/creator/device-games", {}, (await credentials()).token,
  );
}

type BuildFile = { source: string; name: string; size: number };
async function collectBuildFiles(root: string) {
  const files: BuildFile[] = [];
  async function visit(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const stat = await lstat(path);
      if (stat.isSymbolicLink() || stat.nlink > 1 || (!stat.isFile() && !stat.isDirectory())) {
        throw new Error(`Forbidden link or special file: ${relative(root, path)}`);
      }
      const lower = entry.name.toLowerCase();
      if (lower.startsWith(".") || lower === "node_modules" ||
          /^(?:credentials|service-account)(?:[-_.]|$)/.test(lower) ||
          /\.(?:pem|key|p12|pfx)$/.test(lower) ||
          lower === "id_rsa" || lower === "id_ed25519") {
        throw new Error(`Forbidden build path: ${relative(root, path)}`);
      }
      if (stat.isDirectory()) await visit(path);
      else files.push({ source: path, name: relative(root, path).split(sep).join("/"), size: stat.size });
      if (files.length > 10_000) throw new Error("Build contains more than 10,000 files");
    }
  }
  await visit(root);
  files.sort((a, b) => a.name.localeCompare(b.name));
  if (!files.some((file) => file.name === "index.html")) {
    throw new Error("Web build must have index.html at its root. Pass the export directory with --dir.");
  }
  if (files.reduce((total, file) => total + file.size, 0) > 2 * 1024 ** 3) {
    throw new Error("Web build exceeds 2 GiB expanded size limit");
  }
  return files;
}

export async function packageBuild(buildDir: string) {
  const root = resolve(buildDir);
  const stat = await lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Build directory is not a regular directory");
  const files = await collectBuildFiles(root);
  const temp = await mkdtemp(join(tmpdir(), "romax-build-"));
  const archive = join(temp, "build.zip");
  const zip = new yazl.ZipFile();
  for (const file of files) {
    zip.addFile(file.source, file.name, { mtime: new Date("1980-01-01T00:00:00Z"), mode: 0o644 });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(archive));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  const sha256 = hash.digest("hex");
  const names = files.map((file) => file.name);
  const engine = names.some((name) => name.endsWith(".loader.js")) ? "unity_web"
    : names.some((name) => name.endsWith(".pck")) ? "godot_web" : "html5";
  return { archive, temp, sha256, engine, fileCount: files.length };
}

export async function deployPreview(input: { gameId: string; buildDir: string; engine?: string }) {
  const auth = await credentials();
  const build = await packageBuild(input.buildDir);
  try {
    const engine = input.engine ?? build.engine;
    const requestKey = `${apiUrl}:${input.gameId}:${engine}:${build.sha256}`;
    const requests = await readJson<Record<string, DeploymentRequest>>(deploymentRequestsFile) ?? {};
    const request = requests[requestKey] ?? { idempotencyKey: randomUUID() };
    requests[requestKey] = request;
    await savePrivate(deploymentRequestsFile, requests);
    const deployment = await jsonRequest<{
      deploymentId: string; status: string;
      upload?: { url: string; method: string; contentType: string; direct: boolean };
    }>("/creator/deployments", {
      method: "POST", body: JSON.stringify({
        gameId: input.gameId, engine,
        sha256: build.sha256, idempotencyKey: request.idempotencyKey,
      }),
    }, auth.token);
    request.deploymentId = deployment.deploymentId;
    await savePrivate(deploymentRequestsFile, requests);
    if (deployment.status === "ready" || deployment.status === "failed") {
      return deploymentStatus(deployment.deploymentId);
    }
    if (deployment.upload) {
      const destination = new URL(deployment.upload.url, `${apiUrl}/`);
      const upload = await fetch(destination, {
        method: "PUT",
        headers: {
          "Content-Type": "application/zip",
          ...(deployment.upload.direct ? {} : { Authorization: `Bearer ${auth.token}` }),
        },
        body: createReadStream(build.archive) as unknown as RequestInit["body"],
        duplex: "half",
      } as RequestInit);
      if (!upload.ok) throw new Error(`Upload failed (${upload.status}): ${(await upload.text()).slice(0, 300)}`);
    }
    await jsonRequest(`/creator/deployments/${encodeURIComponent(deployment.deploymentId)}/complete`, {
      method: "POST", body: "{}",
    }, auth.token);
    return { deploymentId: deployment.deploymentId, status: "uploaded", gameId: input.gameId };
  } finally {
    await rm(build.temp, { recursive: true, force: true });
  }
}

export async function deploymentStatus(deploymentId: string) {
  const result = await jsonRequest<{
    deploymentId: string; gameId: string; status: string;
    previewUrl: string | null; errorCode: string | null; errorMessage: string | null;
  }>(`/creator/deployments/${encodeURIComponent(deploymentId)}`, {}, (await credentials()).token);
  if (result.status === "ready" || result.status === "failed") {
    const requests = await readJson<Record<string, DeploymentRequest>>(deploymentRequestsFile) ?? {};
    for (const [key, request] of Object.entries(requests)) {
      if (request.deploymentId === deploymentId) delete requests[key];
    }
    await savePrivate(deploymentRequestsFile, requests);
  }
  return result;
}

export async function waitForDeployment(deploymentId: string) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const result = await deploymentStatus(deploymentId);
    if (result.status === "ready" || result.status === "failed") return result;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 2_000));
  }
  return deploymentStatus(deploymentId);
}

export function defaultDeviceName() { return basename(homedir()) + "@" + hostname(); }
