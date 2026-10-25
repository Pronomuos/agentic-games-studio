import { useEffect, useSyncExternalStore } from "react";
import { api } from "../lib/api";
import { createCreatorSubscriptions } from "../lib/creator-subscriptions";
import { showToast } from "../lib/toast";
import { useAuth } from "./auth";
import type { Creator } from "../types";

const subscriptions = createCreatorSubscriptions(api);
export function useSubscriptionVersion() {
  const { session } = useAuth();
  return useSyncExternalStore(subscriptions.subscribe, () => subscriptions.version(session?.user.id ?? "guest"));
}
export function useCreatorSubscription(creator: Creator) {
  const { session, profile, loading, showAuth } = useAuth();
  const viewer = session?.user.id ?? "guest";
  const own = creator.id === profile?.userId;
  const value = useSyncExternalStore(subscriptions.subscribe, () => subscriptions.read(viewer, creator.id));
  useEffect(() => {
    if (!loading) void subscriptions.load(viewer, creator.id).catch(() => {});
  }, [viewer, creator.id, loading]);
  async function toggle() {
    if (!session) return showAuth();
    if (own || loading) return;
    try { await subscriptions.toggle(viewer, creator.id); }
    catch { showToast("Couldn't update your subscription. Try again.", "error"); }
  }
  return { ...value, own, loading, toggle };
}
