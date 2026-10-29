import { gameLoginInstructions, gameMetadataInstructions, gamePublicationInstructions, quoteGameArgument } from "./game-agent-instructions.js";

export const MAX_BROWSER_ARCHIVE = 250 * 1024 * 1024;

/** Read filenames without inflating the build. The worker performs final archive validation. */
export function inspectWorldArchive(buffer: ArrayBuffer) {
  if (buffer.byteLength > MAX_BROWSER_ARCHIVE) throw new Error("This archive is too large for browser upload. Use your AI assistant for builds over 250 MB.");
  const view = new DataView(buffer);
  let end = -1;
  for (let offset = buffer.byteLength - 22; offset >= Math.max(0, buffer.byteLength - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === buffer.byteLength) { end = offset; break; }
  }
  if (end < 0) throw new Error("This file isn't a readable ZIP archive. Choose a ZIP of your finished game.");
  const entries = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  if (entries === 0xffff || start === 0xffffffff || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error("Use a standard single-file ZIP, or publish this build through your AI assistant.");
  if (!entries || entries > 50_000 || start >= end) throw new Error("This ZIP archive is empty or unsupported.");
  let offset = start;
  let index = false;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error("This ZIP archive is damaged. Export your game again.");
    const length = view.getUint16(offset + 28, true);
    const next = offset + 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end || !length) throw new Error("This ZIP archive is damaged. Export your game again.");
    const name = new TextDecoder().decode(new Uint8Array(buffer, offset + 46, length));
    if (name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name) || name.split("/").includes("..")) throw new Error("This archive contains unsupported file paths. Export only your game's build folder.");
    if (view.getUint16(offset + 8, true) & 1) throw new Error("Choose a ZIP that isn't password protected.");
    if (name === "index.html" || name === "./index.html") index = true;
    offset = next;
  }
  if (!index) throw new Error("Your game needs index.html at the top level of the ZIP. Zip the contents of the finished build folder, or use your AI assistant.");
  return { entries };
}

export function fileSize(size: number) { return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`; }

export function publishInstructions(metadata?: { title: string; description: string; category: string; visibility: string; gameId?: string }) {
  const quote = quoteGameArgument;
  const details = metadata ? `${metadata.gameId ? ` --game ${quote(metadata.gameId)}` : ""} --title ${quote(metadata.title)} --description ${quote(metadata.description)} --category ${quote(metadata.category)} --visibility ${metadata.visibility === "public" ? "public" : "unlisted"}` : ' --title "<game title>" --visibility unlisted';
  return `Upload my game to Flumen as a private draft.

1. ${gameMetadataInstructions}
2. ${gameLoginInstructions}
3. Inspect the actual project root with npx @flumen-publish/games@3 games inspect <project-directory>. Let Flumen build supported source projects; no local production build is required. For an intentional prebuilt export use --dir, for source use --source, or use a ZIP with --archive. Respect flumen.json client/server settings.
4. Verify the connected account and intended game before updating. Pass agreed metadata directly: npx @flumen-publish/games@3 games upload <project-directory> --no-open${details}. Edit the supplied values if our agreement differs. A separate games update is unnecessary unless details change or optional media is added.
5. Keep the returned game ID, source ref/digest, generation and revision where available. Poll games status <game-id> while processing; a timeout is not permission to upload again. Diagnose deterministic errors before retrying. For transient requests use backoff and at most two automatic retries unless new evidence justifies more.
6. Once ready, run npx @flumen-publish/games@3 games check <game-id>. Return the playable preview and editor URL with actual check results. Test controls and relevant browser/server logs when available and requested; HTTP success alone is not gameplay verification. Mark unavailable checks not_run. No editor visit or manual author test is required to receive the preview.
7. Video is optional for upload and publication. Do not create or require one unless I want it. If requested, read games draft <game-id> and use games update <game-id> --version <current-version> --video <video-path> for MP4 H.264 or WebM up to 60 seconds and 100 MB. A cover is optional via --thumbnail <image-path>. Read the latest version before edits; preserve the ID and agreed audience. This completes upload; leave it unpublished unless I request publication.
8. ${gamePublicationInstructions("<game-id>")}

Server secrets and server controls belong to authenticated Studio settings; do not invent CLI commands or upload .env files. Keep test resources unless I ask to delete them.`;
}
