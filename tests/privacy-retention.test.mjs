import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { assertLegalConfiguration } from '../apps/platform-api/src/legal-configuration.ts';
import { installPrivacyErrorHandler, privacyLogger } from '../apps/platform-api/src/privacy-logger.ts';

test('legal publication requires real public facts and operations attestation', () => {
  assert.doesNotThrow(() => assertLegalConfiguration({}));
  assert.throws(() => assertLegalConfiguration({ PLATFORM_LEGAL_PUBLISHED: 'true' }), /PUBLISHER_NAME/);
  const config = { PLATFORM_LEGAL_PUBLISHED: 'true', PLATFORM_PUBLISHER_NAME: 'Test Publisher', PLATFORM_HOSTING_LOCATIONS: 'Confirmed regions', PLATFORM_EMAIL_PROVIDER: 'Mail provider', PLATFORM_LEGAL_EFFECTIVE_DATE: '2026-10-25' };
  assert.throws(() => assertLegalConfiguration(config), /Verify backup/);
  assert.doesNotThrow(() => assertLegalConfiguration({ ...config, PLATFORM_PRIVACY_OPERATIONS_VERIFIED: 'true' }));
});

test('request logs omit identifiers, URL query, signed preview tokens, IP and exception details', async () => {
  const require = createRequire(new URL('../apps/platform-api/package.json', import.meta.url));
  const Fastify = require('fastify');
  let output = '';
  const stream = { write(chunk) { output += chunk; } };
  const app = Fastify({ logger: { ...privacyLogger, stream } });
  installPrivacyErrorHandler(app);
  app.get('/preview/:secret', async () => { throw new Error('password=very-secret; person@example.invalid'); });
  await app.inject({ url: '/preview/signed-token-secret?code=oauth-code-secret', headers: { authorization: 'Bearer token-secret', cookie: 'session=session-secret' } });
  await app.close();
  for (const secret of ['signed-token-secret', 'oauth-code-secret', 'token-secret', 'session-secret', 'very-secret', 'person@example.invalid', '127.0.0.1']) assert.ok(!output.includes(secret), secret);
});

const testUrl = process.env.PLATFORM_PRIVACY_TEST_DATABASE_URL;
test('privacy maintenance and deletion on an isolated PostgreSQL database', { skip: !testUrl, timeout: 60000 }, async t => {
  const url = new URL(testUrl);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/flumen_test_privacy/.test(url.pathname), 'Refusing a non-disposable database');
  const root = await mkdtemp(join(tmpdir(), 'flumen-privacy-test-'));
  Object.assign(process.env, { PLATFORM_DATABASE_URL: testUrl, PLATFORM_RELEASE_STORAGE: 'local', PLATFORM_LOCAL_UPLOADS_ROOT: join(root, 'uploads'), PLATFORM_LOCAL_RELEASES_ROOT: join(root, 'releases'), PLATFORM_AUTH_SECRET: 'privacy-test-key-'.repeat(4), PLATFORM_WEB_PUBLIC_URL: 'http://localhost:5180', PLATFORM_RUNTIME_ENABLED: 'true', PLATFORM_RUNTIME_NODE_TOKEN: 't'.repeat(48), PLATFORM_RUNTIME_SECRETS_KEY: 'ab'.repeat(32) });
  const { createPlatformDb, deleteOwnedGame, deletePlatformAccount, prunePrivacyData, processStorageDeletions } = await import('../packages/platform-db/dist/index.js');
  const { removeArtifactPrefix } = await import('../apps/platform-worker/src/storage.ts');
  const { cleanupTemporaryDirectories } = await import('../apps/platform-worker/src/privacy.ts');
  const { deliverPrivateEmail, sweepPrivateEmails, privacyEmailHash } = await import('../apps/platform-worker/src/email-privacy.ts');
  const require = createRequire(new URL('../apps/platform-api/package.json', import.meta.url));
  const Fastify = require('fastify');
  const db = createPlatformDb(testUrl);
  t.after(async () => { await db.$client.end(); await rm(root, { recursive: true, force: true }); });
  const sql = db.$client;
  await sql`set client_min_messages = warning`;
  await sql`truncate platform_auth_users, platform_runtime_services, platform_runtime_versions, platform_runtime_nodes, platform_oauth_clients, platform_oauth_access_tokens, platform_oauth_refresh_tokens, platform_oauth_consents, platform_device_codes, platform_privacy_storage_cleanup, platform_privacy_account_deletions, platform_privacy_game_deletions cascade`;
  const now = new Date();
  const old = new Date(now.getTime() - 32 * 86400000);
  async function seed() {
    await sql`insert into platform_auth_users(id,name,email,email_verified) values ('privacy-auth','Owner','owner@example.invalid',true), ('other-auth','Other','other@example.invalid',true)`;
    await sql`insert into platform_users(id,auth_user_id) values ('privacy-user','privacy-auth'),('other-user','other-auth')`;
    await sql`insert into platform_profiles(user_id,handle,display_name) values ('privacy-user','privacyowner','Owner'),('other-user','privacyother','Other')`;
    await sql`insert into platform_games(id,owner_id,title,slug,visibility,artifact_url,artifact_prefix,published_at) values ('game_aabb','privacy-user','Delete me','delete-me','public','https://play.invalid/games/game_aabb/1/index.html','games/game_aabb/1',now()),('game_ccdd','other-user','Keep me','keep-me','public','https://play.invalid/games/game_ccdd/1/index.html','games/game_ccdd/1',now())`;
    await sql`insert into platform_runtime_services(game_id,owner_id,mode,encrypted_secrets) values ('game_aabb','privacy-user','auto','ciphertext')`;
    await sql`insert into platform_runtime_versions(id,game_id,generation,artifact_url,artifact_prefix,logs,node_id,desired,state) values ('srv_game_aabb_1','game_aabb',1,'https://play.invalid/game','games/game_aabb/1','secret in old log','privacy-node','running','running')`;
  }
  await seed();

  await t.test('launch counting requires an explicit choice, respects legacy rejection and can be withdrawn', async () => {
    const { registerPrivacyRoutes } = await import('../apps/platform-api/src/routes/privacy.ts');
    const { registerPublicRoutes } = await import('../apps/platform-api/src/routes/public.ts');
    const app = Fastify(); await app.register(require('@fastify/cookie'));
    const auth = { api: { getSession: async () => null } };
    registerPrivacyRoutes(app, db, auth); registerPublicRoutes(app, db, auth);
    assert.deepEqual((await app.inject({url:'/api/privacy/measurement'})).json(),{enabled:false,choice:null});
    assert.equal((await app.inject({ method:'POST', url:'/api/privacy/measurement',headers:{origin:'https://foreign.invalid'},payload:{enabled:true} })).statusCode,403);
    assert.equal((await app.inject({ method:'POST', url:'/api/privacy/measurement',headers:{origin:'http://localhost:5180'},payload:{enabled:'yes'} })).statusCode,400);
    for (const cookie of ['', 'flumen_measurement=deny', 'flumen_measurement_optout=1', 'flumen_measurement=allow; flumen_measurement_optout=1']) {
      const response = await app.inject({method:'POST',url:'/api/games/game_aabb/plays',headers:cookie?{cookie}:{},payload:{}});
      assert.deepEqual(response.json(),{counted:false}); assert.equal(response.headers['set-cookie'],undefined);
    }
    assert.equal((await sql`select count(*)::int n from platform_game_play_sessions`)[0].n,0);
    const allow = await app.inject({method:'POST',url:'/api/privacy/measurement',headers:{origin:'http://localhost:5180'},payload:{enabled:true}});
    assert.match(allow.headers['set-cookie'][0],/flumen_measurement=allow/);
    assert.deepEqual((await app.inject({url:'/api/privacy/measurement',headers:{cookie:'flumen_measurement=allow'}})).json(),{enabled:true,choice:true});
    const counted = await app.inject({method:'POST',url:'/api/games/game_aabb/plays',headers:{cookie:'flumen_measurement=allow'},payload:{}});
    assert.deepEqual(counted.json(),{counted:true});assert.match(counted.headers['set-cookie'],/flumen_visitor=/);
    assert.equal((await sql`select count(*)::int n from platform_game_play_sessions`)[0].n,1);
    const reject = await app.inject({method:'POST',url:'/api/privacy/measurement',headers:{origin:'http://localhost:5180'},payload:{enabled:false}});
    assert.match(reject.headers['set-cookie'][0],/flumen_measurement=deny/);
    assert.ok(reject.headers['set-cookie'].some(value=>/flumen_visitor=;/.test(value)));
    assert.deepEqual((await app.inject({url:'/api/privacy/measurement',headers:{cookie:'flumen_measurement_optout=1'}})).json(),{enabled:false,choice:false});
    assert.equal((await app.inject({method:'POST',url:'/api/privacy/clear-visitor',headers:{origin:'https://foreign.invalid'},payload:{}})).statusCode,403);
    await sql`delete from platform_game_play_sessions`; await app.close();
  });

  await t.test('self-service deletion requires a valid verified browser session, recent login, origin and exact confirmation', async () => {
    const { registerPrivacyRoutes } = await import('../apps/platform-api/src/routes/privacy.ts');
    const { createAuth } = await import('../apps/platform-api/src/auth.ts');
    await sql`insert into platform_auth_users(id,name,email,email_verified) values ('self-delete-auth','Delete Test','self-delete@example.invalid',true),('unverified-delete-auth','Unverified','unverified-delete@example.invalid',false)`;
    await sql`insert into platform_users(id,auth_user_id) values ('self-delete-user','self-delete-auth')`;
    await sql`insert into platform_profiles(user_id,handle,display_name) values ('self-delete-user','selfdelete','Delete Test')`;
    await sql`insert into platform_games(id,owner_id,title,slug,visibility,artifact_prefix) values ('game_selfdelete','self-delete-user','Self delete','self-delete','private','games/game_selfdelete/1')`;
    await sql`insert into platform_auth_sessions(id,token,user_id,created_at,expires_at) values ('self-delete-session','self-delete-token','self-delete-auth',now(),now()+interval '1 day'),('unverified-delete-session','unverified-delete-token','unverified-delete-auth',now(),now()+interval '1 day')`;
    const app=Fastify();await app.register(require('@fastify/cookie'));
    registerPrivacyRoutes(app,db,createAuth(db));
    const signedCookie = token => 'better-auth.session_token='+encodeURIComponent(token+'.'+createHmac('sha256',process.env.PLATFORM_AUTH_SECRET).update(token).digest('base64'));
    const headers={origin:'http://localhost:5180',cookie:signedCookie('self-delete-token')};
    const post = (override={},payload={confirmation:'DELETE MY ACCOUNT',accountId:'self-delete-auth'}) => app.inject({method:'POST',url:'/api/privacy/account',headers:{...headers,...override},payload});
    assert.equal((await post({origin:'https://foreign.invalid'})).statusCode,403);
    assert.equal((await post({cookie:''})).statusCode,401);
    assert.equal((await post({authorization:'Bearer a-publishing-token'})).statusCode,401);
    assert.equal((await post({cookie:'better-auth.session_token=forged-session'})).statusCode,401);
    assert.equal((await post({cookie:signedCookie('unverified-delete-token')})).statusCode,401);
    const overview=await app.inject({url:'/api/privacy/account',headers});
    assert.equal(overview.statusCode,200);assert.deepEqual(overview.json(),{accountId:'self-delete-auth',worlds:1,canDelete:true});assert.equal(overview.headers['cache-control'],'no-store');
    assert.equal((await post({}, {confirmation:'delete',accountId:'self-delete-auth'})).statusCode,400);
    assert.equal((await post({}, {confirmation:'DELETE MY ACCOUNT',accountId:'other-auth'})).statusCode,409);
    await sql`update platform_auth_sessions set created_at=now()-interval '11 minutes',updated_at=now() where id='self-delete-session'`;
    assert.equal((await app.inject({url:'/api/privacy/account',headers})).json().canDelete,false);
    assert.equal((await post()).json().error,'recent_sign_in_required');
    await sql`update platform_auth_sessions set created_at=now()+interval '1 minute' where id='self-delete-session'`;
    assert.equal((await post()).statusCode,403);
    await sql`update platform_auth_sessions set created_at=now(),expires_at=now()-interval '1 minute' where id='self-delete-session'`;
    assert.equal((await post()).statusCode,401);
    await sql`insert into platform_auth_sessions(id,token,user_id,created_at,expires_at) values ('self-delete-session','self-delete-token','self-delete-auth',now(),now()+interval '1 day')`;
    assert.equal((await sql`select count(*)::int n from platform_auth_users where id='self-delete-auth'`)[0].n,1);
    const deletion=await post({}, {confirmation:'DELETE MY ACCOUNT',accountId:'self-delete-auth',userId:'other-auth'});
    assert.equal(deletion.statusCode,200);assert.deepEqual(deletion.json(),{deleted:true});
    for(const table of ['platform_auth_users','platform_auth_sessions','platform_users','platform_games']) {
      const result=await sql.unsafe(`select count(*)::int n from ${table} where id = $1`,[{'platform_auth_users':'self-delete-auth','platform_auth_sessions':'self-delete-session','platform_users':'self-delete-user','platform_games':'game_selfdelete'}[table]]);
      assert.equal(result[0].n,0,table);
    }
    assert.equal((await sql`select count(*)::int n from platform_privacy_account_deletions where auth_user_id='self-delete-auth'`)[0].n,1);
    assert.ok((await sql`select count(*)::int n from platform_privacy_storage_cleanup where prefix like '%game_selfdelete%'`)[0].n>0);
    assert.equal((await sql`select count(*)::int n from platform_games where id='game_ccdd'`)[0].n,1);
    assert.equal((await post()).statusCode,401);
    await sql`delete from platform_privacy_storage_cleanup where prefix like '%game_selfdelete%'`;
    await sql`delete from platform_auth_users where id='unverified-delete-auth'`;
    await sql`delete from platform_privacy_account_deletions where auth_user_id='self-delete-auth'`;
    await sql`delete from platform_privacy_game_deletions where game_id='game_selfdelete'`;
    await app.close();
  });

  await t.test('revocation removes only this user grant and listing does not expose token hashes', async () => {
    await sql`insert into platform_oauth_clients(id,client_id,redirect_uris) values ('revoke-client','revoke-external','[]'::jsonb)`;
    await sql`insert into platform_oauth_access_tokens(id,client_id,user_id,scopes) values ('revoke-access','revoke-client','privacy-auth','[]'::jsonb),('foreign-access','revoke-client','other-auth','[]'::jsonb)`;
    await sql`insert into platform_games_upload_clients(id,user_id,name,oauth_client_id,token_hash,scopes) values ('revoke-device','privacy-user','Test tool','revoke-external','hidden-token-hash','[]'::jsonb)`;
    const { registerStudioRoutes } = await import('../apps/platform-api/src/routes/studio.ts');
    const app=Fastify();registerStudioRoutes(app,db,{api:{getSession:async()=>({user:{id:'privacy-auth',emailVerified:true}})}});
    const list=await app.inject({url:'/api/studio/devices'});assert.equal(list.statusCode,200);assert.ok(!list.body.includes('hidden-token-hash'));
    assert.equal((await app.inject({method:'DELETE',url:'/api/studio/devices/revoke-device',headers:{origin:'https://foreign.invalid'}})).statusCode,403);
    assert.equal((await app.inject({method:'DELETE',url:'/api/studio/devices/revoke-device',headers:{origin:'http://localhost:5180'}})).statusCode,200);
    assert.equal((await sql`select count(*)::int n from platform_oauth_access_tokens where user_id='privacy-auth'`)[0].n,0);
    assert.equal((await sql`select count(*)::int n from platform_oauth_access_tokens where user_id='other-auth'`)[0].n,1);
    await sql`delete from platform_oauth_access_tokens where id='foreign-access'`;
    await app.close();
  });

  await t.test('wrong owner cannot delete; outbox and tombstone survive Redis failure and late uploads', async () => {
    assert.equal(await deleteOwnedGame(db, 'other-user', 'game_aabb', now), false);
    assert.equal(await deleteOwnedGame(db, 'privacy-user', 'game_aabb', now), true);
    assert.equal((await sql`select * from platform_privacy_storage_cleanup`).length, 7);
    assert.equal((await sql`select encrypted_secrets from platform_runtime_services where game_id='game_aabb'`)[0].encrypted_secrets, null);
    assert.equal((await sql`select logs from platform_runtime_versions where game_id='game_aabb'`)[0].logs, '');
    await processStorageDeletions(db, async () => { throw new Error('temporary object store outage'); }, now);
    assert.ok((await sql`select * from platform_privacy_storage_cleanup`).every(row => row.last_error === 'storage_cleanup_failed' && row.completed_at === null));
    const dir = join(root, 'releases/games/game_aabb/1');
    await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'index.html'), 'old');
    const retry = new Date(now.getTime() + 61000);
    await processStorageDeletions(db, removeArtifactPrefix, retry);
    await assert.rejects(readFile(join(dir, 'index.html')), { code: 'ENOENT' });
    await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'index.html'), 'late signed upload');
    await processStorageDeletions(db, removeArtifactPrefix, new Date(now.getTime() + 86400001));
    await assert.rejects(readFile(join(dir, 'index.html')), { code: 'ENOENT' });
    assert.ok((await sql`select * from platform_privacy_storage_cleanup`).every(row => row.completed_at));
    assert.equal((await sql`select count(*)::int n from platform_games where id='game_ccdd'`)[0].n, 1);
  });

  await t.test('origin refuses deleted/private files and signed draft previews', async sub => {
    const { registerAssetRoutes } = await import('../apps/platform-api/src/routes/assets.ts');
    const { previewToken } = await import('../apps/platform-api/src/services/world-drafts.ts');
    const { env } = await import('../apps/platform-api/src/env.ts');
    const previousDomain = env.gamePreviewDomain;
    env.gamePreviewDomain = 'preview.example';
    const app = Fastify(); registerAssetRoutes(app, async (gameId, prefix) => Boolean((await sql`select id from platform_games where id=${gameId} and artifact_prefix=${prefix} and visibility in ('public','unlisted') and published_at is not null`)[0]), db);
    sub.after(async () => { env.gamePreviewDomain = previousDomain; await app.close(); });
    const live = join(root, 'releases/games/game_ccdd/1'); await mkdir(live, { recursive: true }); await writeFile(join(live, 'index.html'), 'keep');
    const response = await app.inject({ url: '/platform-assets/games/game_ccdd/1/index.html' });
    assert.equal(response.statusCode, 200); assert.equal(response.headers['cache-control'], 'private, no-store');
    const publicOrigin = { host: 'p-ccdd-1.preview.example' };
    assert.equal((await app.inject({ url: '/isolated-assets/index.html', headers: publicOrigin })).statusCode, 200);
    await sql`update platform_games set visibility='private' where id='game_ccdd'`;
    assert.equal((await app.inject({ url: '/platform-assets/games/game_ccdd/1/index.html' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/isolated-assets/index.html', headers: publicOrigin })).statusCode, 404);
    // Files can survive a failed storage cleanup; both preview routes must still deny access.
    const deletedDraft = join(root, 'uploads/drafts/game_aabb/1/build');
    await mkdir(deletedDraft, { recursive: true }); await writeFile(join(deletedDraft, 'index.html'), 'deleted draft');
    const token = previewToken('drafts/game_aabb/1/build/');
    assert.equal((await app.inject({ url: `/platform-assets/draft-preview/${token}/index.html` })).statusCode, 404);
    assert.equal((await app.inject({ url: '/isolated-assets/index.html?token=' + token, headers: { host: 'g-aabb-1.preview.example' } })).statusCode, 404);
    assert.equal((await app.inject({ url: '/isolated-assets/index.html', headers: { host: 'g-aabb-1.preview.example', cookie: '__Host-flumen_preview=' + token } })).statusCode, 404);
    await sql`update platform_games set visibility='public' where id='game_ccdd'`;
  });

  await t.test('late runtime reports cannot restore deleted logs or secrets', async () => {
    const { registerRuntimeRoutes } = await import('../apps/platform-api/src/routes/runtime.ts');
    const app = Fastify(); registerRuntimeRoutes(app, db, { api: { getSession: async () => null } });
    const response = await app.inject({ method: 'POST', url: '/internal/runtime/sync', headers: { authorization: `Bearer ${'t'.repeat(48)}` }, payload: { nodeId: 'privacy-node', publicUrl: 'http://localhost:3300', reports: [{ id: 'srv_game_aabb_1', state: 'running', logs: 'secret that was deleted', serving: true }] } });
    assert.equal(response.statusCode, 200);
    assert.equal((await sql`select logs from platform_runtime_versions where id='srv_game_aabb_1'`)[0].logs, '');
    assert.deepEqual(response.json().desired, []);
    await app.close();
  });

  await t.test('account deletion removes non-cascading OAuth, social data and linkable launches', async () => {
    await sql`insert into platform_games(id,owner_id,title,slug) values ('game_eeff','privacy-user','Second world','second')`;
    await sql`insert into platform_auth_sessions(id,token,user_id,expires_at) values ('session','token','privacy-auth',now()+interval '1 day')`;
    await sql`insert into platform_auth_accounts(id,account_id,provider_id,user_id,password) values ('acct','owner@example.invalid','credential','privacy-auth','password-hash')`;
    await sql`insert into platform_oauth_clients(id,client_id,redirect_uris,user_id,name) values ('client','external-client','[]'::jsonb,'privacy-auth','Owner client')`;
    await sql`insert into platform_oauth_access_tokens(id,client_id,user_id,scopes) values ('access','client','privacy-auth','["games:read"]')`;
    await sql`insert into platform_oauth_refresh_tokens(id,token,client_id,user_id,scopes) values ('refresh','refresh-hash','client','privacy-auth','["games:read"]')`;
    await sql`insert into platform_oauth_consents(id,client_id,user_id,scopes) values ('consent','client','privacy-auth','["games:read"]')`;
    await sql`insert into platform_device_codes(id,device_code,user_code,user_id,expires_at,status) values ('device','device-code','user-code','privacy-auth',now()+interval '1 day','approved')`;
    await sql`insert into platform_game_play_sessions(id,game_id,user_id,viewer_key_hash,window_started_at) values ('play','game_ccdd','privacy-user','stable-user-hash',now())`;
    await sql`insert into platform_comments(id,game_id,user_id,body) values ('parent','game_ccdd','privacy-user','my text'),('reply','game_ccdd','other-user','other text')`;
    await sql`update platform_comments set parent_id='parent' where id='reply'`;
    await sql`insert into platform_creator_follows(creator_id,follower_id) values ('other-user','privacy-user')`;
    await sql`update platform_profiles set follower_count=1 where user_id='other-user'`;
    assert.equal(await deletePlatformAccount(db, 'privacy-auth', privacyEmailHash, now), true);
    assert.equal(await deletePlatformAccount(db, 'privacy-auth', privacyEmailHash, now), false);
    for (const table of ['platform_oauth_access_tokens','platform_oauth_refresh_tokens','platform_oauth_consents','platform_device_codes','platform_auth_accounts','platform_auth_sessions','platform_game_play_sessions']) assert.equal((await sql.unsafe(`select count(*)::int n from ${table}`))[0].n, 0, table);
    assert.equal((await sql`select * from platform_comments where id='reply'`)[0].parent_id, null);
    assert.equal((await sql`select follower_count from platform_profiles where user_id='other-user'`)[0].follower_count, 0);
    assert.equal((await sql`select disabled from platform_oauth_clients where id='client'`)[0].disabled, true);
    assert.equal((await sql`select count(*)::int n from platform_games`)[0].n, 1);
    assert.equal((await sql`select count(*)::int n from platform_privacy_account_deletions`)[0].n, 1);
    // Simulate an older database snapshot restoring the same identity.
    await sql`insert into platform_auth_users(id,name,email,email_verified) values ('privacy-auth','Restored Owner','owner@example.invalid',true)`;
    assert.equal(await deletePlatformAccount(db, 'privacy-auth', privacyEmailHash), true);
    assert.equal((await sql`select count(*)::int n from platform_auth_users where id='privacy-auth'`)[0].n, 0);
  });

  await t.test('stale MCP payloads, expired sessions, logs and detailed visits are pruned without new traffic', async () => {
    await sql`insert into platform_mcp_ingest_jobs(id,game_id,user_id,generation,state,input,expires_at,created_at,updated_at) values ('expired','game_ccdd','other-user',1,'pending','{"files":[{"path":"secret","content":"private"}]}',${new Date(now.getTime()-3600000).toISOString()},${old.toISOString()},${old.toISOString()})`;
    await sql`update platform_games set publish_status='uploading',publish_generation=1 where id='game_ccdd'`;
    await sql`insert into platform_auth_sessions(id,token,user_id,expires_at) values ('expired-session','expired-session-token','other-auth',${old.toISOString()})`;
    await sql`insert into platform_game_play_sessions(id,game_id,viewer_key_hash,window_started_at,created_at) values ('oldplay','game_ccdd','oldhash',${old.toISOString()},${old.toISOString()})`;
    await prunePrivacyData(db, now);
    assert.equal((await sql`select input from platform_mcp_ingest_jobs where id='expired'`)[0].input, null);
    assert.equal((await sql`select publish_status from platform_games where id='game_ccdd'`)[0].publish_status, 'failed');
    assert.equal((await sql`select count(*)::int n from platform_game_play_sessions`)[0].n, 0);
    assert.equal((await sql`select count(*)::int n from platform_auth_sessions`)[0].n, 0);
    const dir = join(root, 'flumen-mcp-old'); await mkdir(dir); await utimes(dir, old, old);
    await cleanupTemporaryDirectories(root, now.getTime());
    await assert.rejects(readFile(join(dir, 'file')), { code: 'ENOENT' });
  });

  await t.test('email expiry, scrubbing and idle queue sweeps protect OTP payloads', async () => {
    let sends = 0;
    const job = { data: { to: 'owner@example.invalid', subject: 'code', text: '654321', expiresAt: Date.now()+600000 }, timestamp: now.getTime()-100, async updateData(value) { this.data=value; } };
    await deliverPrivateEmail(job, db, async () => sends++);
    assert.equal(sends, 0); assert.equal(job.data.text, '');
    job.data = { to: 'new@example.invalid', subject: 'code', text: '123456', expiresAt: Date.now()+600000 }; job.timestamp = Date.now();
    await deliverPrivateEmail(job, db, async () => sends++);
    assert.equal(sends, 1); assert.equal(job.data.to, '');
    let removed = false;
    const stale = { data: { to:'new@example.invalid',text:'code' }, timestamp: old.getTime(), async remove() { removed = true; } };
    await sweepPrivateEmails({ async getJobs(states) { return states[0] === 'failed' && !removed ? [stale] : []; } }, db, now.getTime());
    assert.equal(removed, true);
  });
});
