import { safeDraftPath } from "./asset-key.js";
import { isolatedAssetScope } from "./isolated-preview.js";
import { readPreviewToken } from "./services/world-drafts.js";

export type PublicVersionCheck = (gameId: string, prefix: string) => Promise<boolean>;
import type { GameEdgeAccess } from "@flumen/shared";

/** Authorization is deliberately never cached, including for already cached bytes. */
export async function resolveGameEdgeAccess(url: URL, cookie: string, domain: string, canReadPublicVersion: PublicVersionCheck): Promise<GameEdgeAccess | null> {
  if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash) return null;
  const scope = isolatedAssetScope(url.host, domain);
  const suffix = safeDraftPath(url.pathname.slice(1) || "index.html");
  if (!scope || !suffix) return null;
  if (scope.kind === "published") {
    if (!await canReadPublicVersion(scope.gameId, scope.prefix.slice(0, -1))) return null;
    return { kind: "asset", bucket: "releases", key: scope.prefix + suffix, private: false };
  }
  const cookies = Object.fromEntries(cookie.split(";").map(v => v.trim().split("=")).filter(p => p.length === 2));
  const grant = url.searchParams.get("token") ?? cookies["__Host-flumen_preview"];
  if (!grant || readPreviewToken(grant) !== scope.prefix) return null;
  if (url.searchParams.has("token")) {
    const payload = JSON.parse(Buffer.from(grant.split(".")[0]!, "base64url").toString()) as { expires: number };
    const target = new URL(url); target.searchParams.delete("token");
    return { kind: "redirect", location: target.pathname + target.search,
      cookie: `__Host-flumen_preview=${grant}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.max(0, Math.floor((payload.expires - Date.now()) / 1000))}` };
  }
  return { kind: "asset", bucket: "uploads", key: scope.prefix + suffix, private: true };
}
