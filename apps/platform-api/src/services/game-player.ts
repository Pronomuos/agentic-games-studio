import { createHash } from "node:crypto";

export type SharedGame = {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string | null;
  artifactUrl: string | null;
  visibility: string;
  publishedAt: Date | string | null;
  artifactPrefix?: string | null;
};

export const X_FRAME_ANCESTORS = "https://x.com https://twitter.com https://cards-frame.x.com https://cards-frame.twitter.com https://platform.x.com https://platform.twitter.com https://syndication.twitter.com";

function html(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function httpUrl(value: string | null, base: string) {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

/** Only published, isolated game builds are exposed by the anonymous player. */
export function renderGamePlayer(game: SharedGame, options: {
  webUrl: string;
  playBaseUrl: string;
  embedded: boolean;
  playerCardsEnabled: boolean;
}) {
  const web = new URL(options.webUrl);
  const playBase = new URL(options.playBaseUrl);
  const play = httpUrl(game.artifactUrl, web.href);
  const prefix = playBase.pathname.replace(/\/$/, "");
  if (!["public", "unlisted"].includes(game.visibility) || !game.publishedAt || !play || play.origin !== playBase.origin
    || !play.pathname.startsWith(`${prefix}/`)) return null;
  const image = httpUrl(game.thumbnailUrl, web.href);
  const shareUrl = new URL(`/share/${encodeURIComponent(game.id)}`, web).href;
  const embedUrl = new URL(`/embed/${encodeURIComponent(game.id)}`, web).href;
  const gameUrl = new URL(`/play?game=${encodeURIComponent(game.id)}`, web).href;
  const title = html(game.title);
  const description = html(game.description.slice(0, 200) || `Play ${game.title} on Flumen.`);
  const script = `
const stage = document.querySelector('#stage');
const poster = document.querySelector('#poster');
const playButton = document.querySelector('#play');
const expand = document.querySelector('#expand');
const status = document.querySelector('#status');
let started = false;
playButton.addEventListener('click', () => {
  if (started) return;
  started = true;
  const frame = document.createElement('iframe');
  frame.title = document.querySelector('h1').textContent;
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock allow-orientation-lock');
  frame.setAttribute('allow', 'autoplay; fullscreen; gamepad');
  frame.allowFullscreen = true;
  frame.src = stage.dataset.src;
  frame.addEventListener('load', () => { status.textContent = ''; frame.focus(); });
  poster.hidden = true;
  status.textContent = 'Loading game…';
  stage.append(frame);
  fetch('/api/games/' + encodeURIComponent(stage.dataset.gameId) + '/plays', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
});
expand.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (stage.requestFullscreen) await stage.requestFullscreen();
    else throw new Error('fullscreen_unavailable');
  } catch {
    if (window.self !== window.top) window.open(stage.dataset.embedUrl, '_blank', 'noopener,noreferrer');
    else {
      stage.classList.toggle('expanded');
      expand.setAttribute('aria-pressed', String(stage.classList.contains('expanded')));
    }
  }
});
document.addEventListener('fullscreenchange', () => {
  const active = Boolean(document.fullscreenElement);
  expand.setAttribute('aria-pressed', String(active));
  expand.setAttribute('aria-label', active ? 'Exit full screen' : 'Expand game');
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') { stage.classList.remove('expanded'); expand.setAttribute('aria-pressed', 'false'); } });
`;
  const hash = createHash("sha256").update(script).digest("base64");
  const card = options.playerCardsEnabled && image ? "player" : "summary_large_image";
  const content = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${title} — Flumen</title><meta name="description" content="${description}">
<link rel="canonical" href="${html(shareUrl)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="Flumen"><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:url" content="${html(shareUrl)}">
<meta name="twitter:card" content="${card}"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}">
${image ? `<meta property="og:image" content="${html(image.href)}"><meta name="twitter:image" content="${html(image.href)}"><meta name="twitter:image:alt" content="${title}">` : ""}
${card === "player" ? `<meta name="twitter:player" content="${html(embedUrl)}"><meta name="twitter:player:width" content="640"><meta name="twitter:player:height" content="360">` : ""}
<style>
*{box-sizing:border-box}html,body{margin:0;min-height:100%;background:#fffaf0;color:#191919;font-family:Arial,Helvetica,sans-serif}body{display:grid;place-items:center;min-height:100dvh}main{width:min(100%,760px);padding:20px}.top{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 0 14px}.brand{font-size:26px;font-weight:900;letter-spacing:-1.2px;color:inherit;text-decoration:none}a{color:inherit}.open{font-size:14px;font-weight:700}h1{font-size:20px;margin:0}p{font-size:15px;line-height:1.5;margin:8px 0 0;color:#626056}.stage{position:relative;width:100%;aspect-ratio:16/9;border:3px solid #191919;box-shadow:4px 4px 0 #191919;background:#101411;overflow:hidden}.stage iframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:#101411}.poster{position:absolute;inset:0;display:grid;place-items:center;overflow:hidden}.poster[hidden]{display:none}.poster img{position:absolute;width:100%;height:100%;object-fit:cover}.shade{position:absolute;inset:0;background:linear-gradient(transparent,#0009)}button{font:inherit;cursor:pointer}#play{position:relative;display:flex;align-items:center;gap:12px;border:3px solid #191919;box-shadow:4px 4px 0 #191919;background:#ffdd36;padding:17px 28px;font-size:20px;font-weight:800}#play:hover{background:#ffe86b}#play:focus-visible,#expand:focus-visible{outline:4px solid #7752df;outline-offset:4px}#expand{position:absolute;right:12px;top:12px;z-index:3;display:grid;place-items:center;width:42px;height:42px;border:2px solid #191919;border-radius:50%;background:#fffaf0;color:#191919}#expand svg{width:22px;height:22px}#status{position:absolute;inset:0;display:grid;place-items:center;color:white;pointer-events:none}footer{margin-top:18px}.stage:fullscreen,.stage.expanded{width:100%;height:100%;border:0;box-shadow:none}.stage.expanded{position:fixed;inset:0;z-index:10}.embedded main{padding:0;width:100%;max-width:none}.embedded .top,.embedded footer{display:none}.embedded .stage{height:100dvh;border:0;box-shadow:none}.badge{position:absolute;left:12px;bottom:12px;z-index:2;background:#fffaf0;color:#191919;border:2px solid #191919;padding:5px 10px;font-weight:900;text-decoration:none;font-size:15px;letter-spacing:-.5px}@media(max-width:600px){main{padding:12px}.top{margin-bottom:12px}}
</style></head><body class="${options.embedded ? "embedded" : "standalone"}"><main>
<header class="top"><a class="brand" href="${html(web.origin)}" target="_blank" rel="noopener noreferrer">flumen</a><a class="open" href="${html(gameUrl)}" target="_blank" rel="noopener noreferrer">Open on Flumen ↗</a></header>
<section class="stage" id="stage" aria-label="${title}" data-src="${html(play.href)}" data-game-id="${html(game.id)}" data-embed-url="${html(embedUrl)}">
<div id="poster" class="poster">${image ? `<img src="${html(image.href)}" alt="" fetchpriority="high">` : ""}<div class="shade"></div><button id="play" type="button" aria-label="Play ${title}"><span aria-hidden="true">▶</span> Play</button></div>
<span id="status" role="status"></span><button type="button" id="expand" aria-label="Expand game" aria-pressed="false" title="Expand"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/></svg></button>
${options.embedded ? `<a class="badge" href="${html(gameUrl)}" target="_blank" rel="noopener noreferrer">flumen ↗</a>` : ""}
</section><footer><h1>${title}</h1><p>${description}</p></footer></main><script>${script}</script></body></html>`;
  return {
    html: content,
    csp: `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src http: https:; frame-src ${play.origin}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' ${X_FRAME_ANCESTORS}`,
  };
}
