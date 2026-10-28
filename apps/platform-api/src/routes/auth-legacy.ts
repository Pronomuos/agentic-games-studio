/** Retired JWT routes. Email code sign-in uses Better Auth; do not register these routes. */
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { authAccounts, authUsers, profiles, users, type PlatformDb } from "@flumen/platform-db";
import { availableHandle } from "../auth.js";
import { createAccessToken, bearerToken, verifyAccessToken } from "../jwt.js";
import { hashPassword, verifyPassword } from "../password.js";
import {
  deletePendingRegistration,
  getPendingRegistration,
  regeneratePendingCode,
  setPendingRegistration,
} from "../pending-registration.js";
import { registrationEmailContent } from "../registration-email.js";
import { emailQueue } from "../queue.js";
import { id } from "../ids.js";
import { env } from "../env.js";
import { sendRegistrationEmail } from "../mail.js";

async function deliverRegistrationEmail(to: string, code: number, log: { info: (obj: object, msg: string) => void; warn: (obj: object, msg: string) => void }) {
  const { subject, text } = registrationEmailContent(code);
  try {
    const messageId = await sendRegistrationEmail(to, subject, text);
    log.info({ to, messageId }, "[sign_up] registration email sent");
  } catch (error) {
    log.warn({ to, err: error instanceof Error ? error.message : error }, "[sign_up] SMTP send failed, enqueueing email job");
    await emailQueue.add("registration", { to, subject, text }, { attempts: 8, backoff: { type: "exponential", delay: 5_000 } });
  }
}

export async function registerLegacyAuthRoutes(app: FastifyInstance, db: PlatformDb) {
  await app.register(async (scoped) => {
    await scoped.register(rateLimit, { max: 5, timeWindow: "1 minute" });

    scoped.post<{ Body: { email?: string; name?: string; password?: string } }>("/api/sign_up", async (request, reply) => {
      const email = request.body.email?.trim().toLowerCase();
      const name = request.body.name?.trim();
      const password = request.body.password;
      if (!email || !name || !password) return reply.code(400).send({ detail: "Invalid request" });

      const existing = await db.query.authUsers.findFirst({ where: eq(authUsers.email, email) });
      if (existing) return reply.code(409).send({ detail: "A user with this e-mail address already exists" });

      const pending = await setPendingRegistration(email, name, await hashPassword(password));
      await deliverRegistrationEmail(email, pending.code, request.log);
      if (env.nodeEnv !== "production") {
        request.log.info({ email, code: pending.code }, "[sign_up] pending registration (dev code log, same as flumen_backend)");
      }
      return reply.code(200).send({});
    });

    scoped.post<{ Body: { email?: string; code?: number } }>("/api/verificate", async (request, reply) => {
      const email = request.body.email?.trim().toLowerCase();
      const code = request.body.code;
      if (!email || typeof code !== "number") return reply.code(400).send({ detail: "Invalid request" });

      const pending = await getPendingRegistration(email);
      if (!pending) return reply.code(404).send({ detail: `No pending registration for: ${email}` });
      if (pending.code !== code) return reply.code(422).send({ detail: "Invalid verification code" });

      const authUserId = id("auth");
      const handle = await availableHandle(db, pending.name);
      const accessToken = createAccessToken(pending.email);

      await db.transaction(async (tx) => {
        await tx.insert(authUsers).values({
          id: authUserId,
          name: pending.name,
          email: pending.email,
          emailVerified: true,
        });
        await tx.insert(authAccounts).values({
          id: id("acct"),
          accountId: pending.email,
          providerId: "credential",
          userId: authUserId,
          password: pending.hashedPassword,
        });
        const [productUser] = await tx.insert(users).values({ id: id("usr"), authUserId }).returning();
        await tx.insert(profiles).values({
          userId: productUser!.id,
          handle,
          displayName: pending.name,
          avatarUrl: null,
        });
      });

      await deletePendingRegistration(email);
      return { access_token: accessToken };
    });

    scoped.post<{ Querystring: { email?: string } }>("/api/resend_code", async (request, reply) => {
      const email = request.query.email?.trim().toLowerCase();
      if (!email) return reply.code(400).send({ detail: "Invalid request" });

      const existing = await db.query.authUsers.findFirst({ where: eq(authUsers.email, email) });
      if (existing) return reply.code(403).send({ detail: "A user is already verified" });

      const pending = await getPendingRegistration(email);
      if (!pending) return reply.code(404).send({ detail: "No pending registration for this email" });

      const updated = await regeneratePendingCode(email);
      await deliverRegistrationEmail(email, updated.code, request.log);
      if (env.nodeEnv !== "production") {
        request.log.info({ email, code: updated.code }, "[resend_code] new verification code (dev)");
      }
      return reply.code(200).send({});
    });
  });

  app.post<{ Body: { email?: string; password?: string } }>("/api/token/password", async (request, reply) => {
    const email = request.body.email?.trim().toLowerCase();
    const password = request.body.password;
    if (!email || !password) return reply.code(400).send({ detail: "Invalid request" });

    const authUser = await db.query.authUsers.findFirst({ where: eq(authUsers.email, email) });
    if (!authUser) return reply.code(404).send({ detail: `No user with email: ${email}` });

    const account = await db.query.authAccounts.findFirst({
      where: and(eq(authAccounts.userId, authUser.id), eq(authAccounts.providerId, "credential")),
    });
    if (!account?.password || !(await verifyPassword(password, account.password))) {
      return reply.code(403).send({ detail: "Password is not valid" });
    }

    return { access_token: createAccessToken(email) };
  });

  app.get("/api/users/me", async (request, reply) => {
    const token = bearerToken(request);
    if (!token) return reply.code(401).send({ detail: "Could not validate credentials" });
    const payload = verifyAccessToken(token);
    if (!payload) return reply.code(401).send({ detail: "Could not validate credentials" });

    const authUser = await db.query.authUsers.findFirst({ where: eq(authUsers.email, payload.email) });
    if (!authUser) return reply.code(401).send({ detail: "Could not validate credentials" });

    return {
      id: authUser.id,
      name: authUser.name,
      email: authUser.email,
      emailVerified: authUser.emailVerified,
      image: authUser.image,
    };
  });
}
