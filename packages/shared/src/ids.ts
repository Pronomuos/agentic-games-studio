import { createHash, randomBytes } from "node:crypto";

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

export function newGameId(): string {
  return newId("game");
}

export function newReleaseId(): string {
  return newId("rel");
}

export function newInviteToken(): string {
  return randomBytes(12).toString("hex");
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
