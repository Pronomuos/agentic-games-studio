import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {isolatedPrefix,redactRequestUrl} from '../apps/platform-api/src/isolated-preview.ts';
import {previewLink,signPreviewToken} from '../packages/platform-publish/src/preview.ts';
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
 const first=await app.inject({url:'/isolated-assets/?token='+token,headers:{host}});assert.equal(first.statusCode,302);assert.equal(first.headers.location,'/');assert.match(first.headers['set-cookie'],/HttpOnly; Secure/);
 const cookie=first.headers['set-cookie'].split(';')[0];const headers={host,cookie};
 assert.match((await app.inject({url:'/isolated-assets/',headers})).body,/src="\/assets\/main.js"/);
 const asset=await app.inject({url:'/isolated-assets/assets/main.js',headers});assert.equal(asset.statusCode,200);assert.equal(asset.body,'window.ready=true;');assert.equal(asset.headers['cache-control'],'private, no-store');
 for(const forbiddenHost of ['g-fedcba-3.preview.example','g-abcdef-4.preview.example','games.example'])assert.equal((await app.inject({url:'/isolated-assets/assets/main.js',headers:{host:forbiddenHost,cookie}})).statusCode,404);
 assert.equal((await app.inject({url:'/isolated-assets/assets/main.js',headers:{host}})).statusCode,404);
 assert.equal((await app.inject({url:'/isolated-assets//evil.example?token='+token,headers:{host}})).statusCode,404);
});
