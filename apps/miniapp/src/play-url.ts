/**
 * Embed game builds from the miniapp origin (Telegram WebView blocks cross-origin WebGL iframes on some platforms).
 */
export function isSameOriginReleaseUrl(playUrl: string): boolean {
  try {
    const target = new URL(playUrl);
    return target.pathname.startsWith("/static/releases/");
  } catch {
    return false;
  }
}

export function sameOriginGameEmbedUrl(playUrl: string): string {
  try {
    const target = new URL(playUrl);
    if (!target.pathname.startsWith("/static/releases/")) {
      return playUrl;
    }
    const origin =
      typeof window !== "undefined" ? window.location.origin : playUrl;
    const mini = new URL(origin);
    if (target.hostname === mini.hostname) {
      return playUrl;
    }
    return `${mini.origin}${target.pathname}${target.search}`;
  } catch {
    return playUrl;
  }
}
