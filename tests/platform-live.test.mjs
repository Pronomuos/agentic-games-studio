import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID, createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import postgres from 'postgres';
import { packageFromVirtualFiles } from '../packages/games-publish/dist/archive.js';

const enabled = process.env.RUN_PLATFORM_LIVE === '1';
const base = process.env.PLATFORM_API_PUBLIC_URL;
const origin = process.env.PLATFORM_WEB_PUBLIC_URL;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('real platform API, auth, PostgreSQL, queue and worker lifecycle', {skip: !enabled, timeout: 120_000}, async t => {
  const database = process.env.PLATFORM_DATABASE_URL;
  assert.ok(new URL(database).pathname.includes('flumen_test'), 'Run only against an isolated test database');
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname), 'Live checks must target a local API');
  const db = postgres(database, {max: 2});
  const createdAuthIds = [];
  t.after(async () => {
    try {
      if (!process.env.PLATFORM_LIVE_FIXTURE_FILE && createdAuthIds.length) await db`delete from platform_auth_users where id = any(${createdAuthIds}::text[])`;
    } finally { await db.end(); }
  });
  const tag = randomUUID().slice(0, 8);
  async function request(path, {cookie, method = 'GET', body, headers = {}, status = 200} = {}) {
    const response = await fetch(base + path, {method, headers: {...(body !== undefined ? {'Content-Type': 'application/json'} : {}), Origin: origin, ...(cookie ? {Cookie: cookie} : {}), ...headers}, ...(body !== undefined ? {body: typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)} : {})});
    const raw = await response.text();
    assert.equal(response.status, status, `${method} ${path}: ${raw.slice(0, 400)}`);
    return {data: raw ? JSON.parse(raw) : null, response};
  }
  async function account(label) {
    const email = `${label}-${tag}@example.test`;
    const password = 'platform-local-check-password-123';
    const {data} = await request('/api/auth/sign-up/email', {method: 'POST', body: {email, password, name: `${label} ${tag}`}});
    createdAuthIds.push(data.user.id);
    // Email transport is deliberately not configured in the isolated test environment.
    await db`update platform_auth_users set email_verified=true where id=${data.user.id}`;
    const login = await request('/api/auth/sign-in/email', {method: 'POST', body: {email, password}});
    const cookie = login.response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
    assert.ok(cookie.includes('session_token'));
    const profile = (await request('/api/studio/profile', {cookie})).data;
    assert.notEqual(profile.userId, data.user.id, 'Product identity is distinct from authentication identity');
    return {cookie, authId: data.user.id, profile};
  }
  const owner = await account('owner');
  const friend = await account('friend');
  let world;
  let hidden;
  const metadata = {title: `Garden ${tag}`, description: 'I made this garden for friends.\n\nLook behind the lemon tree.', category: 'nature', visibility: 'public'};
  await t.test('guest protection, sessions and source validation', async () => {
    await request('/health');
    await request('/api/studio/games', {status: 401});
    await request('/api/studio/publish/link', {method: 'POST', body: {}, status: 403});
    await request('/api/studio/publish/link', {cookie: owner.cookie, method: 'POST', body: {...metadata, url: 'javascript:alert(1)', requestKey: randomUUID()}, status: 400});
    await request('/api/studio/publish/link', {cookie: owner.cookie, method: 'POST', headers: {Origin: 'https://untrusted.example'}, body: {...metadata, url: 'https://garden.example/', requestKey: randomUUID()}, status: 403});
  });
  await t.test('link publication, retries and metadata persistence', async () => {
    const body = {...metadata, url: 'https://garden.example/', requestKey: randomUUID()};
    world = (await request('/api/studio/publish/link', {cookie: owner.cookie, method: 'POST', body})).data;
    assert.equal(world.status, 'ready');
    assert.equal((await request('/api/studio/publish/link', {cookie: owner.cookie, method: 'POST', body})).data.gameId, world.gameId);
    const detail = (await request(`/api/games/${world.gameId}`)).data;
    assert.equal(detail.description, metadata.description);
    assert.equal(detail.playUrl, body.url);
    hidden = (await request('/api/studio/publish/link', {cookie: owner.cookie, method: 'POST', body: {...metadata, title: 'Secret garden', url: 'https://secret.example/', visibility: 'unlisted', requestKey: randomUUID()}})).data;
    assert.equal((await request(`/api/games/${hidden.gameId}`)).data.visibility, 'unlisted');
    assert.ok((await request(`/api/creators/${owner.profile.handle}`)).data.games.some(row => row.id === hidden.gameId));
    assert.ok(!(await request('/api/feed?tab=new')).data.items.some(row => row.id === hidden.gameId));
    await request('/api/studio/publish/link', {cookie: friend.cookie, method: 'POST', body: {...body, gameId: world.gameId, requestKey: randomUUID()}, status: 404});
  });
  let root;
  await t.test('likes, threaded comments, ownership and notifications use real DB', async () => {
    const path = `/api/games/${world.gameId}`;
    assert.equal((await request(path+'/like', {cookie: friend.cookie, method: 'PUT', body: {}})).data.likeCount, 1);
    assert.equal((await request(path+'/like', {cookie: friend.cookie, method: 'PUT', body: {}})).data.likeCount, 1);
    root = (await request(path+'/comments', {cookie: friend.cookie, method: 'POST', body: {body: 'The evening light is lovely.', clientRequestId: randomUUID()}, status: 201})).data;
    const key = randomUUID();
    const replyBody = {body: 'Thank you! Try the little bench.', parentId: root.id, clientRequestId: key};
    const reply = (await request(path+'/comments', {cookie: owner.cookie, method: 'POST', body: replyBody, status: 201})).data;
    assert.equal((await request(path+'/comments', {cookie: owner.cookie, method: 'POST', body: replyBody})).data.id, reply.id);
    const comments = (await request(path+'/comments?sort=new')).data;
    assert.equal(comments[0].author.userId, friend.profile.userId);
    assert.equal(comments[0].replies[0].author.userId, owner.profile.userId);
    await request(`/api/comments/${root.id}`, {cookie: owner.cookie, method: 'PATCH', body: {body: 'Not mine'}, status: 404});
    const inbox = (await request('/api/notifications', {cookie: owner.cookie})).data;
    assert.ok(inbox.items.some(row => row.notification.type === 'game_like'));
    assert.ok(inbox.items.some(row => row.comment?.id === root.id));
    await request('/api/notifications', {cookie: owner.cookie, method: 'POST', body: {all: true}});
    assert.equal((await request('/api/notifications', {cookie: owner.cookie})).data.unread, 0);
    assert.equal((await request(path, {cookie: friend.cookie})).data.commentCount, 2);
  });
  await t.test('ZIP upload is processed by the real worker, and failed updates keep the live world', async () => {
    const good = await packageFromVirtualFiles([{path: 'index.html', content: '<!doctype html><title>Garden check</title><h1>garden-check-live</h1><script src="./main.js"></script>'}, {path: 'main.js', content: 'document.body.dataset.ready="true";'}], 'static');
    const bad = await packageFromVirtualFiles([{path: 'index.html', content: '<script src="missing.js"></script>'}], 'static');
    t.after(async () => { for (const pkg of [good,bad]) { await rm(pkg.temp, {recursive: true, force: true}); await rm(pkg.materializedRoot, {recursive: true, force: true}); } });
    async function upload(pkg) {
      const bytes = await readFile(pkg.archive);
      const start = (await request('/api/studio/publish', {cookie: owner.cookie, method: 'POST', body: {...metadata, gameId: world.gameId, requestKey: randomUUID(), sha256: createHash('sha256').update(bytes).digest('hex'), kind:'static', engine:'html5'}})).data;
      await request(start.upload.url, {cookie: owner.cookie, method: 'PUT', headers: {'Content-Type': 'application/zip', 'X-Publish-Generation': String(start.generation-1)}, body: bytes, status: 409});
      await request(start.upload.url, {cookie: owner.cookie, method: 'PUT', headers: {'Content-Type': 'application/zip', 'X-Publish-Generation': String(start.generation)}, body: bytes});
      for(let n=0;n<80;n++) {const current=(await request(`/api/studio/games/${world.gameId}/publish`,{cookie:owner.cookie})).data;if(['ready','failed'].includes(current.status))return current;await pause(250);}
      throw new Error('Worker did not finish');
    }
    assert.equal((await upload(good)).status, 'ready');
    const before = (await request(`/api/games/${world.gameId}`)).data;
    assert.equal(before.id, world.gameId); assert.equal(before.commentCount, 2);
    assert.match(await fetch(before.playUrl).then(r=>r.text()), /garden-check-live/);
    assert.equal((await upload(bad)).status, 'failed');
    assert.equal((await request(`/api/games/${world.gameId}`)).data.playUrl, before.playUrl);
    assert.equal((await request(`/api/games/${world.gameId}/comments`)).data[0].id, root.id);
  });
  await t.test('search, owner details, plays, metrics, private visibility', async () => {
    const search = (await request(`/api/search?q=${tag}`)).data;
    assert.ok(search.items.some(row=>row.id===world.gameId));
    assert.ok(search.people.some(row=>row.id===owner.profile.userId));
    const path=`/api/games/${world.gameId}`;
    assert.equal((await request(path+'/plays',{cookie:friend.cookie,method:'POST',body:{}})).data.counted,true);
    assert.equal((await request(path+'/plays',{cookie:friend.cookie,method:'POST',body:{}})).data.counted,false);
    const own=(await request(`/api/studio/games/${world.gameId}`,{cookie:owner.cookie})).data;
    assert.ok(own.metrics.some(row=>row.plays===1));
    await request(`/api/studio/games/${world.gameId}`,{cookie:friend.cookie,status:404});
    await request(`/api/studio/games/${hidden.gameId}`,{cookie:owner.cookie,method:'PATCH',body:{visibility:'private'}});
    await request(`/api/games/${hidden.gameId}`,{status:404});
    assert.equal((await request(`/api/games/${hidden.gameId}`,{cookie:owner.cookie})).data.visibility,'private');
    await request(`/api/games/${hidden.gameId}/comments`,{cookie:owner.cookie,status:404});
  });
  await t.test('feed cursor reaches worlds beyond the first page without repeats', async () => {
    for (let n = 0; n < 27; n++) {
      const id = `page_${tag}_${n}`;
      await db`insert into platform_games(id,owner_id,title,slug,description,category,visibility,artifact_url,published_at)
        values (${id},${owner.profile.userId},${`Page garden ${tag} ${n}`},${id},'A little place to share.','nature','public','https://garden.example/',${new Date(Date.now() - n * 1_000)})`;
    }
    const seen = new Set();
    let cursor = null;
    do {
      const page = (await request('/api/feed?tab=new' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''))).data;
      for (const world of page.items) { assert.ok(!seen.has(world.id)); seen.add(world.id); }
      cursor = page.nextCursor;
    } while (cursor);
    for (let n=0; n<27; n++) assert.ok(seen.has(`page_${tag}_${n}`));
  });
  if(process.env.PLATFORM_LIVE_FIXTURE_FILE) await writeFile(process.env.PLATFORM_LIVE_FIXTURE_FILE,JSON.stringify({owner,friend,world,hidden,metadata}),{mode:0o600});
});
