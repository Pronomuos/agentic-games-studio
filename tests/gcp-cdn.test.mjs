import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { gameAssetSuffix, gcpCdnRedirect, validateGcpCdnConfig, isGcpCdnFallback } from '../apps/platform-api/src/gcp-cdn.ts';
import { objectStorageOptions, assertObjectStorageConfigured, readUploadArchiveHead } from '../packages/platform-publish/src/object-storage.ts';
process.env.PLATFORM_DATABASE_URL ??= 'postgresql://flumen:flumen@127.0.0.1:1/unused';
const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');
const {registerAssetRoutes}=await import('../apps/platform-api/src/routes/assets.ts');
const {env}=await import('../apps/platform-api/src/env.ts');
const {signPreviewToken}=await import('../packages/platform-publish/src/preview.ts');
const domain='preview.example',host='g-abcdef-3.'+domain,pub='p-abcdef-3.'+domain,prefix='drafts/game_abcdef/3/build/';
const config={releaseStorage:'gcs',gcpCdnHosts:[host,pub],gcpCdnKeyName:'v1',gcpCdnKey:Buffer.alloc(16,7).toString('base64url')};
test('GCS uses its private XML endpoint and dedicated HMAC credentials; R2 remains compatible',()=>{
 const c={releaseStorage:'gcs',r2AccountId:'legacy',r2AccessKeyId:'old',r2SecretAccessKey:'old-secret',gcsAccessKeyId:'new',gcsSecretAccessKey:'new-secret'};
 const g=objectStorageOptions(c);assert.equal(g.endpoint,'https://storage.googleapis.com');assert.equal(g.forcePathStyle,true);assert.deepEqual(g.credentials,{accessKeyId:'new',secretAccessKey:'new-secret'});assert.equal(g.requestChecksumCalculation,'WHEN_REQUIRED');assert.doesNotThrow(()=>assertObjectStorageConfigured(c));assert.throws(()=>assertObjectStorageConfigured({...c,gcsSecretAccessKey:''}),/GCS HMAC/);
 const r=objectStorageOptions({...c,releaseStorage:'r2'});assert.equal(r.endpoint,'https://legacy.r2.cloudflarestorage.com');assert.deepEqual(r.credentials,{accessKeyId:'old',secretAccessKey:'old-secret'});assert.throws(()=>assertObjectStorageConfigured({...c,releaseStorage:'local'}),/requires/);
});
test('Google CDN signature matches the documented padded HMAC-SHA1 format and caps grant lifetime',()=>{
 validateGcpCdnConfig(config,domain);const now=1700000000000;
 const location=gcpCdnRedirect(config,host,prefix+'assets/file name.js',now+23000,now),u=new URL(location);
 assert.equal(u.origin,'https://'+host);assert.equal(u.pathname,'/__flumen_cdn/'+prefix+'assets/file%20name.js');assert.equal(u.searchParams.get('Expires'),'1700000023');
 const signed=location.slice(0,location.indexOf('&Signature='));const expected=createHmac('sha1',Buffer.alloc(16,7)).update(signed).digest('base64').replaceAll('+','-').replaceAll('/','_');assert.equal(u.searchParams.get('Signature'),expected);assert.ok(expected.endsWith('='));
 assert.equal(new URL(gcpCdnRedirect(config,host,prefix+'a.js',undefined,now)).searchParams.get('Expires'),'1700000060');assert.equal(gcpCdnRedirect(config,host,prefix+'a.js',now-1,now),null);
});
test('disabled delivery and HTML never redirect; aliases cannot cross game, generation or storage class',()=>{
 assert.equal(gcpCdnRedirect(config,host,prefix+'sw.js',undefined,Date.now(),true),null);
 assert.equal(gcpCdnRedirect({...config,gcpCdnHosts:[]},host,prefix+'a.js'),null);assert.equal(gcpCdnRedirect(config,'g-abcdef-4.'+domain,prefix+'a.js'),null);assert.equal(gcpCdnRedirect(config,host,prefix+'index.html'),null);assert.equal(gcpCdnRedirect(config,host,prefix+'page.html.gz'),null);
 assert.equal(gameAssetSuffix('/__flumen_cdn/'+prefix+'css/theme.css',prefix),'css/theme.css');assert.equal(gameAssetSuffix('/assets/file%20name.js',prefix),'assets/file name.js');
 for(const path of ['/__flumen_cdn/games/game_abcdef/3/a.js','/__flumen_cdn/drafts/game_abcdef/4/build/a.js','/__flumen_cdn/'+prefix+'../secret','/__flumen_cdn/'+prefix+'a%252fsecret','/__flumen_cdn/'+prefix+'a%00.js'])assert.equal(gameAssetSuffix(path,prefix),null);
 for(const change of [{releaseStorage:'r2'},{gcpCdnKey:'bad'},{gcpCdnKeyName:'bad?name'},{gcpCdnHosts:['evil.example']}])assert.throws(()=>validateGcpCdnConfig({...config,...change},domain),/Invalid/);
});
test('real asset route authorizes before issuing CDN links, cleans grants, supports HEAD/Range and denies withdrawal',async t=>{
 const saved={...env};Object.assign(env,config,{gamePreviewDomain:domain,authSecret:'s'.repeat(32)});const app=Fastify();let visible=true;
 registerAssetRoutes(app,async(id,key)=>visible&&id==='game_abcdef'&&key==='games/game_abcdef/3');t.after(async()=>{await app.close();Object.assign(env,saved)});
 const grant=signPreviewToken(prefix,env.authSecret),cookie='__Host-flumen_preview='+grant;
 const get=(path,headers={},method='GET')=>app.inject({method,url:'/isolated-assets'+path,headers:{host,...headers}});
 const first=await get('/?token='+grant);assert.equal(first.statusCode,302);assert.equal(first.headers.location,'/');assert.match(first.headers['set-cookie'],/__Host-flumen_preview=/);assert.equal(first.headers['cache-control'],'private, no-store');
 assert.equal((await get('/a.js')).statusCode,404);
 for(const path of ['/a.js','/__flumen_cdn/'+prefix+'a.js']){
  const response=await get(path,{cookie,range:'bytes=0-9'});assert.equal(response.statusCode,307);assert.equal(new URL(response.headers.location).pathname,'/__flumen_cdn/'+prefix+'a.js');assert.equal(response.headers['cache-control'],'private, no-store');assert.ok(!response.headers.location.includes(grant));
 }
 assert.equal((await get('/a.js',{cookie},'HEAD')).statusCode,307);
 assert.equal((await get('/__flumen_cdn/drafts/game_abcdef/4/build/a.js',{cookie})).statusCode,404);
 const released=await get('/a.js',{host:pub});assert.equal(released.statusCode,307);assert.equal(new URL(released.headers.location).pathname,'/__flumen_cdn/games/game_abcdef/3/a.js');visible=false;assert.equal((await get('/a.js',{host:pub})).statusCode,404);
 const expired=signPreviewToken(prefix,env.authSecret,Date.now()-7200000);assert.equal((await get('/a.js',{cookie:'__Host-flumen_preview='+expired})).statusCode,404);
});

test('migration fallback accepts only an existing archive after GCS 404; authorization failures and game files never fall back',async()=>{
 const {S3Client}=await import('../packages/platform-publish/node_modules/@aws-sdk/client-s3/dist-cjs/index.js');
 const original=S3Client.prototype.send;let calls=0;
 S3Client.prototype.send=async function(command){calls++;assert.equal(command.input.Bucket,'legacy-upload');return {ContentLength:123}};
 const env={releaseStorage:'gcs',uploadBucket:'new',legacyR2UploadBucket:'legacy-upload',r2AccountId:'legacy',r2AccessKeyId:'test',r2SecretAccessKey:'test'};
 const missing={$metadata:{httpStatusCode:404}},key='uploads/game_abcdef/3/artifact.zip';
 try{
  const primary={send:async()=>{throw missing}};
  const old=await readUploadArchiveHead(env,primary,key);assert.equal(old.bucket,'legacy-upload');assert.equal(old.head.ContentLength,123);assert.equal(calls,1);
  await assert.rejects(readUploadArchiveHead(env,primary,'drafts/game_abcdef/3/build/a.js'),e=>e===missing);assert.equal(calls,1);
  const denied={$metadata:{httpStatusCode:403}};await assert.rejects(readUploadArchiveHead(env,{send:async()=>{throw denied}},key),e=>e===denied);assert.equal(calls,1);
  await assert.rejects(readUploadArchiveHead({...env,legacyR2UploadBucket:''},primary,key),e=>e===missing);
  const present=await readUploadArchiveHead(env,{send:async()=>({ContentLength:456})},key);assert.equal(present.bucket,'new');assert.equal(present.head.ContentLength,456);assert.equal(calls,1);
 }finally{S3Client.prototype.send=original}
});

test('owner-requested artifact cleanup covers GCS and retained R2 copies and validates prefix first',async()=>{
 const {S3Client}=await import('../packages/platform-publish/node_modules/@aws-sdk/client-s3/dist-cjs/index.js');
 const {env:worker}=await import('../apps/platform-worker/src/env.ts');
 const {removeArtifactPrefix}=await import('../apps/platform-worker/src/storage.ts');
 const saved={...worker},original=S3Client.prototype.send,calls=[];
 Object.assign(worker,{releaseStorage:'gcs',uploadBucket:'new',releaseBucket:'new',gcsAccessKeyId:'gcs-test',gcsSecretAccessKey:'test',r2AccountId:'legacy',r2AccessKeyId:'r2-test',r2SecretAccessKey:'test',legacyR2UploadBucket:'old-upload',legacyR2ReleaseBucket:'old-release'});
 S3Client.prototype.send=async function(command){calls.push({name:command.constructor.name,...command.input});return command.constructor.name==='ListObjectsV2Command'?{Contents:[{Key:command.input.Prefix+'a.js'}]}:{}};
 try{
  await removeArtifactPrefix('drafts/game_abcdef/3/build');assert.deepEqual(calls.filter(c=>c.name==='DeleteObjectsCommand').map(c=>c.Bucket),['new','old-upload']);
  calls.length=0;await removeArtifactPrefix('games/game_abcdef/3');assert.deepEqual(calls.filter(c=>c.name==='DeleteObjectsCommand').map(c=>c.Bucket),['new','old-release']);
  calls.length=0;await assert.rejects(removeArtifactPrefix('games/../private'),/invalid_cleanup_prefix/);assert.equal(calls.length,0);
 }finally{Object.assign(worker,saved);S3Client.prototype.send=original}
});

test('old DNS answers fall back to authorized VM delivery without a redirect loop',()=>{
 assert.equal(isGcpCdnFallback('/__flumen_cdn/drafts/game_abcdef/3/build/a.js?Expires=1&Signature=test'),true);
 assert.equal(isGcpCdnFallback('/__flumen_cdn/drafts/game_abcdef/3/build/a.js'),false);
 assert.equal(isGcpCdnFallback('/assets/a.js?Signature=test'),false);
});
