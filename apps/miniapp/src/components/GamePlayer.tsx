import { useEffect } from "react";

export function GamePlayer({
  url,
  mode,
}: {
  url: string;
  mode: "draft" | "live";
}) {
  useEffect(() => {
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
  }, []);

  return (
    <iframe
      title={`Flumen game ${mode}`}
      src={url}
      allow="fullscreen; accelerometer; gyroscope"
      referrerPolicy="no-referrer"
    />
  );
}
