import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isolatedPrefix,isolatedAssetScope,redactRequestUrl} from '../apps/platform-api/src/isolated-preview.ts';
import {previewLink,signPreviewToken,publicGameLink,isValidPreviewDomain} from '../packages/platform-publish/src/preview.ts';
process.env.PLATFORM_DATABASE_URL??='postgresql://flumen:flumen@127.0.0.1:1/unused';
const prefix='drafts/game_abcdef/3/build/',secret='a'.repeat(32);
test('isolated addresses are bound to one game and generation and redact capability URLs',()=>{
 const link=previewLink(prefix,'https://legacy.example',secret,Date.now(),'preview.example');assert.match(link.previewUrl,/https:\/\/g-abcdef-3.preview.example\/\?token=/);
 assert.equal(isolatedPrefix('g-abcdef-3.preview.example','preview.example'),prefix);assert.equal(isolatedPrefix('g-abcdef-3.preview.example.attacker.test','preview.example'),null);
 const redacted=redactRequestUrl('/?token=secret&x=1');assert.equal(redacted,'/?token=[REDACTED]&x=1');assert.equal(redactRequestUrl('/draft-preview/secret/index.html'),'/draft-preview/[REDACTED]/index.html');
});
test('a private preview boots at root, loads absolute assets and refuses another game or version cookie',async t=>{
 const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');const {registerAssetRoutes}=await import('../apps/platform-api/src/routes/assets.ts');const {env}=await import('../apps/platform-api/src/env.ts');
 const root=await mkdtemp(join(tmpdir(),'flumen-origin-')),saved={gamePreviewDomain:env.gamePreviewDomain,authSecret:env.authSecret,releaseStorage:env.releaseStorage,localUploadsRoot:env.localUploadsRoot};
 Object.assign(env,{gamePreviewDomain:'preview.example',authSecret:secret,releaseStorage:'local',localUploadsRoot:root});
 await mkdir(join(root,prefix,'assets'),{recursive:true});await writeFile(join(root,prefix,'index.html'),'<script src="/assets/main.js"></script>');await writeFile(join(root,prefix,'assets/main.js'),'window.ready=true;');
 const app=Fastify();registerAssetRoutes(app);t.after(async()=>{await app.close();Object.assign(env,saved);await rm(root,{recursive:true,force:true});});
 const host='g-abcdef-3.preview.example',token=signPreviewToken(prefix,secret);
 const first=await app.inject({url:'/isolated-assets/?token='+token,headers:{host}});assert.equal(first.statusCode,302);assert.equal(first.headers.location,'/');assert.match(first.headers['set-cookie'],/HttpOnly; Secure/);assert.match(first.headers['set-cookie'],/^__Host-flumen_preview=/);assert.doesNotMatch(first.headers['set-cookie'],/Domain=/i);
 const cookie=first.headers['set-cookie'].split(';')[0];const headers={host,cookie};
 assert.match((await app.inject({url:'/isolated-assets/',headers})).body,/src="\/assets\/main.js"/);
 const range=await app.inject({url:'/isolated-assets/assets/main.js',headers:{...headers,range:'bytes=0-5'}});assert.equal(range.statusCode,206);assert.equal(range.body,'window');
 const expired=signPreviewToken(prefix,secret,Date.now()-7200000);assert.equal((await app.inject({url:'/isolated-assets/?token='+expired,headers:{host}})).statusCode,404);
 const asset=await app.inject({url:'/isolated-assets/assets/main.js',headers});assert.equal(asset.statusCode,200);assert.equal(asset.body,'window.ready=true;');assert.equal(asset.headers['cache-control'],'private, no-store');
 for(const forbiddenHost of ['g-fedcba-3.preview.example','g-abcdef-4.preview.example','games.example'])assert.equal((await app.inject({url:'/isolated-assets/assets/main.js',headers:{host:forbiddenHost,cookie}})).statusCode,404);
 assert.equal((await app.inject({url:'/isolated-assets/assets/main.js',headers:{host}})).statusCode,404);
 assert.equal((await app.inject({url:'/isolated-assets//evil.example?token='+token,headers:{host}})).statusCode,404);
});

test('published and draft addresses have distinct scopes and disabled/legacy links are retained',()=>{
 assert.deepEqual(isolatedAssetScope('p-abcdef-3.preview.example','preview.example'),{kind:'published',gameId:'game_abcdef',prefix:'games/game_abcdef/3/'});
 assert.equal(isolatedPrefix('p-abcdef-3.preview.example','preview.example'),null);
 assert.equal(publicGameLink('games/game_abcdef/3','https://legacy/index.html','preview.example'),'https://p-abcdef-3.preview.example/');
 assert.equal(publicGameLink('games/game_abcdef/3','https://legacy/index.html'),'https://legacy/index.html');
 assert.equal(publicGameLink('releases/rel_legacy','https://legacy/index.html','preview.example'),'https://legacy/index.html');
 for(const domain of ['https://example.com','localhost','preview.example:443','preview..example','-foo.example','foo-.example','1.2.3.4'])assert.equal(isValidPreviewDomain(domain),false,domain);
 assert.equal(isValidPreviewDomain('share-games.flumen.tech'),true);
});
test('published origin serves only its current released files and immediately refuses a withdrawn version',async t=>{
 const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');const {registerAssetRoutes}=await import('../apps/platform-api/src/routes/assets.ts');const {env}=await import('../apps/platform-api/src/env.ts');
 const root=await mkdtemp(join(tmpdir(),'flumen-public-origin-')),saved={gamePreviewDomain:env.gamePreviewDomain,releaseStorage:env.releaseStorage,localReleasesRoot:env.localReleasesRoot};
 Object.assign(env,{gamePreviewDomain:'preview.example',releaseStorage:'local',localReleasesRoot:root});
 const prefix='games/game_abcdef/3';await mkdir(join(root,prefix,'assets'),{recursive:true});await writeFile(join(root,prefix,'index.html'),'<script src="/assets/main.js"></script>');await writeFile(join(root,prefix,'assets/main.js'),'released');
 let visible=true;const app=Fastify();registerAssetRoutes(app,async(id,version)=>visible&&id==='game_abcdef'&&version===prefix);
 t.after(async()=>{await app.close();Object.assign(env,saved);await rm(root,{recursive:true,force:true});});
 const headers={host:'p-abcdef-3.preview.example'};
 assert.match((await app.inject({url:'/isolated-assets/',headers})).body,/\/assets\/main.js/);
 const asset=await app.inject({url:'/isolated-assets/assets/main.js',headers});assert.equal(asset.statusCode,200);assert.equal(asset.body,'released');assert.equal(asset.headers['access-control-allow-origin'],'*');
 for(const host of ['p-abcdef-4.preview.example','p-fedcba-3.preview.example','g-abcdef-3.preview.example'])assert.equal((await app.inject({url:'/isolated-assets/assets/main.js',headers:{host}})).statusCode,404);
 visible=false;const withdrawn=await app.inject({url:'/isolated-assets/assets/main.js',headers});assert.equal(withdrawn.statusCode,404);assert.equal(withdrawn.headers['cache-control'],'private, no-store');
});
test('draft iframe isolation follows the actual generated origin rather than the legacy base',async t=>{
 const {draftDto}=await import('../apps/platform-api/src/services/world-drafts.ts');const {env}=await import('../apps/platform-api/src/env.ts');
 const saved={gamePreviewDomain:env.gamePreviewDomain,playBaseUrl:env.playBaseUrl,webPublicUrl:env.webPublicUrl,apiPublicUrl:env.apiPublicUrl};t.after(()=>Object.assign(env,saved));
 Object.assign(env,{gamePreviewDomain:'preview.example',playBaseUrl:'https://control.example',webPublicUrl:'https://control.example',apiPublicUrl:'https://control.example'});
 const game={id:'game_abcdef',draftRevision:{artifactPrefix:'drafts/game_abcdef/3/build'},publishedAt:null,publishStatus:'ready'};
 assert.equal(draftDto(game).previewIsolated,true);
 env.gamePreviewDomain='';assert.equal(draftDto(game).previewIsolated,false);
});
