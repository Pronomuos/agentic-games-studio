import { createHash, randomBytes, randomUUID } from "node:crypto";

export function id(prefix: string) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

export function token(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function slugify(value: string) {
  return value.trim().toLowerCase().normalize("NFKD")
    .replace(/[^\p{Letter}\p{Number}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 72) || "game";
}

export function normalizeTags(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => typeof item === "string")
    .map((item) => item.trim().toLowerCase()).filter(Boolean))].slice(0, 12);
}
