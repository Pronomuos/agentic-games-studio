import { showToast } from "./toast";
import type { Game } from "../types";

export function worldPath(world: Pick<Game, "id" | "slug">) {
  return `/worlds/${encodeURIComponent(world.id)}/${encodeURIComponent(world.slug)}`;
}

export async function copyLink(path: string) {
  const url = new URL(path, window.location.origin).href;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Link copied. Send it to someone you like.");
  } catch {
    // Preserve access to sharing when clipboard permissions are unavailable.
    window.prompt("Copy this link", url);
  }
}

export function worldSummary(world: Game) {
  return world.description || "A little world waiting to be explored.";
}

export function formatCount(value: number) {
  return new Intl.NumberFormat("en", { notation: value >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(value);
}

export const visibilityLabels = {
  public: { icon: "globe", label: "Public" },
  unlisted: { icon: "link", label: "Anyone with the link" },
  private: { icon: "lock", label: "Only me" },
} as const;
