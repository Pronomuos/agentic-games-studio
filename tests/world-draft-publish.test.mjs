import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = await mkdtemp(join(tmpdir(), 'flumen-publish-draft-'));
process.env.PLATFORM_DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/unused';
process.env.PLATFORM_RELEASE_STORAGE = 'local';
process.env.PLATFORM_LOCAL_UPLOADS_ROOT = join(root, 'uploads');
process.env.PLATFORM_LOCAL_RELEASES_ROOT = join(root, 'releases');
process.env.PLATFORM_WEB_PUBLIC_URL = 'https://example.test';
process.env.PLATFORM_API_PUBLIC_URL = 'https://api.example.test';
process.env.PLATFORM_PLAY_BASE_URL = 'https://play.example.test';
mock.module(new URL('../apps/platform-api/src/auth.ts', import.meta.url), { namedExports: {
  productUser: async request => request.headers.cookie === 'owner-session' ? { id: 'owner' } : null,
} });
const requestedScopes = [];
mock.module(new URL('../apps/platform-api/src/games-upload-auth.ts', import.meta.url), { namedExports: {
  gamesUploadClient: async (request, _db, scope) => {
    requestedScopes.push(scope);
    return request.headers.authorization === 'Bearer publisher' ? { userId: 'owner' } : null;
  },
} });
const { registerWorldDraftRoutes } = await import('../apps/platform-api/src/routes/world-drafts.ts');
const requireApi = createRequire(new URL('../apps/platform-api/package.json', import.meta.url));
const Fastify = requireApi('fastify');
const { PgDialect } = requireApi('drizzle-orm/pg-core');
const dialect = new PgDialect();

function fixture(overrides = {}) {
  let row = { id: 'game_abc', ownerId: 'owner', title: 'Live title', description: 'Live story',
    visibility: 'public', category: 'arcade', tags: ['live'], publishGeneration: 2, publishStatus: 'ready', publishedAt: new Date(),
    draftRevision: { version: 4, generation: 2, title: 'Reviewed title', description: '', category: 'nature', tags: ['garden'],
      visibility: 'unlisted', engine: 'html5', artifactPrefix: 'drafts/game_abc/2/build',
      video: { key: 'drafts/game_abc/media/video.mp4', contentType: 'video/mp4', duration: 6, name: 'video.mp4' }, coverKey: null, published: false }, ...overrides };
  const tx = { execute: async () => {}, query: {
    games: { findFirst: async ({ where }) => {
      const { params } = dialect.sqlToQuery(where);
      return params.includes(row.id) && params.includes(row.ownerId) ? row : undefined;
    } }, runtimeVersions: { findFirst: async () => undefined },
  }, update: () => ({ set: values => ({ where: async () => { row = { ...row, ...values }; } }) }) };
  const db = { transaction: run => run(tx) };
  const app = Fastify(); registerWorldDraftRoutes(app, db, {});
  return { app, row: () => row };
}
const cliPath = '/api/games-upload/games/game_abc/draft/publish';
const browserPath = '/api/studio/games/game_abc/draft/publish';
const headers = { authorization: 'Bearer publisher' };

test('CLI publishes the reviewed revision, preserves identity, promotes metadata/files, and retries once', async t => {
  await mkdir(join(root, 'uploads/drafts/game_abc/2/build'), { recursive: true });
  await mkdir(join(root, 'uploads/drafts/game_abc/media'), { recursive: true });
  await writeFile(join(root, 'uploads/drafts/game_abc/2/build/index.html'), '<h1>Reviewed world</h1>');
  await writeFile(join(root, 'uploads/drafts/game_abc/media/video.mp4'), 'already validated video');
  const f = fixture(); t.after(() => f.app.close());
  const request = () => f.app.inject({ method: 'POST', url: cliPath, headers, payload: { version: 4 } });
  const result = await request();
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(requestedScopes.at(-1), 'games:publish');
  assert.deepEqual(result.json(), { gameId: 'game_abc', publicUrl: 'https://example.test/worlds/game_abc/reviewed-title' });
  assert.equal(f.row().title, 'Reviewed title'); assert.equal(f.row().description, '');
  assert.equal(f.row().category, 'nature'); assert.deepEqual(f.row().tags, ['garden']);
  assert.equal(f.row().visibility, 'unlisted'); assert.equal(f.row().draftRevision.published, true);
  assert.equal(await readFile(join(root, 'releases/games/game_abc/2/index.html'), 'utf8'), '<h1>Reviewed world</h1>');
  assert.equal(await readFile(join(root, 'releases/previews/game_abc/2-4.mp4'), 'utf8'), 'already validated video');
  assert.deepEqual((await request()).json(), result.json());
});

test('CLI rejects absent publish permission, invalid versions, changed revisions, incomplete builds and other owners', async t => {
  const cases = [
    [{}, { version: 4 }, { authorization: 'Bearer read-only' }, 401],
    [{}, {}, headers, 400], [{}, { version: 0 }, headers, 400], [{}, { version: '4' }, headers, 400],
    [{}, { version: 3 }, headers, 409], [{ publishGeneration: 3 }, { version: 4 }, headers, 409],
    [{ publishStatus: 'building' }, { version: 4 }, headers, 409],
    [{ ownerId: 'other-owner' }, { version: 4 }, headers, 404],
  ];
  for (const [overrides, payload, authHeaders, status] of cases) {
    const f = fixture(overrides); t.after(() => f.app.close());
    const result = await f.app.inject({ method: 'POST', url: cliPath, headers: authHeaders, payload });
    assert.equal(result.statusCode, status, result.body);
    assert.equal(f.row().draftRevision.published, false);
    assert.equal(f.row().title, 'Live title');
  }
  for (const patch of [{ artifactPrefix: null }, { title: '   ' }]) {
    const f = fixture(); Object.assign(f.row().draftRevision, patch); t.after(() => f.app.close());
    const result = await f.app.inject({ method: 'POST', url: cliPath, headers, payload: { version: 4 } });
    assert.equal(result.statusCode, 409); assert.equal(result.json().error, 'draft_incomplete');
  }
});

test('CLI and browser publish ready new and updated worlds without video, including a cover-only draft', async t => {
  const prefix = 'drafts/game_abc/3/build';
  await mkdir(join(root, 'uploads', prefix), { recursive: true });
  await writeFile(join(root, 'uploads', prefix, 'index.html'), '<h1>No video needed</h1>');
  const coverKey = 'drafts/game_abc/media/cover.png';
  await mkdir(join(root, 'uploads/drafts/game_abc/media'), { recursive: true });
  await writeFile(join(root, 'uploads', coverKey), 'already validated cover');
  for (const [url, authHeaders, publishedAt] of [
    [cliPath, headers, null],
    [browserPath, { cookie: 'owner-session', origin: 'https://example.test' }, new Date()],
  ]) {
    const f = fixture({ publishGeneration: 3, publishedAt, previewVideoUrl: 'https://play.example.test/old.mp4' });
    Object.assign(f.row().draftRevision, { generation: 3, artifactPrefix: prefix, video: null, coverKey });
    t.after(() => f.app.close());
    const publish = () => f.app.inject({ method: 'POST', url, headers: authHeaders, payload: { version: 4 } });
    const result = await publish();
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(f.row().draftRevision.published, true);
    assert.equal(f.row().previewVideoUrl, null);
    assert.equal(f.row().thumbnailUrl, 'https://play.example.test/thumbnails/game_abc/3-4.png');
    assert.equal(await readFile(join(root, 'releases/games/game_abc/3/index.html'), 'utf8'), '<h1>No video needed</h1>');
    assert.equal(await readFile(join(root, 'releases/thumbnails/game_abc/3-4.png'), 'utf8'), 'already validated cover');
    assert.deepEqual((await publish()).json(), result.json());
  }
});

test('CLI and browser publish a ready reviewed world without video, cover or description', async t => {
  for (const [url, authHeaders] of [[cliPath, headers], [browserPath, { cookie: 'owner-session', origin: 'https://example.test' }]]) {
    const f = fixture(); f.row().draftRevision.video = null; t.after(() => f.app.close());
    const result = await f.app.inject({ method: 'POST', url, headers: authHeaders, payload: { version: 4 } });
    assert.equal(result.statusCode, 200, result.body);
    assert.equal(f.row().draftRevision.published, true);
    assert.equal(f.row().previewVideoUrl, null);
    assert.equal(f.row().description, '');
  }
});

test('browser publication keeps its session/origin protection and requires a reviewed version', async t => {
  const f = fixture(); t.after(() => f.app.close());
  for (const [authHeaders, payload, status] of [
    [headers, { version: 4 }, 401],
    [{ cookie: 'owner-session', origin: 'https://hostile.test' }, { version: 4 }, 403],
    [{ cookie: 'owner-session', origin: 'https://example.test' }, { version: 3 }, 409],
    [{ cookie: 'owner-session', origin: 'https://example.test' }, {}, 400],
  ]) {
    const result = await f.app.inject({ method: 'POST', url: browserPath, headers: authHeaders, payload });
    assert.equal(result.statusCode, status, result.body);
  }
});

test.after(async () => { mock.restoreAll(); await rm(root, { recursive: true, force: true }); });
