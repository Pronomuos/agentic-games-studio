import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLATFORM_DATABASE_URL ??= 'postgresql://flumen:flumen@127.0.0.1:1/unused';
process.env.PLATFORM_RELEASE_STORAGE = 'local';
const { promoteDraft, publishReviewedDraft } = await import('../apps/platform-api/src/services/world-drafts.ts');
const { env } = await import('../apps/platform-api/src/env.ts');

test('draft promotion copies the playable build with any combination of optional media', async t => {
  const root = await mkdtemp(join(tmpdir(), 'flumen-optional-media-'));
  const previous = { localUploadsRoot: env.localUploadsRoot, localReleasesRoot: env.localReleasesRoot };
  env.localUploadsRoot = join(root, 'uploads');
  env.localReleasesRoot = join(root, 'releases');
  t.after(async () => { Object.assign(env, previous); await rm(root, { recursive: true, force: true }); });
  for (const [cover, video] of [[false, false], [true, false], [false, true], [true, true]]) {
    await t.test(`cover=${cover}, video=${video}`, async () => {
      const gameId = `game_${Number(cover)}${Number(video)}`;
      const prefix = `drafts/${gameId}/1/build`;
      await mkdir(join(env.localUploadsRoot, prefix, 'assets'), { recursive: true });
      await writeFile(join(env.localUploadsRoot, prefix, 'index.html'), '<h1>Ready</h1>');
      await writeFile(join(env.localUploadsRoot, prefix, 'assets/main.js'), 'window.ready = true');
      const coverKey = `${prefix}/cover.png`, videoKey = `${prefix}/preview.mp4`;
      if (cover) await writeFile(join(env.localUploadsRoot, coverKey), 'cover-fixture');
      if (video) await writeFile(join(env.localUploadsRoot, videoKey), 'video-fixture');
      const promoted = await promoteDraft(gameId, {
        generation: 1, version: 2, artifactPrefix: prefix,
        coverKey: cover ? coverKey : null,
        video: video ? { key: videoKey, contentType: 'video/mp4' } : null,
      });
      assert.equal(await readFile(join(env.localReleasesRoot, promoted.artifactPrefix, 'index.html'), 'utf8'), '<h1>Ready</h1>');
      assert.equal(await readFile(join(env.localReleasesRoot, promoted.artifactPrefix, 'assets/main.js'), 'utf8'), 'window.ready = true');
      assert.equal(promoted.previewVideoUrl, video ? `${env.playBaseUrl}/previews/${gameId}/1-2.mp4` : null);
      if (video) assert.equal(await readFile(join(env.localReleasesRoot, `previews/${gameId}/1-2.mp4`), 'utf8'), 'video-fixture');
      if (cover) assert.equal(await readFile(join(env.localReleasesRoot, `thumbnails/${gameId}/1-2.png`), 'utf8'), 'cover-fixture');
      else assert.equal('thumbnailUrl' in promoted, false);
    });
  }
  await t.test('the publication transaction accepts no media but rejects invalid title, visibility and stale versions', async () => {
    const draft = { generation: 1, version: 2, artifactPrefix: 'drafts/game_00/1/build', title: 'A garden', description: '', visibility: 'unlisted', published: false, video: null, coverKey: null };
    const game = { id: 'game_00', draftRevision: draft, publishGeneration: 1, publishStatus: 'ready', visibility: 'private', publishedAt: null };
    let committed;
    const tx = {
      execute: async () => {},
      query: { games: { findFirst: async () => game }, runtimeVersions: { findFirst: async () => undefined } },
      update: () => ({ set: values => ({ where: async () => { committed = values; } }) }),
    };
    const db = { transaction: action => action(tx) };
    await assert.rejects(publishReviewedDraft(db, 'owner', game.id, 1), /draft_conflict/);
    draft.title = '   ';
    await assert.rejects(publishReviewedDraft(db, 'owner', game.id, 2), /draft_incomplete/);
    draft.title = 'A garden'; draft.visibility = 'invalid';
    await assert.rejects(publishReviewedDraft(db, 'owner', game.id, 2), /invalid_input/);
    assert.equal(committed, undefined);
    draft.visibility = 'unlisted';
    const result = await publishReviewedDraft(db, 'owner', game.id, 2);
    assert.equal(result.gameId, game.id);
    assert.equal(committed.previewVideoUrl, null);
    assert.equal(committed.visibility, 'unlisted');
    assert.equal(committed.draftRevision.published, true);
  });
});
