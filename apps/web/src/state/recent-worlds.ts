import { useSyncExternalStore } from "react";

type Visit = { id: string; openedAt: string };
const cached = new Map<string, { raw: string | null; visits: Visit[] }>();
const listeners = new Set<() => void>();
const storageKey = (viewer: string) => `flumen:recent-worlds:v1:${viewer}`;
function snapshot(viewer: string) {
  const previous = cached.get(viewer);
  try {
    const raw = localStorage.getItem(storageKey(viewer));
    if (previous && raw === previous.raw) return previous.visits;
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const visits = Array.isArray(parsed) ? parsed.filter((row): row is Visit => row && typeof row.id === "string" && typeof row.openedAt === "string" && Number.isFinite(Date.parse(row.openedAt))).slice(0, 12) : [];
    cached.set(viewer, { raw, visits });
    return visits;
  } catch {
    if (previous) return previous.visits;
    cached.set(viewer, { raw: null, visits: [] });
    return cached.get(viewer)!.visits;
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener); window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); window.removeEventListener("storage", listener); };
}
export function recordWorldVisit(viewer: string, id: string) {
  const visits = [{ id, openedAt: new Date().toISOString() }, ...snapshot(viewer).filter((row) => row.id !== id)].slice(0, 12);
  const raw = JSON.stringify(visits);
  cached.set(viewer, { raw, visits });
  try { localStorage.setItem(storageKey(viewer), raw); } catch { /* Keep history in memory. */ }
  for (const listener of listeners) listener();
}
export function useRecentWorlds(viewer: string) { return useSyncExternalStore(subscribe, () => snapshot(viewer)); }
