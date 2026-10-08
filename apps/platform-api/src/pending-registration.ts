import { redis } from "./redis.js";

export const PENDING_REGISTRATION_PREFIX = "pending_registration";
export const PENDING_REGISTRATION_TTL_SEC = 15 * 60;

export type PendingRegistration = {
  email: string;
  name: string;
  hashedPassword: string;
  code: number;
};

function pendingKey(email: string) {
  return `${PENDING_REGISTRATION_PREFIX}:${email.toLowerCase()}`;
}

function generateCode() {
  return Math.floor(100_000 + Math.random() * 900_000);
}

export async function setPendingRegistration(email: string, name: string, hashedPassword: string): Promise<PendingRegistration> {
  const data: PendingRegistration = {
    email: email.toLowerCase(),
    name,
    hashedPassword,
    code: generateCode(),
  };
  await redis.set(pendingKey(email), JSON.stringify(data), "EX", PENDING_REGISTRATION_TTL_SEC);
  return data;
}

export async function getPendingRegistration(email: string): Promise<PendingRegistration | null> {
  const raw = await redis.get(pendingKey(email));
  if (!raw) return null;
  return JSON.parse(raw) as PendingRegistration;
}

export async function regeneratePendingCode(email: string): Promise<PendingRegistration> {
  const data = await getPendingRegistration(email);
  if (!data) throw new Error("no_pending");
  data.code = generateCode();
  await redis.set(pendingKey(email), JSON.stringify(data), "EX", PENDING_REGISTRATION_TTL_SEC);
  return data;
}

export async function deletePendingRegistration(email: string) {
  await redis.del(pendingKey(email));
}
