// Run in the platform-api image with ffmpeg; fake DB and isolated local storage only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const temp = await mkdtemp(join(tmpdir(), 'flumen-draft-media-'));
process.env.PLATFORM_RELEASE_STORAGE = 'local';
process.env.PLATFORM_LOCAL_UPLOADS_ROOT = join(temp, 'uploads');
process.env.PLATFORM_DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';
const { storeValidatedDraftMedia } = await import('../apps/platform-api/dist/services/world-drafts.js');
let row = { id: 'game_abc', ownerId: 'owner', draftRevision: { version: 1, published: false } };
const tx = { execute: async () => {}, query: { games: { findFirst: async () => row } },
  update: () => ({ set: values => ({ where: () => ({ returning: async () => { row = { ...row, ...values }; return [row]; } }) }) }) };
const db = { query: tx.query, transaction: run => run(tx) };
try {
  const video = join(temp, 'video.mp4'), cover = join(temp, 'cover.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x64:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', video, '-frames:v', '1', cover]);
  await storeValidatedDraftMedia(db, 'owner', row.id, 1, 'video', video, 'video/mp4', 'preview.mp4');
  assert.equal(row.draftRevision.version, 2); assert.ok(row.draftRevision.video.duration > 0);
  assert.ok((await readFile(join(temp, 'uploads', row.draftRevision.video.key))).length > 0);
  await storeValidatedDraftMedia(db, 'owner', row.id, 2, 'cover', cover, 'image/png', 'cover.png');
  assert.equal(row.draftRevision.version, 3); const before = structuredClone(row.draftRevision);
  await assert.rejects(storeValidatedDraftMedia(db, 'owner', row.id, 3, 'video', cover, 'video/mp4', 'wrong.mp4'), /invalid_video/);
  await assert.rejects(storeValidatedDraftMedia(db, 'owner', row.id, 3, 'cover', cover, 'image/jpeg', 'wrong.jpg'), /invalid_cover/);
  await assert.rejects(storeValidatedDraftMedia(db, 'owner', row.id, 2, 'cover', cover, 'image/png', 'stale.png'), /draft_conflict/);
  assert.deepEqual(row.draftRevision, before);
  console.log('Draft media smoke passed: real H.264/PNG validation, stored private files, version checks and failed-replacement preservation.');
} finally { await rm(temp, { recursive: true, force: true }); }
