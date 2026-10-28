import type { FastifyReply, FastifyRequest } from "fastify";
import type { PlatformAuth } from "./auth.js";
import { normalizeGamesUploadResourceIdentifier } from "./games-upload-resource.js";
import { env } from "./env.js";

function normalizeOAuthResourceSearchParams(url: URL) {
  const values = url.searchParams.getAll("resource");
  if (values.length === 0) return;
  url.searchParams.delete("resource");
  for (const value of values) {
    url.searchParams.append("resource", normalizeGamesUploadResourceIdentifier(value));
  }
}

function normalizeOAuthResourceFormBody(body: string): string {
  const params = new URLSearchParams(body);
  const values = params.getAll("resource");
  if (values.length === 0) return body;
  params.delete("resource");
  for (const value of values) {
    params.append("resource", normalizeGamesUploadResourceIdentifier(value));
  }
  return params.toString();
}

export function buildAuthRequestHeaders(request: FastifyRequest) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  // Overwrite any caller-provided header with Fastify's trusted-proxy result.
  headers.set("x-flumen-client-ip", request.ip);
  return headers;
}

export function authRequestBody(request: FastifyRequest): string | Uint8Array | undefined {
  if (request.method === "GET" || request.method === "HEAD") return undefined;
  if (typeof request.body === "string" || request.body instanceof Uint8Array) return request.body;
  if (request.body === undefined || request.body === null) return undefined;
  const contentType = String(request.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
  if (contentType === "application/x-www-form-urlencoded") {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(request.body as Record<string, unknown>)) {
      if (value === undefined || value === null) continue;
      params.set(key, typeof value === "string" ? value : String(value));
    }
    const serialized = params.toString();
    return request.url.includes("/oauth2/token") ? normalizeOAuthResourceFormBody(serialized) : serialized;
  }
  return JSON.stringify(request.body);
}

export async function forwardAuthHandler(
  request: FastifyRequest,
  reply: FastifyReply,
  auth: PlatformAuth,
  absoluteUrl: string,
) {
  const url = new URL(absoluteUrl);
  if (url.pathname.includes("/oauth2/")) normalizeOAuthResourceSearchParams(url);
  const headers = buildAuthRequestHeaders(request);
  const body = authRequestBody(request);
  const response = await auth.handler(new Request(url, { method: request.method, headers, body }));
  reply.code(response.status);
  response.headers.forEach((value, key) => { if (key.toLowerCase() !== "set-cookie") reply.header(key, value); });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) reply.header("set-cookie", cookies);
  const text = response.body ? await response.text() : null;
  return reply.send(text);
}

export function authIssuer() {
  return `${env.apiPublicUrl.replace(/\/$/, "")}/api/auth`;
}

export function gamesUploadResourceUrl() {
  return env.gamesUploadResourceUrl.replace(/\/$/, "");
}
