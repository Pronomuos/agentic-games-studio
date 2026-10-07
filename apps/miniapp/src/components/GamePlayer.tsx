import { useEffect } from "react";

export function GamePlayer({
  url,
  mode,
  isolated = false,
}: {
  url: string;
  mode: "draft" | "live";
  isolated?: boolean;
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
      sandbox={isolated ? "allow-scripts allow-same-origin allow-pointer-lock allow-forms allow-downloads" : undefined}
    />
  );
}
