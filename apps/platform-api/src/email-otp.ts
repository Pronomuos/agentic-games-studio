import { createHmac } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { APIError } from "better-auth/api";
import { authVerifications, type PlatformDb } from "@flumen/platform-db";
import { env } from "./env.js";

export const EMAIL_OTP_SECONDS = 600;
export const EMAIL_OTP_COOLDOWN_SECONDS = 60;
export function emailOtpHash(value: string) {
  return createHmac("sha256", env.authSecret).update(value).digest("hex");
}

/** Shared per-address budget, including across API restarts; identifiers contain no email. */
export async function claimEmailOtpSend(db: PlatformDb, email: string, type: string) {
  const key = `otp-send:${emailOtpHash(email)}`;
  await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${key}))`);
    const [previous] = await tx.select().from(authVerifications).where(eq(authVerifications.id, key));
    const now = new Date();
    if (previous && now.getTime() - previous.updatedAt.getTime() < EMAIL_OTP_COOLDOWN_SECONDS * 1000) {
      throw new APIError("TOO_MANY_REQUESTS", { code: "OTP_RATE_LIMITED", message: "Wait 60 seconds before requesting another code." });
    }
    const active = previous && previous.expiresAt > now;
    const count = active ? Number(previous.value) : 0;
    if (count >= 10) throw new APIError("TOO_MANY_REQUESTS", { code: "OTP_RATE_LIMITED", message: "Too many codes requested. Try again later." });
    await tx.insert(authVerifications).values({ id: key, identifier: key, value: String(count + 1),
      createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + 3600_000),
    }).onConflictDoUpdate({ target: authVerifications.id, set: { value: String(count + 1), updatedAt: now,
      expiresAt: active ? previous.expiresAt : new Date(now.getTime() + 3600_000),
    } });
    // Our schema permits duplicate verification identifiers. Rotate explicitly so an old code cannot survive a resend.
    await tx.delete(authVerifications).where(eq(authVerifications.identifier, `${type}-otp-${email}`));
  });
}

export function emailOtpContent(otp: string, type: string) {
  const purpose = type === "sign-in" ? "sign in to Flumen" : type === "forget-password" ? "reset your Flumen password" : "verify your Flumen email";
  return { subject: "Your Flumen verification code", text: [
    "Hello,", "", `Your code to ${purpose}:`, "", otp, "",
    "This code expires in 10 minutes and can be used once. Never share it with anyone.",
    "Enter the code only on the Flumen sign-in page you opened.", "",
    "If you did not request this code, you can ignore this email.", "", "Flumen",
  ].join("\n") };
}
