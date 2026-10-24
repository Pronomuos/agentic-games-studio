import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

process.env.PLATFORM_DATABASE_URL ??= "postgresql://flumen:flumen@127.0.0.1:1/unused";
const { uploadArtifactDirectory, artifactUploadPrefix } = await import("../apps/platform-worker/src/storage.ts");
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "flumen-upload-pool-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root,"assets"));
  for (let i=0;i<24;i++) await writeFile(join(root,"assets",`${i}.js`),`file ${i}`);
  await writeFile(join(root,"assets/game.wasm.br"),Buffer.from([1,2,3]));
  return root;
}

test("artifact uploads overlap with a bound of eight and preserve bytes, lengths and metadata", async t => {
  const root=await fixture(t); let active=0, peak=0; const uploaded=[];
  const store={send:async command=>{
    const value=command.input; peak=Math.max(peak,++active);
    try {
      const chunks=[];for await(const chunk of value.Body)chunks.push(chunk);
      await setImmediate();
      const body=Buffer.concat(chunks); assert.equal(body.length,value.ContentLength);
      assert.equal(value.Bucket,"private-bucket");assert.equal(value.CacheControl,"private, no-store");
      uploaded.push({...value,Body:body});
    } finally {active--;}
  }};
  const prefix=artifactUploadPrefix("game_abcdef",2,true);
  const metrics=await uploadArtifactDirectory(root,prefix,"private-bucket",store);
  assert.equal(metrics.files,25);assert.equal(metrics.concurrency,8);assert.ok(metrics.durationMs>=0);
  assert.equal(metrics.bytes,uploaded.reduce((sum,x)=>sum+x.Body.length,0));
  assert.equal(uploaded.length,25);assert.equal(new Set(uploaded.map(x=>x.Key)).size,25);
  assert.ok(peak>1);assert.ok(peak<=8);assert.equal(active,0);
  const wasm=uploaded.find(x=>x.Key.endsWith("game.wasm.br"));
  assert.equal(wasm.ContentType,"application/wasm");assert.equal(wasm.ContentEncoding,"br");
  assert.deepEqual(wasm.Body,Buffer.from([1,2,3]));
  for (const file of uploaded.filter(x=>x.Key.endsWith(".js")))assert.equal(file.Body.toString(),`file ${file.Key.split('/').at(-1).slice(0,-3)}`);
  assert.equal(artifactUploadPrefix("game_abcdef",2),"games/game_abcdef/2");
});

test("failed PUT stops new scheduling and all in-flight requests drain before cleanup can begin", async t => {
  const root=await fixture(t),started=deferred(),gates=[];let active=0,settled=false;
  const store={send:async command=>{
    const gate=deferred();gates.push(gate);active++;
    if(gates.length===8)started.resolve();
    try {await gate.promise;for await(const _ of command.input.Body){}}finally{active--;}
  }};
  const failure=new Error("storage unavailable");
  const upload=uploadArtifactDirectory(root,"games/game_abcdef/7","public-bucket",store);
  const rejected=assert.rejects(upload,error=>error===failure).then(()=>{settled=true;});
  await started.promise;gates[0].reject(failure);await setImmediate();
  assert.equal(settled,false);assert.equal(gates.length,8);
  for(const gate of gates.slice(1))gate.resolve();
  await rejected;
  assert.equal(active,0);assert.equal(gates.length,8);assert.equal(settled,true);
});
