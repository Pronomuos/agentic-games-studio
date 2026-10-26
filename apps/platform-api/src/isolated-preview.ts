/** Each immutable game generation receives its own browser origin. */
export function isolatedPrefix(host: string, suffix: string) {
  if (!suffix) return null;
  const canonical = host.toLowerCase().replace(/:\d+$/, "");
  const ending = `.${suffix.toLowerCase()}`;
  if (!canonical.endsWith(ending)) return null;
  const match = /^g-([a-f0-9]{1,40})-([1-9][0-9]{0,9})$/.exec(canonical.slice(0, -ending.length));
  return match ? `drafts/game_${match[1]}/${match[2]}/build/` : null;
}
export function redactRequestUrl(url: string) {
  return url.replace(/(\/draft-preview\/)[^/\s?]+/g, "$1[REDACTED]")
    .replace(/([?&](?:token|code|signature|X-Amz-[^=]+)=)[^&]*/gi, "$1[REDACTED]");
}
