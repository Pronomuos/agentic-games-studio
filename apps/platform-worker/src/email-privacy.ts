import { createHmac } from "node:crypto";
import type { PlatformDb } from "@flumen/platform-db";
import type { Job, Queue } from "bullmq";

export type PrivateEmail = { to: string; subject: string; text: string; expiresAt?: number };
export const emailJobRetention = { removeOnComplete: true, removeOnFail: { age: 86_400, count: 200 } } as const;
export function privacyEmailHash(email: string, key = process.env.PLATFORM_AUTH_SECRET ?? "development-privacy-key") {
  if (process.env.NODE_ENV === "production" && key.length < 32) throw new Error("Privacy hashing requires the platform auth secret");
  return createHmac("sha256", key).update(email.trim().toLowerCase()).digest("hex");
}

export function emailIsExpired(job: Pick<Job<PrivateEmail>, "timestamp" | "data">, now = Date.now()) {
  // Legacy OTP jobs did not include expiry. Do not send a stale login code on rollout.
  return now >= Math.min(job.data.expiresAt ?? job.timestamp + 600_000, job.timestamp + 86_400_000);
}

export async function deliverPrivateEmail(job: Job<PrivateEmail>, db: PlatformDb, send: (email: PrivateEmail) => Promise<unknown>) {
  const deleted = await db.query.privacyAccountDeletions.findMany({ columns: { emailHash: true, deletedAt: true } });
  if (emailIsExpired(job) || deleted.some(row => row.emailHash === privacyEmailHash(job.data.to) && job.timestamp <= row.deletedAt.getTime())) {
    await job.updateData({ to: "", subject: "", text: "", expiresAt: 0 });
    return;
  }
  try { await send(job.data); }
  catch { throw new Error("email_delivery_failed"); }
  await job.updateData({ to: "", subject: "", text: "", expiresAt: 0 });
}

/** BullMQ age policies are lazy; sweep even when no further messages arrive. */
export async function sweepPrivateEmails(queue: Queue<PrivateEmail>, db: PlatformDb, now = Date.now()) {
  const deleted = await db.query.privacyAccountDeletions.findMany({ columns: { emailHash: true, deletedAt: true } });
  for (const state of ["completed", "failed", "wait", "delayed", "paused"] as const) {
    let offset = 0;
    for (;;) {
      const jobs = await queue.getJobs([state], offset, offset + 99);
      if (!jobs.length) break;
      let kept = 0;
      for (const job of jobs) {
        if (state === "completed" || emailIsExpired(job, now) || deleted.some(row => row.emailHash === privacyEmailHash(job.data.to) && job.timestamp <= row.deletedAt.getTime())) {
          try { await job.remove(); } catch { kept++; } // An active worker owns any raced job.
        } else kept++;
      }
      offset += kept;
      if (jobs.length < 100) break;
    }
  }
}
