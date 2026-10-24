import { and, eq, isNull } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { requestToResourceInput, verifyAccessTokenRequest } from "better-auth/oauth2";
import { gamesUploadClients, oauthClients, type PlatformDb } from "@flumen/platform-db";
import { productUserFromAuthUserId } from "./auth.js";
import { authIssuer } from "./auth-forward.js";
import { canonicalGamesUploadResourceUrl } from "./games-upload-resource.js";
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
  const scopes = allowedScopes;
  const name = input.clientName.slice(0, 80) || "Flumen Publish";
  const existing = await db.query.gamesUploadClients.findFirst({
    where: and(
      eq(gamesUploadClients.userId, input.userId),
      eq(gamesUploadClients.oauthClientId, input.oauthClientId),
    ),
  });
  if (existing?.revokedAt) return null;
  if (existing) {
    const [updated] = await db.update(gamesUploadClients).set({
      name,
      scopes,
      lastUsedAt: new Date(),
    }).where(and(eq(gamesUploadClients.id, existing.id), isNull(gamesUploadClients.revokedAt))).returning();
    return updated ?? null;
  }
  const [created] = await db.insert(gamesUploadClients).values({
    id: id("dev"),
    userId: input.userId,
    name,
    oauthClientId: input.oauthClientId,
    scopes,
  }).onConflictDoNothing().returning();
  if (created) return created;
  const concurrent = await db.query.gamesUploadClients.findFirst({ where: and(eq(gamesUploadClients.userId, input.userId), eq(gamesUploadClients.oauthClientId, input.oauthClientId)) });
  return concurrent && !concurrent.revokedAt ? concurrent : null;
}

export async function verifyResourceAccessToken(request: FastifyRequest, db: PlatformDb, audience: string) {
  const token = bearer(request);
  if (!token) return null;
  const issuer = authIssuer();
  let payload: { sub?: unknown; scope?: unknown; client_id?: unknown; azp?: unknown; client_name?: unknown };
  try {
    const headers = new Headers();
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(key, value);
      else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
    }
    headers.set("Resource", audience);
    const apiOrigin = env.webPublicUrl.replace(/\/$/, "");
    const webRequest = new Request(new URL(request.url, `${apiOrigin}/`), { method: request.method, headers });
    payload = await verifyAccessTokenRequest(
      requestToResourceInput(webRequest),
      {
        verifyOptions: { issuer, audience },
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
  const oauthClientId = String(payload.client_id ?? payload.azp ?? "");
  if (!oauthClientId) return null;
  const client = await db.query.oauthClients.findFirst({ where: eq(oauthClients.clientId, oauthClientId) });
  if (!client || client.disabled) return null;
  const device = await ensureOAuthClient(db, {
    userId: productUser.id,
    oauthClientId,
    clientName: client.name ?? String(payload.client_name ?? oauthClientId),
    scopes,
  });
  if (!device) return null;
  return { device, scopes, token, payload };
}

export function verifyGamesUploadAccessToken(request: FastifyRequest, db: PlatformDb) {
  return verifyResourceAccessToken(request, db, canonicalGamesUploadResourceUrl());
}

export async function gamesUploadClient(request: FastifyRequest, db: PlatformDb, scope: GamesUploadScope) {
  const oauth = await verifyGamesUploadAccessToken(request, db);
  if (!oauth) return null;
  if (!hasScope(oauth.scopes, scope)) return null;
  return oauth.device;
}

export { GAMES_UPLOAD_SCOPES };
