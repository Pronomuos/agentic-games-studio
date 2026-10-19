import { useEffect, useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { showToast } from "../lib/toast";
import { useAuth } from "./auth";
import type { Game, GameDetail } from "../types";

type Engagement = { liked: boolean; likeCount: number; commentCount: number; ready: boolean; busy: boolean };
const values = new Map<string, Engagement>();
const requests = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function update(key: string, patch: Partial<Engagement>) {
  values.set(key, { ...values.get(key)!, ...patch });
  for (const listener of listeners) listener();
}

/** Likes belong to the world, including when it appears in several views. */
export function useWorldEngagement(world: Game) {
  const { session, showAuth } = useAuth();
  const key = `${session?.user.id ?? "guest"}:${world.id}`;
  const snapshot = () => {
    if (!values.has(key)) values.set(key, { liked: false, likeCount: world.likeCount, commentCount: world.commentCount, ready: false, busy: false });
    return values.get(key)!;
  };
  const value = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (requests.has(key)) return;
    const request = api<GameDetail>(`/api/games/${encodeURIComponent(world.id)}`).then((detail) => {
      update(key, { liked: detail.liked, likeCount: detail.likeCount, commentCount: detail.commentCount, ready: true });
    }).catch(() => { /* Keep the supplied counts; the action can be retried. */ }).finally(() => { requests.delete(key); });
    requests.set(key, request);
  }, [key, world.id]);
  async function toggleLike() {
    if (!session) return showAuth();
    if (values.get(key)?.busy) return;
    update(key, { busy: true });
    try {
      await requests.get(key);
      const current = values.get(key)!;
      // Resolve viewer state before a retry if the initial request failed.
      const liked = current.ready ? current.liked : (await api<GameDetail>(`/api/games/${encodeURIComponent(world.id)}`)).liked;
      const next = await api<{ liked: boolean; likeCount: number }>(`/api/games/${encodeURIComponent(world.id)}/like`, { method: liked ? "DELETE" : "PUT", body: "{}" });
      update(key, { liked: next.liked, likeCount: next.likeCount, ready: true });
    } catch { showToast("Couldn't update your like. Try again.", "error"); }
    finally { update(key, { busy: false }); }
  }
  return { ...value, toggleLike, setCommentCount: (count: number) => { if (count !== values.get(key)?.commentCount) update(key, { commentCount: count }); } };
}
