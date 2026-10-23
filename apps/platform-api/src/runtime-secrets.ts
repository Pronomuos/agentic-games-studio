import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from "node:crypto";

export function runtimeKey(value = process.env.PLATFORM_RUNTIME_SECRETS_KEY ?? "") {
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new Error("PLATFORM_RUNTIME_SECRETS_KEY must contain 32 random bytes encoded as hex");
  return Buffer.from(value, "hex");
}
export function encryptRuntimeSecrets(gameId: string, values: Record<string, string>, key = runtimeKey()) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(gameId));
  const body = Buffer.concat([cipher.update(JSON.stringify(values)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}
export function decryptRuntimeSecrets(gameId: string, encrypted: string | null, key = runtimeKey()): Record<string, string> {
  if (!encrypted) return {};
  const data = Buffer.from(encrypted, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  cipher.setAAD(Buffer.from(gameId)); cipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString());
}
export function equalToken(value: string | undefined, expected: string) {
  const a = Buffer.from(value ?? ""), b = Buffer.from(expected);
  return b.length >= 32 && a.length === b.length && timingSafeEqual(a, b);
}
export function redactRuntimeLog(log: string, secrets: Record<string, string>) {
  let result = log.slice(-32_768);
  for (const value of Object.values(secrets)) if (value) result = result.split(value).join("[REDACTED]");
  return result;
}
