export type DeviceStatus = { user_code: string; status: string; client_id?: string; scope?: string; client_name?: string };

export class DeviceLookupError extends Error {
  constructor(message: string, readonly retryAfter = 0) { super(message); }
}

const pending = new Map<string, Promise<DeviceStatus>>();

// Share only concurrent requests. Do not cache codes, account data or failures.
export function loadDeviceStatus(userId: string, userCode: string): Promise<DeviceStatus> {
  const key = JSON.stringify([userId, userCode]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = (async () => {
    const response = await fetch(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`, { credentials: "include" });
    const payload = await response.json() as DeviceStatus & { error?: string; error_description?: string; message?: string };
    if (!response.ok) {
      if (response.status === 429) {
        const raw = response.headers.get("Retry-After") ?? response.headers.get("X-Retry-After");
        const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw) - Date.now()) / 1000) : 0;
        const retryAfter = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
        throw new DeviceLookupError(retryAfter
          ? `too_many_requests — повторите проверку через ${retryAfter} с.`
          : "too_many_requests — подождите и повторите проверку.", retryAfter);
      }
      throw new DeviceLookupError(payload.error_description ?? payload.message ?? payload.error ?? "device_lookup_failed");
    }
    return payload;
  })();
  const shared = request.finally(() => { if (pending.get(key) === shared) pending.delete(key); });
  pending.set(key, shared);
  return shared;
}
