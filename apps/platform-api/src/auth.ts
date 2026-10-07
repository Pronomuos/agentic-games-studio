import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { emailOTP } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import {
  authAccounts,
  authSessions,
  authUsers,
  authVerifications,
  profiles,
  users,
  type PlatformDb,
} from "@flumen/platform-db";
import { env } from "./env.js";
import { emailQueue } from "./queue.js";
import { id, slugify } from "./ids.js";

export function createAuth(db: PlatformDb) {
  return betterAuth({
    baseURL: env.apiPublicUrl,
    basePath: "/api/auth",
    secret: env.authSecret,
    trustedOrigins: [env.webPublicUrl],
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
      },
    }),
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: { sendOnSignUp: true, autoSignInAfterVerification: true },
    socialProviders: env.googleClientId && env.googleClientSecret ? {
      google: { clientId: env.googleClientId, clientSecret: env.googleClientSecret },
    } : {},
    session: { expiresIn: 60 * 60 * 24 * 7 },
    plugins: [emailOTP({
      expiresIn: 600,
      otpLength: 6,
      allowedAttempts: 5,
      storeOTP: "hashed",
      sendVerificationOnSignUp: true,
      async sendVerificationOTP({ email, otp, type }) {
        const purpose = type === "forget-password" ? "восстановления пароля" : "подтверждения email";
        await emailQueue.add("otp", {
          to: email,
          subject: "Код Flumen",
          text: `Ваш код для ${purpose}: ${otp}. Он действует 10 минут.`,
        });
      },
    })],
  });
}

export type PlatformAuth = ReturnType<typeof createAuth>;

export async function getAuthSession(request: FastifyRequest, auth: PlatformAuth) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return auth.api.getSession({ headers });
}

async function availableHandle(db: PlatformDb, name: string) {
  const base = slugify(name).replaceAll("-", "").slice(0, 24) || "player";
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const handle = attempt === 0 ? base : `${base}${Math.floor(1000 + Math.random() * 9000)}`;
    const existing = await db.query.profiles.findFirst({ where: eq(profiles.handle, handle) });
    if (!existing) return handle;
  }
  return `player${randomUUID().slice(0, 8)}`;
}

export async function productUser(request: FastifyRequest, db: PlatformDb, auth: PlatformAuth) {
  const session = await getAuthSession(request, auth);
  if (!session?.user?.id || !session.user.emailVerified) return null;
  const existing = await db.query.users.findFirst({ where: eq(users.authUserId, session.user.id) });
  if (existing) return existing;
  const handle = await availableHandle(db, session.user.name || session.user.email.split("@")[0] || "player");
  return db.transaction(async (tx) => {
    const current = await tx.query.users.findFirst({ where: eq(users.authUserId, session.user.id) });
    if (current) return current;
    const [created] = await tx.insert(users).values({ id: id("usr"), authUserId: session.user.id }).returning();
    await tx.insert(profiles).values({
      userId: created!.id,
      handle,
      displayName: session.user.name || handle,
      avatarUrl: session.user.image,
    });
    return created!;
  });
}
