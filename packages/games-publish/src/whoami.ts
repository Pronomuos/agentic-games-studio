import { apiUrl } from "./config.js";
import { gamesUploadResourceUrl } from "./auth-config.js";
import { requireAccessToken } from "./session.js";

export type AccountInfo = {
  userId: string;
  handle: string;
  displayName: string;
  email: string;
};

export async function fetchAccount(accessToken?: string): Promise<AccountInfo> {
  const token = accessToken ?? await requireAccessToken();
  const resource = gamesUploadResourceUrl();
  const response = await fetch(`${apiUrl}/api/games-upload/me`, {
    signal: AbortSignal.timeout(30_000),
    headers: {
      Authorization: `Bearer ${token}`,
      Resource: resource,
      Accept: "application/json",
    },
  });
  const data = await response.json() as AccountInfo & { error?: string };
  if (!response.ok) throw new Error(data.error ?? `whoami failed (${response.status})`);
  return data;
}

export async function whoami(): Promise<AccountInfo> {
  return fetchAccount();
}
