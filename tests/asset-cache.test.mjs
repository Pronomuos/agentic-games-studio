import assert from 'node:assert/strict';
import test from 'node:test';
import {Readable} from 'node:stream';
import {AssetCache} from '../apps/platform-api/src/asset-cache.ts';
const key='drafts/game_abcdef/3/build/assets/game.js';
const asset=(text,extra={})=>({body:Readable.from([Buffer.from(text)]),length:Buffer.byteLength(text),contentType:'application/javascript',...extra});
const text=async value=>{const chunks=[];for await(const c of value.body)chunks.push(c);return Buffer.concat(chunks).toString();};

test('complete immutable objects are reused, buckets and generations remain separate, and ranges bypass',async()=>{
 const cache=new AssetCache(1024);let calls=0;
 const read=(bucket='private',path=key,range)=>cache.read(bucket,path,range,async()=>{calls++;return asset(bucket+path)});
 const first=await read();assert.equal(first.cache,'miss');assert.equal(await text(first),'private'+key);
 const second=await read();assert.equal(second.cache,'hit');assert.equal(await text(second),'private'+key);assert.equal(calls,1);
 await text(await read('released'));await text(await read('private',key.replace('/3/','/4/')));assert.equal(calls,3);
 const range=await cache.read('private',key,'bytes=0-1',async()=>asset('pr',{contentRange:'bytes 0-1/10'}));assert.equal(range.cache,'bypass');assert.equal(await text(range),'pr');
 assert.equal((await read()).cache,'hit');
});

test('expired and evicted entries are reloaded within byte and entry budgets',async()=>{
 let now=0;const cache=new AssetCache(6,6,6,10,2,()=>now);
 const read=path=>cache.read('private',path,undefined,async()=>asset('abc'));
 await text(await read(key));await text(await read(key+'2'));await text(await read(key));await text(await read(key+'3'));
 assert.deepEqual(cache.usage,{bytes:6,pendingBytes:0,entries:2});assert.equal((await read(key+'2')).cache,'miss');
 now=11;assert.equal((await read(key)).cache,'miss');
});

test('oversized, mutable and partial objects are streamed without retaining them',async()=>{
 const cache=new AssetCache(32,4,4);
 for(const [path,value] of [[key,asset('12345')],['thumbnails/current.png',asset('abc')],[key,asset('abc',{contentRange:'bytes 0-2/6'})]]){
  const result=await cache.read('private',path,undefined,async()=>value);assert.equal(result.cache,'bypass');await text(result);
 }
 assert.deepEqual(cache.usage,{bytes:0,pendingBytes:0,entries:0});
});

test('failed, truncated, cancelled and over-budget streams never poison the cache',async()=>{
 const cache=new AssetCache(32,8,3);
 const read=loader=>cache.read('private',key,undefined,loader);
 const failed=await read(async()=>({body:Readable.from((async function*(){yield Buffer.from('ab');throw Error('origin_failed');})()),length:4}));
 await assert.rejects(text(failed),/origin_failed/);assert.equal(cache.usage.pendingBytes,0);
 await text(await read(async()=>asset('ab',{length:4})));assert.equal(cache.usage.bytes,0);
 await text(await read(async()=>asset('abcd')));assert.equal(cache.usage.bytes,0);assert.equal(cache.usage.pendingBytes,0);
 const source=Readable.from((async function*(){yield Buffer.from('a');yield Buffer.from('b');yield Buffer.from('c');})());
 const cancelled=await read(async()=>({body:source,length:3}));for await(const c of cancelled.body){break;}
 await new Promise(r=>setImmediate(r));assert.equal(source.destroyed,true);assert.equal(cache.usage.pendingBytes,0);
 const good=await read(async()=>asset('ok'));assert.equal(await text(good),'ok');assert.equal((await read(async()=>{throw Error('should_be_cached')})).cache,'hit');
});

test('parallel misses bound pending copies and a disabled cache retains nothing',async()=>{
 const cache=new AssetCache(32,8,3);let release;
 const gate=new Promise(r=>release=r);
 const slow=await cache.read('private',key,undefined,async()=>({length:4,body:Readable.from((async function*(){yield Buffer.from('ab');await gate;yield Buffer.from('cd');})())}));
 const consuming=text(slow);await new Promise(r=>setImmediate(r));assert.equal(cache.usage.pendingBytes,2);
 assert.equal(await text(await cache.read('private',key+'2',undefined,async()=>asset('xy'))),'xy');assert.equal(cache.usage.pendingBytes,2);
 release();assert.equal(await consuming,'abcd');assert.deepEqual(cache.usage,{bytes:0,pendingBytes:0,entries:0});
 const disabled=new AssetCache(0);const value=await disabled.read('private',key,undefined,async()=>asset('abc'));assert.equal(value.cache,'bypass');await text(value);assert.equal(disabled.usage.bytes,0);
});
