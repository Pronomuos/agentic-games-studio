# Video 2 · Play feed

**Thread (EN)** — pair with Video 1 (Publish)

> We've also made discovering games as easy as scrolling.  
> Swipe through games and play them instantly, right in your browser.  
> **Play feed**

**Format:** vertical screencast · **~0:12** · no voice (optional light music) · 1080×1920 or 1170×2532

**CTA frame (optional end card):** `flumen.tech` / your production URL

---

## Shot list (12 s)

| Time | Action | On-screen focus |
|------|--------|-----------------|
| 0:00–0:02 | Open **Play** (`/play`). First game already running in feed. | Sidebar **Play** highlighted, game canvas full bleed |
| 0:02–0:04 | **Swipe up** (or scroll) to next game. | Obvious cut to a different title/thumbnail |
| 0:04–0:06 | **Swipe up** again. | Third game — shows variety |
| 0:06–0:08 | Brief pause on gameplay; optional tap **Like** or **Save** (subtle). | Engagement rail visible |
| 0:08–0:10 | One more swipe OR tap **Explore** then back to Play (only if smooth). | “Discover” feeling |
| 0:10–0:12 | Hold on playing game OR end card: **flumen** wordmark + “Play in your browser” | Clean logo / URL |

**Do not show:** Studio, publish flow, agent terminal (that’s Video 1).

---

## Recording tips

1. **Device:** record iPhone-sized viewport (9:16) or use QuickTime → crop vertical.
2. **Data:** mock (`pnpm dev:mock`) or production with several public games in the last 7 days.
3. **Cursor:** hide cursor; use trackpad swipe gestures on the feed scroller (`.discover-feed`).
4. **URL bar:** hide in production recording (fullscreen app) or crop in post.
5. **Pacing:** ~2 s per swipe — same rhythm as Video 1.

---

## Tweet / reply (copy-paste)

```
We've also made discovering games as easy as scrolling.
Swipe through games and play them instantly, right in your browser.
Play feed

🎬 Video 2 · Play
Agent-free — just open and play.
```

**Founder @yourhandle · Reply** (under Video 1 thread)

---

## Automated frame capture (repo)

```bash
# Dev server with mock catalog
cd apps/web && pnpm dev:mock

# From repo root (requires ffmpeg)
node scripts/capture-play-feed-video.mjs
# → docs/launch/assets/video-2-play-feed.mp4
```

Re-run after UI changes; replace `[link]` in main post with your live URL.

**Prerequisite:** `brew install ffmpeg` (then rerun the script above).

---

## Full thread (Video 1 + Video 2)

**Post**

We've been seeing so many cool vibe-coded games shared as videos and screenshots all over the internet.  
We wanted one place where anyone could publish, share, and actually play them.  
So we made Flumen.  
Check it out: [link]

**Reply 1 · Video 1 · Publish**

You can publish games directly from your coding agent.  
Once published, anyone can open and play them instantly in their browser.  
🎬 Agent → Publish → Playable game (~0:12 screencast)

**Reply 2 · Video 2 · Play** ← this doc

We've also made discovering games as easy as scrolling.  
Swipe through games and play them instantly, right in your browser.  
🎬 Play feed (~0:10–0:12) · frames in `docs/launch/assets/video-2-*.png`
