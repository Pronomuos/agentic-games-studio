import nodemailer from "nodemailer";
import { env } from "./env.js";

function createTransporter() {
  if (!env.smtpHost || !env.smtpUser || !env.smtpPassword) return null;
  const auth = { user: env.smtpUser, pass: env.smtpPassword };
  if (env.smtpPort === 465) {
    return nodemailer.createTransport({
      host: env.smtpHost,
      port: 465,
      secure: true,
      auth,
      connectionTimeout: 20_000,
      greetingTimeout: 20_000,
      socketTimeout: 20_000,
      tls: { servername: env.smtpHost },
    });
  }
  return nodemailer.createTransport({
    host: env.smtpHost,
    port: env.smtpPort,
    secure: false,
    auth,
    requireTLS: true,
    connectionTimeout: 20_000,
    greetingTimeout: 20_000,
    socketTimeout: 20_000,
  });
}

let transporter: nodemailer.Transporter | null | undefined;

function getTransporter() {
  if (transporter === undefined) transporter = createTransporter();
  return transporter;
}

async function sendViaResend(to: string, subject: string, text: string) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  const from = process.env.RESEND_FROM ?? "onboarding@resend.dev";
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, text }),
  });
  if (!response.ok) throw new Error(await response.text());
  const body = (await response.json()) as { id?: string };
  return body.id ?? "resend";
}

export async function sendRegistrationEmail(to: string, subject: string, text: string) {
  const tx = getTransporter();
  if (tx) {
    try {
      const from = env.smtpFrom;
      const info = await tx.sendMail({ from, to, subject, text });
      if (info.rejected?.length || !info.accepted?.length) throw new Error("email_delivery_failed");
      return info.messageId;
    } catch (error) {
      const resendId = await sendViaResend(to, subject, text);
      if (resendId) return resendId;
      throw error;
    }
  }
  const resendId = await sendViaResend(to, subject, text);
  if (resendId) return resendId;
  throw new Error("SMTP is not configured (SMTP_HOST / SMTP_USER / SMTP_PASSWORD) and no RESEND_API_KEY");
}

export async function verifySmtp() {
  const tx = getTransporter();
  if (!tx) return false;
  await tx.verify();
  return true;
}
