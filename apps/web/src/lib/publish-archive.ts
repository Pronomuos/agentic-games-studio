export const MAX_BROWSER_ARCHIVE = 250 * 1024 * 1024;

/** Read filenames without inflating the build. The worker performs final archive validation. */
export function inspectWorldArchive(buffer: ArrayBuffer) {
  if (buffer.byteLength > MAX_BROWSER_ARCHIVE) throw new Error("This archive is too large for browser upload. Use your AI assistant for builds over 250 MB.");
  const view = new DataView(buffer);
  let end = -1;
  for (let offset = buffer.byteLength - 22; offset >= Math.max(0, buffer.byteLength - 65_557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === buffer.byteLength) { end = offset; break; }
  }
  if (end < 0) throw new Error("This file isn't a readable ZIP archive. Choose a ZIP of your finished world.");
  const entries = view.getUint16(end + 10, true);
  const start = view.getUint32(end + 16, true);
  if (entries === 0xffff || start === 0xffffffff || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error("Use a standard single-file ZIP, or publish this build through your AI assistant.");
  if (!entries || entries > 50_000 || start >= end) throw new Error("This ZIP archive is empty or unsupported.");
  let offset = start;
  let index = false;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) throw new Error("This ZIP archive is damaged. Export your world again.");
    const length = view.getUint16(offset + 28, true);
    const next = offset + 46 + length + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    if (next > end || !length) throw new Error("This ZIP archive is damaged. Export your world again.");
    const name = new TextDecoder().decode(new Uint8Array(buffer, offset + 46, length));
    if (name.includes("\0") || name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name) || name.split("/").includes("..")) throw new Error("This archive contains unsupported file paths. Export only your world's build folder.");
    if (view.getUint16(offset + 8, true) & 1) throw new Error("Choose a ZIP that isn't password protected.");
    if (name === "index.html" || name === "./index.html") index = true;
    offset = next;
  }
  if (!index) throw new Error("Your world needs index.html at the top level of the ZIP. Zip the contents of the finished build folder, or use your AI assistant.");
  return { entries };
}

export function fileSize(size: number) { return size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`; }

export function publishInstructions(metadata?: { title: string; description: string; category: string; visibility: string; gameId?: string }) {
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const details = metadata ? `${metadata.gameId ? ` --game ${quote(metadata.gameId)}` : ""} --title ${quote(metadata.title)} --description ${quote(metadata.description)} --category ${quote(metadata.category)} --visibility ${metadata.visibility === "public" ? "public" : "unlisted"}` : ' --title "<world title>" --visibility unlisted';
  return `Upload my interactive world to Flumen as a private draft.\n\n1. Ask me to confirm the exact title (required, 1–100 characters) and whether to include a description (optional, up to 5,000 characters). You may suggest both, but you must ask and wait for my explicit answer before uploading or changing them, even if values are already filled in. Never use the folder or archive name as a fallback title. If I skip the description, omit --description or send an empty string.\n2. Find the finished browser build containing index.html. Build the project if needed.\n3. Run npx @flumen-publish/games@3 login and let me approve the connection in my browser.\n4. Run npx @flumen-publish/games@3 games upload --dir <build-directory>${details}\n5. Wait until the draft is ready and open the editor URL so I can review Details, optionally edit the description, and add a video preview. I can return from Visibility to Details before publishing. I will click Publish world myself.\n\nUse the same world ID for future updates so its link and comments stay together.`;
}
