import assert from 'node:assert/strict';
import test from 'node:test';
const enabled = process.env.RUN_PRIVACY_BROWSER === '1';
test('public information pages and privacy settings on desktop and mobile', {skip: !enabled,timeout:60000}, async () => {
assert.ok(process.env.PLAYWRIGHT_MODULE, 'Provide installed Playwright entry point');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = process.env.PRIVACY_SCREENSHOT_DIRECTORY;
const origin = process.env.PRIVACY_PREVIEW_URL ?? 'http://127.0.0.1:5193';
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1050 } });
  let enabled = true, revoked = false, canDelete = true, deleted = false, deletionPosts = 0, failDeletion = false;
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = null;
    if(path === '/api/auth/get-session') body = deleted ? null : { user:{ id:'test-auth',name:'Test User',email:'test@example.invalid',image:null } };
    else if(path === '/api/studio/profile') body = { userId:'test-user',handle:'testuser',displayName:'Test User' };
    else if(path === '/api/service-information') body = { publisherName:'',hostingLocations:'',emailProvider:'',published:false,effectiveDate:null };
    else if(path === '/api/privacy/measurement') { if(route.request().method()==='POST') enabled=route.request().postDataJSON().enabled; body={enabled,choice:enabled}; }
    else if(path === '/api/privacy/account') {
      if(route.request().method()==='POST') {
        deletionPosts++;
        assert.equal(route.request().postDataJSON().confirmation,'DELETE MY ACCOUNT');
        assert.equal(route.request().postDataJSON().accountId,'test-auth');
        if(failDeletion) { await route.fulfill({status:503,json:{error:'temporary_failure'}}); return; }
        deleted=true;body={deleted:true};
      } else body={accountId:'test-auth',worlds:2,canDelete};
    }
    else if(path === '/api/auth/sign-out') body={success:true};
    else if(path === '/api/studio/devices') body = [{id:'test-device',name:'Test publishing tool',scopes:['games:read','games:publish'],lastUsedAt:null,revokedAt:revoked?'2026-10-25':null}];
    else if(path === '/api/studio/devices/test-device') { revoked=true;body={revoked:true}; }
    else if(path === '/api/privacy/clear-visitor') body={cleared:true};
    else if(path.includes('notifications')) body={items:[],unread:0};
    else body={};
    await route.fulfill({json:body});
  });
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const headings={about:'Make a creation. Share a link.',support:'How can we help?',privacy:'Privacy policy',terms:'Terms of use',cookies:'Cookie policy','acceptable-use':'Acceptable use',security:'Security & responsibilities',legal:'Legal & privacy'};
  for(const [path,title] of Object.entries(headings)) {
    await page.goto(origin+'/'+path);
    await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor();
    assert.equal(await page.locator('article a[href="mailto:support@flumen.tech"]').count()>0,true);
    const text=await page.locator('article').innerText();
    assert.doesNotMatch(text,/address to be confirmed|They can download or forward them|PLATFORM_|platform_privacy_/);
    for(const link of await page.locator('nav[aria-label="On this page"] a').all()) {
      const href=await link.getAttribute('href');assert.equal(await page.locator('section'+href).count(),1);
    }
    if(output && path==='support') await page.screenshot({path:output+'flumen-support-preview.png',fullPage:true});
    await page.setViewportSize({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,path+' overflow');
    if(output && path==='privacy') await page.screenshot({path:output+'flumen-privacy-mobile-preview.png',fullPage:true});
    await page.setViewportSize({width:1440,height:1050});
  }
  await page.goto(origin+'/settings/privacy');
  await page.getByRole('button',{name:'Turn off launch counting',exact:true}).click();
  await page.getByText('Launch counting is off on this browser.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Revoke access',exact:true}).click();
  await page.getByRole('button',{name:'Confirm revoke',exact:true}).click();
  await page.getByText('No active publishing connections.',{exact:true}).waitFor();
  await page.evaluate(()=>localStorage.setItem('flumen:recent-worlds:v1:test','test'));
  await page.getByRole('button',{name:'Clear Flumen browsing data',exact:true}).click();
  await page.waitForURL('**/settings/privacy?cleared=1');
  assert.equal(await page.evaluate(()=>localStorage.getItem('flumen:recent-worlds:v1:test')),null);
  await page.getByRole('button',{name:'Review account deletion',exact:true}).click();
  const submit=page.getByRole('button',{name:'Permanently delete account',exact:true});
  assert.equal(await submit.isDisabled(),true);
  await page.getByLabel('Type DELETE MY ACCOUNT to confirm',{exact:true}).fill('delete');
  assert.equal(await submit.isDisabled(),true);assert.equal(deletionPosts,0);
  await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(deletionPosts,0);
  await page.getByRole('button',{name:'Review account deletion',exact:true}).click();
  await page.getByLabel('Type DELETE MY ACCOUNT to confirm',{exact:true}).fill('DELETE MY ACCOUNT');
  failDeletion=true;await submit.click();await page.getByRole('alert').filter({hasText:'Could not delete your account'}).waitFor();
  assert.equal(deleted,false);assert.equal(await submit.isEnabled(),true);
  failDeletion=false;
  await page.evaluate(()=>localStorage.setItem('flumen:recent-worlds:v1:test','test'));
  await submit.click();await page.waitForURL('**/settings/privacy?deleted=1');
  await page.getByText('Your Flumen account was deleted.',{exact:false}).waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('flumen:recent-worlds:v1:test')),null);
  deleted=false;canDelete=false;await page.reload();
  assert.equal(await page.getByRole('button',{name:'Review account deletion',exact:true}).count(),0);
  await page.getByRole('button',{name:'Sign in again',exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: eight pages, desktop/mobile width, contents links, connection revocation, launch preference, browser cleanup, deletion confirmation/cancel/failure/success/recent-login restriction; no browser errors');
} finally { await browser.close(); }

});

test('cookie choices are explicit, equal, persistent and recover from errors', {skip: !enabled,timeout:60000}, async () => {
  const { chromium }=await import(process.env.PLAYWRIGHT_MODULE);
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try {
    for(const width of [1440,390]) {
      const context=await browser.newContext({viewport:{width,height:844}});
      let choice=null, fail=true, posts=0;
      await context.route('**/api/**',async route=>{
        const path=new URL(route.request().url()).pathname;
        let body={};
        if(path==='/api/privacy/measurement') {
          if(route.request().method()==='POST') {
            posts++;
            if(fail) {await route.fulfill({status:503,json:{error:'unavailable'}});return;}
            choice=route.request().postDataJSON().enabled;
          }
          body={enabled:choice===true,choice};
        } else if(path==='/api/auth/get-session') body=null;
        else if(path==='/api/service-information') body={publisherName:'ROMAN RESHETNIKOV',published:false};
        await route.fulfill({json:body});
      });
      const page=await context.newPage();
      await page.goto((process.env.PRIVACY_PREVIEW_URL??'http://127.0.0.1:5193')+'/terms');
      const banner=page.getByRole('complementary',{name:'Cookie choices'});
      await banner.waitFor();assert.equal(choice,null);assert.equal(posts,0);
      assert.equal(await banner.getByRole('button').count(),2);
      await banner.getByRole('button',{name:'Essential only',exact:true}).click();
      await banner.getByRole('alert').waitFor();assert.equal(choice,null);
      fail=false;await banner.getByRole('button',{name:'Essential only',exact:true}).click();
      await banner.waitFor({state:'hidden'});assert.equal(choice,false);
      await page.reload();await page.getByRole('heading',{level:1,name:'Terms of use'}).waitFor();
      // Wait for the preference read after navigation before checking visibility.
      await page.waitForFunction(()=>!document.querySelector('.cookie-choices'));
      assert.equal(choice,false);
      choice=null;await page.reload();await banner.waitFor();
      await banner.getByRole('button',{name:'Allow launch counting',exact:true}).click();
      await banner.waitFor({state:'hidden'});assert.equal(choice,true);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
      await context.close();
    }
  } finally {await browser.close();}
});
