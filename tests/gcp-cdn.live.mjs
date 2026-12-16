// Targeted production smoke check, not a clean-context repository benchmark.
// Uses the official CLI's saved login without extracting account tokens.
import assert from 'node:assert/strict';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
const args=process.argv.slice(2),option=name=>args[args.indexOf(name)+1];
const game=option('--game'),address=args.includes('--address')?option('--address'):null;
assert.match(game??'',/^game_[a-f0-9]+$/);
const exec=promisify(execFile),privateRoot=await mkdtemp(join(tmpdir(),'flumen-cdn-live-'));await chmod(privateRoot,0o700);
const checks=[];
try{
 const {stdout}=await exec('studio-publish',['--json','games','status',game],{maxBuffer:2*1024*1024});
 const publish=JSON.parse(stdout);assert.equal(publish.status,'ready');assert.ok(publish.previewUrl);
 const start=new URL(publish.previewUrl),host=start.hostname,base=start.origin,jar=join(privateRoot,'cookies');let serial=0;
 async function get(label,url,{cookie=true,follow=true,headers=[],method='GET',useAddress=true}={}){
  const id=++serial,hdr=join(privateRoot,id+'.headers'),body=join(privateRoot,id+'.body');
  const config='url='+JSON.stringify(url)+'\n'+(address&&useAddress?'resolve='+JSON.stringify(new URL(url).hostname+':443:'+address)+'\n':'');
  const argv=['--silent','--show-error','--config','-','--connect-timeout','10','--max-time','90','--dump-header',hdr,'--output',body,'--write-out','%{http_code} %{time_total} %{num_redirects}'];
  if(cookie)argv.push('--cookie',jar,'--cookie-jar',jar);if(follow)argv.push('--location','--max-redirs','5');if(method==='HEAD')argv.push('--head');for(const h of headers)argv.push('--header',h);
  const output=await new Promise((resolve,reject)=>{const p=spawn('curl',argv,{stdio:['pipe','pipe','pipe']});let out='';p.stdout.on('data',c=>out+=c);p.stderr.resume();p.on('error',reject);p.on('exit',code=>code===0?resolve(out):reject(Error('curl_failed_'+code)));p.stdin.end(config)});
  const [status,seconds,redirects]=output.split(' ').map(Number),raw=await readFile(hdr,'utf8'),bytes=await readFile(body);
  const blocks=raw.replaceAll('\r\n','\n').trim().split('\n\n').filter(b=>b.startsWith('HTTP/'));
  const allHeaders=blocks.map(b=>Object.fromEntries(b.split('\n').slice(1).filter(l=>l.includes(':')).map(l=>{const i=l.indexOf(':');return [l.slice(0,i).toLowerCase(),l.slice(i+1).trim()]})));
  const h=allHeaders.at(-1)??{};
  const result={check:label,status,seconds,redirects,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),delivery:h['x-flumen-delivery']??'origin',cache:h['x-flumen-cache-status']??null};checks.push(result);console.log(JSON.stringify(result));
  return {status,headers:h,allHeaders,body:bytes};
 }
 assert.equal((await get('grant_to_clean_html',start.href)).status,200);
 const main=await get('module_via_normal_path',base+'/assets/main.js');assert.equal(main.status,200);assert.equal(main.headers['x-flumen-delivery'],'google-cdn');assert.match(main.body.toString(),/physics\.js/);
 const location=main.allHeaders.find(h=>h.location?.includes('/__flumen_cdn/'))?.location;assert.ok(location);
 const native=new URL(location),unsigned=new URL(native);unsigned.search='';
 assert.equal((await get('unsigned_alias_requires_cookie',unsigned.href,{cookie:false})).status,404);
 const nested=new URL('./physics.js',native);assert.equal((await get('relative_module_import',nested.href)).status,200);
 const css=await get('css_via_normal_path',base+'/assets/main.css');assert.equal(css.status,200);assert.match(css.body.toString(),/@import/);
 const cssLocation=css.allHeaders.find(h=>h.location?.includes('/__flumen_cdn/'))?.location;assert.ok(cssLocation);
 assert.equal((await get('relative_css_import',new URL('./colors.css',cssLocation).href)).status,200);
 assert.equal((await get('range',base+'/assets/main.js',{headers:['Range: bytes=0-9']})).status,206);
 assert.equal((await get('head',base+'/assets/main.js',{method:'HEAD'})).status,200);
 assert.equal((await get('no_grant',base+'/assets/main.js',{cookie:false})).status,404);
 const nativeOk=await get('short_capability_without_account_cookie',native.href,{cookie:false});assert.equal(nativeOk.status,200);assert.deepEqual(nativeOk.body,main.body);
 const bad=new URL(native);bad.searchParams.set('Signature','invalid');assert.equal((await get('invalid_capability',bad.href,{cookie:false})).status,403);
 const wrong=new URL(native);wrong.hostname=host.replace(/-1\./,'-2.');if(wrong.hostname!==host){assert.ok((address ? [403] : [403,404]).includes((await get('wrong_generation',wrong.href,{cookie:false})).status));}
 console.log(JSON.stringify({ok:true,gameId:game,checks:checks.length,browserLaunch:'not_run',purpose:'targeted HTTP/CDN integration'}));
}finally{await rm(privateRoot,{recursive:true,force:true});}
