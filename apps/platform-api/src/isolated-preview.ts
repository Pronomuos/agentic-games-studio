import { isolatedAssetScope } from "@flumen/shared";
export { isolatedAssetScope };
export function isolatedPrefix(host: string, suffix: string) {
  const scope = isolatedAssetScope(host, suffix);
  return scope?.kind === "draft" ? scope.prefix : null;
}
export function redactRequestUrl(url: string) {
  return url.replace(/(\/draft-preview\/)[^/\s?]+/g, "$1[REDACTED]")
    .replace(/([?&](?:token|code|signature|X-Amz-[^=]+)=)[^&]*/gi, "$1[REDACTED]");
}
