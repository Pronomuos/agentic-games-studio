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
   await dialog.getByRole('button',{name:'Sign in with a code',exact:true}).click();
   await dialog.getByLabel('Email',{exact:true}).fill('Owner@example.invalid');
   await dialog.getByRole('button',{name:'Send code',exact:true}).click();
   await dialog.getByRole('alert').filter({hasText:"couldn't send"}).waitFor();assert.equal(await dialog.getByLabel('Email',{exact:true}).count(),1);
   if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/email-'+width+'.png'});
   failSend=false;await dialog.getByRole('button',{name:'Send code',exact:true}).click();
   const code=dialog.getByLabel('Verification code',{exact:true});await code.waitFor();assert.equal(sentTo,'owner@example.invalid');
   assert.equal(await code.getAttribute('autocomplete'),'one-time-code');assert.equal(await code.getAttribute('inputmode'),'numeric');
   await code.fill('12a3');assert.equal(await code.inputValue(),'123');
   await code.press('ArrowLeft');await code.press('9');assert.equal(await code.inputValue(),'1293');
   await code.press('Backspace');assert.equal(await code.inputValue(),'123');await code.fill('');
   if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/code-'+width+'.png'});
   const resend=dialog.getByRole('button',{name:/Resend in/});assert.equal(await resend.isDisabled(),true);
   await page.clock.fastForward(61_000);
   await dialog.getByRole('button',{name:'Resend code',exact:true}).click();
   await dialog.getByRole('status').filter({hasText:'A new code was sent'}).waitFor();
   await code.fill('111111');await dialog.getByRole('button',{name:'Verify and sign in',exact:true}).click();
   await dialog.getByRole('alert').filter({hasText:'incorrect'}).waitFor();assert.equal(signedIn,false);
   await dialog.getByRole('button',{name:'Use another email',exact:true}).click();
   await dialog.getByLabel('Email',{exact:true}).fill('different@example.invalid');await dialog.getByRole('button',{name:'Send code',exact:true}).click();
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

test('password forms support login, verified registration, and mailbox-proven password setup and recovery', {skip:!enabled,timeout:60000},async()=>{
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE);
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const origin=process.env.EMAIL_AUTH_PREVIEW_URL??'http://127.0.0.1:5193';
 try{
  for(const width of [1440,390])for(const flow of ['login','signup','reset']){
   const context=await browser.newContext({viewport:{width,height:844}});let signedIn=false;const events=[],errors=[];
   await context.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname;let body={};let status=200;
    const input=route.request().method()==='POST'?route.request().postDataJSON():null;
    if(path==='/api/auth/get-session')body=signedIn?{user:{id:'password-user',name:'Password User',email:'owner@example.invalid',emailVerified:true}}:null;
    else if(path==='/api/studio/profile')body={userId:'password-product-user',handle:'passworduser',displayName:'Password User'};
    else if(path==='/api/privacy/measurement')body={enabled:false,choice:false};
    else if(path==='/api/auth/sign-in/email'){
     events.push('login');assert.equal(input.email,'owner@example.invalid');
     if(input.password==='Wrong password 17'){status=401;body={code:'INVALID_EMAIL_OR_PASSWORD'};}
     else if(input.password==='Unverified password 17'){status=403;body={code:'EMAIL_NOT_VERIFIED'};}
     else{signedIn=true;body={user:{id:'password-user',email:input.email,emailVerified:true}};}
    }else if(path==='/api/auth/sign-up/email'){
     events.push('signup');assert.equal(input.email,'owner@example.invalid');assert.equal(input.password,'A unique passphrase 17');body={user:{id:'password-user',email:input.email,emailVerified:false},token:null};
    }else if(path==='/api/auth/email-otp/send-verification-otp'){
     events.push('send-verification');assert.equal(input.type,'email-verification');body={success:true};
    }else if(path==='/api/auth/email-otp/verify-email'){
     events.push('verify');assert.equal(input.password,flow==='signup'?'A unique passphrase 17':'Unverified password 17');assert.equal(input.email,'owner@example.invalid');assert.equal(input.otp,'123456');signedIn=true;body={user:{id:'password-user',email:input.email,emailVerified:true}};
    }else if(path==='/api/auth/email-otp/request-password-reset'){
     events.push('reset-request');assert.equal(input.email,'owner@example.invalid');body={success:true};
    }else if(path==='/api/auth/email-otp/reset-password'){
     events.push('reset');assert.equal(input.email,'owner@example.invalid');assert.equal(input.password,'A replacement passphrase 29');
     if(input.otp!=='123456'){status=400;body={code:'INVALID_OTP'};}else body={success:true};
    }else if(path.includes('notifications'))body={items:[],unread:0};
    else if(path==='/api/service-information')body={publisherName:'ROMAN RESHETNIKOV',published:false};
    await route.fulfill({status,json:body});
   });
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+'/support');await page.getByRole('button',{name:'Sign in',exact:true}).click();
   const dialog=page.getByRole('dialog',{name:'Sign in',exact:true});
   assert.equal(await dialog.getByRole('button',{name:'Sign in with a code',exact:true}).count(),1);
   assert.equal(await dialog.getByRole('button',{name:'Continue with Google',exact:true}).count(),1);
   await dialog.getByLabel('Email',{exact:true}).fill('Owner@example.invalid');
   if(flow==='login'){
    assert.equal(await dialog.getByLabel('Password',{exact:true}).getAttribute('autocomplete'),'current-password');
    if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/password-'+width+'.png'});
    await dialog.getByLabel('Password',{exact:true}).fill('Wrong password 17');
    await dialog.getByRole('button',{name:'Show password',exact:true}).click();assert.equal(await dialog.getByLabel('Password',{exact:true}).getAttribute('type'),'text');
    assert.equal(await dialog.getByLabel('Password',{exact:true}).inputValue(),'Wrong password 17');
    await dialog.getByRole('button',{name:'Hide password',exact:true}).click();assert.equal(await dialog.getByLabel('Password',{exact:true}).getAttribute('type'),'password');
    await dialog.getByRole('button',{name:'Sign in',exact:true}).click();
    await dialog.getByRole('alert').filter({hasText:'incorrect'}).waitFor();assert.equal(signedIn,false);
    await dialog.getByLabel('Password',{exact:true}).fill('Unverified password 17');await dialog.getByRole('button',{name:'Sign in',exact:true}).click();
    await dialog.getByLabel('Verification code',{exact:true}).fill('123456');await dialog.getByRole('button',{name:'Verify and sign in',exact:true}).click();
    assert.equal(events.includes('send-verification'),true);
   }else if(flow==='signup'){
    await dialog.getByRole('button',{name:'Create an account',exact:true}).click();
    await dialog.getByLabel('Password',{exact:true}).fill('A unique passphrase 17');await dialog.getByLabel('Confirm password',{exact:true}).fill('A different passphrase 18');
    await dialog.getByRole('button',{name:'Create account',exact:true}).click();await dialog.getByRole('alert').filter({hasText:"don't match"}).waitFor();assert.equal(events.length,0);
    await dialog.getByLabel('Confirm password',{exact:true}).fill('A unique passphrase 17');
    if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/signup-'+width+'.png'});
    await dialog.getByRole('button',{name:'Create account',exact:true}).click();await dialog.getByLabel('Verification code',{exact:true}).fill('123456');
    assert.equal(signedIn,false);await dialog.getByRole('button',{name:'Verify and sign in',exact:true}).click();
   }else{
    await dialog.getByRole('button',{name:'Set or reset password',exact:true}).click();await dialog.getByRole('button',{name:'Send code',exact:true}).click();
    await dialog.getByLabel('Verification code',{exact:true}).fill('111111');await dialog.getByLabel('New password',{exact:true}).fill('A replacement passphrase 29');await dialog.getByLabel('Confirm password',{exact:true}).fill('A replacement passphrase 29');
    if(process.env.EMAIL_AUTH_SCREENSHOTS)await page.screenshot({path:process.env.EMAIL_AUTH_SCREENSHOTS+'/reset-'+width+'.png'});
    await dialog.getByRole('button',{name:'Save password',exact:true}).click();await dialog.getByRole('alert').filter({hasText:'incorrect'}).waitFor();
    await dialog.getByLabel('Verification code',{exact:true}).fill('123456');await dialog.getByRole('button',{name:'Save password',exact:true}).click();
    await dialog.getByRole('status').filter({hasText:'Password saved'}).waitFor();assert.equal(signedIn,false);
    assert.equal(await dialog.getByLabel('Password',{exact:true}).inputValue(),'');
    await dialog.getByLabel('Password',{exact:true}).fill('A replacement passphrase 29');await dialog.getByRole('button',{name:'Sign in',exact:true}).click();
   }
   await dialog.waitFor({state:'hidden'});await page.getByRole('button',{name:'Account menu',exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await page.reload();await page.getByRole('button',{name:'Account menu',exact:true}).waitFor();assert.deepEqual(errors,[]);await context.close();
  }
 }finally{await browser.close();}
});
