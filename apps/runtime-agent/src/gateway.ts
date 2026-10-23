import { createServer, request as upstreamRequest, type IncomingMessage, type ServerResponse, type IncomingHttpHeaders } from "node:http";
import type { Duplex } from "node:stream";
import type { ServerProcess } from "./types.js";

function headers(source: IncomingHttpHeaders) {
  const result = { ...source };
  for (const name of Object.keys(result)) if (["cookie", "set-cookie", "proxy-authorization"].includes(name) || name.startsWith("x-forwarded-") || name.startsWith("x-flumen-")) delete result[name];
  return result;
}
export function runtimeRoute(url: string) {
  const match = /^\/games\/(game_[a-f0-9]+)\/(srv_game_[a-f0-9]+_\d+)(\/.*)?$/.exec(url.split("?", 1)[0] ?? "");
  if (!match) return null;
  return { gameId: match[1], id: match[2], path: (match[3] || "/") + (url.includes("?") ? url.slice(url.indexOf("?")) : "") };
}
export function createGateway(servers: Map<string, ServerProcess>, apiUrl: string, isServing = () => true) {
  const attempts = new Map<string, { count: number; until: number }>();
  function allowed(req: IncomingMessage, id: string) {
    const client = (req.headers["x-forwarded-for"]?.toString().split(",").at(-1)?.trim() || req.socket.remoteAddress);
    const key = `${client}:${id}`;
    const now = Date.now();
    if (attempts.size > 10000) for (const [key, value] of attempts) if (value.until < now) attempts.delete(key);
    if (attempts.size > 20000) return false;
    const current = attempts.get(key);
    if (!current || current.until < now) { attempts.set(key, { count: 1, until: now + 60_000 }); return true; }
    return ++current.count <= 600;
  }
  function json(res: ServerResponse, code: number, value: unknown) { res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }); res.end(JSON.stringify(value)); }
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    if (req.url === "/health") { json(res, isServing() ? 200 : 503, { ok: isServing() }); return; }
    const route = runtimeRoute(req.url ?? "");
    if (!route) { json(res, 404, { error: "not_found" }); return; }
    if (!allowed(req, route.id)) { json(res, 429, { error: "rate_limit_exceeded" }); return; }
    if (route.path === "/__wake" && req.method === "POST") {
      req.resume();
      try {
        const response = await fetch(`${apiUrl}/api/games/${route.gameId}/server/wake`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId: route.id }), signal: AbortSignal.timeout(10_000) });
        json(res, response.status, await response.json());
      } catch { json(res, 503, { error: "runtime_unavailable" }); }
      return;
    }
    const target = servers.get(route.id);
    if (!isServing() || !target?.desired.serving || target.state !== "running" || target.desired.gameId !== route.gameId) { json(res, 503, { error: "server_not_ready" }); return; }
    if (target.sockets.size + (target.activeRequests ?? 0) >= 64 || Number(req.headers["content-length"] ?? 0) > 1024 * 1024) { json(res, 429, { error: "server_limit_exceeded" }); return; }
    target.lastActivity = Date.now();
    target.activeRequests = (target.activeRequests ?? 0) + 1;
    let finished = false;
    const finish = () => { if (!finished) { finished = true; target.activeRequests = Math.max(0, (target.activeRequests ?? 1) - 1); target.lastActivity = Date.now(); } };
    res.once("close", finish); res.once("finish", finish);
    const forward = headers(req.headers); forward.host = `127.0.0.1:${target.port}`;
    const upstream = upstreamRequest({ host: "127.0.0.1", port: target.port, path: route.path, method: req.method, headers: forward }, response => {
      const responseHeaders = { ...response.headers, "access-control-allow-origin": "*" };
      delete responseHeaders["set-cookie"]; delete responseHeaders["access-control-allow-credentials"];
      res.writeHead(response.statusCode ?? 502, responseHeaders); response.pipe(res);
    });
    let received = 0;
    req.on("data", chunk => { received += chunk.length; target.lastActivity = Date.now(); if (received > 1024 * 1024) { upstream.destroy(); req.destroy(); } });
    upstream.setTimeout(60_000, () => upstream.destroy());
    upstream.on("error", () => { if (!res.headersSent) json(res, 502, { error: "server_unavailable" }); else res.destroy(); });
    req.on("aborted", () => upstream.destroy()); res.on("close", () => upstream.destroy()); req.pipe(upstream);
  });
  server.on("upgrade", (req, socket: Duplex, head) => {
    const route = runtimeRoute(req.url ?? ""); const target = route && servers.get(route.id);
    if (!route || !isServing() || !target || !target.desired.serving || target.state !== "running" || target.desired.gameId !== route.gameId || target.sockets.size + (target.activeRequests ?? 0) >= 64 || !allowed(req, route.id)) { socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"); return; }
    target.lastActivity = Date.now(); target.sockets.add(socket);
    socket.on("close", () => target.sockets.delete(socket)); socket.on("error", () => socket.destroy());
    const forward = headers(req.headers); forward.host = `127.0.0.1:${target.port}`;
    const upstream = upstreamRequest({ host: "127.0.0.1", port: target.port, path: route.path, headers: forward });
    upstream.setTimeout(10_000, () => upstream.destroy());
    upstream.on("upgrade", (response, remote, remoteHead) => {
      upstream.setTimeout(0);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${Object.entries(response.headers).filter(([name]) => name !== "set-cookie" && !name.startsWith("access-control-")).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(", ") : value}`).join("\r\n")}\r\n\r\n`);
      if (head.length) remote.write(head); if (remoteHead.length) socket.write(remoteHead);
      let bytes = 0, window = Date.now();
      function activity(chunk: Buffer) {
        target!.lastActivity = Date.now(); if (Date.now() - window > 1000) { window = Date.now(); bytes = 0; }
        bytes += chunk.length; if (bytes > 2 * 1024 * 1024) { remote.destroy(); socket.destroy(); }
      }
      socket.on("data", activity); remote.on("data", activity);
      socket.on("close", () => remote.destroy()); remote.on("close", () => socket.destroy()); remote.on("error", () => socket.destroy());
      socket.pipe(remote); remote.pipe(socket);
    });
    upstream.on("response", () => { socket.destroy(); upstream.destroy(); }); upstream.on("error", () => socket.destroy()); upstream.end();
  });
  return server;
}
