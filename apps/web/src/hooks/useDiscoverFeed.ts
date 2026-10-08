import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { fetchGameDetail, getSavedGameIds, SAVED_GAMES_CHANGED } from "../lib/game-social";
import type { Game } from "../types";

type FeedResponse = { items: Game[]; nextCursor: string | null };

const FEED_TABS = new Set(["trending", "new", "saved"]);

export function normalizeFeedTab(tab: string | null | undefined): string {
  if (tab === "following") return "saved";
  return tab && FEED_TABS.has(tab) ? tab : "trending";
}

export function useDiscoverFeed(tab: string, focusGameId: string | null = null) {
  const [games, setGames] = useState<Game[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const cursorRef = useRef<string | null>(null);

  const fetchPage = useCallback(async (nextCursor: string | null, append: boolean) => {
    const qs = new URLSearchParams({ tab });
    if (nextCursor) qs.set("cursor", nextCursor);
    const data = await api<FeedResponse>(`/api/feed?${qs}`);
    setGames((prev) => (append ? [...prev, ...data.items] : data.items));
    cursorRef.current = data.nextCursor;
    setCursor(data.nextCursor);
    setError("");
    return data;
  }, [tab]);

  const fetchSaved = useCallback(async () => {
    const ids = getSavedGameIds();
    if (!ids.length) {
      setGames([]);
      cursorRef.current = null;
      setCursor(null);
      setError("");
      return;
    }
    const details = await Promise.all(ids.map((id) => fetchGameDetail(id).catch(() => null)));
    const byId = new Map(details.filter(Boolean).map((game) => [game!.id, game!]));
    const ordered = [...ids].reverse().map((id) => byId.get(id)).filter(Boolean) as Game[];
    setGames(ordered);
    cursorRef.current = null;
    setCursor(null);
    setError("");
  }, []);

  useEffect(() => {
    if (tab === "saved") {
      setLoading(true);
      setGames([]);
      cursorRef.current = null;
      setCursor(null);
      void fetchSaved()
        .catch(() => setError("Could not load saved games"))
        .finally(() => setLoading(false));

      const refresh = () => {
        void fetchSaved().catch(() => setError("Could not load saved games"));
      };
      window.addEventListener(SAVED_GAMES_CHANGED, refresh);
      return () => window.removeEventListener(SAVED_GAMES_CHANGED, refresh);
    }

    setLoading(true);
    setGames([]);
    cursorRef.current = null;
    setCursor(null);
    void fetchPage(null, false)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 401) setError("auth");
        else setError("Could not load feed");
      })
      .finally(() => setLoading(false));
  }, [tab, fetchPage, fetchSaved]);

  useEffect(() => {
    if (!focusGameId || loading) return;
    if (games.some((g) => g.id === focusGameId)) return;
    let cancelled = false;
    void fetchGameDetail(focusGameId)
      .then((detail) => {
        if (cancelled) return;
        setGames((prev) => (prev.some((g) => g.id === focusGameId) ? prev : [detail, ...prev]));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [focusGameId, loading, games]);

  const loadMore = useCallback(async () => {
    if (tab === "saved") return;
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    try {
      await fetchPage(cursorRef.current, true);
    } catch {
      setError("Could not load more games");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, loadingMore, tab]);

  return { games, loading, loadingMore, error, cursor, loadMore };
}
