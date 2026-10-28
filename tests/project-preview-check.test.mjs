import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.PLATFORM_DATABASE_URL ??= 'postgresql://flumen:flumen@127.0.0.1:1/unused';
const {inspectProject}=await import('../packages/games-publish/src/inspect.js');
const {packageArchiveFile,packageFromVirtualFiles}=await import('../packages/games-publish/src/archive.js');
const {writeVirtualArchive,inspectPublishArchive}=await import('../packages/platform-publish/src/archive.ts');
const {createBuildPlan,detectFramework}=await import('../packages/shared/src/build-plan.ts');
const {extractArchive,validateWebBuild}=await import('../apps/platform-worker/src/deploy.ts');
const {checkPreviewHttp,previewCheckPath}=await import('../packages/platform-publish/src/preview-check.ts');
const {parseGameManifest}=await import('../packages/shared/src/game-runtime.ts');
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'flumen-project-check-'));t.after(()=>rm(root,{recursive:true,force:true}));return root;}

test('directory, inline files and wrapped ZIPs agree on ready HTML, source and static outputs',async t=>{
 const root=await fixture(t);
 for(const [name,files,kind,framework] of [
  ['html',[{path:'index.html',content:'ok'},{path:'package.json',content:'{}'}],'static','static-html'],
  ['vite',[{path:'index.html',content:'ok'},{path:'package.json',content:'{"scripts":{"build":"vite build"},"devDependencies":{"vite":"7"}}'}],'source','vite'],
  ['vite-default',[{path:'index.html',content:'ok'},{path:'package.json',content:'{"devDependencies":{"vite":"7"}}'}],'source','vite'],
  ['output',[{path:'README.md',content:'export'},{path:'dist/index.html',content:'ok'},{path:'package.json',content:'{}'}],'static','static-html'],
 ]){
  const dir=join(root,name);await mkdir(dir);
  for(const f of files){await mkdir(join(dir,f.path,'..'),{recursive:true});await writeFile(join(dir,f.path),f.content);}
  const folder=await inspectProject(dir);assert.equal(folder.kind,kind,name);assert.equal(folder.framework,framework,name);
  const virtual=await packageFromVirtualFiles(files);t.after(()=>Promise.all([virtual.temp,virtual.materializedRoot].filter(Boolean).map(p=>rm(p,{recursive:true,force:true}))));assert.equal(virtual.kind,kind,name);
  for(const wrapped of [false,true]){
   const archive=join(root,`${name}-${wrapped}.zip`);await writeVirtualArchive(files.map(f=>({...f,path:(wrapped?'repo/':'')+f.path})),archive);
   assert.equal((await inspectPublishArchive(archive)).kind,kind,name);assert.equal((await packageArchiveFile(archive)).kind,kind,name);
   if(kind==='static'){const out=join(root,`${name}-${wrapped}`);await mkdir(out);await extractArchive(archive,out);assert.equal(await readFile(join(out,'index.html'),'utf8'),'ok');}
  }
 }
});

test('framework presets use specific dependencies before bundlers, preserve scripts and explicit settings',()=>{
 for(const [dep,framework,output] of [['astro','astro','dist'],['next','next-static-export','out'],['nuxt','nuxt','.output/public'],['@sveltejs/kit','sveltekit-static','build'],['gatsby','gatsby','public'],['react-scripts','create-react-app','build'],['@vue/cli-service','vue-cli','dist'],['parcel','parcel','dist'],['webpack','webpack','dist']]){
  const pkg={dependencies:{[dep]:'1',...(dep==='astro'||dep==='@sveltejs/kit'?{vite:'1'}:{})},scripts:{build:'custom-build'}};
  const plan=createBuildPlan([],pkg);assert.equal(plan.framework,framework,dep);assert.equal(plan.outputDirectory,output,dep);assert.equal(plan.buildCommand,'npm run build');
 }
 assert.equal(detectFramework(['vite.config.ts'],{}),'vite');
 assert.equal(detectFramework([],{},'nextjs'),'next-static-export');
 assert.equal(createBuildPlan([],{dependencies:{vite:'7'}}).buildCommand,'npm exec --no -- vite build');
 const explicit=createBuildPlan([],{dependencies:{vite:'7'},scripts:{build:'vite build'}},{framework:'astro',buildCommand:'my-build',outputDirectory:'web'});
 assert.equal(explicit.framework,'astro');assert.equal(explicit.buildCommand,'my-build');assert.equal(explicit.outputDirectory,'web');
 const manifest=parseGameManifest({version:1,client:{framework:'nuxt'},server:{}});
 const inferred=createBuildPlan([],{dependencies:{nuxt:'3'}},manifest.client);
 assert.equal(inferred.framework,'nuxt');assert.equal(inferred.outputDirectory,'.output/public');
});

test('bounded package metadata and explicit static selection behave equally for CLI and MCP ZIPs',async t=>{
 const root=await fixture(t);
 for(const content of ['{','null','[]','{"description":"'+'x'.repeat(65536)+'"}']){
  const archive=join(root,Math.random()+'.zip');await writeVirtualArchive([{path:'index.html',content:'ok'},{path:'package.json',content}],archive);
  for(const inspect of [inspectPublishArchive,packageArchiveFile]){await assert.rejects(inspect(archive),/invalid_package_json|package_metadata_too_large/);assert.equal((await inspect(archive,'static')).kind,'static');}
 }
});

test('root-relative resources are checked against the artifact; navigation is not mistaken for a missing file',async t=>{
 const root=await fixture(t);await mkdir(join(root,'assets'));await writeFile(join(root,'assets/main.js'),'ok');
 await writeFile(join(root,'index.html'),'<script src="/assets/main.js?v=1"></script><a href="client-route">route</a>');await validateWebBuild(root,'html5');
 for(const ref of ['/missing.js','/../outside','/%2e%2e/outside']){await writeFile(join(root,'index.html'),`<script src="${ref}"></script>`);await assert.rejects(validateWebBuild(root,'html5'),/Missing asset|Forbidden path/);}
});

const origin='https://g-abcdef-3.preview.example',grant='fixture.grant',alias='/__flumen_cdn/drafts/game_abcdef/3/build/';
test('HTTP check carries only the preview cookie across bootstrap/CDN redirects and never returns capabilities',async()=>{
 const seen=[];
 const fetcher=async(input,init)=>{
  const url=new URL(input);seen.push(url.href);assert.equal(init.headers.Authorization,undefined);assert.equal(init.redirect,'manual');
  if(url.searchParams.has('token'))return new Response(null,{status:302,headers:{location:'/', 'set-cookie':'__Host-flumen_preview='+grant+'; Secure; HttpOnly; Path=/'}});
  assert.equal(init.headers.Cookie,'__Host-flumen_preview='+grant);
  if(url.pathname==='/')return new Response('<script src="/assets/main.js"></script><script src="https://external.example/a.js"></script><link rel="stylesheet" href="/main.css">',{headers:{'content-type':'text/html'}});
  if(url.pathname==='/assets/main.js')return new Response(null,{status:307,headers:{location:origin+alias+'assets/main.js?Signature=private-signature'}});
  return new Response(null,{headers:{'content-type':url.pathname.endsWith('.css')?'text/css':'application/javascript'}});
 };
 const result=await checkPreviewHttp(origin+'/?token='+grant,undefined,fetcher);assert.equal(result.passed,true);assert.equal(result.checks.length,3);assert.equal(result.browserGameplay,'not_run');
 assert.ok(seen.every(u=>new URL(u).origin===origin));assert.doesNotMatch(JSON.stringify(result),/fixture.grant|private-signature|Cookie|token=/);
});

test('HTTP check refuses foreign redirects, escaped paths and wrong-generation CDN aliases',async()=>{
 for(const location of ['https://evil.example/','http://g-abcdef-3.preview.example/',origin+'/__flumen_cdn/drafts/game_other/3/build/a.js']){
  let calls=0;const result=await checkPreviewHttp(origin+'/?token='+grant,undefined,async()=>{calls++;return new Response(null,{status:302,headers:{location}})});
  assert.equal(result.passed,false);assert.equal(calls,1);assert.equal(result.checks[0].errorCode,'unsafe_preview_redirect');
 }
 for(const path of ['//evil.example/','/../x','/%2e%2e/x','/%252e/x','/a%3ftoken=x','/a?token=x','/a\\x'])assert.throws(()=>previewCheckPath(path),/invalid_preview_path/);
});

test('HTTP check reports missing assets and unexpected MIME types without claiming gameplay',async()=>{
 for(const status of [404,200]){
  const result=await checkPreviewHttp(origin+'/',undefined,async(input)=>new URL(input).pathname==='/'?new Response('<script src="/missing.js"></script>',{headers:{'content-type':'text/html'}}):new Response(null,{status,headers:{'content-type':'text/html'}}));
  assert.equal(result.passed,false);assert.equal(result.checks[1].errorCode,status===404?'preview_http_error':'unexpected_content_type');
 }
});

test('legacy previews keep their signed path scope and resource checks are bounded',async()=>{
 const root='https://play.example/draft-preview/'+grant+'/';let calls=0;
 const result=await checkPreviewHttp(root+'index.html',undefined,async(input)=>{
  calls++;const url=new URL(input);assert.ok(url.pathname.startsWith('/draft-preview/'+grant+'/'));
  return new Response(url.pathname.endsWith('index.html')?Array.from({length:30},(_,i)=>`<script src="a${i}.js"></script>`).join(''):null,{headers:{'content-type':url.pathname.endsWith('.js')?'application/javascript':'text/html'}});
 });
 assert.equal(result.passed,true);assert.equal(calls,13);assert.equal(result.checks.length,13);assert.doesNotMatch(JSON.stringify(result),/fixture.grant/);
});
