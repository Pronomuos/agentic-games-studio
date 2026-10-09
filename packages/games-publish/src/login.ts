import open from "open";
import { apiUrl } from "./config.js";
import { gamesUploadResourceUrl } from "./auth-config.js";
import {
  deviceAuthorizationRequest,
  fetchAuthorizationServerMetadata,
  pollDeviceToken,
  resolveOAuthClientId,
  revokeToken,
} from "./oauth.js";
import { deleteStoredCredentials, writeStoredCredentials } from "./credentials-store.js";
import { fetchAccount } from "./whoami.js";

export type LoginOptions = {
  openBrowser?: boolean;
  onStatus?: (message: string) => void;
};

export async function loginWithDeviceGrant(options: LoginOptions = {}) {
  const notify = options.onStatus ?? (() => undefined);
  const resource = gamesUploadResourceUrl();
  const metadata = await fetchAuthorizationServerMetadata(apiUrl);
  const clientId = await resolveOAuthClientId(apiUrl);
  const device = await deviceAuthorizationRequest(metadata, clientId, resource);
  const verificationUrl = device.verification_uri_complete
    ?? `${device.verification_uri}?user_code=${encodeURIComponent(device.user_code)}`;
  notify(`Visit ${verificationUrl}`);
  if (options.openBrowser !== false) {
    await open(verificationUrl).catch(() => undefined);
  }
  notify("Waiting for approval in your browser…");
  const tokens = await pollDeviceToken(metadata, clientId, device.device_code, resource, {
    expiresIn: device.expires_in,
    intervalSec: device.interval ?? 5,
  });
  const scope = (tokens.scope ?? "").split(/\s+/).filter(Boolean);
  await writeStoredCredentials({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    tokenType: tokens.token_type,
    scope,
    apiUrl,
    resource,
    clientId,
  });
  let handle: string | undefined;
  try {
    const me = await fetchAccount(tokens.access_token);
    handle = me.handle;
  } catch {
    /* whoami optional right after login */
  }
  return {
    status: "connected" as const,
    verificationUrl,
    scopes: scope,
    clientId,
    handle,
  };
}

export async function logout() {
  const { readStoredCredentials } = await import("./credentials-store.js");
  const stored = await readStoredCredentials();
  if (stored?.refreshToken) {
    try {
      const metadata = await fetchAuthorizationServerMetadata(stored.apiUrl);
      await revokeToken(metadata, stored.clientId, stored.refreshToken);
    } catch {
      /* local logout still proceeds */
    }
  }
  await deleteStoredCredentials();
  return { disconnected: true };
}

/** @deprecated use logout */
export const disconnect = logout;
