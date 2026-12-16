import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {signPreviewToken,verifyPreviewToken,previewLink} from '../packages/platform-publish/src/preview.ts';
import {createBuildPlan} from '../packages/shared/src/build-plan.ts';
import {createPublishService} from '../packages/platform-publish/src/index.ts';
import {inspectProject} from '../packages/games-publish/src/inspect.js';
import {uploadWorld} from '../packages/games-publish/src/publishing.js';
import {runWithAuthToken} from '../packages/games-publish/src/auth-context.js';
const secret='a'.repeat(32),prefix='drafts/game_abcdef/4/build/';
test('preview links are signed, expire, and cannot be altered or verified with another secret',()=>{
 const now=Date.now(),token=signPreviewToken(prefix,secret,now),link=previewLink(prefix,'https://play.example',secret,now);
 assert.equal(verifyPreviewToken(token,secret,now),prefix);assert.equal(verifyPreviewToken(token+'x',secret,now),null);assert.equal(verifyPreviewToken(token,'b'.repeat(32),now),null);
 assert.equal(verifyPreviewToken(token,secret,Date.parse(link.previewExpiresAt)),null);assert.equal(verifyPreviewToken(token+'.extra',secret,now),null);assert.match(link.previewUrl,/\/index.html$/);
});
test('a ready draft returns its preview, while processing and public versions do not expose a previous draft',()=>{
 const service=createPublishService({webPublicUrl:'https://app.example',playBaseUrl:'https://play.example',authSecret:secret},async()=>{},async()=>{});
 const game={id:'game_abcdef',uploadToDraft:true,publishStatus:'ready',draftRevision:{published:false,artifactPrefix:prefix.slice(0,-1)}};
 assert.match(service.publishDto(game).previewUrl,/draft-preview/);assert.equal(service.publishDto({...game,publishStatus:'building'}).previewUrl,null);assert.equal(service.publishDto({...game,draftRevision:{...game.draftRevision,published:true}}).previewUrl,null);
});
test('build plans respect lockfiles, declared versions, custom commands and framework outputs',()=>{
 const vite={scripts:{build:'tsc -b && vite build'},devDependencies:{vite:'7'}};
 const npm=createBuildPlan(['package-lock.json'],vite);assert.equal(npm.installCommand,'npm ci');assert.equal(npm.buildCommand,'npm run build -- --base=./');
 const bun=createBuildPlan(['bun.lock'],{scripts:{build:'bun build.ts'}});assert.match(bun.installCommand,/bun@1\.4\.4.*bun install --frozen-lockfile/);assert.match(bun.buildCommand,/bun run build$/);
 const yarn=createBuildPlan(['yarn.lock'],{packageManager:'yarn@4.5.0',scripts:{build:'react-scripts build'},dependencies:{'react-scripts':'5'}});assert.match(yarn.installCommand,/@yarnpkg\/cli-dist@4\.5\.0.*--immutable/);assert.equal(yarn.outputDirectory,'build');
 const explicit=createBuildPlan(['pnpm-lock.yaml','package-lock.json'],{...vite,packageManager:'npm@10.0.0'},{installCommand:'true',buildCommand:'custom',outputDirectory:'web'});assert.equal(explicit.installCommand,'true');assert.equal(explicit.buildCommand,'custom');assert.equal(explicit.outputDirectory,'web');assert.equal(explicit.warnings.length,1);
});
test('folder inspection distinguishes an already built export with package.json from buildable source',async t=>{
 const root=await mkdtemp(join(tmpdir(),'flumen-inspect-'));t.after(()=>rm(root,{recursive:true,force:true}));await writeFile(join(root,'index.html'),'original');await writeFile(join(root,'package.json'),'{}');
 assert.equal((await inspectProject(root)).kind,'static');await writeFile(join(root,'package.json'),JSON.stringify({scripts:{build:'vite build'},devDependencies:{vite:'7'}}));assert.equal((await inspectProject(root)).kind,'source');
 await mkdir(join(root,'client'));await writeFile(join(root,'client/package.json'),'{}');
 await writeFile(join(root,'flumen.json'),JSON.stringify({client:{rootDirectory:'client',installCommand:'true',buildCommand:'node legacy.js',outputDirectory:'dist'}}));
 assert.equal((await inspectProject(root)).buildPlan.buildCommand,'node legacy.js');
 await writeFile(join(root,'studio.json'),JSON.stringify({client:{rootDirectory:'client',installCommand:'true',buildCommand:'node build.js',outputDirectory:'dist'}}));
 const {buildPlan}=await inspectProject(root);
 assert.equal(buildPlan.rootDirectory,'client');
 assert.equal(buildPlan.buildCommand,'node build.js');
 await writeFile(join(root,'studio.json'),JSON.stringify({client:{rootDirectory:'../outside'}}));await assert.rejects(inspectProject(root),/inside the project/);
});
test('CLI library returns the preview from the completed upload without a second authenticated lookup',async()=>{
 const original=globalThis.fetch;let calls=0;const expires=new Date(Date.now()+100000).toISOString();
 globalThis.fetch=async()=>{calls++;return Response.json({gameId:'game_abc',status:'ready',editorUrl:'https://app.example/editor',previewUrl:'https://play.example/private-preview',previewExpiresAt:expires});};
 try {const result=await runWithAuthToken('fixture',()=>uploadWorld({title:'Fixture',files:[{path:'index.html',content:'original'}]}));assert.equal(result.previewUrl,'https://play.example/private-preview');assert.equal(result.previewExpiresAt,expires);assert.equal(calls,1);}finally{globalThis.fetch=original;}
});
