import { AsyncLocalStorage } from "node:async_hooks";
import { requireAccessToken } from "./session.js";

const authStorage = new AsyncLocalStorage<{ token: string }>();

export function runWithAuthToken<T>(token: string | undefined, action: () => Promise<T>): Promise<T> {
  if (!token) return action();
  return authStorage.run({ token }, action);
}

export async function resolveAuthToken(explicit?: string) {
  if (explicit) return explicit;
  const stored = authStorage.getStore()?.token;
  if (stored) return stored;
  return requireAccessToken();
}
