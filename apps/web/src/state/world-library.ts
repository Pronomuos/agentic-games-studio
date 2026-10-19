import { useSyncExternalStore } from "react";
import type { Game } from "../types";

const key = "flumen:world-library:v1";
let cached: Game[] = [];
let serialized: string | null | undefined;
const listeners = new Set<() => void>();
function snapshot() {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== serialized) {
      serialized = raw;
      const value: unknown = raw ? JSON.parse(raw) : [];
      cached = Array.isArray(value) ? value.filter((g): g is Game => Boolean(g && typeof g.id === "string" && typeof g.title === "string" && g.creator)) : [];
    }
  } catch { /* In-memory saving still works if browser storage is unavailable. */ }
  return cached;
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const sync = () => listener();
  window.addEventListener("storage", sync);
  return () => { listeners.delete(listener); window.removeEventListener("storage", sync); };
}
export function useWorldLibrary() {
  const worlds = useSyncExternalStore(subscribe, snapshot);
  function toggle(world: Game) {
    const current = snapshot();
    cached = current.some((item) => item.id === world.id) ? current.filter((item) => item.id !== world.id) : [...current, world];
    try { serialized = JSON.stringify(cached); localStorage.setItem(key, serialized); } catch { /* Keep the in-memory value. */ }
    for (const listener of listeners) listener();
  }
  return { worlds, toggle, has: (id: string) => worlds.some((world) => world.id === id) };
}
