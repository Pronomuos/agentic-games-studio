import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import type { Game } from "../types";

type FeedResponse = { items: Game[]; nextCursor: string | null };

export function useDiscoverFeed(tab: string) {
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

  useEffect(() => {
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
  }, [fetchPage]);

  const loadMore = useCallback(async () => {
    if (!cursorRef.current || loadingMore) return;
    setLoadingMore(true);
    try {
      await fetchPage(cursorRef.current, true);
    } catch {
      setError("Could not load more games");
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, loadingMore]);

  return { games, loading, loadingMore, error, cursor, loadMore };
}
