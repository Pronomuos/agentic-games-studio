export function getTelegramInitData(): string {
  return window.Telegram?.WebApp?.initData ?? "";
}

export function getTelegramStartParam(): string | undefined {
  const fromTg = window.Telegram?.WebApp?.initDataUnsafe?.start_param;
  if (fromTg) return fromTg;
  const params = new URLSearchParams(window.location.search);
  return params.get("startapp") ?? params.get("tgWebAppStartParam") ?? undefined;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData?: string;
        initDataUnsafe?: { start_param?: string };
        openTelegramLink?: (url: string) => void;
        close?: () => void;
        ready?: () => void;
        expand?: () => void;
        openInvoice?: (
          url: string,
          callback?: (status: "paid" | "cancelled" | "failed" | "pending") => void,
        ) => void;
      };
    };
  }
}
