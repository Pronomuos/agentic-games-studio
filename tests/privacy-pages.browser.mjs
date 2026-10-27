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
  let enabled = true, revoked = false;
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body = null;
    if(path === '/api/auth/get-session') body = { user:{ id:'test-auth',name:'Test User',email:'test@example.invalid',image:null } };
    else if(path === '/api/studio/profile') body = { userId:'test-user',handle:'testuser',displayName:'Test User' };
    else if(path === '/api/service-information') body = { publisherName:'',publisherAddress:'',hostingLocations:'',emailProvider:'',published:false,effectiveDate:null };
    else if(path === '/api/privacy/measurement') { if(route.request().method()==='POST') enabled=route.request().postDataJSON().enabled; body={enabled}; }
    else if(path === '/api/studio/devices') body = [{id:'test-device',name:'Test publishing tool',scopes:['games:read','games:publish'],lastUsedAt:null,revokedAt:revoked?'2026-10-25':null}];
    else if(path === '/api/studio/devices/test-device') { revoked=true;body={revoked:true}; }
    else if(path === '/api/privacy/clear-visitor') body={cleared:true};
    else if(path.includes('notifications')) body={items:[],unread:0};
    else body={};
    await route.fulfill({json:body});
  });
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const headings={about:'Make a world. Share a link.',support:'How can we help?',privacy:'Privacy policy',terms:'Terms of use'};
  for(const [path,title] of Object.entries(headings)) {
    await page.goto(origin+'/'+path);
    await page.getByRole('heading',{level:1,name:title,exact:true}).waitFor();
    assert.equal(await page.locator('article a[href="mailto:support@flumen.tech"]').count()>0,true);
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
  assert.deepEqual(errors,[]);
  console.log('PASS: four pages, desktop/mobile width, connection revocation, launch-count preference, browser data cleanup; no browser errors');
} finally { await browser.close(); }

});
