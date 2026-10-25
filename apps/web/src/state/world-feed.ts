import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAuth } from "./auth";
import { useSubscriptionVersion } from "./creator-subscriptions";
import type { Game } from "../types";

type Page = { items: Game[]; nextCursor: string | null };

export function useWorldFeed(enabled = true, tab: "new" | "following" = "new") {
  const { session, loading: authLoading } = useAuth();
  const revision = useSubscriptionVersion();
  const subscriptionRevision = tab === "following" ? revision : 0;
  const [worlds, setWorlds] = useState<Game[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const fetching = useRef(false);
  useEffect(() => {
    const current = ++generation.current;
    fetching.current = false;
    setWorlds([]); setCursor(null); setMore(false); setError(false); setMoreError(false);
    if (!enabled || authLoading) { setLoading(enabled); return; }
    setLoading(true);
    api<Page>(`/api/feed?tab=${tab}`).then((page) => {
      if (current !== generation.current) return;
      setWorlds(page.items); setCursor(page.nextCursor);
    }).catch(() => { if (current === generation.current) setError(true); }).finally(() => { if (current === generation.current) setLoading(false); });
    return () => { generation.current++; };
  }, [enabled, authLoading, session?.user.id, attempt, tab, subscriptionRevision]);
  async function loadMore() {
    if (!cursor || fetching.current) return;
    const current = generation.current;
    fetching.current = true; setMore(true); setMoreError(false);
    try {
      const page = await api<Page>(`/api/feed?tab=${tab}&cursor=${encodeURIComponent(cursor)}`);
      if (current !== generation.current) return;
      setWorlds((previous) => [...new Map([...previous, ...page.items].map((world) => [world.id, world])).values()]);
      setCursor(page.nextCursor);
    } catch { if (current === generation.current) setMoreError(true); }
    finally { if (current === generation.current) { fetching.current = false; setMore(false); } }
  }
  return { worlds, loading: loading || (enabled && authLoading), error, retry: () => setAttempt((value) => value + 1), hasMore: !!cursor, more, moreError, loadMore };
}
