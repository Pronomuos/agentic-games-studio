import type { Db } from "@flumen/db";
import { env } from "../env.js";
import { telegramApi } from "./client.js";
import {
  processTelegramUpdate,
  type TelegramUpdate,
} from "./process-update.js";

/** Local dev: long polling (no public webhook URL required). */
export function startTelegramPolling(db: Db): void {
  if (!env.telegramBotToken) return;

  void (async () => {
    await telegramApi("deleteWebhook", { drop_pending_updates: true });
    console.log("[telegram] long polling enabled (TELEGRAM_POLLING=1)");

    let offset = 0;
    for (;;) {
      try {
        const data = await telegramApi<{
          ok: boolean;
          result: TelegramUpdate[];
        }>("getUpdates", {
          offset,
          timeout: 50,
          allowed_updates: ["message", "callback_query", "pre_checkout_query"],
        });

        for (const update of data.result ?? []) {
          offset = update.update_id + 1;
          try {
            await processTelegramUpdate(db, update);
          } catch (err) {
            console.error("[telegram] update failed", update.update_id, err);
          }
        }
      } catch (err) {
        console.error("[telegram] polling error", err);
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  })();
}
