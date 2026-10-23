export type WorldDraftDetails = {
  gameId: string; version: number; generation: number; title: string; description: string;
  visibility: "public" | "unlisted"; published: boolean; isUpdate: boolean;
  previewIsolated?: boolean;
  previewUrl: string | null; coverUrl: string | null; buildStatus: string; buildError: string | null;
  video: { name: string; duration: number; contentType: string; url: string } | null;
};
export function draftInstructions(id: string) {
  const q = JSON.stringify(id);
  return `Help me finish my existing Flumen world draft ${q}.\n\n1. Run npx @flumen-publish/games@3 login if needed.\n2. Read the draft: npx @flumen-publish/games@3 games draft ${q}. Keep this world ID.\n3. Help me write a title and a personal story about what I made and wanted to share. Update with: npx @flumen-publish/games@3 games update ${q} --version <current-version> --title "<title>" --description "<my story>".\n4. Prepare a short video preview (MP4 H.264 or WebM, up to 60 seconds and 100 MB). Upload the finished file with: npx @flumen-publish/games@3 games update ${q} --version <current-version> --video <video-path>. You can also upload a cover with --thumbnail <image-path>.\n5. Read the latest version before each update. If there is a conflict, show me the changes before retrying.\n6. Keep the world as a draft. Give me the editor URL so I can review it and click Publish world myself. Never publish automatically.`;
}
