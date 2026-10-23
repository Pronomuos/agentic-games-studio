import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseGameManifest } from '../packages/shared/src/game-runtime.ts';
import { encryptRuntimeSecrets, decryptRuntimeSecrets, equalToken, redactRuntimeLog } from '../apps/platform-api/src/runtime-secrets.ts';
import { createGateway, runtimeRoute } from '../apps/runtime-agent/src/gateway.ts';

const manifest={version:1,client:{rootDirectory:'client'},server:{rootDirectory:'server'}};
test('manifest supports standalone client and server packages and rejects escaping/injectable paths',()=>{
 assert.equal(parseGameManifest(manifest).server.startCommand,'npm start');
 assert.equal(parseGameManifest(manifest).server.healthPath,'/health');
 for(const path of ['../other','/tmp/app','a/../b','$(id)','a`id`','a\\b','a\nfile']) assert.throws(()=>parseGameManifest({...manifest,server:{rootDirectory:path}}));
 assert.throws(()=>parseGameManifest({...manifest,version:2}));
 assert.throws(()=>parseGameManifest({...manifest,server:{healthPath:'http://metadata/'}}));
});
test('secrets are authenticated, bound to a game, and never returned as ciphertext substitutes',()=>{
 const key=Buffer.alloc(32,8), values={DATABASE_URL:'postgres://private-secret'};
 const ciphertext=encryptRuntimeSecrets('game_a',values,key);
 assert.ok(!ciphertext.includes('private-secret'));
 assert.deepEqual(decryptRuntimeSecrets('game_a',ciphertext,key),values);
 assert.throws(()=>decryptRuntimeSecrets('game_b',ciphertext,key));
 const bytes=Buffer.from(ciphertext,'base64');bytes[30]^=1;
 assert.throws(()=>decryptRuntimeSecrets('game_a',bytes.toString('base64'),key));
 assert.equal(redactRuntimeLog('db='+values.DATABASE_URL,values),'db=[REDACTED]');
 assert.equal(equalToken('short','short'),false);assert.equal(equalToken('x'.repeat(32),'x'.repeat(32)),true);
});
async function listen(server){server.listen(0,'127.0.0.1');await once(server,'listening');return server.address().port}
function processFor(port){return {desired:{id:'srv_game_ab_1',gameId:'game_ab',serving:true},port,sockets:new Set(),state:'running',lastActivity:0}}
test('HTTP gateway routes versions, strips shared cookies, preserves game authorization, and handles unavailable versions',async t=>{
 let received;
 const backend=createServer((req,res)=>{received=req.headers;res.setHeader('Set-Cookie','shared=unsafe');res.end(req.url)});
 const target=processFor(await listen(backend)); const map=new Map([['srv_game_ab_1',target]]);
 const gateway=createGateway(map,'http://127.0.0.1:1'); const port=await listen(gateway);
 t.after(()=>{gateway.closeAllConnections();gateway.close();backend.closeAllConnections();backend.close()});
 const response=await fetch(`http://127.0.0.1:${port}/games/game_ab/srv_game_ab_1/matchmake?room=one`,{headers:{Cookie:'platform=secret',Authorization:'Bearer game-token'}});
 assert.equal(await response.text(),'/matchmake?room=one');assert.equal(received.cookie,undefined);assert.equal(received.authorization,'Bearer game-token');assert.equal(response.headers.get('set-cookie'),null);
 assert.equal(response.headers.get('access-control-allow-origin'),'*');assert.ok(target.lastActivity>0);
 assert.equal((await fetch(`http://127.0.0.1:${port}/games/game_ab/srv_game_ab_2/`)).status,503);
 assert.equal(runtimeRoute('/games/game_ab/srv_game_ab_1//evil')?.path,'//evil');
 target.activeRequests=64;assert.equal((await fetch(`http://127.0.0.1:${port}/games/game_ab/srv_game_ab_1/`)).status,429);target.activeRequests=0;
 target.desired.serving=false;assert.equal((await fetch(`http://127.0.0.1:${port}/games/game_ab/srv_game_ab_1/`)).status,503);
});
test('WebSocket upgrades reach the selected process and count live connections',async t=>{
 const backend=createServer();backend.on('upgrade',(req,socket)=>{
  const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.write(Buffer.from([0x81,5,...Buffer.from('hello')]));
  socket.on('data',chunk=>{if((chunk[0]&15)===8)socket.end(Buffer.from([0x88,0]))});
  socket.on('error',()=>{});
 });
 const target=processFor(await listen(backend)),gateway=createGateway(new Map([['srv_game_ab_1',target]]),'http://127.0.0.1:1');const port=await listen(gateway);
 t.after(()=>{for(const s of target.sockets)s.destroy();gateway.close();backend.close()});
 const client=new WebSocket(`ws://127.0.0.1:${port}/games/game_ab/srv_game_ab_1/room`);
 const message=await once(client,'message');assert.equal(message[0].data,'hello');assert.equal(target.sockets.size,1);
 const closed=once(client,'close');client.close();await closed;
});
test('wake forwards only the pinned version and exposes cold-start state',async t=>{
 let body;
 const api=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);body=JSON.parse(Buffer.concat(chunks));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({ready:false,retryAfterMs:1500}))});
 const apiPort=await listen(api),gateway=createGateway(new Map(),`http://127.0.0.1:${apiPort}`),port=await listen(gateway);
 t.after(()=>{gateway.closeAllConnections();gateway.close();api.closeAllConnections();api.close()});
 const response=await fetch(`http://127.0.0.1:${port}/games/game_ab/srv_game_ab_1/__wake`,{method:'POST'});
 assert.equal(response.status,200);assert.equal((await response.json()).ready,false);assert.deepEqual(body,{versionId:'srv_game_ab_1'});
});
test('server extraction accepts contained package links and rejects escaping links, traversal, and devices',async()=>{
 const root=await mkdtemp(join(tmpdir(),'runtime-extract-test-'));
 try{
  for(const kind of ['safe','escape','traversal','device']){
   const archive=join(root,kind+'.tgz'),out=join(root,kind);
   execFileSync('python3',['-c',`import tarfile,io,sys
p,kind=sys.argv[1:]
with tarfile.open(p,'w:gz') as t:
 m=tarfile.TarInfo('main.js');m.size=2;t.addfile(m,io.BytesIO(b'ok'))
 m=tarfile.TarInfo('link' if kind!='traversal' else '../escaped')
 if kind=='device':m.type=tarfile.CHRTYPE
 elif kind=='traversal':m.size=2
 else:m.type=tarfile.SYMTYPE;m.linkname='main.js' if kind=='safe' else '../../escaped'
 t.addfile(m,io.BytesIO(b'xx') if kind=='traversal' else None)`,archive,kind]);
   const run=()=>execFileSync('python3',['apps/runtime-agent/src/extract.py',archive,out],{stdio:'pipe'});
   if(kind==='safe'){run();assert.equal(await readFile(join(out,'link'),'utf8'),'ok')}else assert.throws(run);
  }
 }finally{await rm(root,{recursive:true,force:true})}
});
test('CLI packages a full-stack manifest without a root package.json',async()=>{
 const {packageSourceDir}=await import('../packages/games-publish/src/archive.ts');
 const root=await mkdtemp(join(tmpdir(),'runtime-source-test-'));let packed;
 try{await writeFile(join(root,'flumen.json'),JSON.stringify(manifest));await mkdir(join(root,'server'));await writeFile(join(root,'server','package.json'),'{}');packed=await packageSourceDir(root);assert.equal(packed.kind,'source');assert.ok(packed.sha256)}finally{await rm(root,{recursive:true,force:true});if(packed)await rm(packed.temp,{recursive:true,force:true})}
});
test('a production worker never executes source commands without E2B',async()=>{
 const {packageSourceDir}=await import('../packages/games-publish/src/archive.ts');
 const root=await mkdtemp(join(tmpdir(),'runtime-prod-build-'));let packed;
 try{
  const marker=join(root,'must-not-exist');
  await writeFile(join(root,'package.json'),JSON.stringify({scripts:{build:`node -e "require('fs').writeFileSync(${JSON.stringify(marker)},'unsafe')"`}}));
  packed=await packageSourceDir(root);await mkdir(join(root,'build'));
  const output=execFileSync(process.execPath,['--import','tsx','--input-type=module','-e',`import {buildSourceArchive} from './apps/platform-worker/src/build.ts';try{await buildSourceArchive(process.env.TEST_ARCHIVE,process.env.TEST_BUILD_ROOT,null);process.exitCode=1}catch(error){if(error.code!=='e2b_required_for_source_build')throw error;console.log('isolated')}`],{cwd:process.cwd(),env:{PATH:process.env.PATH,NODE_ENV:'production',PLATFORM_DATABASE_URL:'postgresql://unused:unused@127.0.0.1:1/unused',TEST_ARCHIVE:packed.archive,TEST_BUILD_ROOT:join(root,'build')},encoding:'utf8'});
  assert.match(output,/isolated/);await assert.rejects(readFile(marker));
 }finally{await rm(root,{recursive:true,force:true});if(packed)await rm(packed.temp,{recursive:true,force:true})}
});

test('sandbox downloads stop and cancel their source as soon as the output limit is exceeded',async()=>{
 const {writeBoundedBuildFile}=await import('../apps/platform-worker/src/build-download.ts');
 const root=await mkdtemp(join(tmpdir(),'runtime-download-test-'));
 try{
  let cancelled=false;
  const source=new ReadableStream({pull(controller){controller.enqueue(new Uint8Array(128))},cancel(){cancelled=true}});
  await assert.rejects(writeBoundedBuildFile(source,join(root,'oversized'),256),/build_output_too_large/);assert.equal(cancelled,true);
  const sourceOk=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode('ready'));controller.close()}});
  assert.equal(await writeBoundedBuildFile(sourceOk,join(root,'ready'),5),5);assert.equal(await readFile(join(root,'ready'),'utf8'),'ready');
 }finally{await rm(root,{recursive:true,force:true})}
});
