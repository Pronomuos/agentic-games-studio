import { lookup } from "node:dns/promises";
import { createWriteStream } from "node:fs";
import { request } from "node:https";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import ipaddr from "ipaddr.js";

export function validateDownloadUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("invalid_download_url"); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) throw new Error("invalid_download_url");
  return url;
}
export function isPublicAddress(address: string) {
  try {
    const parsed = ipaddr.process(address);
    return parsed.range() === "unicast";
  } catch { return false; }
}
export async function resolvePublicDownloadUrl(value: string, resolver: typeof lookup = lookup) {
  const url = validateDownloadUrl(value);
  const addresses = await resolver(url.hostname.replace(/^\[|\]$/g, ""), { all: true, verbatim: true });
  if (!addresses.length || addresses.some(result => !isPublicAddress(result.address))) throw new Error("forbidden_download_address");
  return { url, address: addresses[0]! };
}

// Connect directly to the vetted IP; TLS still verifies the original hostname.
// No platform credentials or caller-supplied headers reach the file host.
export async function downloadFile(value: string, destination: string, maxBytes: number, signal = AbortSignal.timeout(5 * 60_000)) {
  for (let redirects = 0; redirects <= 3; redirects++) {
    let target: Awaited<ReturnType<typeof resolvePublicDownloadUrl>>;
    try { target = await resolvePublicDownloadUrl(value); } catch { throw new Error("forbidden_download_address"); }
    const { url, address } = target;
    const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const req = request({ protocol: "https:", hostname: address.address, family: address.family, port: 443, servername: url.hostname,
        path: url.pathname + url.search, method: "GET", headers: { Host: url.host, "Accept-Encoding": "identity" }, signal }, resolve);
      req.setTimeout(30_000, () => req.destroy(new Error("download_timeout")));
      req.on("error", () => reject(new Error("download_failed")));
      req.end();
    });
    if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0)) {
      const location = response.headers.location; response.destroy();
      if (!location || redirects === 3) throw new Error("download_redirect_limit");
      try { value = new URL(location, url).toString(); } catch { throw new Error("invalid_download_url"); }
      continue;
    }
    if (response.statusCode !== 200) { response.destroy(); throw new Error("download_unavailable"); }
    if (Number(response.headers["content-length"] ?? 0) > maxBytes) { response.destroy(); throw new Error("file_too_large"); }
    let bytes = 0;
    const limiter = new Transform({ transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length; done(bytes > maxBytes ? new Error("file_too_large") : null, chunk);
    } });
    try { await pipeline(response, limiter, createWriteStream(destination, { flags: "wx" }), { signal }); }
    catch (error) { throw new Error(error instanceof Error && error.message === "file_too_large" ? "file_too_large" : "download_failed"); }
    if (!bytes) throw new Error("empty_download");
    return;
  }
  throw new Error("download_redirect_limit");
}
