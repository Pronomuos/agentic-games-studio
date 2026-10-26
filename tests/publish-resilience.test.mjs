import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {createServer} from 'node:http';
process.env.PLATFORM_DATABASE_URL ??= 'postgresql://flumen:flumen@127.0.0.1:1/unused';
const {downloadArchive}=await import('../apps/platform-worker/src/archive-download.ts');
const {validateWebBuild,extractArchive}=await import('../apps/platform-worker/src/deploy.ts');
const {packageBuild}=await import('../packages/games-publish/src/archive.js');
const {inspectPublishArchive}=await import('../packages/platform-publish/src/archive.ts');
const {uploadArchiveFile}=await import('../packages/games-publish/src/upload.js');
const {readCredentialSources}=await import('../packages/games-publish/src/credentials-store.js');
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'flumen-resilience-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;}
const limits={maxBytes:1000,idleTimeoutMs:35,timeoutMs:1000};

test('HTML parser accepts URL schemes and ignores JS, comments and inactive templates, but checks real attributes',async t=>{
 const root=await fixture(t);await writeFile(join(root,'main.js'),'ok');
 await writeFile(join(root,'index.html'),`<!doctype html><!-- <img src="missing-comment"> --><a href="about:blank">link</a><a href="tel:123">call</a><script>var x='<script src="lang/'+lang+'.js"><'+'/script>';</script><template><img src="not-yet-created"></template><script src=main.js></script>`);
 await validateWebBuild(root,'html5');
 for(const html of ['<img src=missing.png>','<img src="missing&#46;png">']){await writeFile(join(root,'index.html'),html);await assert.rejects(validateWebBuild(root,'html5'),/Missing asset/);}
 for(const path of ['../outside','%2e%2e/outside']){await writeFile(join(root,'index.html'),`<img src="${path}">`);await assert.rejects(validateWebBuild(root,'html5'),/Forbidden path/);}
});

test('safe project metadata works in directory packaging and ZIP ingestion; secrets remain rejected',async t=>{
 const root=await fixture(t);await mkdir(join(root,'data'));await mkdir(join(root,'.github'));
 for(const [file,data] of Object.entries({'index.html':'ok','.gitattributes':'text=auto','.jshintrc':'{}','data/.placeholder':'','.github/workflow.yml':'name: build'}))await writeFile(join(root,file),data);
 const packaged=await packageBuild(root);t.after(()=>rm(packaged.temp,{recursive:true,force:true}));
 assert.equal((await inspectPublishArchive(packaged.archive)).kind,'static');const out=join(root,'unpacked');await mkdir(out);await extractArchive(packaged.archive,out);
 assert.equal(await readFile(join(out,'data/.placeholder'),'utf8'),'');
 await writeFile(join(root,'.env'),'SECRET=not-for-upload');await assert.rejects(packageBuild(root),/hidden or sensitive/);
});

test('stalled archive body is destroyed, partial file discarded and exact bytes retried',async t=>{
 const root=await fixture(t),target=join(root,'archive.zip'),events=[];let calls=0,first;
 const client={send:async()=>{if(++calls===1){first=new Readable({read(){}});first.push('partial');return {Body:first,ContentLength:8};}return {Body:Readable.from(['complete']),ContentLength:8};}};
 await downloadArchive(client,'bucket','key',target,{...limits,onEvent:async e=>events.push(e)});
 assert.equal(calls,2);assert.equal(first.destroyed,true);assert.equal(await readFile(target,'utf8'),'complete');assert.ok(events.some(e=>e.phase==='retry'&&e.code==='archive_download_timeout'));
});

test('archive retries stop at the attempt bound and leave no partial file',async t=>{
 const root=await fixture(t),target=join(root,'archive.zip');let calls=0;
 const client={send:async()=>{calls++;const body=new Readable({read(){}});body.push('x');return {Body:body,ContentLength:8};}};
 await assert.rejects(downloadArchive(client,'b','k',target,{...limits,attempts:2}),e=>e.code==='archive_download_timeout');assert.equal(calls,2);await assert.rejects(stat(target),{code:'ENOENT'});
});

test('short or oversized archive bodies never pass as complete',async t=>{
 const root=await fixture(t),target=join(root,'archive.zip');
 await assert.rejects(downloadArchive({send:async()=>({Body:Readable.from(['short']),ContentLength:20})},'b','k',target,{...limits,attempts:1}),e=>e.code==='archive_download_incomplete');
 let calls=0;await assert.rejects(downloadArchive({send:async()=>{calls++;return {Body:Readable.from(['123456']),ContentLength:6};}},'b','k',target,{...limits,maxBytes:5}),e=>e.code==='artifact_too_large');assert.equal(calls,1);
});

test('archive request before response headers is bounded too',async t=>{
 const root=await fixture(t);const client={send:(_,{abortSignal})=>new Promise((_,reject)=>abortSignal.addEventListener('abort',()=>reject(abortSignal.reason),{once:true}))};
 await assert.rejects(downloadArchive(client,'b','k',join(root,'a'),{...limits,attempts:1}),e=>e.code==='archive_download_timeout');
});

test('slow progressing archives reset the idle deadline',async t=>{
 const root=await fixture(t);async function* parts(){for(let i=0;i<6;i++){yield 'a';await new Promise(r=>setTimeout(r,10));}}
 await downloadArchive({send:async()=>({Body:Readable.from(parts()),ContentLength:6})},'b','k',join(root,'a'),{...limits,idleTimeoutMs:40});assert.equal(await readFile(join(root,'a'),'utf8'),'aaaaaa');
});

test('CLI upload reopens the whole file after a transient HTTP failure',async t=>{
 const root=await fixture(t),file=join(root,'a.zip'),payload=Buffer.alloc(65536,42),received=[];await writeFile(file,payload);
 const server=createServer(async(req,res)=>{const chunks=[];for await(const c of req)chunks.push(c);received.push(Buffer.concat(chunks));res.writeHead(received.length===1?503:200);res.end();});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close();});
 const response=await uploadArchiveFile(new URL(`http://127.0.0.1:${server.address().port}`),file,{'Content-Length':String(payload.length)},{timeoutMs:2000});await response.body?.cancel();
 assert.equal(response.status,200);assert.equal(received.length,2);for(const value of received)assert.deepEqual(value,payload);
});

test('keyring access errors are distinct from an absent login and never expose underlying secrets',async()=>{
 const keyring=async()=>{throw new Error('private internal details');};const file=async()=>null;
 await assert.rejects(readCredentialSources(true,{keyring,file}),e=>e.code==='credential_storage_unavailable'&&!e.message.includes('private internal'));
 assert.equal(await readCredentialSources(true,{keyring:async()=>null,file}),null);
 const credentials={accessToken:'fixture',apiUrl:'https://example.test'};assert.deepEqual(await readCredentialSources(true,{keyring,file:async()=>credentials}),credentials);
});

test('a continuously progressing download still has an absolute deadline',async t=>{
 const root=await fixture(t);async function* parts(){while(true){yield 'x';await new Promise(r=>setTimeout(r,5));}}
 await assert.rejects(downloadArchive({send:async()=>({Body:Readable.from(parts())})},'b','k',join(root,'a'),{...limits,idleTimeoutMs:60,timeoutMs:45}),e=>e.code==='archive_download_timeout');
});

test('missing storage objects fail once instead of retrying forever',async t=>{
 const root=await fixture(t);let calls=0;
 await assert.rejects(downloadArchive({send:async()=>{calls++;throw Object.assign(new Error('private URL must not leak'),{$metadata:{httpStatusCode:404}});}},'b','k',join(root,'a'),limits),e=>e.code==='archive_download_failed'&&!e.message.includes('private URL'));
 assert.equal(calls,1);
});

test('virtual files use the same complete path policy as MCP, including parents and duplicates',async()=>{
 const {materializeVirtualFiles}=await import('../packages/games-publish/src/archive.js');
 for(const path of ['a/.env/x','a/../x','a//x','/x','C:/x','a\\x'])await assert.rejects(materializeVirtualFiles([{path,content:'x'}]),/Forbidden virtual path/);
 await assert.rejects(materializeVirtualFiles([{path:'a',content:'x'},{path:'a',content:'y'}]),/Duplicate virtual path/);
 const {forbiddenCreatorArtifactSegment:server}=await import('../packages/shared/src/creator-artifact-path.ts');
 const {forbiddenCreatorArtifactSegment:cli}=await import('../packages/games-publish/src/artifact-policy.js');
 for(const name of ['.github','.gitattributes','.placeholder','.jshintrc','.git','.env','.env.production','.ssh','.aws','.npmrc','credentials.json','service-account.json','private.key','game.wasm'])assert.equal(cli(name),server(name),name);
});
