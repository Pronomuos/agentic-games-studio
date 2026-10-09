import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { requestToResourceInput, verifyAccessTokenRequest } from "better-auth/oauth2";
import { gamesUploadClients, type PlatformDb } from "@flumen/platform-db";
import { productUserFromAuthUserId } from "./auth.js";
import { authIssuer } from "./auth-forward.js";
import { canonicalGamesUploadResourceUrl, gamesUploadResourceIdentifiers } from "./games-upload-resource.js";
import { env } from "./env.js";
import { id } from "./ids.js";

const GAMES_UPLOAD_SCOPES = ["games:read", "games:write", "games:publish"] as const;
export type GamesUploadScope = typeof GAMES_UPLOAD_SCOPES[number];

function bearer(request: FastifyRequest) {
  return /^Bearer\s+(.+)$/i.exec(request.headers.authorization ?? "")?.[1] ?? null;
}

function scopeList(payload: { scope?: unknown }) {
  const raw = payload.scope;
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean);
  if (Array.isArray(raw)) return raw.map(String);
  return [];
}

function hasScope(scopes: string[], required: GamesUploadScope) {
  return scopes.includes(required);
}

async function ensureOAuthClient(db: PlatformDb, input: {
  userId: string;
  oauthClientId: string;
  clientName: string;
  scopes: string[];
}) {
  const allowedScopes = input.scopes.filter((s): s is GamesUploadScope => GAMES_UPLOAD_SCOPES.includes(s as GamesUploadScope));
  const scopes = allowedScopes.length ? allowedScopes : [...GAMES_UPLOAD_SCOPES];
  const name = input.clientName.slice(0, 80) || "Flumen Publish";
  const existing = await db.query.gamesUploadClients.findFirst({
    where: and(
      eq(gamesUploadClients.userId, input.userId),
      eq(gamesUploadClients.oauthClientId, input.oauthClientId),
    ),
  });
  if (existing) {
    const [updated] = await db.update(gamesUploadClients).set({
      revokedAt: null,
      name,
      scopes,
      lastUsedAt: new Date(),
    }).where(eq(gamesUploadClients.id, existing.id)).returning();
    return updated!;
  }
  const [created] = await db.insert(gamesUploadClients).values({
    id: id("dev"),
    userId: input.userId,
    name,
    oauthClientId: input.oauthClientId,
    scopes,
  }).returning();
  return created!;
}

export async function verifyGamesUploadAccessToken(request: FastifyRequest, db: PlatformDb) {
  const token = bearer(request);
  if (!token) return null;
  const issuer = authIssuer();
  const audience = gamesUploadResourceIdentifiers();
  let payload: { sub?: unknown; scope?: unknown; client_id?: unknown; azp?: unknown; client_name?: unknown };
  try {
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(key, value);
      else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
    }
    if (!headers.has("resource")) headers.set("Resource", canonicalGamesUploadResourceUrl());
    const apiOrigin = env.webPublicUrl.replace(/\/$/, "");
    const webRequest = new Request(new URL(request.url, `${apiOrigin}/`), { method: request.method, headers });
    payload = await verifyAccessTokenRequest(
      requestToResourceInput(webRequest),
      {
        verifyOptions: { issuer, audience: audience[0]! },
        jwksUrl: `${issuer}/jwks`,
      },
    );
  } catch {
    return null;
  }
  const authUserId = String(payload.sub ?? "");
  if (!authUserId) return null;
  const productUser = await productUserFromAuthUserId(db, authUserId);
  if (!productUser) return null;
  const scopes = scopeList(payload);
  const oauthClientId = String(payload.client_id ?? payload.azp ?? "oauth-client");
  const device = await ensureOAuthClient(db, {
    userId: productUser.id,
    oauthClientId,
    clientName: String(payload.client_name ?? oauthClientId),
    scopes,
  });
  await db.update(gamesUploadClients).set({ lastUsedAt: new Date() }).where(eq(gamesUploadClients.id, device.id));
  return { device, scopes, token, payload };
}

export async function gamesUploadClient(request: FastifyRequest, db: PlatformDb, scope: GamesUploadScope) {
  const oauth = await verifyGamesUploadAccessToken(request, db);
  if (!oauth) return null;
  if (!hasScope(oauth.scopes, scope)) return null;
  return oauth.device;
}

export { GAMES_UPLOAD_SCOPES };
