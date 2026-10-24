// Run only inside the disposable Linux DinD test environment or a dedicated runtime test node.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchServer, stopServer, assertRuntime, docker } from './dist/docker.js';
import { createGateway } from './dist/gateway.js';
await assertRuntime();
const temp=await mkdtemp(join(tmpdir(),'flumen-sandbox-'));
const targets=[];
let gateway,files;
try{
 await writeFile(join(temp,'index.js'),`const http=require('http'),fs=require('fs');http.createServer(async(req,res)=>{
  if(req.url==='/health'){res.end('ok');return}
  if(req.url==='/env'){res.end(JSON.stringify({uid:process.getuid(),secret:process.env.DATABASE_URL??null}));return}
  if(req.url==='/write'){try{fs.writeFileSync('/app/owned','bad');res.end('writable')}catch{res.end('readonly')}return}
  if(req.url==='/host'){try{res.end(fs.readFileSync('/etc/flumen-host-secret','utf8'))}catch{res.end('isolated')}return}
  if(req.url==='/crash'){res.end('bye');setTimeout(()=>process.exit(1),20);return}
  if(req.url.startsWith('/probe?')){try{await fetch(decodeURIComponent(req.url.slice(7)),{signal:AbortSignal.timeout(1000)});res.end('reachable')}catch{res.end('blocked')}return}
  res.end('hello')
 }).listen(8080,'0.0.0.0');`);
 await writeFile('/etc/flumen-host-secret','host-only-value');
 const archive=join(temp,'server.tar.gz');execFileSync('tar',['-czf',archive,'-C',temp,'index.js']);
 const body=await readFile(archive),sha256=createHash('sha256').update(body).digest('hex');
 files=createServer((_req,res)=>res.end(body));files.listen(0,'127.0.0.1');await once(files,'listening');
 const desired={id:'srv_game_ab_1',gameId:'game_ab',sha256,bundleUrl:`http://127.0.0.1:${files.address().port}/bundle`,startCommand:'node index.js',healthPath:'/health',secrets:{DATABASE_URL:'only-game-ab'},restartNonce:0,serving:true,wakeRequestedAt:Date.now()};
 const target=await launchServer(desired,'/var/lib/flumen-runtime');targets.push(target);
 const info=JSON.parse(await docker(['inspect',target.name]))[0];
 assert.equal(info.HostConfig.Runtime,'runsc');assert.equal(info.HostConfig.ReadonlyRootfs,true);assert.equal(info.HostConfig.Memory,512*1024*1024);assert.equal(info.HostConfig.NanoCpus,500000000);assert.equal(info.HostConfig.PidsLimit,128);
 gateway=createGateway(new Map([[desired.id,target]]),'http://127.0.0.1:1');gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
 const root=`http://127.0.0.1:${gateway.address().port}/games/game_ab/srv_game_ab_1`;
 const get=async path=>{const response=await fetch(root+path);assert.equal(response.status,200);return response.text()};
 assert.deepEqual(JSON.parse(await get('/env')),{uid:65532,secret:'only-game-ab'});assert.equal(await get('/write'),'readonly');assert.equal(await get('/host'),'isolated');
 assert.equal(await get('/probe?'+encodeURIComponent('http://169.254.169.254/computeMetadata/v1/')),'blocked');
 const neighbor=await launchServer({...desired,id:'srv_game_cd_1',gameId:'game_cd',secrets:{}},'/var/lib/flumen-runtime');targets.push(neighbor);
 const neighborInfo=JSON.parse(await docker(['inspect',neighbor.name]))[0];const ip=neighborInfo.NetworkSettings.Networks[neighbor.bridge].IPAddress;
 assert.equal(await get('/probe?'+encodeURIComponent(`http://${ip}:8080/health`)),'blocked');
 assert.equal(JSON.parse(await fetch(`http://127.0.0.1:${neighbor.port}/env`).then(r=>r.text())).secret,null);
 await get('/crash');await new Promise(resolve=>setTimeout(resolve,300));assert.equal(await docker(['inspect','--format','{{.State.Running}}',target.name]),'false');
 console.log('Sandbox smoke passed: actual runsc, HTTP proxy, resource limits, write protection, secret separation, blocked metadata/neighbor access, process crash.');
}finally{
 gateway?.closeAllConnections();gateway?.close();files?.closeAllConnections();files?.close();
 for(const target of targets)await stopServer(target);
 await rm(temp,{recursive:true,force:true});await rm('/etc/flumen-host-secret',{force:true});
}
