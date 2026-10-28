import assert from 'node:assert/strict';
import test from 'node:test';
const enabled=process.env.RUN_EMAIL_AUTH_BROWSER==='1';
test('email sign-in dialog handles send, errors, resend, account changes and reload', {skip:!enabled,timeout:60000},async()=>{
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE);
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const origin=process.env.EMAIL_AUTH_PREVIEW_URL??'http://127.0.0.1:5193';
 try {
  for(const width of [1440,390]){
   const context=await browser.newContext({viewport:{width,height:844}});let signedIn=false,sendCount=0,loginCount=0,failSend=true,sentTo='';
   await context.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;let body={};
    if(path==='/api/auth/get-session')body=signedIn?{user:{id:'otp-user',name:'Email User',email:'owner@example.invalid',emailVerified:true}}:null;
    else if(path==='/api/studio/profile')body={userId:'otp-product-user',handle:'emailuser',displayName:'Email User'};
    else if(path==='/api/privacy/measurement')body={enabled:false,choice:false};
    else if(path==='/api/auth/email-otp/send-verification-otp'){
      sendCount++;sentTo=route.request().postDataJSON().email;
      assert.equal(route.request().postDataJSON().type,'sign-in');
      if(failSend){await route.fulfill({status:503,json:{code:'EMAIL_DELIVERY_FAILED',message:'safe failure'}});return;}
      body={success:true};
    }else if(path==='/api/auth/sign-in/email-otp'){
      loginCount++;const args=route.request().postDataJSON();assert.equal(args.email,sentTo);
      if(args.otp!=='123456'){await route.fulfill({status:400,json:{code:'INVALID_OTP',message:'invalid code'}});return;}
      signedIn=true;body={user:{id:'otp-user',email:sentTo,emailVerified:true}};
    }else if(path.includes('notifications'))body={items:[],unread:0};
    else if(path==='/api/privacy/account')body={accountId:'otp-user',worlds:0,canDelete:true};
    else if(path==='/api/studio/devices')body=[];
    else if(path==='/api/service-information')body={publisherName:'ROMAN RESHETNIKOV',published:false};
    await route.fulfill({json:body});
   });
   const page=await context.newPage();await page.clock.install();const errors=[];page.on('pageerror',error=>errors.push(error.message));
   await page.goto(origin+'/support');await page.getByRole('button',{name:'Sign in',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'Sign in',exact:true});
   await dialog.getByLabel('Email',{exact:true}).fill('Owner@example.invalid');
   await dialog.getByRole('button',{name:'Continue with email',exact:true}).click();
   await dialog.getByRole('alert').filter({hasText:"couldn't send"}).waitFor();assert.equal(await dialog.getByLabel('Email',{exact:true}).count(),1);
   if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/email-'+width+'.png'});
   failSend=false;await dialog.getByRole('button',{name:'Continue with email',exact:true}).click();
   const code=dialog.getByLabel('Verification code',{exact:true});await code.waitFor();assert.equal(sentTo,'owner@example.invalid');
   assert.equal(await code.getAttribute('autocomplete'),'one-time-code');assert.equal(await code.getAttribute('inputmode'),'numeric');
   if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/code-'+width+'.png'});
   const resend=dialog.getByRole('button',{name:/Resend in/});assert.equal(await resend.isDisabled(),true);
   await page.clock.fastForward(61_000);
   await dialog.getByRole('button',{name:'Resend code',exact:true}).click();
   await dialog.getByRole('status').filter({hasText:'A new code was sent'}).waitFor();
   await code.fill('111111');await dialog.getByRole('button',{name:'Verify and sign in',exact:true}).click();
   await dialog.getByRole('alert').filter({hasText:'incorrect'}).waitFor();assert.equal(signedIn,false);
   await dialog.getByRole('button',{name:'Use another email',exact:true}).click();
   await dialog.getByLabel('Email',{exact:true}).fill('different@example.invalid');await dialog.getByRole('button',{name:'Continue with email',exact:true}).click();
   assert.equal(sentTo,'different@example.invalid');await code.fill('123456');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await dialog.getByRole('button',{name:'Verify and sign in',exact:true}).click();await dialog.waitFor({state:'hidden'});
   await page.getByRole('button',{name:'Account menu',exact:true}).waitFor();
   assert.equal(sendCount,4);assert.equal(loginCount,2);
   await page.reload();await page.getByRole('button',{name:'Account menu',exact:true}).waitFor();assert.deepEqual(errors,[]);
   await context.close();
  }
 }finally{await browser.close();}
});
