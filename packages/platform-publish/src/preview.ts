import { createHmac, timingSafeEqual } from "node:crypto";

export function previewExpiry(now = Date.now()) { return (Math.floor(now / (30 * 60_000)) + 2) * 30 * 60_000; }
export function signPreviewToken(prefix: string, secret: string, now = Date.now()) {
  if (!/^drafts\/game_[a-f0-9]+\//.test(prefix)) throw new Error("invalid_preview_prefix");
  const value = Buffer.from(JSON.stringify({ prefix, expires: previewExpiry(now) })).toString("base64url");
  return `${value}.${createHmac("sha256", secret).update(value).digest("base64url")}`;
}
export function verifyPreviewToken(token: string, secret: string, now = Date.now()) {
  try {
    const [value, signature, extra] = token.split(".");
    if (!value || !signature || extra !== undefined) return null;
    const expected = createHmac("sha256", secret).update(value).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const data = JSON.parse(Buffer.from(value, "base64url").toString()) as { prefix: string; expires: number };
    if (!Number.isSafeInteger(data.expires) || data.expires <= now || !/^drafts\/game_[a-f0-9]+\//.test(data.prefix)) return null;
    return data.prefix;
  } catch { return null; }
}
export function previewLink(prefix: string, baseUrl: string, secret: string, now = Date.now(), domain = "") {
  const version = /^drafts\/game_([a-f0-9]{1,40})\/([1-9][0-9]{0,9})\/build\/$/.exec(prefix);
  if (domain && version) {
    if (!isValidPreviewDomain(domain)) throw new Error("invalid_preview_domain");
    return { previewUrl: `https://g-${version[1]}-${version[2]}.${domain}/?token=${signPreviewToken(prefix, secret, now)}`, previewExpiresAt: new Date(previewExpiry(now)).toISOString() };
  }
  return { previewUrl: `${baseUrl.replace(/\/$/, "")}/draft-preview/${signPreviewToken(prefix, secret, now)}/index.html`, previewExpiresAt: new Date(previewExpiry(now)).toISOString() };
}

export function isValidPreviewDomain(domain: string) {
  return domain.length <= 199 && /^(?=.{1,199}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(domain);
}
/** Retain linked/legacy releases and disabled deployments without rewriting stored URLs. */
export function publicGameLink(prefix: string | null | undefined, fallback: string, domain = "") {
  const version = /^games\/game_([a-f0-9]{1,40})\/([1-9][0-9]{0,9})$/.exec(prefix ?? "");
  if (!domain || !version) return fallback;
  if (!isValidPreviewDomain(domain)) throw new Error("invalid_preview_domain");
  return `https://p-${version[1]}-${version[2]}.${domain}/`;
}
