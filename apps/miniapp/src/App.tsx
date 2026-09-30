import { useEffect, useMemo, useState } from "react";
import { parseStartAppParam, type StartAppMode } from "@flumen/shared/browser";
import { GamePlayer } from "./components/GamePlayer";
import { GamesCatalog } from "./components/GamesCatalog";
import {
  isSameOriginReleaseUrl,
  sameOriginGameEmbedUrl,
} from "./play-url.js";
import { getTelegramInitData, getTelegramStartParam } from "./telegram";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
const BOT_USERNAME = import.meta.env.VITE_BOT_USERNAME ?? "FlumenGamesBot";

export function App() {
  const [mode, setMode] = useState<StartAppMode>({ type: "catalog" });
  const [gameUrl, setGameUrl] = useState<string | null>(null);
  const [gameTitle, setGameTitle] = useState<string>("Game");
  const [error, setError] = useState<string | null>(null);
  const [openingGame, setOpeningGame] = useState(false);

  const initData = useMemo(() => getTelegramInitData(), []);

  useEffect(() => {
    window.Telegram?.WebApp?.ready?.();
    window.Telegram?.WebApp?.expand?.();
  }, []);

  useEffect(() => {
    const param = getTelegramStartParam();
    const parsed = parseStartAppParam(param);
    setMode(parsed);

    if (parsed.type === "game" || parsed.type === "invite") {
      void loadGame(parsed);
    }
  }, []);

  async function loadGame(parsed: Extract<StartAppMode, { type: "game" } | { type: "invite" }>) {
    const gameId = parsed.gameId;
    try {
      const endpoint = new URL(`${API_URL}/games/${gameId}`);
      if (parsed.type === "invite") {
        endpoint.searchParams.set("inviteToken", parsed.inviteId);
      }
      const res = await fetch(endpoint, {
        headers: initData ? { "x-telegram-init-data": initData } : {},
      });
      if (!res.ok) throw new Error("Game not found");
      const data = (await res.json()) as {
        title: string;
        draftPlayUrl: string | null;
        livePlayUrl: string | null;
        isOwner: boolean;
      };
      setGameTitle(data.title);

      const preview = parsed.type === "game" && parsed.preview;
      let url = preview ? data.draftPlayUrl : data.livePlayUrl;
      if (parsed.type === "invite") {
        url = data.livePlayUrl ?? data.draftPlayUrl;
      }
      if (!url) {
        setError(preview ? "Draft недоступен" : "Игра ещё не опубликована");
        return;
      }

      if (parsed.type === "invite") {
        const u = new URL(url, window.location.origin);
        u.searchParams.set("gameId", gameId);
        u.searchParams.set("inviteId", parsed.inviteId);
        url = u.toString();
      }

      const embedUrl = sameOriginGameEmbedUrl(url);
      // Telegram Desktop (macOS) often blocks WebGL inside cross-origin iframes.
      if (window.Telegram?.WebApp && isSameOriginReleaseUrl(embedUrl)) {
        setOpeningGame(true);
        window.location.replace(embedUrl);
        return;
      }
      setGameUrl(embedUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }

  if (mode.type === "catalog") {
    return (
      <div className="app">
        <GamesCatalog
          apiUrl={API_URL}
          onCreate={() => {
            window.open(`https://t.me/${BOT_USERNAME}`, "_blank");
          }}
          onPlay={(gameId) => {
            const nextMode: StartAppMode = {
              type: "game",
              gameId,
              preview: false,
            };
            setError(null);
            setGameUrl(null);
            setOpeningGame(false);
            setMode(nextMode);
            void loadGame(nextMode);
          }}
        />
      </div>
    );
  }

  if (openingGame) {
    return (
      <div className="app">
        <div className="content" style={{ padding: 16 }}>
          Opening game…
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="app">
        <header className="header">
          <h1>Romax Games</h1>
        </header>
        <div className="content" style={{ padding: 16 }}>
          {error}
        </div>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="header">
        <h1>{gameTitle}</h1>
        {gameUrl && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              const tg = window.Telegram?.WebApp;
              tg?.openTelegramLink?.(
                `https://t.me/share/url?url=${encodeURIComponent(gameUrl)}`,
              );
            }}
          >
            Share
          </button>
        )}
      </header>
      <div className="content game-player">
        {gameUrl && (
          <GamePlayer
            url={gameUrl}
            mode={mode.type === "game" && mode.preview ? "draft" : "live"}
          />
        )}
        <p className="csp-note">
          Game runs on the same domain as the miniapp (no Telegram initData in the
          canvas).
        </p>
      </div>
      <footer className="footer">
        Made with Romax Games{" "}
        <button
          type="button"
          className="btn secondary"
          style={{ marginLeft: 8 }}
          onClick={() => window.open(`https://t.me/${BOT_USERNAME}`, "_blank")}
        >
          Create your own game
        </button>
      </footer>
    </div>
  );
}
