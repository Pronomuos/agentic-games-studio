import { mkdir } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { createGateway } from "./gateway.js";
import { assertRuntime, docker, launchServer, serverName, stopServer } from "./docker.js";
import type { DesiredServer, ServerProcess } from "./types.js";

const apiUrl = (process.env.RUNTIME_API_URL ?? "").replace(/\/$/, "");
const publicUrl = process.env.RUNTIME_PUBLIC_URL ?? `https://${process.env.RUNTIME_DOMAIN ?? "runtime-games.flumen.tech"}`;
const token = process.env.RUNTIME_NODE_TOKEN ?? "";
const nodeId = process.env.RUNTIME_NODE_ID ?? "runtime-1";
const dataRoot = process.env.RUNTIME_DATA_ROOT ?? "/var/lib/flumen-runtime";
if (!apiUrl || token.length < 32 || !/^[a-z0-9-]{1,64}$/.test(nodeId)) throw new Error("Invalid runtime agent configuration");
await assertRuntime(); await mkdir(dataRoot, { recursive: true, mode: 0o700 });
// Processes surviving a host-agent restart have no trustworthy connection accounting. Reconcile from scratch.
for (const id of (await docker(["ps", "-aq", "--filter", "label=flumen.runtime=true"])).split("\n").filter(Boolean)) await docker(["rm", "-f", id]);
for (const id of (await docker(["network", "ls", "-q", "--filter", "label=flumen.runtime=true"])).split("\n").filter(Boolean)) await docker(["network", "rm", id]);
const servers = new Map<string, ServerProcess>();
const pending = new Map<string, Promise<void>>();
let latest = new Map<string, DesiredServer>();
const failures = new Map<string, { times: number[]; nonce: number; error: string; logs: string }>();
let leaseUntil = 0, stopping = false;
const gateway = createGateway(servers, apiUrl, () => leaseUntil > Date.now() && !stopping);
gateway.listen(Number(process.env.RUNTIME_GATEWAY_PORT ?? 3300), "127.0.0.1");
process.on("SIGTERM", () => { stopping = true; }); process.on("SIGINT", () => { stopping = true; });
while (!stopping) {
  try {
    const reports: Record<string, unknown>[] = [];
    for (const target of servers.values()) {
      const running = await docker(["inspect", "--format", "{{.State.Running}}", target.name]).catch(() => "false");
      target.logs = await docker(["logs", "--since", "720h", "--tail", "100", target.name]).catch(() => "");
      const stats = await docker(["stats", "--no-stream", "--format", "{{json .}}", target.name]).then(value => JSON.parse(value)).catch(() => null);
      target.metrics = { connections: target.sockets.size + (target.activeRequests ?? 0), cpuPercent: stats ? parseFloat(stats.CPUPerc) || 0 : 0, memoryMiB: stats ? (() => { const match = /^([\d.]+)([A-Za-z]+)/.exec(stats.MemUsage); return match ? Number(match[1]) * (match[2] === "GiB" ? 1024 : match[2] === "KiB" ? 1 / 1024 : 1) : 0; })() : 0 };
      if (running === "true") {
        try {
          const health = await fetch(`http://127.0.0.1:${target.port}${target.desired.healthPath}`, { signal: AbortSignal.timeout(1000), redirect: "error" });
          await health.body?.cancel();
          target.healthFailures = health.status === 200 ? 0 : (target.healthFailures ?? 0) + 1;
        } catch { target.healthFailures = (target.healthFailures ?? 0) + 1; }
      }
      if (running !== "true" || (target.healthFailures ?? 0) >= 3) {
        const failure = failures.get(target.desired.id) ?? { times: [], nonce: target.desired.restartNonce, error: "server_crashed", logs: "" };
        failure.times = [...failure.times.filter(time => Date.now() - time < 600_000), Date.now()]; failure.logs = target.logs; failure.error = "server_crashed"; failures.set(target.desired.id, failure);
        await stopServer(target); servers.delete(target.desired.id);
        continue;
      }
      reports.push({ id: target.desired.id, state: target.state, serving: target.desired.serving, logs: target.logs.slice(-32_768), metrics: target.metrics, lastActivity: target.lastActivity, idle: (target.desired.active ?? target.desired.serving) && target.sockets.size === 0 && !target.activeRequests && Date.now() - target.lastActivity > 900_000 });
    }
    for (const id of pending.keys()) reports.push({ id, state: "starting", serving: false });
    for (const [id, failure] of failures) if (!servers.has(id) && !pending.has(id)) reports.push({ id, state: failure.times.length >= 5 || !latest.get(id)?.serving ? "failed" : "starting", serving: false, error: failure.error, logs: failure.logs.slice(-32_768) });
    const response = await fetch(`${apiUrl}/internal/runtime/sync`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ nodeId, publicUrl, reports }), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error("control_plane_unavailable");
    const snapshot = await response.json() as { desired: DesiredServer[]; leaseUntil: number };
    if (!Array.isArray(snapshot.desired) || snapshot.desired.length > 6 || !Number.isFinite(snapshot.leaseUntil)) throw new Error("invalid_runtime_snapshot");
    leaseUntil = Math.min(snapshot.leaseUntil, Date.now() + 300_000);
    latest = new Map(snapshot.desired.map(value => [value.id, value]));
    const desiredIds = new Set(latest.keys());
    for (const [id, target] of servers) {
      const desired = snapshot.desired.find(value => value.id === id);
      if (!desired || desired.restartNonce !== target.desired.restartNonce) { await stopServer(target); servers.delete(id); }
      else { target.desired = desired; target.lastActivity = Math.max(target.lastActivity, desired.wakeRequestedAt); }
    }
    for (const id of failures.keys()) if (!desiredIds.has(id)) failures.delete(id);
    for (const desired of snapshot.desired) {
      if (servers.has(desired.id) || pending.has(desired.id)) continue;
      let failure = failures.get(desired.id);
      if (failure && failure.nonce !== desired.restartNonce) { failures.delete(desired.id); failure = undefined; }
      if (failure && (failure.times.length >= 5 || Date.now() - failure.times.at(-1)! < Math.min(60_000, 2000 * 2 ** failure.times.length))) continue;
      if (servers.size + pending.size >= 6 || pending.size) break;
      const task = launchServer(desired, dataRoot).then(async target => {
        const current = latest.get(desired.id);
        if (!current || current.restartNonce !== desired.restartNonce || stopping || leaseUntil < Date.now()) await stopServer(target);
        else { target.desired = current; servers.set(desired.id, target); }
      }).catch(error => {
        const previous = failures.get(desired.id);
        failures.set(desired.id, { nonce: desired.restartNonce, times: [...(previous?.times ?? []).filter(time => Date.now() - time < 600_000), Date.now()], error: error instanceof Error ? error.message : "server_start_failed", logs: (error as { runtimeLogs?: string }).runtimeLogs ?? "" });
      }).finally(() => { pending.delete(desired.id); });
      pending.set(desired.id, task);
    }
  } catch { console.error("Runtime control sync failed; retrying without exposing credentials"); }
  if (Date.now() > leaseUntil) for (const [id, target] of servers) { await stopServer(target); servers.delete(id); }
  await setTimeout(2000);
}
gateway.close();
await Promise.allSettled(pending.values());
for (const target of servers.values()) await stopServer(target);
console.log(`Runtime agent ${nodeId} stopped (${serverName(nodeId)})`);
