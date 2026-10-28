import { parse, type DefaultTreeAdapterMap } from "parse5";

export type PreviewHttpCheck = { path: string; status: number | null; ok: boolean; errorCode?: string; contentType?: string };
export function previewCheckPath(value: string) {
  if (!value.startsWith("/") || value.startsWith("//") || value.length > 1024 || /[?#\\\x00-\x1f]/.test(value)) throw new Error("invalid_preview_path");
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { throw new Error("invalid_preview_path"); }
  if (/[?#]/.test(decoded)) throw new Error("invalid_preview_path");
  if (/[\\%\x00-\x1f]/.test(decoded) || decoded.startsWith("//") || decoded.slice(1).split("/").some(p => p === "." || p === ".." || !p && decoded !== "/")) throw new Error("invalid_preview_path");
  return decoded;
}

/** Bounded HTTP verification; never executes scripts or exports grants/cookies. */
export async function checkPreviewHttp(previewUrl: string, paths?: string[], fetcher: typeof fetch = fetch) {
  if (paths && (!paths.length || paths.length > 12)) throw new Error("invalid_preview_paths");
  const requested = paths?.map(previewCheckPath);
  const initial = new URL(previewUrl);
  if (initial.username || initial.password || initial.protocol !== "https:" && !(initial.protocol === "http:" && ["localhost", "127.0.0.1"].includes(initial.hostname))) throw new Error("invalid_preview_origin");
  const legacy = /^(.*\/draft-preview\/[^/]+\/)/.exec(initial.pathname)?.[1];
  const base = new URL(legacy ?? "/", initial.origin);
  const modern = /^g-([a-f0-9]+)-([1-9][0-9]*)\./.exec(initial.hostname);
  const alias = modern ? `/__flumen_cdn/drafts/game_${modern[1]}/${modern[2]}/build/` : null;
  const deadline = Date.now() + 30_000;
  let cookie = "";
  const checks: PreviewHttpCheck[] = [];
  async function request(target: URL, method: "GET" | "HEAD") {
    let url = target;
    for (let hop = 0; hop < 6; hop++) {
      if (url.username || url.password || url.origin !== initial.origin || legacy && !url.pathname.startsWith(legacy)
        || url.pathname.startsWith("/__flumen_cdn/") && (!alias || !url.pathname.startsWith(alias))) throw new Error("unsafe_preview_redirect");
      if (Date.now() >= deadline) throw new Error("preview_check_timeout");
      const response = await fetcher(url, { method, redirect: "manual", credentials: "omit",
        headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(Math.min(10_000, deadline - Date.now())) });
      const cookies = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
      for (const value of cookies) {
        const match = /^(__Host-flumen_preview=[A-Za-z0-9_.-]+)(?:;|$)/.exec(value);
        if (match) cookie = match[1]!;
      }
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location) throw new Error("invalid_preview_redirect");
      url = new URL(location, url);
    }
    throw new Error("preview_redirect_limit");
  }
  async function check(path: string, root = false) {
    try {
      const response = await request(root ? initial : new URL(path.slice(1), base), root ? "GET" : "HEAD");
      const contentType = response.headers.get("content-type") ?? "";
      const expected = root ? /text\/html|application\/xhtml\+xml/i : /\.m?js$/i.test(path) ? /javascript/i : /\.css$/i.test(path) ? /text\/css/i : /\.wasm$/i.test(path) ? /application\/wasm/i : null;
      const ok = response.status === 200 && (!expected || expected.test(contentType));
      checks.push({ path, status: response.status, contentType, ok, ...(!ok ? { errorCode: response.status === 200 ? "unexpected_content_type" : "preview_http_error" } : {}) });
      if (!root || !ok) { await response.body?.cancel(); return null; }
      const reader = response.body?.getReader();
      if (!reader) return "";
      let bytes = 0; const chunks: Uint8Array[] = [];
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes += value.length;
          if (bytes > 2 * 1024 * 1024) throw new Error("preview_html_too_large");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => undefined); }
      return Buffer.concat(chunks).toString("utf8");
    } catch (error) {
      const code = error instanceof Error && /^(?:preview_[a-z_]+|unsafe_preview_redirect|invalid_preview_redirect)$/.test(error.message) ? error.message : "preview_request_failed";
      const previous = checks.find(c => c.path === path);
      if (previous) { previous.ok = false; previous.errorCode = code; }
      else checks.push({ path, status: null, ok: false, errorCode: code });
      return null;
    }
  }
  const html = await check("/", true);
  const resources = new Set(requested?.filter(p => p !== "/") ?? []);
  if (!requested && html) {
    const stack: DefaultTreeAdapterMap["node"][] = [parse(html)];
    while (stack.length && resources.size < 12) {
      const node = stack.pop()!;
      if ("tagName" in node) {
        const attrs = Object.fromEntries(node.attrs.map(a => [a.name, a.value]));
        const ref = attrs.src ?? (node.tagName === "link" && /^(?:stylesheet|icon|preload|modulepreload)$/.test(attrs.rel ?? "") ? attrs.href : undefined);
        if (ref) {
          try {
            const target = new URL(ref, base);
            if (target.origin === base.origin && (!legacy || target.pathname.startsWith(legacy))) {
              const path = legacy ? "/" + target.pathname.slice(legacy.length) : target.pathname;
              if (path !== "/") resources.add(previewCheckPath(path));
            }
          } catch { /* Untrusted HTML references are never fetched outside this scope. */ }
        }
      }
      if ("childNodes" in node) for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
    }
  }
  if (checks[0]?.ok) for (const path of resources) await check(path);
  return { passed: checks.length > 0 && checks.every(c => c.ok), checkedAt: new Date().toISOString(), checks,
    browserGameplay: "not_run" as const, coverage: "HTML and up to 12 same-origin resources directly referenced by HTML; JavaScript is not executed" };
}
