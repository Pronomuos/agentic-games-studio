import type { Game } from "./types.js";

export const MOCK_DRAFT_VIDEO_URL = new URL("../../assets/worlds/garden-preview.mp4", import.meta.url).href;
export type MockDraft = {
  gameId: string; version: number; generation: number; title: string; description: string;
  visibility: "public" | "unlisted"; published: boolean; isUpdate: boolean;
  previewUrl: string | null; coverUrl: string | null; buildStatus: string; buildError: null;
  video: { name: string; duration: number; contentType: string; url: string } | null;
  videoFile?: Blob; coverFile?: Blob;
};
export function createDraftFixtures(garden: Game, ship: Game) {
  const common = { version: 1, generation: 1, published: false, buildStatus: "ready", buildError: null } as const;
  return new Map<string, MockDraft>([
    ["world-cli-garden-draft", { ...common, gameId: "world-cli-garden-draft", title: garden.title, description: garden.description,
      visibility: "unlisted", isUpdate: false, coverUrl: garden.thumbnailUrl,
      previewUrl: `/mock-world.html?${new URLSearchParams({ title: garden.title, scene: "world-botanical-garden", cover: garden.thumbnailUrl ?? "" })}`, video: null }],
    [ship.id, { ...common, gameId: ship.id, title: ship.title, description: ship.description + "\n\nA new cabin to explore in this update.",
      visibility: ship.visibility === "public" ? "public" : "unlisted", isUpdate: true, coverUrl: ship.thumbnailUrl,
      previewUrl: `/mock-world.html?${new URLSearchParams({ title: ship.title, scene: ship.id, cover: ship.thumbnailUrl ?? "" })}`,
      video: { name: "garden-walkthrough.mp4", contentType: "video/mp4", duration: 6, url: MOCK_DRAFT_VIDEO_URL } }],
  ]);
}
