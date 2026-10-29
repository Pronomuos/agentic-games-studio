export function safeAssetKey(raw: string) {
  let key: string;
  try {
    key = decodeURIComponent(raw).replaceAll("\\", "/").replace(/^\/+/, "");
  } catch {
    return null;
  }
  if (!/^(?:games|releases|thumbnails|previews)\//.test(key) || key.split("/").some((part) => !part || part === "." || part === "..")) {
    return null;
  }
  return key;
}

export { safeDraftPath } from "@flumen/shared";
