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
  copy_text?: { text: string };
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
    ],
  };
}

function miniAppWebAppUrl(miniAppUrl: string, startParam: string): string {
  const base = miniAppUrl.replace(/\/$/, "");
  return `${base}?startapp=${encodeURIComponent(startParam)}`;
}

export function deepLinkPlayKeyboard(
  miniAppUrl: string,
  startParam: string,
): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[
      {
        text: "▶ Play",
        web_app: { url: miniAppWebAppUrl(miniAppUrl, startParam) },
      },
    ]],
  };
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

  rows.push([{ text: "Publish", callback_data: `publish:${gameId}` }]);

  return { inline_keyboard: rows };
}

export function publishedKeyboard(
  botUsername: string,
  _miniAppUrl: string,
  gameId: string,
): InlineKeyboardMarkup {
  const shareUrl = miniAppPlayUrl(botUsername, gameLiveStartParam(gameId));

  return {
    inline_keyboard: [
      [
        {
          text: "📋 Скопировать ссылку",
          copy_text: { text: shareUrl },
        },
      ],
    ],
  };
}

export function addCreditsKeyboard(): InlineKeyboardMarkup {
  return {
    inline_keyboard: [[{ text: "Add credits", callback_data: "credits:buy" }]],
  };
}
