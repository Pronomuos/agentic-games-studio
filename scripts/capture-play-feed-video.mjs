#!/usr/bin/env node
/**
 * Builds ~12s Play feed MP4 from PNG frames in docs/launch/assets/.
 * Name frames: video-2-01-first.png, video-2-02-swipe.png, … (2s each).
 *
 * Record frames: mobile viewport, /play, swipe .discover-feed (see docs/launch/video-2-play-feed.md).
 *
 * Usage: node scripts/capture-play-feed-video.mjs
 */
import { access, mkdir, readdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const outDir = join(repoRoot, "docs/launch/assets");
const SECONDS_PER_FRAME = 2;
const ENDCARD = join(outDir, "video-2-06-endcard.png");

async function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", args, { stdio: "inherit" });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exit ${code}`))));
  });
}

async function ensureEndcard() {
  try {
    await access(ENDCARD);
    return;
  } catch {
    /* generate */
  }
  const vf = [
    "drawtext=text='flumen':fontsize=96:fontcolor=white:x=(w-text_w)/2:y=(h/2)-120",
    "drawtext=text='Swipe. Play. In your browser.':fontsize=42:fontcolor=#e8e8ea:x=(w-text_w)/2:y=(h/2)+20",
    "drawtext=text='flumen.tech':fontsize=48:fontcolor=#f5d547:x=(w-text_w)/2:y=(h/2)+100",
  ].join(",");
  await runFfmpeg([
    "-y",
    "-f",
    "lavfi",
    "-i",
    "color=c=#0a0a0b:s=1080x1920:d=1",
    "-frames:v",
    "1",
    "-vf",
    vf,
    ENDCARD,
  ]);
}

async function main() {
  await mkdir(outDir, { recursive: true });
  await ensureEndcard();
  const frames = (await readdir(outDir))
    .filter((f) => f.startsWith("video-2-") && f.endsWith(".png"))
    .sort();
  if (!frames.length) {
    console.error(`No video-2-*.png in ${outDir}. Add screenshots first.`);
    process.exit(1);
  }

  const framePaths = frames.map((f) => join(outDir, f));
  const listFile = join(outDir, "video-2-concat.txt");
  const lines = framePaths.flatMap((p) => [`file '${p.replace(/'/g, "'\\''")}'`, `duration ${SECONDS_PER_FRAME}`]);
  lines.push(`file '${framePaths.at(-1).replace(/'/g, "'\\''")}'`);
  await writeFile(listFile, lines.join("\n"));

  const mp4 = join(outDir, "video-2-play-feed.mp4");
  await runFfmpeg([
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listFile,
    "-vf",
    "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    mp4,
  ]);

  console.log(`Wrote ${mp4} (${frames.length} frames × ${SECONDS_PER_FRAME}s)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
