import {
  gameLiveStartParam,
  gamePreviewStartParam,
  miniAppPlayUrl,
} from "@flumen/shared";

export interface InlineKeyboardButton {
  text: string;
  url?: string;
  callback_data?: string;
  web_app?: { url: string };
  switch_inline_query?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

export function startKeyboard(
  miniAppUrl: string,
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [
        {
          text: "🎮 Games",
          web_app: { url: `${miniAppUrl}?startapp=catalog` },
        },
      ],
      [{ text: "Пополнить баланс", callback_data: "payments:buy" }],
    ],
  };
}

function miniAppWebAppUrl(miniAppUrl: string, startParam: string): string {
  const base = miniAppUrl.replace(/\/$/, "");
  return `${base}?startapp=${encodeURIComponent(startParam)}`;
}

export function gameReadyKeyboard(
  botUsername: string,
  miniAppUrl: string,
  gameId: string,
  published: boolean,
  options?: { playLatestDraft?: boolean },
): InlineKeyboardMarkup {
  const playParam =
    options?.playLatestDraft || !published
      ? gamePreviewStartParam(gameId)
      : gameLiveStartParam(gameId);
  const tmePlayUrl = miniAppPlayUrl(botUsername, playParam);
  const webAppPlayUrl = miniAppWebAppUrl(miniAppUrl, playParam);
  const canWebApp = miniAppUrl.startsWith("https://");

  const rows: InlineKeyboardButton[][] = [];

  if (canWebApp) {
    rows.push([{ text: "▶ Play", web_app: { url: webAppPlayUrl } }]);
  } else {
    rows.push([{ text: "▶ Play (link)", url: tmePlayUrl }]);
  }

  rows.push([
    { text: "Undo", callback_data: `undo:${gameId}` },
    { text: "Publish", callback_data: `publish:${gameId}` },
  ]);

  if (published) {
    rows.push([
      {
        text: "↗ Share",
        switch_inline_query: `Play ${gameId}! ${tmePlayUrl}`,
      },
    ]);
  }

  return { inline_keyboard: rows };
}

export function publishedKeyboard(
  botUsername: string,
  miniAppUrl: string,
  gameId: string,
): InlineKeyboardMarkup {
  const playParam = gameLiveStartParam(gameId);
  const tmePlayUrl = miniAppPlayUrl(botUsername, playParam);
  const webAppPlayUrl = miniAppWebAppUrl(miniAppUrl, playParam);
  const canWebApp = miniAppUrl.startsWith("https://");

  return {
    inline_keyboard: [
      [
        canWebApp
          ? { text: "▶ Play", web_app: { url: webAppPlayUrl } }
          : { text: "▶ Play (link)", url: tmePlayUrl },
      ],
      [
        {
          text: "↗ Share",
          switch_inline_query: `Play my game! ${tmePlayUrl}`,
        },
      ],
    ],
  };
}

export function addCreditsKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Пополнить баланс", callback_data: "payments:buy" }]],
  };
}

export function paymentPackagesKeyboard(
  packages: ReadonlyArray<{ code: string; credits: number; stars: number }>,
): InlineKeyboardMarkup {
  return {
    inline_keyboard: packages.map((item) => [
      {
        text: `${item.credits} кредитов — ${item.stars} ⭐`,
        callback_data: `payment:product:${item.code}`,
      },
    ]),
  };
}

export function paymentTermsKeyboard(
  productCode: string,
  termsUrl: string,
  termsVersion: string,
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [
      [{ text: "Условия оплаты", url: termsUrl }],
      [
        {
          text: "Согласен и оплатить",
          callback_data: `payment:agree:${termsVersion}:${productCode}`,
        },
      ],
    ],
  };
}
