import assert from 'node:assert/strict';
import test from 'node:test';
import {createHmac,createHash,randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
const url=process.env.PLATFORM_EMAIL_TEST_DATABASE_URL;
test('email code sign-in uses real sessions, rotation, expiry, shared limits and OAuth continuation', {skip:!url,timeout:60000}, async t=>{
  const parsed=new URL(url);assert.ok(['127.0.0.1','localhost'].includes(parsed.hostname)&&parsed.pathname.startsWith('/flumen_test_otp'));
  Object.assign(process.env,{PLATFORM_DATABASE_URL:url,PLATFORM_AUTH_SECRET:'email-code-integration-only-'.repeat(3),PLATFORM_API_PUBLIC_URL:'http://127.0.0.1:23451',PLATFORM_WEB_PUBLIC_URL:'http://127.0.0.1:23451',PLATFORM_RELEASE_STORAGE:'local',REDIS_URL:'redis://127.0.0.1:1'});
  const {createPlatformDb}=await import('../packages/platform-db/dist/index.js');
  const {createAuth,productUserFromAuthUserId}=await import('../apps/platform-api/src/auth.ts');
  const {forwardAuthHandler}=await import('../apps/platform-api/src/auth-forward.ts');
  const {claimEmailOtpSend}=await import('../apps/platform-api/src/email-otp.ts');
  const {registerPrivacyRoutes}=await import('../apps/platform-api/src/routes/privacy.ts');
  const require=createRequire(new URL('../apps/platform-api/package.json',import.meta.url));
  const Fastify=require('fastify');const db=createPlatformDb(url);const sql=db.$client;
  const messages=[];let failure=false;
  const auth=createAuth(db,{sendEmail:async(to,subject,text)=>{if(failure)throw Error('SYNTHETIC_SMTP_SECRET_MUST_NOT_LEAK');messages.push({to,subject,text});return 'test-accepted';}});
  const app=Fastify();await app.register(require('@fastify/cookie'));
  app.route({method:['GET','POST'],url:'/api/auth/*',handler:(req,reply)=>forwardAuthHandler(req,reply,auth,new URL(req.url,process.env.PLATFORM_API_PUBLIC_URL).toString())});
  registerPrivacyRoutes(app,db,auth);
  await app.listen({host:'127.0.0.1',port:23451});
  t.after(async()=>{await app.close();await db.$client.end();});
  const origin=process.env.PLATFORM_WEB_PUBLIC_URL;
  let address=10;
  const request=(path,payload,ip=`198.51.100.${address++}`)=>app.inject({method:'POST',url:'/api/auth'+path,remoteAddress:ip,headers:{origin,'x-flumen-client-ip':'203.0.113.1'},payload});
  const send=email=>request('/email-otp/send-verification-otp',{email,type:'sign-in'});
  const login=(email,otp)=>request('/sign-in/email-otp',{email,otp});
  const otpFor=email=>messages.filter(m=>m.to===email).at(-1)?.text.match(/\n(\d{6})\n/)[1];
  const budget=email=>'otp-send:'+createHmac('sha256',process.env.PLATFORM_AUTH_SECRET).update(email).digest('hex');
  async function allowResend(email){await sql`update platform_auth_verifications set updated_at=now()-interval '61 seconds' where id=${budget(email)}`;}

  await t.test('invalid email and foreign origins cannot send a message',async()=>{
    assert.equal((await send('not-an-email')).statusCode,400);
    const foreign=await app.inject({method:'POST',url:'/api/auth/email-otp/send-verification-otp',headers:{origin:'https://foreign.invalid'},payload:{email:'foreign@example.invalid',type:'sign-in'}});
    assert.equal(foreign.statusCode,403);assert.equal(messages.length,0);
  });
  let sessionCookie,createdUser;
  await t.test('new account is created only after a correct code; cookies establish a session',async()=>{
    const email='new@example.invalid';
    assert.equal((await send(' NEW@example.invalid ')).statusCode,200);
    assert.equal(messages.at(-1).to,email);assert.match(messages.at(-1).text,/10 minutes/);
    const otp=otpFor(email);assert.match(otp,/^\d{6}$/);
    assert.equal((await sql`select count(*)::int n from platform_auth_users where email=${email}`)[0].n,0);
    const verification=(await sql`select value from platform_auth_verifications where identifier=${'sign-in-otp-'+email}`)[0];
    assert.ok(verification&&!verification.value.includes(otp),'OTP must not be stored in plaintext');
    assert.equal((await login(email,'123')).statusCode,400);
    const wrong=otp==='000000'?'000001':'000000';assert.equal((await login(email,wrong)).statusCode,400);
    const signed=await login(email,otp);assert.equal(signed.statusCode,200,signed.body);assert.equal(signed.json().user.emailVerified,true);assert.equal(signed.json().user.name,'new');
    createdUser=signed.json().user.id;sessionCookie=[signed.headers['set-cookie']].flat().map(v=>v.split(';')[0]).join('; ');
    const session=await app.inject({url:'/api/auth/get-session',headers:{cookie:sessionCookie}});
    assert.equal(session.json().user.id,createdUser);
    await productUserFromAuthUserId(db,createdUser);
    const overview=await app.inject({url:'/api/privacy/account',headers:{cookie:sessionCookie}});assert.equal(overview.statusCode,200);assert.equal(overview.json().canDelete,true);
    assert.equal((await login(email,otp)).statusCode,400,'a successful code is single-use');
    assert.equal((await sql`select count(*)::int n from platform_auth_users where email=${email}`)[0].n,1);
  });
  await t.test('verified Google identity signs into the same account and retains its profile',async()=>{
    await sql`insert into platform_auth_users(id,name,email,email_verified) values ('otp-google','Existing Google Name','google@example.invalid',true)`;
    await sql`insert into platform_auth_accounts(id,account_id,provider_id,user_id) values ('otp-google-link','google-subject','google','otp-google')`;
    await send('google@example.invalid');const signed=await login('google@example.invalid',otpFor('google@example.invalid'));
    assert.equal(signed.statusCode,200,signed.body);assert.equal(signed.json().user.id,'otp-google');assert.equal(signed.json().user.name,'Existing Google Name');
    assert.equal((await sql`select count(*)::int n from platform_auth_users where email='google@example.invalid'`)[0].n,1);
    assert.equal((await sql`select count(*)::int n from platform_auth_accounts where provider_id='google' and user_id='otp-google'`)[0].n,1);
  });
  await t.test('cooldown survives IP changes; a resend invalidates the old code',async()=>{
    const email='rotate@example.invalid';await send(email);const first=otpFor(email);const length=messages.length;
    assert.equal((await send(email)).statusCode,429);assert.equal(messages.length,length);
    await allowResend(email);assert.equal((await send(email)).statusCode,200);const second=otpFor(email);
    assert.equal((await sql`select count(*)::int n from platform_auth_verifications where identifier=${'sign-in-otp-'+email}`)[0].n,1);
    if(first!==second)assert.equal((await login(email,first)).statusCode,400);
    assert.equal((await login(email,second)).statusCode,200);
  });
  await t.test('expired codes and exhausted attempts cannot create accounts',async()=>{
    const email='expired@example.invalid';await send(email);const code=otpFor(email);
    await sql`update platform_auth_verifications set expires_at=now()-interval '1 minute' where identifier=${'sign-in-otp-'+email}`;
    assert.equal((await login(email,code)).statusCode,400);
    const limited='attempts@example.invalid';await send(limited);const good=otpFor(limited);const bad=good==='000000'?'999999':'000000';
    for(let i=0;i<5;i++)assert.equal((await login(limited,bad)).statusCode,400);
    assert.equal((await login(limited,good)).statusCode,403);
    assert.equal((await sql`select count(*)::int n from platform_auth_users where email in (${email},${limited})`)[0].n,0);
  });
  await t.test('one code cannot be accepted twice concurrently',async()=>{
    const email='race@example.invalid';await send(email);const code=otpFor(email);
    const responses=await Promise.all([login(email,code),login(email,code)]);
    assert.equal(responses.filter(r=>r.statusCode===200).length,1,JSON.stringify(responses.map(r=>r.json())));
    assert.equal((await sql`select count(*)::int n from platform_auth_users where email=${email}`)[0].n,1);
  });
  await t.test('failed SMTP delivery is reported safely and invalidates the undelivered code',async()=>{
    failure=true;const email='failure@example.invalid';const result=await send(email);failure=false;
    assert.equal(result.statusCode,503,result.body);assert.equal(result.json().code,'EMAIL_DELIVERY_FAILED');assert.ok(!result.body.includes('SYNTHETIC_SMTP_SECRET'));
    assert.equal((await sql`select count(*)::int n from platform_auth_verifications where identifier=${'sign-in-otp-'+email}`)[0].n,0);
  });
  await t.test('hourly budget is shared and parallel resends admit one sender',async()=>{
    const email='budget@example.invalid';await send(email);await sql`update platform_auth_verifications set value='10',updated_at=now()-interval '61 seconds' where id=${budget(email)}`;
    assert.equal((await send(email)).statusCode,429);
    const parallel=await Promise.allSettled([claimEmailOtpSend(db,'parallel@example.invalid','sign-in'),claimEmailOtpSend(db,'parallel@example.invalid','sign-in')]);
    assert.equal(parallel.filter(r=>r.status==='fulfilled').length,1);
  });
  await t.test('IP limits cannot be bypassed by spoofing the internal client header',async()=>{
    const ip='192.0.2.90';
    for(let i=0;i<3;i++){const r=await request('/email-otp/send-verification-otp',{email:`ip-${i}@example.invalid`,type:'sign-in'},ip);assert.equal(r.statusCode,200,r.body);}
    const blocked=await request('/email-otp/send-verification-otp',{email:'ip-blocked@example.invalid',type:'sign-in'},ip);assert.equal(blocked.statusCode,429);
  });
  await t.test('OAuth can resume after the email code session and issue an authorization code',async()=>{
    const callback='https://chatgpt.com/connector_platform/oauth_redirect';
    const verifier=randomBytes(32).toString('base64url');const challenge=createHash('sha256').update(verifier).digest('base64url');
    const registered=await request('/oauth2/register',{client_name:'OTP integration test',redirect_uris:[callback],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']});
    assert.equal(registered.statusCode,201,registered.body);const clientId=registered.json().client_id;
    const params=new URLSearchParams({client_id:clientId,redirect_uri:callback,response_type:'code',scope:'games:read games:publish offline_access',code_challenge:challenge,code_challenge_method:'S256',state:'otp-test'});
    const response=await app.inject({url:'/api/auth/oauth2/authorize?'+params.toString(),headers:{}});
    assert.ok([200,302,303].includes(response.statusCode),response.body);
    const location=response.headers.location??response.json().url;
    assert.ok(location, response.body);
    const query=new URL(location,origin).searchParams;
    const oauthQuery=query.get('oauth_query')??query.toString();
    const continued=await app.inject({method:'POST',url:'/api/auth/oauth2/continue',headers:{cookie:sessionCookie,origin},payload:{postLogin:true,oauth_query:oauthQuery}});
    assert.equal(continued.statusCode,200,continued.body);
    const consentQuery=new URL(continued.json().url??continued.json().redirect_uri,origin).searchParams;
    const finalQuery=consentQuery.get('oauth_query')??consentQuery.toString();
    const consent=await app.inject({method:'POST',url:'/api/auth/oauth2/consent',headers:{cookie:sessionCookie,origin},payload:{accept:true,oauth_query:finalQuery}});
    assert.equal(consent.statusCode,200,consent.body);
    const redirect=consent.json().url??consent.json().redirect_uri;assert.equal(new URL(redirect).origin,'https://chatgpt.com');assert.ok(new URL(redirect).searchParams.get('code'));
  });
});
