import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { StoredCredentials } from "./auth-config.js";
import { authConfigPath, resolveCredStorage, type CredStorage } from "./auth-config.js";

const KEYRING_SERVICE = "com.flumen.games";

type KeyringEntry = {
  getPassword(): string | null;
  setPassword(password: string): void;
  deletePassword(): boolean;
};

type KeyringModule = { Entry: new (service: string, account: string) => KeyringEntry };

let keyringModule: KeyringModule | null | undefined;

async function getKeyringModule(): Promise<KeyringModule | null> {
  if (keyringModule !== undefined) return keyringModule;
  try {
    keyringModule = await import("@napi-rs/keyring") as KeyringModule;
  } catch {
    keyringModule = null;
  }
  return keyringModule;
}

function keyringAccount(configPath: string) {
  return `cli:${createHash("sha256").update(configPath).digest("hex").slice(0, 16)}`;
}

async function loadKeyringEntry(configPath: string): Promise<KeyringEntry | null> {
  const mod = await getKeyringModule();
  if (!mod) return null;
  return new mod.Entry(KEYRING_SERVICE, keyringAccount(configPath));
}

function hasUsableToken(value: StoredCredentials | null | undefined) {
  return Boolean(value?.accessToken && value.apiUrl);
}

async function readFileCredentials(path: string): Promise<StoredCredentials | null> {
  try {
    const raw = JSON.parse(await readFile(path, "utf8")) as StoredCredentials;
    return hasUsableToken(raw) ? raw : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    throw new CredentialStorageError();
  }
}

async function writeFileCredentials(path: string, creds: StoredCredentials) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(creds), { mode: 0o600 });
  await chmod(path, 0o600);
}

async function readKeyringCredentials(path: string): Promise<StoredCredentials | null> {
  const entry = await loadKeyringEntry(path);
  if (!entry) return null;
  const value = entry.getPassword();
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as StoredCredentials;
    return hasUsableToken(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function writeKeyringCredentials(path: string, creds: StoredCredentials) {
  const entry = await loadKeyringEntry(path);
  if (!entry) throw new Error("OS keyring unavailable");
  entry.setPassword(JSON.stringify(creds));
}

async function deleteKeyringCredentials(path: string) {
  const entry = await loadKeyringEntry(path);
  if (!entry) return;
  try { entry.deletePassword(); } catch { /* ignore */ }
}

async function effectiveStorage(mode: CredStorage): Promise<"file" | "keyring"> {
  const path = authConfigPath();
  const keyringOk = (await loadKeyringEntry(path)) !== null;
  if (mode === "file") return "file";
  if (mode === "keyring") {
    if (!keyringOk) throw new Error("FLUMEN_TOKEN_STORAGE=keyring but OS keyring is unavailable");
    return "keyring";
  }
  return keyringOk ? "keyring" : "file";
}

export class CredentialStorageError extends Error {
  readonly code = "credential_storage_unavailable";
  constructor() { super("Saved Flumen login storage is inaccessible. Allow the official CLI to access the OS keyring or its config directory, then retry. Do not start another login or copy tokens to work around access restrictions."); }
}

/** Distinguish an inaccessible store from an absent login without exposing its error payload. */
export async function readCredentialSources(preferKeyring: boolean, readers: { keyring: () => Promise<StoredCredentials | null>; file: () => Promise<StoredCredentials | null> }) {
  let inaccessible = false;
  for (const reader of preferKeyring ? [readers.keyring, readers.file] : [readers.file, readers.keyring]) {
    try { const value = await reader(); if (value) return value; }
    catch { inaccessible = true; }
  }
  if (inaccessible) throw new CredentialStorageError();
  return null;
}

export async function readStoredCredentials(): Promise<StoredCredentials | null> {
  const path = authConfigPath();
  let storage: "file" | "keyring";
  try { storage = await effectiveStorage(resolveCredStorage()); }
  catch { throw new CredentialStorageError(); }
  return readCredentialSources(storage === "keyring", { keyring: () => readKeyringCredentials(path), file: () => readFileCredentials(path) });
}

export async function writeStoredCredentials(creds: StoredCredentials) {
  const path = authConfigPath();
  const storage = await effectiveStorage(resolveCredStorage());
  if (storage === "keyring") {
    await writeKeyringCredentials(path, creds);
    await unlink(path).catch(() => undefined);
    return;
  }
  await writeFileCredentials(path, creds);
  await deleteKeyringCredentials(path);
}

export async function deleteStoredCredentials() {
  const path = authConfigPath();
  await deleteKeyringCredentials(path);
  await unlink(path).catch(() => undefined);
  await unlink(authConfigPath().replace("auth.json", "credentials.json")).catch(() => undefined);
  await unlink(authConfigPath().replace("auth.json", "oauth-client.json")).catch(() => undefined);
}
