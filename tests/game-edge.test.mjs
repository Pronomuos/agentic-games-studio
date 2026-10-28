import assert from 'node:assert/strict';
import test from 'node:test';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {createGameEdgeHandler} from '../apps/game-edge/src/index.ts';
process.env.PLATFORM_DATABASE_URL??='postgresql://flumen:flumen@127.0.0.1:1/unused';
const {default:Fastify}=await import('../apps/platform-api/node_modules/fastify/fastify.js');
const {registerGameEdgeRoutes}=await import('../apps/platform-api/src/routes/game-edge.ts');
const {env}=await import('../apps/platform-api/src/env.ts');
const {signPreviewToken}=await import('../packages/platform-publish/src/preview.ts');
const secret='s'.repeat(32),service='e'.repeat(48),prefix='drafts/game_abcdef/3/build/';
const draft='https://g-abcdef-3.preview.example/',published='https://p-abcdef-3.preview.example/';
async function control(t){
 const saved={gamePreviewDomain:env.gamePreviewDomain,authSecret:env.authSecret,gameEdgeToken:env.gameEdgeToken};Object.assign(env,{gamePreviewDomain:'preview.example',authSecret:secret,gameEdgeToken:service});
 const app=Fastify();let visible=true,calls=0;
 registerGameEdgeRoutes(app,async(id,path)=>visible&&id==='game_abcdef'&&path==='games/game_abcdef/3');
 t.after(async()=>{await app.close();Object.assign(env,saved)});
 const fetcher=async(url,options)=>{calls++;assert.equal(options.redirect,'manual');assert.equal(url,'https://games.flumen.tech/api/internal/game-edge/resolve');const response=await app.inject({method:'POST',url:'/api/internal/game-edge/resolve',headers:options.headers,payload:options.body});return new Response(response.body,{status:response.statusCode,headers:response.headers});};
 return {app,fetcher,withdraw:()=>visible=false,get calls(){return calls}};
}
function runtime(){
 const data=new Map(),stored=new Map(),jobs=[];let gets=0,heads=0;
 const cache={async match(r){return stored.get(r.url)?.clone()},async put(r,response){const bytes=await response.arrayBuffer();if(bytes.byteLength!==Number(response.headers.get('content-length')))throw Error('incomplete');stored.set(r.url,new Response(bytes,{headers:response.headers,status:response.status}));}};
 const bucket={async head(key){heads++;const value=data.get(key);return value?{size:value.length,httpEtag:'"test"',writeHttpMetadata(h){if(key.endsWith('.gz'))h.set('Content-Encoding','gzip')}}:null},async get(key,options){gets++;const value=data.get(key);if(!value)return null;const bytes=options?.range?value.subarray(options.range.offset,options.range.offset+options.range.length):value;return {size:value.length,body:new Response(bytes).body,httpEtag:'"test"',writeHttpMetadata(h){if(key.endsWith('.gz'))h.set('Content-Encoding','gzip')}}}};
 return {data,stored,cache,ctx:{waitUntil:p=>jobs.push(p)},env:{GAME_DOMAIN:'preview.example',CONTROL_ORIGIN:'https://games.flumen.tech',GAME_EDGE_TOKEN:service,UPLOADS:bucket,RELEASES:bucket},drain:()=>Promise.all(jobs),get gets(){return gets},get heads(){return heads}};
}

test('resolver requires service authentication, exact grant scope, expiration and current public visibility',async t=>{
 const c=await control(t),url='/api/internal/game-edge/resolve';
 assert.equal((await c.app.inject({method:'POST',url,payload:{url:draft}})).statusCode,404);
 const headers={authorization:'Bearer '+service};
 assert.equal((await c.app.inject({method:'POST',url,headers,payload:{url:draft}})).statusCode,404);
 const grant=signPreviewToken(prefix,secret);const cookie='__Host-flumen_preview='+grant;
 const good=await c.app.inject({method:'POST',url,headers,payload:{url:draft+'assets/a.js',cookie}});assert.equal(good.statusCode,200);assert.deepEqual(good.json(),{kind:'asset',bucket:'uploads',private:true,key:prefix+'assets/a.js'});
 for(const forbidden of [draft.replace('-3.','-4.'),draft.replace('abcdef','fedcba'),'https://evil.example/','http://g-abcdef-3.preview.example/'])assert.equal((await c.app.inject({method:'POST',url,headers,payload:{url:forbidden,cookie}})).statusCode,404);
 const expired='__Host-flumen_preview='+signPreviewToken(prefix,secret,Date.now()-7200000);assert.equal((await c.app.inject({method:'POST',url,headers,payload:{url:draft,cookie:expired}})).statusCode,404);
 assert.equal((await c.app.inject({method:'POST',url,headers,payload:{url:published}})).statusCode,200);c.withdraw();assert.equal((await c.app.inject({method:'POST',url,headers,payload:{url:published}})).statusCode,404);
});

test('private edge exchanges grants, reauthorizes warm cache, and never forwards credentials to R2',async t=>{
 const c=await control(t),r=runtime(),handler=createGameEdgeHandler({fetcher:c.fetcher,cache:r.cache});r.data.set(prefix+'index.html',Buffer.from('private game'));
 const grant=signPreviewToken(prefix,secret);const first=await handler(new Request(draft+'?token='+grant+'&view=1'),r.env,r.ctx);assert.equal(first.status,302);assert.equal(first.headers.get('location'),'/?view=1');assert.match(first.headers.get('set-cookie'),/HttpOnly; Secure/);assert.equal(r.gets,0);assert.equal(r.stored.size,0);
 const cookie=first.headers.get('set-cookie').split(';')[0];
 const load=()=>handler(new Request(draft,{headers:{cookie}}),r.env,r.ctx);
 const cold=await load();assert.equal(await cold.text(),'private game');assert.equal(cold.headers.get('cache-control'),'private, no-store');assert.equal(cold.headers.get('cross-origin-resource-policy'),'same-origin');await r.drain();
 const warm=await load();assert.equal(warm.headers.get('x-flumen-edge-cache'),'hit');assert.equal(await warm.text(),'private game');assert.equal(r.gets,1);
 assert.equal((await handler(new Request(draft),r.env,r.ctx)).status,404);assert.equal(r.gets,1);assert.equal(c.calls,4);
 for(const key of r.stored.keys()){assert.ok(!key.includes(grant));assert.ok(!key.includes('token='))}
});

test('withdrawal and control-plane outages deny cached public files immediately',async t=>{
 const c=await control(t),r=runtime(),handler=createGameEdgeHandler({fetcher:c.fetcher,cache:r.cache});r.data.set('games/game_abcdef/3/index.html',Buffer.from('released'));
 assert.equal(await (await handler(new Request(published),r.env,r.ctx)).text(),'released');await r.drain();c.withdraw();assert.equal((await handler(new Request(published),r.env,r.ctx)).status,404);assert.equal(r.gets,1);
 let tries=0;const down=createGameEdgeHandler({fetcher:async()=>{tries++;throw Error('network down')},cache:r.cache});assert.equal((await down(new Request(published),r.env,r.ctx)).status,503);assert.equal(tries,2);assert.equal(r.gets,1);
});

test('HEAD, suffix ranges, invalid ranges and precompressed bytes retain their representation',async t=>{
 const c=await control(t),r=runtime(),handler=createGameEdgeHandler({fetcher:c.fetcher,cache:r.cache});const key='games/game_abcdef/3/assets/a.js.gz',value=gzipSync('const game = '+JSON.stringify('abc'.repeat(1000)));r.data.set(key,value);const url=published+'assets/a.js.gz';
 const partial=await handler(new Request(url,{headers:{range:'bytes=-8'}}),r.env,r.ctx);assert.equal(partial.status,206);assert.equal(partial.headers.get('content-range'),`bytes ${value.length-8}-${value.length-1}/${value.length}`);assert.deepEqual(Buffer.from(await partial.arrayBuffer()),value.subarray(-8));assert.equal(r.stored.size,0);
 const bad=await handler(new Request(url,{headers:{range:'bytes=999999-'}}),r.env,r.ctx);assert.equal(bad.status,416);assert.equal(bad.headers.get('content-range'),'bytes */'+value.length);
 const head=await handler(new Request(url,{method:'HEAD'}),r.env,r.ctx);assert.equal(head.status,200);assert.equal(await head.text(),'');assert.equal(head.headers.get('content-length'),String(value.length));
 const full=await handler(new Request(url),r.env,r.ctx);assert.equal(full.headers.get('content-encoding'),'gzip');assert.match(gunzipSync(Buffer.from(await full.arrayBuffer())).toString(),/const game/);await r.drain();assert.equal(r.stored.size,1);
});

test('malformed resolver scope, unsupported hosts/methods and large objects bypass retention safely',async()=>{
 const r=runtime();let calls=0;const malformed=createGameEdgeHandler({cache:r.cache,fetcher:async()=>{calls++;return Response.json({kind:'asset',bucket:'uploads',private:true,key:'drafts/game_ffffff/3/build/index.html'})}});
 assert.equal((await malformed(new Request(draft),r.env,r.ctx)).status,503);assert.equal(r.gets,0);
 assert.equal((await malformed(new Request('https://g-abcdef-3.preview.example.evil.test/'),r.env,r.ctx)).status,404);assert.equal((await malformed(new Request(draft,{method:'POST'}),r.env,r.ctx)).status,405);assert.equal(calls,1);
 const bytes=Buffer.alloc(8*1024*1024+1,7);r.data.set(prefix+'index.html',bytes);const handler=createGameEdgeHandler({cache:r.cache,fetcher:async()=>Response.json({kind:'asset',bucket:'uploads',private:true,key:prefix+'index.html'})});
 const response=await handler(new Request(draft),r.env,r.ctx);assert.equal(response.headers.get('x-flumen-edge-cache'),'bypass');assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),createHash('sha256').update(bytes).digest('hex'));await r.drain();assert.equal(r.stored.size,0);
});

test('cache write failures and redirected authorization services cannot expose cached data',async t=>{
 const c=await control(t),r=runtime();r.data.set('games/game_abcdef/3/index.html',Buffer.from('released'));
 const handler=createGameEdgeHandler({fetcher:c.fetcher,cache:{match:async()=>undefined,put(){throw Error('cache unavailable')}}});
 const response=await handler(new Request(published),r.env,r.ctx);assert.equal(response.status,200);assert.equal(await response.text(),'released');await r.drain();
 let redirects=0;const redirected=createGameEdgeHandler({cache:r.cache,fetcher:async(_url,options)=>{redirects++;assert.equal(options.redirect,'manual');return new Response(null,{status:307,headers:{Location:'https://other.example/'}})}});
 assert.equal((await redirected(new Request(published),r.env,r.ctx)).status,503);assert.equal(redirects,2);
});

test('parallel cache copies respect the shared budget and release it after completion',async t=>{
 const c=await control(t),r=runtime();let release;const gate=new Promise(resolve=>release=resolve);
 const cache={match:async()=>undefined,put:async(_key,response)=>{await gate;await response.arrayBuffer();}};
 const handler=createGameEdgeHandler({fetcher:c.fetcher,cache}),responses=[];
 const bytes=Buffer.alloc(8*1024*1024,7);
 for(let i=0;i<5;i++){
  r.data.set('games/game_abcdef/3/asset'+i+'.bin',bytes);
  responses.push(await handler(new Request(published+'asset'+i+'.bin'),r.env,r.ctx));
 }
 assert.deepEqual(responses.map(r=>r.headers.get('x-flumen-edge-cache')),['miss','miss','miss','miss','bypass']);
 await Promise.all(responses.map(async r=>{assert.equal((await r.arrayBuffer()).byteLength,bytes.length)}));release();await r.drain();
 const next=await handler(new Request(published+'asset0.bin'),r.env,r.ctx);assert.equal(next.headers.get('x-flumen-edge-cache'),'miss');await next.arrayBuffer();await r.drain();
});
