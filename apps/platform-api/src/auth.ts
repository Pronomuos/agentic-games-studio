import { randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { z } from "zod";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { oauthDeviceAuthorization, oauthProvider } from "@better-auth/oauth-provider";
import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { emailOTP, jwt } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import {
  authAccounts,
  authJwks,
  authSessions,
  authUsers,
  authVerifications,
  deviceCodes,
  oauthAccessTokens,
  oauthClientAssertions,
  oauthClientResources,
  oauthClients,
  oauthConsents,
  oauthRefreshTokens,
  oauthResources,
  profiles,
  users,
  type PlatformDb,
} from "@flumen/platform-db";
import { oauthResourceIdentifiers } from "./games-upload-resource.js";
import { env } from "./env.js";
import { sendRegistrationEmail } from "./mail.js";
import { claimEmailOtpSend, emailOtpContent, emailOtpHash, EMAIL_OTP_SECONDS } from "./email-otp.js";
import { id, slugify } from "./ids.js";

const GAMES_UPLOAD_OAUTH_SCOPES = ["games:read", "games:write", "games:publish", "offline_access"] as const;

export function createAuth(db: PlatformDb, options: { sendEmail?: typeof sendRegistrationEmail } = {}) {
  const failedEmailDeliveries = new WeakSet<Request>();
  const webOrigin = env.webPublicUrl.replace(/\/$/, "");
  const uploadResources = oauthResourceIdentifiers();
  const resourceOrigin = new URL(env.gamesUploadResourceUrl).origin;
  return betterAuth({
    baseURL: env.apiPublicUrl,
    basePath: "/api/auth",
    secret: env.authSecret,
    trustedOrigins: [webOrigin, resourceOrigin],
    advanced: { ipAddress: { ipAddressHeaders: ["x-flumen-client-ip"] } },
    hooks: { before: createAuthMiddleware(async ctx => {
      const otpPath = ctx.path.startsWith("/email-otp/") || ctx.path === "/sign-in/email-otp";
      if (!otpPath) return;
      const email = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
      if (!z.email().max(254).safeParse(email).success) throw new APIError("BAD_REQUEST", { code: "INVALID_EMAIL", message: "Enter a valid email address." });
      ctx.body.email = email;
      if (ctx.path === "/sign-in/email-otp" && !/^\d{6}$/.test(ctx.body.otp ?? "")) {
        throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Enter the six-digit code." });
      }
      if (ctx.path === "/sign-in/email-otp" && !ctx.body.name) ctx.body.name = email.split("@")[0].slice(0, 100);
      if (ctx.path === "/email-otp/send-verification-otp") {
        if (!["sign-in", "email-verification", "forget-password"].includes(ctx.body.type)) throw new APIError("BAD_REQUEST", { code: "INVALID_OTP_TYPE", message: "Invalid code purpose." });
        await claimEmailOtpSend(db, email, ctx.body.type);
      }
    }), after: createAuthMiddleware(async ctx => {
      // Better Auth intentionally swallows mail callback errors. Surface our safe failure to the browser.
      if (ctx.request && failedEmailDeliveries.has(ctx.request)) {
        failedEmailDeliveries.delete(ctx.request);
        throw new APIError("SERVICE_UNAVAILABLE", { code: "EMAIL_DELIVERY_FAILED", message: "We could not send a code. Please try again shortly." });
      }
    }) },
    rateLimit: {
      enabled: true,
      // Device Authorization otherwise permits only five lookups per code lifetime (30m).
      // Override this read endpoint; approval, sign-in and token limits stay intact.
      customRules: { "/device": { window: 60, max: 30 }, "/sign-in/email-otp": { window: 60, max: 6 } },
    },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: authUsers,
        session: authSessions,
        account: authAccounts,
        verification: authVerifications,
        jwks: authJwks,
        oauthClient: oauthClients,
        oauthResource: oauthResources,
        oauthClientResource: oauthClientResources,
        oauthRefreshToken: oauthRefreshTokens,
        oauthAccessToken: oauthAccessTokens,
        oauthConsent: oauthConsents,
        oauthClientAssertion: oauthClientAssertions,
        deviceCode: deviceCodes,
      },
    }),
    emailAndPassword: { enabled: true, requireEmailVerification: true },
    emailVerification: { sendOnSignUp: true, autoSignInAfterVerification: true },
    socialProviders: env.googleClientId && env.googleClientSecret ? {
      google: { clientId: env.googleClientId, clientSecret: env.googleClientSecret },
    } : {},
    session: { expiresIn: 60 * 60 * 24 * 7 },
    plugins: [
      jwt(),
      oauthProvider({
        loginPage: `${webOrigin}/sign-in`,
        consentPage: `${webOrigin}/oauth/consent`,
        resources: uploadResources,
        clientRegistrationDefaultResources: uploadResources,
        clientRegistrationAllowedResources: uploadResources,
        scopes: [...GAMES_UPLOAD_OAUTH_SCOPES],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultScopes: [...GAMES_UPLOAD_OAUTH_SCOPES],
        clientRegistrationRequirePKCE: true,
        validateRedirectUri(uri, _registered, defaultResult) {
          if (defaultResult) return true;
          try {
            const parsed = new URL(uri);
            if (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]")) {
              return true;
            }
          } catch {
            return false;
          }
          return false;
        },
      }),
      oauthDeviceAuthorization({
        verificationUri: `${webOrigin}/device`,
      }),
      oauthProviderResourceClient(),
      emailOTP({
        expiresIn: EMAIL_OTP_SECONDS,
        otpLength: 6,
        allowedAttempts: 5,
        storeOTP: { hash: async otp => emailOtpHash(otp) },
        resendStrategy: "rotate",
        sendVerificationOnSignUp: true,
        async sendVerificationOTP({ email, otp, type }, ctx) {
          const { subject, text } = emailOtpContent(otp, type);
          try {
            // Await SMTP acceptance: do not claim success while a code sits in an unconfigured queue.
            await (options.sendEmail ?? sendRegistrationEmail)(email, subject, text);
          } catch {
            await db.delete(authVerifications).where(eq(authVerifications.identifier, `${type}-otp-${email}`));
            if (ctx?.request) failedEmailDeliveries.add(ctx.request);
          }
        },
      }),
    ],
  });
}

export type PlatformAuth = ReturnType<typeof createAuth>;

export async function getAuthSession(request: FastifyRequest, auth: PlatformAuth, disableCookieCache = false) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") headers.set(key, value);
    else if (Array.isArray(value)) for (const item of value) headers.append(key, item);
  }
  return auth.api.getSession({ headers, query: { disableCookieCache } });
}

export async function availableHandle(db: PlatformDb, name: string) {
  const base = slugify(name).replaceAll("-", "").slice(0, 24) || "player";
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const handle = attempt === 0 ? base : `${base}${Math.floor(1000 + Math.random() * 9000)}`;
    const existing = await db.query.profiles.findFirst({ where: eq(profiles.handle, handle) });
    if (!existing) return handle;
  }
  return `player${randomUUID().slice(0, 8)}`;
}

export async function productUserFromAuthUserId(db: PlatformDb, authUserId: string) {
  const authUser = await db.query.authUsers.findFirst({ where: eq(authUsers.id, authUserId) });
  if (!authUser?.emailVerified) return null;
  const existing = await db.query.users.findFirst({ where: eq(users.authUserId, authUserId) });
  if (existing) {
    if (authUser.image) {
      const profile = await db.query.profiles.findFirst({ where: eq(profiles.userId, existing.id) });
      if (profile?.avatarUrl !== authUser.image) {
        await db.update(profiles).set({ avatarUrl: authUser.image, updatedAt: new Date() }).where(eq(profiles.userId, existing.id));
      }
    }
    return existing;
  }
  const handle = await availableHandle(db, authUser.name || authUser.email.split("@")[0] || "player");
  return db.transaction(async (tx) => {
    const current = await tx.query.users.findFirst({ where: eq(users.authUserId, authUserId) });
    if (current) return current;
    const [created] = await tx.insert(users).values({ id: id("usr"), authUserId }).returning();
    await tx.insert(profiles).values({
      userId: created!.id,
      handle,
      displayName: authUser.name || handle,
      avatarUrl: authUser.image,
    });
    return created!;
  });
}

export async function productUser(request: FastifyRequest, db: PlatformDb, auth: PlatformAuth) {
  const session = await getAuthSession(request, auth);
  if (!session?.user?.id || !session.user.emailVerified) return null;
  return productUserFromAuthUserId(db, session.user.id);
}
