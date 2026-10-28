// Real Cloudflare workerd, R2 bindings and Cache API; no cloud mutation or browser UI.
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from '../apps/game-edge/node_modules/miniflare/dist/src/index.js';
import {gzipSync} from 'node:zlib';
process.env.PLATFORM_DATABASE_URL??='postgresql://flumen:flumen@127.0.0.1:1/unused';
const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');
const {registerGameEdgeRoutes}=await import('../apps/platform-api/src/routes/game-edge.ts');
const {env}=await import('../apps/platform-api/src/env.ts');
const {signPreviewToken}=await import('../packages/platform-publish/src/preview.ts');
const secret='s'.repeat(32),service='e'.repeat(48),prefix='drafts/game_abcdef/3/build/';
Object.assign(env,{gamePreviewDomain:'preview.example',authSecret:secret,gameEdgeToken:service});
const app=Fastify();let visible=true,checks=0;const traces=[];
registerGameEdgeRoutes(app,async(id,key)=>visible&&id==='game_abcdef'&&key==='games/game_abcdef/3');
const mf=new Miniflare({...convertV4MiniflareOptions({
 cf:false,
 modules:true,scriptPath:resolve('apps/game-edge/dist/index.js'),compatibilityDate:'2026-10-27',
 bindings:{GAME_DOMAIN:'preview.example',CONTROL_ORIGIN:'https://games.flumen.tech',GAME_EDGE_TOKEN:service},
 r2Buckets:{UPLOADS:'same-existing-bucket',RELEASES:'same-existing-bucket'},
 outboundService:async request=>{
  traces.push({host:new URL(request.url).hostname,path:new URL(request.url).pathname});
  assert.equal(request.url,'https://games.flumen.tech/api/internal/game-edge/resolve');checks++;
  const response=await app.inject({method:'POST',url:'/api/internal/game-edge/resolve',headers:Object.fromEntries(request.headers),payload:await request.text()});
  traces.push({status:response.statusCode,kind:response.json().kind});
  return new Response(response.body,{status:response.statusCode,headers:response.headers});
 },
}),telemetry:{enabled:false}});
try{
 const bindings=await mf.getBindings();assert.equal(bindings.CONTROL_ORIGIN,'https://games.flumen.tech');assert.equal(bindings.GAME_EDGE_TOKEN.length,service.length);
 const bucket=await mf.getR2Bucket('UPLOADS'),cache=(await mf.getCaches()).default;
 await bucket.put(prefix+'index.html','private example',{httpMetadata:{contentType:'text/html'}});
 await bucket.put('games/game_abcdef/3/index.html','released example');
 await bucket.put(prefix+'a.js.gz',gzipSync('const game = true;'),{httpMetadata:{contentType:'application/javascript',contentEncoding:'gzip'}});
 const draft='https://g-abcdef-3.preview.example/',publicUrl='https://p-abcdef-3.preview.example/';
 const redirect=await mf.dispatchFetch(draft+'?token='+signPreviewToken(prefix,secret),{redirect:'manual'});assert.equal(redirect.status,302,JSON.stringify(traces));
 const cookie=redirect.headers.get('set-cookie').split(';')[0];const headers={cookie};
 const cold=await mf.dispatchFetch(draft,{headers});assert.equal(cold.status,200);assert.equal(await cold.text(),'private example');assert.equal(cold.headers.get('cache-control'),'private, no-store');
 const key=draft+'__flumen_edge_cache__/uploads/'+prefix+'index.html';
 for(let i=0;;i++){const entry=await cache.match(key);if(entry){await entry.body?.cancel();break;}if(i===30)throw Error('cache did not fill');await new Promise(r=>setTimeout(r,20));}
 await bucket.delete(prefix+'index.html');
 const warm=await mf.dispatchFetch(draft,{headers});assert.equal(warm.headers.get('x-flumen-edge-cache'),'hit');assert.equal(await warm.text(),'private example');
 const range=await mf.dispatchFetch(draft,{headers:{...headers,range:'bytes=0-5'}});assert.equal(range.status,206);assert.equal(await range.text(),'privat');assert.equal(range.headers.get('content-range'),'bytes 0-5/15');
 const head=await mf.dispatchFetch(draft,{headers,method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');assert.equal(head.headers.get('content-length'),'15');
 assert.equal((await mf.dispatchFetch(draft)).status,404);
 assert.equal((await mf.dispatchFetch('https://g-abcdef-4.preview.example/',{headers})).status,404);
 const packed=await mf.dispatchFetch(draft+'a.js.gz',{headers:{...headers,'accept-encoding':'gzip'}});assert.equal(packed.status,200);assert.equal(packed.headers.get('mf-content-encoding'),'gzip');assert.equal(await packed.text(),'const game = true;');
 const release=await mf.dispatchFetch(publicUrl);assert.equal(release.status,200);assert.equal(await release.text(),'released example');
 visible=false;assert.equal((await mf.dispatchFetch(publicUrl)).status,404);
 console.log(JSON.stringify({ok:true,controlChecks:checks,checks:['real Cloudflare workerd and R2 binding','same physical bucket with separated versioned namespaces','private grant exchange','edge cache fill then origin object removed locally','warm full and partial/HEAD responses','missing grant and other generation denied','already compressed response decoded once','public withdrawal denies cached bytes']}));
}finally{await mf.dispose();await app.close();}
