import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import type { Notice } from "../lib/notifications";
import { useAuth } from "./auth";

type Inbox = { items: Notice[]; unread: number; hasMore?: boolean };
type NotificationState = Inbox & { loading: boolean; error: boolean; marking: boolean; refresh: () => Promise<void>; markRead: (ids?: string[]) => Promise<boolean> };
const Context = createContext<NotificationState | null>(null);
const empty: Inbox = { items: [], unread: 0 };

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const [inbox, setInbox] = useState<Inbox>(empty);
  const [loadedFor, setLoadedFor] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [marking, setMarking] = useState(false);
  const request = useRef(0);
  const writing = useRef(false);
  const refresh = useCallback(async () => {
    if (!userId || writing.current) return;
    const current = ++request.current;
    setLoading(true); setError(false);
    try {
      const next = await api<Inbox>("/api/notifications");
      if (current === request.current) { setInbox(next); setLoadedFor(userId); }
    } catch { if (current === request.current) setError(true); }
    finally { if (current === request.current) setLoading(false); }
  }, [userId]);
  useEffect(() => {
    setInbox(empty); setLoadedFor(undefined); setError(false); setLoading(!!userId);
    writing.current = false; setMarking(false);
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener("focus", focus);
    return () => { request.current++; window.removeEventListener("focus", focus); };
  }, [refresh, userId]);
  const markRead = useCallback(async (ids?: string[]) => {
    if (!userId || writing.current) return false;
    writing.current = true; setMarking(true);
    const current = ++request.current;
    setLoading(false);
    try {
      await api("/api/notifications", { method: "POST", body: JSON.stringify(ids ? { ids } : { all: true }) });
      if (current !== request.current) return false;
      const now = new Date().toISOString();
      setInbox((previous) => {
        const selected = new Set(ids);
        const removed = previous.items.filter((item) => !item.notification.readAt && selected.has(item.notification.id)).length;
        return { ...previous, unread: ids ? Math.max(0, previous.unread - removed) : 0,
          items: previous.items.map((item) => !ids || selected.has(item.notification.id) ? { ...item, notification: { ...item.notification, readAt: item.notification.readAt ?? now } } : item) };
      });
      return true;
    } catch { return false; }
    finally { if (current === request.current) { writing.current = false; setMarking(false); } }
  }, [userId]);
  const value = loadedFor === userId && userId ? inbox : empty;
  return <Context.Provider value={{ ...value, loading, error, marking, refresh, markRead }}>{children}</Context.Provider>;
}

export function useNotifications() {
  const value = useContext(Context);
  if (!value) throw new Error("NotificationsProvider is missing");
  return value;
}
