import { env } from "../env.js";

export async function sendTelegram(
  method: string,
  body: Record<string, unknown>,
): Promise<unknown> {
  if (!env.telegramBotToken) {
    console.log("[telegram-mock]", method, body);
    return {};
  }
  const res = await fetch(
    `https://api.telegram.org/bot${env.telegramBotToken}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  const data = await res.json();
  if (!res.ok) {
    console.error("[telegram]", method, data);
  }
  return data;
}

export async function telegramApi<T = unknown>(
  method: string,
  body?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(
    `https://api.telegram.org/bot${env.telegramBotToken}/${method}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    },
  );
  return res.json() as Promise<T>;
}
