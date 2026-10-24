export type WorldDraftDetails = {
  gameId: string; version: number; generation: number; title: string; description: string;
  visibility: "public" | "unlisted"; published: boolean; isUpdate: boolean;
  previewIsolated?: boolean;
  previewUrl: string | null; coverUrl: string | null; buildStatus: string; buildError: string | null;
  video: { name: string; duration: number; contentType: string; url: string } | null;
};
export function draftInstructions(id: string) {
  const q = JSON.stringify(id);
  return `Help me finish my existing Flumen world draft ${q}.\n\n1. Run npx @flumen-publish/games@3 login if needed.\n2. Read the draft: npx @flumen-publish/games@3 games draft ${q}. Keep this world ID.\n3. Ask me to confirm the exact title (required, 1–100 characters) and whether I want a description (optional, up to 5,000 characters). You may suggest both, but you must ask and wait for my explicit answer before changing them, even if the draft already has text. Never use a folder or archive name as a fallback. I may leave the description empty; omit --description to preserve it or use --description "" to clear it. After confirmation, update with: npx @flumen-publish/games@3 games update ${q} --version <current-version> --title "<title>" --description "<description>".\n4. Prepare a short video preview (MP4 H.264 or WebM, up to 60 seconds and 100 MB). Upload the finished file with: npx @flumen-publish/games@3 games update ${q} --version <current-version> --video <video-path>. You can also upload a cover with --thumbnail <image-path>.\n5. Read the latest version before each update. If there is a conflict, show me the changes before retrying.\n6. Keep the world as a draft. Give me the editor URL so I can review Details, choose Visibility, and return to Details before I click Publish world myself. Never publish automatically.`;
}
