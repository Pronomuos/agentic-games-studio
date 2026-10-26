import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {createReadStream,createWriteStream} from 'node:fs';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
process.env.PLATFORM_DATABASE_URL??='postgresql://flumen:flumen@127.0.0.1:1/unused';
const {runE2bBuild}=await import('../apps/platform-worker/src/build.ts');
const execute=promisify(execFile);
async function setup(t, corrupt=false){
 const root=await mkdtemp(join(tmpdir(),'flumen-bulk-build-')),source=join(root,'source'),remote=join(root,'sandbox');await mkdir(source);await mkdir(join(remote,'tmp'),{recursive:true});
 t.after(()=>rm(root,{recursive:true,force:true}));
 await writeFile(join(source,'package.json'),'{}');
 await writeFile(join(source,'build.cjs'),`const fs=require('node:fs');fs.mkdirSync('dist/assets',{recursive:true});fs.writeFileSync('dist/index.html','<script src="assets/file 0.js"></script>');for(let i=0;i<250;i++)fs.writeFileSync('dist/assets/file '+i+'.js',Buffer.alloc(40,i));console.log('compiled fixture');`);
 let writes=0,reads=0,killed=false;const map=s=>s.replaceAll('/home/user/project',join(remote,'project')).replaceAll('/tmp/flumen-',join(remote,'tmp/flumen-'));
 const sandbox={uploadUrl:async path=>`https://sandbox.invalid/files?path=${encodeURIComponent(path)}`,files:{read:async path=>{reads++;if(corrupt)return new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2,3]));c.close();}});return Readable.toWeb(createReadStream(map(path)));}},commands:{run:async(command,options={})=>{try{const r=await execute('/bin/sh',['-c',map(command)],{cwd:options.cwd?map(options.cwd):remote,maxBuffer:4*1024**2});await options.onStdout?.(r.stdout);await options.onStderr?.(r.stderr);return {...r,exitCode:0};}catch(e){await options.onStdout?.(e.stdout||'');await options.onStderr?.(e.stderr||'');return {stdout:e.stdout||'',stderr:e.stderr||'',exitCode:e.code||1};}}},kill:async()=>{killed=true;}};
 const fetcher=async(url,options)=>{writes++;assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.ok(options.signal);const file=options.body.get('file');assert.ok(file instanceof Blob);await pipeline(Readable.fromWeb(file.stream()),createWriteStream(map(new URL(url).searchParams.get('path'))));return new Response('{}');};
 return {source,sandbox,fetcher,stats:()=>({writes,reads,killed})};
}
test('250-asset source build transfers one archive each way and retains full output and metrics',async t=>{
 const f=await setup(t),events=[],log=[];
 const result=await runE2bBuild(f.source,{installCommand:'true',buildCommand:'node build.cjs',outputDirectory:'dist'},log,undefined,{sandboxFactory:async()=>f.sandbox,fetcher:f.fetcher,onProgress:async e=>events.push(e)});
 assert.deepEqual(f.stats(),{writes:1,reads:1,killed:true});
 for(let i=0;i<250;i++)assert.deepEqual(await readFile(join(result.outputRoot,'assets',`file ${i}.js`)),Buffer.alloc(40,i));
 const last=events.at(-1);assert.equal(last.progress.sourceFiles,2);assert.equal(last.progress.resultFiles,251);assert.equal(last.progress.resultBytes,10000+Buffer.byteLength('<script src="assets/file 0.js"></script>'));
 for(const phase of ['sandbox_create','source_transfer','install','compile','package_result','result_transfer','extract_result'])assert.ok(last.progress.timingsMs[phase]>=0,phase);
 assert.ok(log.join('').includes('compiled fixture'));
});
test('a corrupted archive returned by the build sandbox fails before use and always closes the sandbox',async t=>{
 const f=await setup(t,true);
 await assert.rejects(runE2bBuild(f.source,{installCommand:'true',buildCommand:'node build.cjs'},[],undefined,{sandboxFactory:async()=>f.sandbox,fetcher:f.fetcher}),/build_output_checksum_mismatch/);
 assert.equal(f.stats().killed,true);
});

test('a stalled result download is bounded, cancels its stream and removes partial output',async t=>{
 const {writeBoundedBuildFile}=await import('../apps/platform-worker/src/build-download.ts');const root=await mkdtemp(join(tmpdir(),'flumen-stalled-result-'));t.after(()=>rm(root,{recursive:true,force:true}));let cancelled=false;
 const stream=new ReadableStream({start(c){c.enqueue(new Uint8Array([1,2]));},cancel(){cancelled=true;}});
 await assert.rejects(writeBoundedBuildFile(stream,join(root,'out.zip'),100,'too_large',{idleMs:25,timeoutMs:1000}),/build_output_download_timeout/);assert.equal(cancelled,true);await assert.rejects(readFile(join(root,'out.zip')),{code:'ENOENT'});
});

test('cleanup RPC failure keeps a verified build successful and preserves its diagnostic',async t=>{
 const f=await setup(t),log=[];f.sandbox.kill=async()=>{throw new Error('cleanup network unavailable');};
 const result=await runE2bBuild(f.source,{installCommand:'true',buildCommand:'node build.cjs'},log,undefined,{sandboxFactory:async()=>f.sandbox,fetcher:f.fetcher});
 assert.match(await readFile(join(result.outputRoot,'index.html'),'utf8'),/assets/);
 assert.match(log.join(''),/sandbox cleanup was not confirmed/);
});

test('noisy build output is bounded before reaching the SDK while preserving the final diagnostic',async t=>{
 const f=await setup(t),log=[];let largestOutput=0;const originalRun=f.sandbox.commands.run;
 f.sandbox.commands.run=async(...args)=>{const result=await originalRun(...args);largestOutput=Math.max(largestOutput,Buffer.byteLength(result.stdout));return result;};
 const build=join(f.source,'build.cjs');await writeFile(build,(await readFile(build,'utf8'))+"\nfor(let i=0;i<1280;i++)process.stdout.write('x'.repeat(8192));console.log('final-build-diagnostic');\n");
 const result=await runE2bBuild(f.source,{installCommand:'true',buildCommand:'node build.cjs'},log,undefined,{sandboxFactory:async()=>f.sandbox,fetcher:f.fetcher});
 assert.ok(result.outputRoot);assert.match(log.join(''),/final-build-diagnostic/);assert.match(log.join(''),/build output trimmed/);assert.ok(largestOutput<300_000,`SDK received ${largestOutput} output bytes`);
});
