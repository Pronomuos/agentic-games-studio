import { gameLoginInstructions, gameMetadataInstructions, gamePublicationInstructions, quoteGameArgument } from "./game-agent-instructions.js";

export type WorldDraftDetails = {
  gameId: string; version: number; generation: number; title: string; description: string;
  visibility: "public" | "unlisted"; published: boolean; isUpdate: boolean;
  previewIsolated?: boolean;
  previewUrl: string | null; coverUrl: string | null; buildStatus: string; buildError: string | null;
  video: { name: string; duration: number; contentType: string; url: string } | null;
};
export function draftInstructions(id: string) {
  const q = quoteGameArgument(id);
  return `Help me finish my existing Flumen game draft ${q}.

1. ${gameLoginInstructions}
2. Read npx @flumen-publish/games@3 games draft ${q}. Verify the account and exact game match my request; keep this ID.
3. ${gameMetadataInstructions} If I request an agreed change, use npx @flumen-publish/games@3 games update ${q} --version <current-version> with only the changed fields. Omit --description to preserve it or use --description "" to clear it.
4. Video is optional: do not require or create one unless I want it. If requested, use npx @flumen-publish/games@3 games update ${q} --version <current-version> --video <video-path> for MP4 H.264 or WebM up to 60 seconds and 100 MB. An optional image uses --thumbnail <image-path>.
5. Read the current version before edits. A conflict requires re-reading and review of changes; never silently overwrite a changed revision. A timeout requires inspecting this game's status, not creating another game.
6. Check readiness with games status ${q} and HTTP delivery with games check ${q}. Return fresh preview/editor URLs and actual results. For requested gameplay tests, check the player action through requests, server/shared state and visible result; verify reload persistence only if the game promises it. Mark unavailable checks not_run.
7. ${gamePublicationInstructions(id)}

Reuse this game ID for future updates. Server secrets/settings must use authenticated Studio controls; never upload .env files or invent CLI operations.`;
}
