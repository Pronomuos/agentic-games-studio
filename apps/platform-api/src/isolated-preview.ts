/** Public and private versions never share a browser origin. */
export function isolatedAssetScope(host: string, suffix: string) {
  if (!suffix) return null;
  const canonical = host.toLowerCase().replace(/:\d+$/, "");
  const ending = `.${suffix.toLowerCase()}`;
  if (!canonical.endsWith(ending)) return null;
  const match = /^([gp])-([a-f0-9]{1,40})-([1-9][0-9]{0,9})$/.exec(canonical.slice(0, -ending.length));
  if (!match) return null;
  const gameId = `game_${match[2]}`;
  return match[1] === "g" ? { kind: "draft" as const, gameId, prefix: `drafts/${gameId}/${match[3]}/build/` }
    : { kind: "published" as const, gameId, prefix: `games/${gameId}/${match[3]}/` };
}
export function isolatedPrefix(host: string, suffix: string) {
  const scope = isolatedAssetScope(host, suffix);
  return scope?.kind === "draft" ? scope.prefix : null;
}
export function redactRequestUrl(url: string) {
  return url.replace(/(\/draft-preview\/)[^/\s?]+/g, "$1[REDACTED]")
    .replace(/([?&](?:token|code|signature|X-Amz-[^=]+)=)[^&]*/gi, "$1[REDACTED]");
}
