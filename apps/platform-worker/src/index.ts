import { Worker, Queue } from "bullmq";
import nodemailer from "nodemailer";
import { and, eq, inArray, sql } from "drizzle-orm";
import { creatorDeployments, gameDailyMetrics, games, createPlatformDb } from "@flumen/platform-db";
import { processDeployment } from "./deploy.js";
import { env } from "./env.js";

const db = createPlatformDb(env.databaseUrl);
const connection = { url: env.redisUrl };
const prefix = "flumen-platform";

const deploymentWorker = new Worker<{ deploymentId: string }>("creator-deployments", (job) => processDeployment(db, job.data.deploymentId), { connection, prefix, concurrency: 2 });
deploymentWorker.on("failed", (job, error) => console.error("[platform-deploy]", job?.id, error));

function createSmtpTransporter() {
  if (!env.smtpHost) return null;
  const auth = env.smtpUser ? { user: env.smtpUser, pass: env.smtpPassword } : undefined;
  if (env.smtpPort === 465) {
    return nodemailer.createTransport({
      host: env.smtpHost,
      port: 465,
      secure: true,
      auth,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      tls: { servername: env.smtpHost },
    });
  }
  return nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: false,
    auth,
    requireTLS: true,
  });
}

const transporter = createSmtpTransporter();
if (transporter) {
  transporter.verify().then(
    () => console.log("[platform-email] SMTP ready", env.smtpHost, env.smtpPort),
    (error) => console.error("[platform-email] SMTP verify failed", error),
  );
} else {
  console.warn("[platform-email] SMTP is not configured (set SMTP_HOST in .env.platform.local)");
}

const emailWorker = new Worker<{ to: string; subject: string; text: string }>("email", async (job) => {
  if (!transporter) { console.warn("[platform-email] skip send — SMTP not configured", job.data.to); return; }
  const from = env.smtpFrom.includes("<") ? env.smtpFrom : (env.smtpUser || env.smtpFrom);
  const info = await transporter.sendMail({ from, ...job.data });
  console.log("[platform-email] sent", job.data.to, info.messageId ?? "");
}, { connection, prefix, concurrency: 2 });
emailWorker.on("failed", (job, error) => console.error("[platform-email]", job?.id, job?.data?.to, error));

const deploymentQueue = new Queue<{ deploymentId: string }>("creator-deployments", { connection, prefix });
async function reconcile() {
  const retryable = await db.query.creatorDeployments.findMany({ where: inArray(creatorDeployments.status, ["uploaded", "validating"]), limit: 100 });
  for (const deployment of retryable) {
    const job = await deploymentQueue.getJob(deployment.id);
    if (!job || ["failed", "completed"].includes(await job.getState())) {
      if (job) await job.remove();
      await deploymentQueue.add("validate", { deploymentId: deployment.id }, { jobId: deployment.id, attempts: 5, backoff: { type: "exponential", delay: 2_000 } });
    }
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

await reconcile(); await updateTrending();
setInterval(() => void reconcile().catch((error) => console.error("[platform-reconcile]", error)), 60_000).unref();
setInterval(() => void updateTrending().catch((error) => console.error("[platform-trending]", error)), 60 * 60_000).unref();
console.log("Flumen platform worker running");
