import type { Game } from "../types";

export type WorkspaceWorld = Omit<Game, "creator" | "playCount" | "likeCount" | "commentCount" | "updatedAt"> & {
  playCount?: number; likeCount?: number; commentCount?: number; updatedAt?: string;
  hasDraft?: boolean;
  artifactUrl: string | null;
  publish: { status: string; errorMessage?: string | null; updatedAt?: string | null };
};
export type DailyMetric = { day: string; plays: number; likes?: number; comments?: number };
export type AudienceMetric = { visits: number; people: number; activeSeconds: number; returnedPercent: number };
export type WorkspaceDetail = WorkspaceWorld & {
  metrics: DailyMetric[];
  audience?: { preview: true; periods: Record<string, AudienceMetric> };
};
export const workspacePath = (id: string) => `/workspace/worlds/${encodeURIComponent(id)}`;
export const hasWorldBuild = (world: WorkspaceWorld) => Boolean(world.artifactUrl);
export function worldStatus(world: WorkspaceWorld) {
  const state = world.publish.status;
  if (["processing", "uploading", "building", "validating"].includes(state)) return world.publishedAt ? "Updating" : "Processing";
  if (state === "failed") return "Publish failed";
  return world.hasDraft && world.publishedAt ? "Draft update" : world.publishedAt ? "Published" : "Draft";
}

export function metricWindow(metrics: DailyMetric[], days: number, now = new Date()): DailyMetric[] {
  const end = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const byDate = new Map(metrics.map((row) => [row.day, row]));
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(end - (days - i - 1) * 86_400_000).toISOString().slice(0, 10);
    return { ...byDate.get(day), day, plays: byDate.get(day)?.plays ?? 0 };
  });
}
export function duration(seconds: number) {
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}m ${String(total % 60).padStart(2, "0")}s`;
}
