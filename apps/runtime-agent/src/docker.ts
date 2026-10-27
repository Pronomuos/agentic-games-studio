import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout } from "node:timers/promises";
import type { DesiredServer, ServerProcess } from "./types.js";

const execute = promisify(execFile);
type LaunchStage = "bundle_download" | "bundle_extract" | "image_build" | "network_setup" | "container_create" | "container_start" | "health_check";
export async function docker(args: string[], timeout = 30_000) {
  const result = await execute("docker", args, { timeout, maxBuffer: 4 * 1024 * 1024 });
  return (result.stdout + (args[0] === "logs" ? result.stderr : "")).trim();
}
export async function assertRuntime() {
  const info = JSON.parse(await docker(["info", "--format", "{{json .}}"]));
  if (info.OSType !== "linux" || !info.Runtimes?.runsc) throw new Error("Linux Docker with runsc is required; no unsandboxed fallback");
  await execute("iptables", ["-C", "INPUT", "-i", "fg+", "-j", "DROP"]);
  await execute("iptables", ["-C", "DOCKER-USER", "-i", "fg+", "-j", "FLUMEN-EGRESS"]);
}
export function serverName(id: string) { return `flumen-${id}`; }
export async function stopServer(target: ServerProcess) {
  for (const socket of target.sockets) {
    // A WebSocket close frame carrying 1012 (service restart).
    socket.end(Buffer.from([0x88, 0x02, 0x03, 0xf4])); socket.destroy();
  }
  await docker(["rm", "-f", target.name]).catch(() => undefined);
  await docker(["network", "rm", target.bridge]).catch(() => undefined);
  await docker(["image", "rm", `flumen-runtime:${target.desired.id}`]).catch(() => undefined);
}
export async function launchServer(desired: DesiredServer, dataRoot: string): Promise<ServerProcess> {
  if (!/^srv_game_[a-f0-9]+_\d+$/.test(desired.id) || !/^game_[a-f0-9]+$/.test(desired.gameId) || !/^[a-f0-9]{64}$/.test(desired.sha256)) throw new Error("invalid_runtime_assignment");
  const name = serverName(desired.id), bridge = `fg${createHash("sha256").update(desired.id).digest("hex").slice(0, 10)}`;
  const context = join(dataRoot, desired.id);
  await rm(context, { recursive: true, force: true }); await mkdir(join(context, "app"), { recursive: true }); await chmod(context, 0o700);
  const target: ServerProcess = { desired, name, bridge, port: 0, lastActivity: Date.now(), sockets: new Set(), state: "starting", logs: "", startedAt: Date.now() };
  let stage: LaunchStage = "bundle_download";
  try {
    const response = await fetch(desired.bundleUrl, { signal: AbortSignal.timeout(60_000), redirect: "error" });
    if (!response.ok || !response.body) throw new Error("server_bundle_download_failed");
    const chunks: Uint8Array[] = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 512 * 1024 * 1024) throw new Error("server_bundle_limit"); chunks.push(chunk); }
    const body = Buffer.concat(chunks);
    if (createHash("sha256").update(body).digest("hex") !== desired.sha256) throw new Error("server_bundle_checksum_mismatch");
    await writeFile(join(context, "bundle.tar.gz"), body, { mode: 0o600 });
    stage = "bundle_extract";
    await execute("python3", [fileURLToPath(new URL("./extract.py", import.meta.url)), join(context, "bundle.tar.gz"), join(context, "app")], { timeout: 60_000, maxBuffer: 1024 * 1024 });
    const base = process.env.RUNTIME_NODE_IMAGE ?? "node:24-bookworm-slim";
    if (!/^node:24-bookworm-slim(?:@sha256:[a-f0-9]{64})?$/.test(base)) throw new Error("invalid_trusted_node_image");
    await writeFile(join(context, "Dockerfile"), `FROM ${base}\nWORKDIR /app\nCOPY --chown=65532:65532 app/ /app/\nUSER 65532:65532\nENV NODE_ENV=production PORT=8080 HOME=/tmp\n`);
    stage = "image_build";
    await docker(["build", "--network=none", "--label", "flumen.runtime=true", "-t", `flumen-runtime:${desired.id}`, context], 120_000);
    await docker(["rm", "-f", name]).catch(() => undefined);
    await docker(["network", "rm", bridge]).catch(() => undefined);
    stage = "network_setup";
    await docker(["network", "create", "--opt", `com.docker.network.bridge.name=${bridge}`, "--label", "flumen.runtime=true", bridge]);
    // Per-bridge policing also limits direct connections to external databases/APIs.
    await execute("tc", ["qdisc", "replace", "dev", bridge, "root", "tbf", "rate", "10mbit", "burst", "256kb", "latency", "100ms"]);
    await execute("tc", ["qdisc", "add", "dev", bridge, "handle", "ffff:", "ingress"]);
    await execute("tc", ["filter", "add", "dev", bridge, "parent", "ffff:", "protocol", "all", "u32", "match", "u32", "0", "0", "police", "rate", "10mbit", "burst", "256k", "drop", "flowid", ":1"]);
    stage = "container_create";
    const secretArgs: string[] = [];
    for (const [key, value] of Object.entries(desired.secrets)) {
      if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(key) || /^(?:PORT$|NODE_|FLUMEN_|PATH$|HOME$|LD_|NPM_)/.test(key) || value.includes("\0")) throw new Error("invalid_runtime_secret");
      secretArgs.push("--env", `${key}=${value}`);
    }
    await docker(["create", "--name", name, "--label", "flumen.runtime=true", "--runtime=runsc", "--cpus=0.5", "--memory=512m", "--memory-swap=512m", "--pids-limit=128", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=65532:65532", "--read-only", "--tmpfs=/tmp:rw,noexec,nosuid,size=64m", "--network", bridge, "--publish", "127.0.0.1::8080", "--log-opt=max-size=1m", "--log-opt=max-file=2", ...secretArgs, `flumen-runtime:${desired.id}`, "/bin/sh", "-c", desired.startCommand]);
    stage = "container_start";
    await docker(["start", name]);
    const info = JSON.parse(await docker(["inspect", name]));
    target.port = Number(info[0].NetworkSettings.Ports["8080/tcp"][0].HostPort);
    stage = "health_check";
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const health = await fetch(`http://127.0.0.1:${target.port}${desired.healthPath}`, { signal: AbortSignal.timeout(1000), redirect: "error" });
        await health.body?.cancel();
        if (health.status === 200) { target.state = "running"; target.lastActivity = Date.now(); return target; }
      } catch { /* The server may still be booting. */ }
      if ((await docker(["inspect", "--format", "{{.State.Running}}", name])) !== "true") throw new Error("server_exited_before_ready");
      await setTimeout(1000);
    }
    throw new Error("server_health_timeout");
  } catch (error) {
    target.logs = await docker(["logs", "--since", "720h", "--tail", "100", name]).catch(() => "");
    await stopServer(target);
    // execFile messages/stderr may contain secret-bearing argv or signed URLs.
    const message = error instanceof Error ? error.message : "server_start_failed";
    const stderr = typeof (error as { stderr?: unknown })?.stderr === "string" ? (error as { stderr: string }).stderr : "";
    const readOnly = /read-only file system|\bEROFS\b/i.test(stderr);
    const code = /^[a-z_]+$/.test(message) ? message : readOnly ? "runtime_filesystem_readonly" : `server_${stage}_failed`;
    const diagnostic = `Runtime stage: ${stage}. ${readOnly ? "A required host directory is read-only. Check the runtime service's writable state and Docker configuration directories." : `Failure: ${code}.`}`;
    throw Object.assign(new Error(code), { runtimeLogs: `${diagnostic}\n${target.logs}`.slice(-32_768) });
  } finally { await rm(context, { recursive: true, force: true }); }
}
