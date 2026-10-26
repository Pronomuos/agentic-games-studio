import { z } from "zod";
import { GAMES_UPLOAD_SCOPES, CLI_USER_AGENT } from "./constants.js";
import { gamesUploadResourceUrl, oauthIssuer, resolveCliClientId } from "./auth-config.js";

const AuthorizationServerMetadata = z.object({
  issuer: z.string().url(),
  device_authorization_endpoint: z.string().url().optional(),
  token_endpoint: z.string().url(),
  revocation_endpoint: z.string().url().optional(),
});

const DeviceAuthorization = z.object({
  device_code: z.string(),
  user_code: z.string(),
  verification_uri: z.string().url(),
  verification_uri_complete: z.string().url().optional(),
  expires_in: z.number(),
  interval: z.number().optional(),
});

const TokenSet = z.object({
  access_token: z.string(),
  refresh_token: z.string().optional(),
  expires_in: z.number().optional(),
  scope: z.string().optional(),
  token_type: z.string().optional(),
});

const OAuthErrorBody = z.object({
  error: z.string().optional(),
  error_description: z.string().optional(),
});

export type OAuthMetadata = z.infer<typeof AuthorizationServerMetadata>;

/** RFC 8414 — Better Auth oauth-provider serves this document (not OIDC openid-configuration). */
function authorizationServerMetadataUrl(apiOrigin: string) {
  return `${apiOrigin.replace(/\/$/, "")}/.well-known/oauth-authorization-server`;
}

export async function fetchAuthorizationServerMetadata(apiOrigin: string): Promise<OAuthMetadata> {
  const response = await oauthFetch(authorizationServerMetadataUrl(apiOrigin), {
    headers: { Accept: "application/json", "User-Agent": CLI_USER_AGENT },
  });
  const json = await response.json();
  if (!response.ok) {
    throw new Error(`OAuth discovery failed (${response.status}): ${JSON.stringify(json)}`);
  }
  const parsed = AuthorizationServerMetadata.safeParse(json);
  if (!parsed.success) {
    throw new Error(`Invalid OAuth metadata: ${parsed.error.message}`);
  }
  const metadata = parsed.data;
  if (!metadata.device_authorization_endpoint) {
    throw new Error("OAuth metadata missing device_authorization_endpoint");
  }
  return metadata;
}

async function registerDynamicClient(_apiOrigin: string) {
  const issuer = oauthIssuer();
  const response = await oauthFetch(`${issuer}/oauth2/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": CLI_USER_AGENT },
    body: JSON.stringify({
      client_name: "Flumen Publish (dev DCR)",
      application_type: "native",
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "urn:ietf:params:oauth:grant-type:device_code", "refresh_token"],
      response_types: ["code"],
      redirect_uris: ["http://127.0.0.1/callback"],
      scope: GAMES_UPLOAD_SCOPES.join(" "),
    }),
  });
  const data = await response.json() as { client_id?: string; error?: string; error_description?: string };
  if (!response.ok || !data.client_id) {
    throw new Error(data.error_description ?? data.error ?? "oauth_client_registration_failed");
  }
  return data.client_id;
}

export async function resolveOAuthClientId(apiOrigin: string) {
  if (process.env.FLUMEN_CLI_ALLOW_DCR === "1") {
    return registerDynamicClient(apiOrigin);
  }
  return resolveCliClientId();
}

export async function deviceAuthorizationRequest(metadata: OAuthMetadata, clientId: string, resource: string) {
  const endpoint = metadata.device_authorization_endpoint!;
  const body = new URLSearchParams({
    client_id: clientId,
    scope: GAMES_UPLOAD_SCOPES.join(" "),
    resource,
  });
  const response = await oauthFetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": CLI_USER_AGENT,
    },
    body,
  });
  const json = await response.json();
  if (!response.ok) {
    const err = OAuthErrorBody.safeParse(json);
    throw new Error(err.success ? (err.data.error_description ?? err.data.error) : `device_code_failed (${response.status})`);
  }
  const parsed = DeviceAuthorization.safeParse(json);
  if (!parsed.success) throw new Error(`Invalid device authorization response: ${parsed.error.message}`);
  return parsed.data;
}

export async function deviceAccessTokenRequest(
  metadata: OAuthMetadata,
  clientId: string,
  deviceCode: string,
  resource: string,
) {
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
    client_id: clientId,
    resource,
  });
  const response = await oauthFetch(metadata.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": CLI_USER_AGENT,
    },
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const json = await response.json();
  if (!response.ok) {
    const err = OAuthErrorBody.safeParse(json);
    return { ok: false as const, error: err.success ? (err.data.error ?? "oauth_error") : "oauth_error", description: err.success ? err.data.error_description : undefined };
  }
  const parsed = TokenSet.safeParse(json);
  if (!parsed.success) throw new Error(`Invalid token response: ${parsed.error.message}`);
  return { ok: true as const, tokens: parsed.data };
}

export async function refreshAccessToken(metadata: OAuthMetadata, clientId: string, refreshToken: string, resource: string) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
    resource,
  });
  const response = await oauthFetch(metadata.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": CLI_USER_AGENT,
    },
    body,
  });
  const json = await response.json();
  if (!response.ok) {
    const err = OAuthErrorBody.safeParse(json);
    throw new Error(err.success ? (err.data.error_description ?? err.data.error ?? "refresh_failed") : "refresh_failed");
  }
  const parsed = TokenSet.safeParse(json);
  if (!parsed.success) throw new Error(`Invalid refresh response: ${parsed.error.message}`);
  return parsed.data;
}

export async function revokeToken(metadata: OAuthMetadata, clientId: string, token: string) {
  if (!metadata.revocation_endpoint) return;
  const body = new URLSearchParams({ token, client_id: clientId });
  await oauthFetch(metadata.revocation_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "User-Agent": CLI_USER_AGENT,
    },
    body,
  }).catch(() => undefined);
}

export async function pollDeviceToken(
  metadata: OAuthMetadata,
  clientId: string,
  deviceCode: string,
  resource: string,
  options: { expiresIn: number; intervalSec: number },
) {
  let intervalMs = Math.max(2000, (options.intervalSec || 5) * 1000);
  const deadline = Date.now() + options.expiresIn * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    let result;
    try {
      result = await deviceAccessTokenRequest(metadata, clientId, deviceCode, resource);
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") {
        intervalMs *= 2;
        continue;
      }
      throw error;
    }
    if (result.ok) return result.tokens;
    if (result.error === "authorization_pending") continue;
    if (result.error === "slow_down") {
      intervalMs += 5000;
      continue;
    }
    throw new Error(result.description ?? result.error);
  }
  throw new Error("device_login_timed_out");
}

export { gamesUploadResourceUrl };

/** A single hung metadata/token request must not outlive device grant expiry. */
function oauthFetch(input: string | URL, init: RequestInit = {}) {
  return fetch(input, { ...init, signal: init.signal ?? AbortSignal.timeout(30_000) });
}
