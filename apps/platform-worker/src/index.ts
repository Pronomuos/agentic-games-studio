import { processMcpIngest, reconcileMcpIngest } from "./mcp-ingest.js";
import { Worker, Queue } from "bullmq";
import nodemailer from "nodemailer";
import { and, eq, inArray, sql } from "drizzle-orm";
import { gameDailyMetrics, games, createPlatformDb } from "@flumen/platform-db";
import { runArtifactCleanup } from "./cleanup.js";
import { cleanupRuntimeHistory } from "./runtime.js";
import { runtimeServices } from "@flumen/platform-db";
import { processPublish } from "./deploy.js";
import { assertPlatformWorkerConfigured, env } from "./env.js";
import { reconcileWaitingUploads } from "./publish-reconcile.js";
import { maintainPrivacy } from "./privacy.js";
import { deliverPrivateEmail, sweepPrivateEmails, type PrivateEmail } from "./email-privacy.js";

assertPlatformWorkerConfigured();
const db = createPlatformDb(env.databaseUrl);
const connection = { url: env.redisUrl };
const prefix = "flumen-platform";

const publishQueue = new Queue<{ gameId: string; generation: number }>("game-publish", { connection, prefix });
const publishWorker = new Worker<{ gameId: string; generation: number }>("game-publish", (job) => processPublish(db, job.data.gameId, job.data.generation), { connection, prefix, concurrency: 2 });
publishWorker.on("failed", job => console.error("[game-publish] job_failed", job?.id));
const ingestQueue = new Queue<{ ingestId: string }>("mcp-ingest", { connection, prefix });
const ingestWorker = new Worker<{ ingestId: string }>("mcp-ingest", job => processMcpIngest(db, job.data.ingestId, enqueuePublishJob), { connection, prefix, concurrency: 2 });
ingestWorker.on("failed", job => console.error("[mcp-ingest] failed", job?.id));
async function enqueueIngestJob(ingestId: string) {
  const existing = await ingestQueue.getJob(ingestId);
  if (existing) {
    const state = await existing.getState();
    if (state === "failed" || state === "completed") await existing.remove();
    else return;
  }
  await ingestQueue.add("ingest", { ingestId }, { jobId: ingestId, attempts: 5, backoff: { type: "exponential", delay: 2_000 }, removeOnComplete: 200, removeOnFail: 200 });
}
const cleanupWorker = new Worker<{ prefix: string }>("game-publish-cleanup", (job) => runArtifactCleanup(job.data.prefix, db), { connection, prefix, concurrency: 1 });
cleanupWorker.on("failed", job => console.error("[game-publish-cleanup] cleanup_failed", job?.id));

const transporter = env.smtpHost ? nodemailer.createTransport({ host: env.smtpHost, port: env.smtpPort, secure: env.smtpPort === 465, auth: env.smtpUser ? { user: env.smtpUser, pass: env.smtpPassword } : undefined }) : null;
const privateEmailQueue = new Queue<PrivateEmail>("email", { connection, prefix });
const emailWorker = new Worker<PrivateEmail>("email", async (job) => {
  await deliverPrivateEmail(job, db, async ({ to, subject, text }) => {
    if (!transporter) throw new Error("smtp_not_configured");
    await transporter.sendMail({ from: env.smtpFrom, to, subject, text });
  });
}, { connection, prefix, concurrency: 2 });
emailWorker.on("failed", job => console.error("[platform-email] delivery_failed", job?.id));

async function enqueuePublishJob(gameId: string, generation: number) {
  const jobId = `publish_${gameId}_${generation}`;
  const job = await publishQueue.getJob(jobId);
  if (job) {
    const state = await job.getState();
    if (state === "failed" || state === "completed") await job.remove();
    else return;
  }
  await publishQueue.add("publish", { gameId, generation }, { jobId, attempts: 5, backoff: { type: "exponential", delay: 2_000 } });
}

async function reconcile() {
  await reconcileMcpIngest(db, enqueueIngestJob);
  await reconcileWaitingUploads(db, enqueuePublishJob);
  const deleted = await db.query.runtimeServices.findMany({ where: eq(runtimeServices.mode, "deleted") });
  for (const service of deleted) await cleanupRuntimeHistory(db, service.gameId);
  const retryable = await db.query.games.findMany({ where: inArray(games.publishStatus, ["building", "validating"]), limit: 100 });
  for (const game of retryable) {
    await enqueuePublishJob(game.id, game.publishGeneration);
  }
}

async function updateTrending() {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60_000).toISOString().slice(0, 10);
  const rows = await db.select({
    gameId: gameDailyMetrics.gameId,
    score: sql<number>`coalesce(sum(${gameDailyMetrics.plays} + 4 * ${gameDailyMetrics.likes} + 6 * ${gameDailyMetrics.comments}), 0)::float`,
  }).from(gameDailyMetrics).where(sql`${gameDailyMetrics.day} >= ${since}`).groupBy(gameDailyMetrics.gameId);
  await db.update(games).set({ trendingScore: 0 }).where(and(eq(games.visibility, "public"), sql`${games.trendingScore} <> 0`));
  for (const row of rows) {
    const game = await db.query.games.findFirst({ where: eq(games.id, row.gameId) });
    if (!game?.publishedAt) continue;
    const ageHours = Math.max(0, (Date.now() - game.publishedAt.getTime()) / 3_600_000);
    const score = row.score / Math.pow(ageHours + 2, 0.35);
    await db.update(games).set({ trendingScore: score }).where(eq(games.id, row.gameId));
  }
}

// Privacy cleanup is independent of Redis availability and publish queue reconciliation.
void maintainPrivacy(db).catch(() => console.error("[platform-privacy] maintenance_failed"));
setInterval(() => void maintainPrivacy(db).catch(() => console.error("[platform-privacy] maintenance_failed")), 60_000).unref();
let sweepingEmails = false;
async function sweepEmails() {
  if (sweepingEmails) return;
  sweepingEmails = true;
  try { await sweepPrivateEmails(privateEmailQueue, db); }
  catch { console.error("[platform-email] cleanup_failed"); }
  finally { sweepingEmails = false; }
}
void sweepEmails();
setInterval(() => void sweepEmails(), 60_000).unref();
await reconcile(); await updateTrending();
setInterval(() => void reconcile().catch(() => console.error("[platform-reconcile] reconcile_failed")), 60_000).unref();
setInterval(() => void updateTrending().catch(() => console.error("[platform-trending] update_failed")), 60 * 60_000).unref();
console.log("Flumen platform worker running");
