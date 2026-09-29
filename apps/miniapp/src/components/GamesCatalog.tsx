import { useEffect, useState } from "react";
import type { CatalogGameDto, GameCategory } from "@flumen/shared/browser";

const FILTERS: Array<GameCategory | "all"> = [
  "all",
  "arcade",
  "puzzle",
  "multiplayer",
];

export function GamesCatalog({
  apiUrl,
  onCreate,
  onPayments,
}: {
  apiUrl: string;
  onCreate: () => void;
  onPayments: () => void;
}) {
  const [games, setGames] = useState<CatalogGameDto[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");

  useEffect(() => {
    void fetch(`${apiUrl}/games/catalog`)
      .then((r) => r.json())
      .then(setGames)
      .catch(console.error);
  }, [apiUrl]);

  const filtered =
    filter === "all" ? games : games.filter((g) => g.category === filter);

  return (
    <>
      <header className="header">
        <h1>Games</h1>
        <div className="header-actions">
          <button type="button" className="btn secondary" onClick={onPayments}>
            ⭐ Баланс
          </button>
          <button type="button" className="btn" onClick={onCreate}>+</button>
        </div>
      </header>
      <div className="catalog-filters">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            className={`chip ${filter === f ? "active" : ""}`}
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f[0]!.toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      <ul className="game-list">
        {filtered.map((g) => (
          <li key={g.id}>
            <span>{g.title}</span>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                const bot = import.meta.env.VITE_BOT_USERNAME ?? "FlumenGamesBot";
                window.location.href = `https://t.me/${bot}/app?startapp=${encodeURIComponent(g.id)}`;
              }}
            >
              ▶
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
