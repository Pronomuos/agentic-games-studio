// Explicit Docker integration check: trusted local TLS → generated Caddy route → real API asset handler.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {request} from 'node:https';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash,randomUUID} from 'node:crypto';
const exec=promisify(execFile),repo=resolve(import.meta.dirname,'..');
process.env.PLATFORM_DATABASE_URL??='postgresql://flumen:flumen@127.0.0.1:1/unused';
const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');
const {registerAssetRoutes}=await import('../apps/platform-api/src/routes/assets.ts');
const {env}=await import('../apps/platform-api/src/env.ts');
const {signPreviewToken}=await import('../packages/platform-publish/src/preview.ts');
const script='const launch = '+JSON.stringify('Flumen asset compression '.repeat(1000))+';';
const root=await mkdtemp(join(tmpdir(),'flumen-https-origins-')),container='flumen-origin-test-'+randomUUID().slice(0,8),app=Fastify();
try {
 const secret='f'.repeat(32),prefix='drafts/game_abcdef/3/build/';
 Object.assign(env,{gamePreviewDomain:'preview.example',authSecret:secret,releaseStorage:'local',localUploadsRoot:join(root,'uploads'),localReleasesRoot:join(root,'releases')});
 for(const [dir,body] of [[join(env.localUploadsRoot,prefix),'private'],[join(env.localReleasesRoot,'games/game_abcdef/3'),'released']]){
  await mkdir(join(dir,'assets'),{recursive:true});await writeFile(join(dir,'index.html'),'<script src="/assets/main.js"></script>');await writeFile(join(dir,'assets/main.js'),body);await writeFile(join(dir,'assets/large.js'),script);await writeFile(join(dir,'assets/precompressed.js.gz'),gzipSync(script));
 }
 registerAssetRoutes(app,async(id,prefix)=>id==='game_abcdef'&&prefix==='games/game_abcdef/3');
 await app.listen({host:'0.0.0.0',port:0});const port=app.server.address().port;
 await exec('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(root,'ca.key'),'-out',join(root,'ca.crt'),'-subj','/CN=Flumen local test CA','-days','2']);
 await exec('openssl',['req','-newkey','rsa:2048','-nodes','-keyout',join(root,'leaf.key'),'-out',join(root,'leaf.csr'),'-subj','/CN=*.preview.example']);
 await writeFile(join(root,'ext'),'subjectAltName=DNS:*.preview.example\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n');
 await exec('openssl',['x509','-req','-in',join(root,'leaf.csr'),'-CA',join(root,'ca.crt'),'-CAkey',join(root,'ca.key'),'-CAcreateserial','-out',join(root,'leaf.crt'),'-days','2','-extfile',join(root,'ext')]);
 const cert=await readFile(join(root,'leaf.crt')),fingerprint=createHash('sha256').update(cert).digest('hex');
 await mkdir(join(root,fingerprint));await writeFile(join(root,fingerprint,'fullchain.pem'),cert);await writeFile(join(root,fingerprint,'privkey.pem'),await readFile(join(root,'leaf.key')));
 const generated=await exec('python3',['-c',"import importlib.util,sys; s=importlib.util.spec_from_file_location('tls',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);print(m.config('preview.example',sys.argv[2]).decode())",join(repo,'infra/caddy/preview_tls.py'),fingerprint]);
 await writeFile(join(root,'Caddyfile'),'{\n admin off\n auto_https disable_redirects\n}\n'+generated.stdout.replace('platform-api:3200',`host.docker.internal:${port}`));
 await exec('docker',['run','--rm','-d','--name',container,'--publish','127.0.0.1::443','--mount',`type=bind,src=${root},dst=/etc/caddy/preview-tls,readonly`,'caddy:2-alpine','caddy','run','--config','/etc/caddy/preview-tls/Caddyfile','--adapter','caddyfile']);
 const mapped=(await exec('docker',['port',container,'443/tcp'])).stdout.trim();const tlsPort=Number(mapped.split(':').at(-1)),ca=await readFile(join(root,'ca.crt'));
 const get=(host,path,headers={})=>new Promise((resolve,reject)=>{
  const req=request({hostname:'127.0.0.1',port:tlsPort,servername:host,ca,headers:{host,...headers},path,timeout:5000},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,raw:Buffer.concat(chunks),body:Buffer.concat(chunks).toString()}));});req.on('error',reject);req.on('timeout',()=>req.destroy(new Error('https_test_timeout')));req.end();
 });
 for(let attempt=0;;attempt++){try{await get('g-abcdef-3.preview.example','/');break;}catch(error){if(attempt===30)throw error;await new Promise(r=>setTimeout(r,200));}}
 const host='g-abcdef-3.preview.example',first=await get(host,'/?token='+signPreviewToken(prefix,secret));assert.equal(first.status,302);assert.equal(first.headers.location,'/');assert.equal(first.headers['referrer-policy'],'no-referrer');
 const cookie=first.headers['set-cookie'][0].split(';')[0];assert.match(cookie,/^__Host-flumen_preview=/);
 assert.match((await get(host,'/',{cookie})).body,/src="\/assets\/main.js"/);assert.equal((await get(host,'/assets/main.js',{cookie})).body,'private');
 assert.equal((await get(host,'/assets/main.js')).status,404);assert.equal((await get('g-abcdef-4.preview.example','/assets/main.js',{cookie})).status,404);
 for(const [gameHost,headers] of [[host,{cookie}],['p-abcdef-3.preview.example',{}]]){
  const zipped=await get(gameHost,'/assets/large.js',{...headers,'accept-encoding':'gzip'});assert.equal(zipped.headers['content-encoding'],'gzip');assert.match(zipped.headers.vary,/Accept-Encoding/i);assert.equal(gunzipSync(zipped.raw).toString(),script);assert.ok(zipped.raw.length<script.length/4);
  const plain=await get(gameHost,'/assets/large.js',{...headers,'accept-encoding':'identity'});assert.equal(plain.headers['content-encoding'],undefined);assert.equal(plain.body,script);
  const partial=await get(gameHost,'/assets/large.js',{...headers,range:'bytes=0-15','accept-encoding':'gzip'});assert.equal(partial.status,206);assert.equal(partial.headers['content-encoding'],undefined);assert.equal(partial.body,script.slice(0,16));
  const packed=await get(gameHost,'/assets/precompressed.js.gz',{...headers,'accept-encoding':'gzip'});assert.equal(packed.headers['content-encoding'],'gzip');assert.equal(gunzipSync(packed.raw).toString(),script);
 }
 assert.equal((await get('p-abcdef-3.preview.example','/assets/main.js')).body,'released');assert.equal((await get('p-abcdef-4.preview.example','/assets/main.js')).status,404);
 console.log(JSON.stringify({ok:true,checks:['trusted wildcard TLS handshake','generated Caddy rewrite and preserved host','private token redirect and secure host cookie','root-relative HTML and asset','private request denied without grant','other generation denied','released origin reads released bucket only','gzip round-trip and negotiation for private and public games','range representation remains unchanged','precompressed assets are not double compressed']}));
} finally {await exec('docker',['rm','-f',container]).catch(()=>{});await app.close();await rm(root,{recursive:true,force:true});}
