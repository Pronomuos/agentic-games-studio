import { and, eq } from "drizzle-orm";
import {
  oauthClientResources,
  oauthClients,
  oauthResources,
  type PlatformDb,
} from "@flumen/platform-db";
import { canonicalGamesUploadResourceUrl } from "./games-upload-resource.js";
import { env } from "./env.js";
import { id } from "./ids.js";

const CLI_GRANT_TYPES = [
  "authorization_code",
  "urn:ietf:params:oauth:grant-type:device_code",
  "refresh_token",
];

const CLI_SCOPES = ["games:read", "games:write", "games:publish", "offline_access"];

export async function ensureFlumenCliOAuthClient(db: PlatformDb) {
  const publicClientId = env.cliOAuthClientId;
  const resourceIdentifier = canonicalGamesUploadResourceUrl();

  let client = await db.query.oauthClients.findFirst({ where: eq(oauthClients.clientId, publicClientId) });
  if (!client) {
    [client] = await db.insert(oauthClients).values({
      id: id("oauth"),
      clientId: publicClientId,
      name: "Flumen Publish",
      redirectUris: ["http://127.0.0.1/callback"],
      tokenEndpointAuthMethod: "none",
      applicationType: "native",
      grantTypes: CLI_GRANT_TYPES,
      responseTypes: ["code"],
      scopes: CLI_SCOPES,
      requirePKCE: true,
      disabled: false,
    }).returning();
  }

  let resource = await db.query.oauthResources.findFirst({
    where: eq(oauthResources.identifier, resourceIdentifier),
  });
  if (!resource) {
    [resource] = await db.insert(oauthResources).values({
      id: id("oauth"),
      identifier: resourceIdentifier,
      name: "Flumen Games Upload",
      allowedScopes: [...CLI_SCOPES],
      disabled: false,
    }).returning();
  }

  // Better Auth join table uses public client_id + resource identifier (see oauth2/register), not internal UUID FKs.
  await db.delete(oauthClientResources).where(eq(oauthClientResources.clientId, client.id));

  const linked = await db.query.oauthClientResources.findFirst({
    where: and(
      eq(oauthClientResources.clientId, publicClientId),
      eq(oauthClientResources.resourceId, resourceIdentifier),
    ),
  });
  if (!linked) {
    await db.insert(oauthClientResources).values({
      id: id("oauth"),
      clientId: publicClientId,
      resourceId: resourceIdentifier,
    });
  }

  return client;
}
