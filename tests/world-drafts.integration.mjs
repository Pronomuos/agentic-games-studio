import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { createRequire } from 'node:module';
import { generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const enabled = process.env.RUN_WORLD_DRAFTS_INTEGRATION === '1';
test('real PostgreSQL, upload routes, SDK, build worker and draft publication', { skip: !enabled, timeout: 120000 }, async t => {
  const databaseUrl = process.env.TEST_PLATFORM_DATABASE_URL;
  assert.ok(databaseUrl && new URL(databaseUrl).pathname.includes('flumen_test'));
  assert.ok(['localhost', '127.0.0.1'].includes(new URL(databaseUrl).hostname));
  const root = await mkdtemp(join(tmpdir(), 'flumen-draft-integration-'));
  const base = 'http://127.0.0.1:3317';
  Object.assign(process.env, { PLATFORM_DATABASE_URL: databaseUrl, PLATFORM_API_PUBLIC_URL: base, PLATFORM_WEB_PUBLIC_URL: 'http://127.0.0.1:5175',
    PLATFORM_PLAY_BASE_URL: base + '/platform-assets', PLATFORM_RELEASE_STORAGE: 'local', FLUMEN_API_URL: base,
    FLUMEN_GAMES_UPLOAD_RESOURCE_URL: base + '/api/games-upload', PLATFORM_LOCAL_UPLOADS_ROOT: join(root,'uploads'), PLATFORM_LOCAL_RELEASES_ROOT: join(root,'releases') });
  await mkdir(join(root,'uploads')); await mkdir(join(root,'releases'));
  const cleanups = [];
  let processPublish;
  // Exercise the real worker synchronously; Redis delivery itself is outside this test.
  mock.module(new URL('../apps/platform-api/src/queue.ts', import.meta.url), { namedExports: {
    enqueuePublish: (id, generation) => processPublish(db, id, generation), enqueueArtifactCleanup: async prefix => { cleanups.push(prefix); }, emailQueue: { add: async () => {} },
  } });
  mock.module(new URL('../apps/platform-worker/src/cleanup.ts', import.meta.url), { namedExports: { enqueueArtifactCleanup: async prefix => { cleanups.push(prefix); } } });
  const { createPlatformDb } = await import('../packages/platform-db/dist/index.js');
  const db = createPlatformDb(databaseUrl); const sql = db.$client;
  const apiRequire = createRequire(new URL('../apps/platform-api/package.json', import.meta.url));
  const Fastify = apiRequire('fastify');
  const app = Fastify({ bodyLimit: 110 * 1024 * 1024, routerOptions: { maxParamLength: 512 } });
  t.after(async () => { await app.close(); await sql`delete from platform_auth_users where email like 'draft-integration-%@example.test'`; await sql.end(); await rm(root,{recursive:true,force:true}); mock.restoreAll(); });
  const authId = 'auth_'+randomUUID(); const friendId = 'auth_'+randomUUID();
  await sql`insert into platform_auth_users (id,name,email,email_verified) values (${authId},'Draft Owner',${'draft-integration-'+authId+'@example.test'},true),(${friendId},'Friend',${'draft-integration-'+friendId+'@example.test'},true)`;
  // Only the browser session lookup is a test adapter. Product identities, ownership and JWT verification use real code + DB.
  const auth = { api: { getSession: async ({headers}) => { const cookie=headers.get('cookie'); const userId=cookie==='owner-test-session'?authId:cookie==='friend-test-session'?friendId:null; return userId?{user:{id:userId,emailVerified:true}}:null; } } };
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = {...publicKey.export({format:'jwk'}),kid:'integration-key',alg:'RS256',use:'sig'};
  app.get('/api/auth/jwks', async()=>({keys:[jwk]}));
  const encode = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  function jwt(sub, scope='games:read games:write games:publish') { const now=Math.floor(Date.now()/1000); const unsigned=encode({alg:'RS256',typ:'JWT',kid:jwk.kid})+'.'+encode({iss:base+'/api/auth',aud:base+'/api/games-upload',sub,client_id:'flumen-cli',scope,iat:now,exp:now+3600});return unsigned+'.'+sign('RSA-SHA256',Buffer.from(unsigned),privateKey).toString('base64url'); }
  const token = jwt(authId); const friendToken = jwt(friendId);
  const { registerGamesUploadRoutes } = await import('../apps/platform-api/src/routes/games-upload.ts');
  const { registerWorldDraftRoutes } = await import('../apps/platform-api/src/routes/world-drafts.ts');
  const { registerAssetRoutes } = await import('../apps/platform-api/src/routes/assets.ts');
  const { registerPublicRoutes } = await import('../apps/platform-api/src/routes/public.ts');
  ({processPublish} = await import('../apps/platform-worker/src/deploy.ts'));
  app.addContentTypeParser(['application/zip','video/mp4','video/webm'], (_req,payload,done)=>done(null,payload));
  app.addContentTypeParser(['image/png','image/jpeg','image/webp'], {parseAs:'buffer',bodyLimit:10*1024*1024}, (_req,payload,done)=>done(null,payload));
  registerGamesUploadRoutes(app,db,auth); registerWorldDraftRoutes(app,db,auth); registerAssetRoutes(app); registerPublicRoutes(app,db,auth);
  await app.listen({host:'127.0.0.1',port:3317});
  const { uploadGame, updateGame, getGameDraft, publishGameDraft } = await import('../packages/games-publish/src/index.ts');
  const {runWithAuthToken} = await import('../packages/games-publish/src/auth-context.ts');
  const asOwner = fn => runWithAuthToken(token,fn);
  async function request(path,{method='GET',body,bytes,headers={},cookie='owner-test-session',status=200}={}) {
    const r=await fetch(base+path,{method,headers:{Origin:'http://127.0.0.1:5175',...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{}),...headers},body:bytes??(body?JSON.stringify(body):undefined)});
    const raw=await r.text();assert.equal(r.status,status,`${method} ${path}: ${raw.slice(0,500)}`);return raw?JSON.parse(raw):null;
  }
  let uploaded;
  await t.test('CLI SDK uploads a private ready draft, returns editor URL and never creates public metadata',async()=>{
    uploaded=await asOwner(()=>uploadGame({title:'Draft integration garden',description:'A garden for friends.',files:[{path:'index.html',content:'<h1>private garden revision one</h1><script src="./main.js"></script>'},{path:'main.js',content:'document.body.dataset.ready="yes"'}]}));
    assert.equal(uploaded.status,'draft'); assert.ok(uploaded.editorUrl.endsWith('/draft')); assert.equal('publicUrl' in uploaded,false);
    const [row]=await sql`select * from platform_games where id=${uploaded.gameId}`;assert.equal(row.visibility,'private');assert.equal(row.published_at,null);assert.equal(row.artifact_url,null);assert.equal(row.publish_status,'ready');
    const d=await asOwner(()=>getGameDraft(row.id)); assert.ok(d.previewUrl);
    await request(`/api/games/${row.id}`,{cookie:null,status:404});
    const publicAsset=await fetch(`${base}/platform-assets/drafts/${row.id}/${row.publish_generation}/build/index.html`);assert.equal(publicAsset.status,404);
    const preview=await fetch(d.previewUrl); assert.equal(preview.status,200);assert.match(await preview.text(),/private garden revision one/);assert.equal(preview.headers.get('cache-control'),'private, no-store');
    const changed=await fetch(d.previewUrl.replace('/draft-preview/','/draft-preview/bad'));assert.equal(changed.status,404);
    const missing=await fetch(d.previewUrl.replace('index.html','%252e%252e/secret'));assert.equal(missing.status,404);
    const script=await fetch(d.previewUrl.replace('index.html','main.js'));assert.equal(script.status,200);
    await assert.rejects(runWithAuthToken(friendToken,()=>getGameDraft(row.id)),/not_found/);
    await request(`/api/studio/games/${row.id}/draft`,{cookie:'friend-test-session',status:404});
    await request(`/api/studio/games/${row.id}/draft/publish`,{method:'POST',body:{version:d.version},cookie:null,headers:{Authorization:`Bearer ${token}`},status:401});
    await request(`/api/studio/games/${row.id}/draft/publish`,{method:'POST',body:{version:d.version+1},status:409});
  });
  await t.test('CLI SDK publishes a ready world without video',async()=>{
    const uploadedWithoutVideo=await asOwner(()=>uploadGame({title:'A world without video',files:[{path:'index.html',content:'<h1>Optional video</h1>'}]}));
    const draft=await asOwner(()=>getGameDraft(uploadedWithoutVideo.gameId));
    assert.equal(draft.video,null);
    const result=await asOwner(()=>publishGameDraft(uploadedWithoutVideo.gameId,draft.version));
    assert.ok(result.publicUrl);
    const live=await request(`/api/games/${uploadedWithoutVideo.gameId}`,{cookie:null});
    assert.equal(live.title,'A world without video');assert.equal(live.previewVideoUrl,null);
  });
  await t.test('versioned metadata, server video validation, private media and publication',async()=>{
    const d=await asOwner(()=>getGameDraft(uploaded.gameId));
    const edited=await asOwner(()=>updateGame(uploaded.gameId,{version:d.version,title:'A garden ready to share',description:'A story about my little garden.'}));
    await assert.rejects(asOwner(()=>updateGame(uploaded.gameId,{version:d.version,title:'Stale title'})),/draft changed/i);
    await request(`/api/studio/games/${uploaded.gameId}/draft/video`,{method:'PUT',bytes:Buffer.from('not a video'),headers:{'Content-Type':'video/mp4','X-Draft-Version':String(edited.version)},status:400});
    const next=await asOwner(()=>updateGame(uploaded.gameId,{version:edited.version,videoPath:new URL('../packages/mock_data/assets/worlds/garden-preview.mp4',import.meta.url).pathname}));
    assert.ok(next.video.duration>0);assert.ok(next.video.duration<=60);
    const media=await fetch(next.video.url,{headers:{Range:'bytes=0-31'}});assert.equal(media.status,206);assert.equal((await media.arrayBuffer()).byteLength,32);assert.match(media.headers.get('content-range'),/^bytes 0-31\//);
    await request(`/api/studio/games/${uploaded.gameId}/draft/video`,{method:'PUT',bytes:Buffer.from('invalid replacement'),headers:{'Content-Type':'video/mp4','X-Draft-Version':String(next.version)},status:400});
    assert.equal((await asOwner(()=>getGameDraft(uploaded.gameId))).version,next.version);
    const publication=await request(`/api/studio/games/${uploaded.gameId}/draft/publish`,{method:'POST',body:{version:next.version}});
    assert.deepEqual(await request(`/api/studio/games/${uploaded.gameId}/draft/publish`,{method:'POST',body:{version:next.version}}),publication);
    const live=await request(`/api/games/${uploaded.gameId}`,{cookie:null});assert.equal(live.title,'A garden ready to share');assert.ok(live.previewVideoUrl);
    const publicVideo=await fetch(live.previewVideoUrl,{headers:{Range:'bytes=0-15'}});assert.equal(publicVideo.status,206);assert.equal((await publicVideo.arrayBuffer()).byteLength,16);
  });
  await t.test('a new upload preserves published build and metadata until explicit promotion; failure also preserves live version',async()=>{
    const before=await request(`/api/games/${uploaded.gameId}`,{cookie:null});
    const updated=await asOwner(()=>uploadGame({gameId:uploaded.gameId,title:'Garden revision two',description:'Changed only in draft',files:[{path:'index.html',content:'<h1>revision two</h1>'}]}));assert.equal(updated.status,'draft');
    const during=await request(`/api/games/${uploaded.gameId}`,{cookie:null});assert.equal(during.title,before.title);assert.equal(during.playUrl,before.playUrl);
    const d=await asOwner(()=>getGameDraft(uploaded.gameId));assert.match(await (await fetch(d.previewUrl)).text(),/revision two/);
    await request(`/api/studio/games/${uploaded.gameId}/draft/publish`,{method:'POST',body:{version:d.version}});
    const after=await request(`/api/games/${uploaded.gameId}`,{cookie:null});assert.equal(after.id,before.id);assert.equal(after.title,'Garden revision two');assert.notEqual(after.playUrl,before.playUrl);
    await assert.rejects(asOwner(()=>uploadGame({gameId:uploaded.gameId,title:'Broken update',files:[{path:'index.html',content:'<script src="./missing.js"></script>'}]})),/missing_asset/);
    const failed=await request(`/api/games/${uploaded.gameId}`,{cookie:null});assert.equal(failed.title,after.title);assert.equal(failed.playUrl,after.playUrl);
  });
  await t.test('CLI executable supports --no-open, draft inspection and versioned editing',async()=>{
    const folder=join(root,'cli-build');await mkdir(folder);await writeFile(join(folder,'index.html'),'<h1>CLI executable fixture</h1>');
    const execute=async args=>JSON.parse((await promisify(execFile)(process.execPath,[new URL('../packages/games-publish/dist/cli.js',import.meta.url).pathname,...args],{env:{...process.env,FLUMEN_TOKEN:token},timeout:20000})).stdout);
    const uploaded=await execute(['games','upload','--dir',folder,'--title','CLI executable world','--no-open']);
    assert.equal(uploaded.status,'draft');assert.ok(uploaded.editorUrl.endsWith('/draft'));
    const draft=await execute(['games','draft',uploaded.gameId]);
    const edited=await execute(['games','update',uploaded.gameId,'--version',String(draft.version),'--description','Written through the CLI']);
    assert.equal(edited.description,'Written through the CLI');assert.equal(edited.published,false);
  });
  await t.test('source projects build into drafts rather than published worlds',async()=>{
    const uploaded=await asOwner(()=>uploadGame({title:'Source world',kind:'source',files:[
      {path:'package.json',content:JSON.stringify({name:'source-world',private:true,scripts:{build:'node build.mjs'}})},
      {path:'build.mjs',content:'import {mkdirSync,writeFileSync} from "node:fs";mkdirSync("dist");writeFileSync("dist/index.html","<h1>Source draft ready</h1>")'},
    ],projectSettings:{installCommand:'node --version',buildCommand:'node build.mjs',outputDirectory:'dist'}}));
    assert.equal(uploaded.status,'draft');const draft=await asOwner(()=>getGameDraft(uploaded.gameId));
    assert.match(await (await fetch(draft.previewUrl)).text(),/Source draft ready/);
    await request(`/api/games/${uploaded.gameId}`,{cookie:null,status:404});
    assert.equal(draft.video,null);assert.equal(draft.coverUrl,null);
    await request(`/api/studio/games/${uploaded.gameId}/draft/publish`,{method:'POST',body:{version:draft.version}});
    const live=await request(`/api/games/${uploaded.gameId}`,{cookie:null});
    assert.equal(live.previewVideoUrl,null);assert.equal(live.thumbnailUrl,null);
  });
});
