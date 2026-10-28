import { createHmac } from "node:crypto";
import { safeDraftPath } from "@flumen/shared";

export const CDN_PATH = "/__flumen_cdn/";
/** A stale DNS answer can still route a signed alias to the VM. Existing game
 * authorization remains mandatory; the signature itself never grants origin access. */
export function isGcpCdnFallback(path: string) {
  const url = new URL(path, "https://origin.invalid");
  return url.pathname.startsWith(CDN_PATH) && url.searchParams.has("Signature");
}
export type GcpCdnConfig = { releaseStorage: string; gcpCdnHosts: string[]; gcpCdnKeyName: string; gcpCdnKey: string };
export function validateGcpCdnConfig(config: GcpCdnConfig, domain: string) {
  if (!config.gcpCdnHosts.length) return;
  if (config.releaseStorage !== "gcs" || !domain || !/^[A-Za-z0-9_-]{1,63}$/.test(config.gcpCdnKeyName)
    || !/^[A-Za-z0-9_-]{22}(?:==)?$/.test(config.gcpCdnKey) || Buffer.from(config.gcpCdnKey, "base64url").length !== 16
    || config.gcpCdnHosts.some(host => host !== "*" && (!host.endsWith("." + domain) || !/^[a-z0-9.-]+$/.test(host)))) throw new Error("Invalid GCP CDN configuration");
}
/** Aliases preserve relative CSS/module imports after the CDN redirects an asset. */
export function gameAssetSuffix(path: string, prefix: string) {
  if (!path.startsWith(CDN_PATH)) return safeDraftPath(path.slice(1) || "index.html");
  const key = safeDraftPath(path.slice(CDN_PATH.length));
  return key?.startsWith(prefix) ? safeDraftPath(key.slice(prefix.length)) : null;
}
/** This capability authorizes one immutable file on one game host, for at most 60s. */
export function gcpCdnRedirect(config: GcpCdnConfig, host: string, key: string, grantExpires?: number, now = Date.now(), serviceWorker = false) {
  if (config.releaseStorage !== "gcs" || !config.gcpCdnHosts.length
    || !config.gcpCdnHosts.some(allowed => allowed === "*" || allowed === host)) return null;
  // Preserve document URLs, navigation and HTML base paths. Only asset bytes bypass the VM.
  if (serviceWorker || /\.html?(?:\.(?:gz|br))?$/i.test(key)) return null;
  const expires = Math.floor(Math.min(now + 60_000, grantExpires ?? Infinity) / 1000);
  if (expires <= Math.floor(now / 1000)) return null;
  const target = `https://${host}${CDN_PATH}${key.split("/").map(encodeURIComponent).join("/")}?Expires=${expires}&KeyName=${config.gcpCdnKeyName}`;
  const signature = createHmac("sha1", Buffer.from(config.gcpCdnKey, "base64url")).update(target).digest("base64").replaceAll("+", "-").replaceAll("/", "_");
  return `${target}&Signature=${signature}`;
}
