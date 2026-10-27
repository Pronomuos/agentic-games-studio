import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { createPlatformDb, deleteOwnedGame, deletePlatformAccount } from '../packages/platform-db/dist/index.js';

const execute = promisify(execFile);
const url = process.env.PLATFORM_PRIVACY_TEST_DATABASE_URL;
test('a database snapshot does not resurrect a deleted account or individually deleted world after ledger replay', {skip:!url,timeout:60000}, async () => {
  const parsed = new URL(url);
  assert.ok(['127.0.0.1','localhost'].includes(parsed.hostname) && /^\/flumen_test_privacy/.test(parsed.pathname));
  const adminUrl = new URL(url);adminUrl.pathname='/postgres';
  const admin=postgres(adminUrl.toString(),{max:1});
  const snapshot=`flumen_test_privacy_recovery_${process.pid}`;
  const sourceName=parsed.pathname.slice(1);
  const targetUrl=new URL(url);targetUrl.pathname='/'+snapshot;
  const directory=await mkdtemp(join(tmpdir(),'privacy-recovery-'));
  const key='privacy-recovery-test-'.repeat(3);
  let db=createPlatformDb(url), restored;
  try {
    await db.$client`insert into platform_auth_users(id,name,email,email_verified) values ('recover-a','Recovery A','recover-a@example.invalid',true),('recover-b','Recovery B','recover-b@example.invalid',true)`;
    await db.$client`insert into platform_users(id,auth_user_id) values ('recover-u-a','recover-a'),('recover-u-b','recover-b')`;
    await db.$client`insert into platform_games(id,owner_id,title,slug) values ('game_acac','recover-u-a','Recovery A','recovery-a'),('game_bcbc','recover-u-b','Recovery B','recovery-b')`;
    await db.$client.end();
    // PostgreSQL clones the complete pre-deletion state; no mocks or row reconstruction.
    await admin.unsafe(`CREATE DATABASE "${snapshot}" TEMPLATE "${sourceName}"`);
    db=createPlatformDb(url);
    await deletePlatformAccount(db,'recover-a',email=>createHmac('sha256',key).update(email).digest('hex'));
    await deleteOwnedGame(db,'recover-u-b','game_bcbc');
    const accountRows=await db.$client`select auth_user_id,deleted_at from platform_privacy_account_deletions`;
    const gameRows=await db.$client`select game_id,deleted_at from platform_privacy_game_deletions`;
    const ledger=join(directory,'deletions.ndjson');
    await writeFile(ledger,[...accountRows.map(row=>({kind:'account',...row})),...gameRows.map(row=>({kind:'game',...row}))].map(row=>JSON.stringify(row)).join('\n'));
    await execute(process.execPath,['scripts/reapply-privacy-deletions.mjs',ledger],{cwd:new URL('..',import.meta.url),env:{...process.env,PLATFORM_DATABASE_URL:targetUrl.toString(),PLATFORM_AUTH_SECRET:key}});
    restored=createPlatformDb(targetUrl.toString());
    assert.equal((await restored.$client`select count(*)::int n from platform_auth_users where id='recover-a'`)[0].n,0);
    assert.equal((await restored.$client`select count(*)::int n from platform_auth_users where id='recover-b'`)[0].n,1);
    assert.equal((await restored.$client`select count(*)::int n from platform_games where id in ('game_acac','game_bcbc')`)[0].n,0);
    assert.equal((await restored.$client`select count(*)::int n from platform_privacy_storage_cleanup where prefix in ('games/game_acac','games/game_bcbc')`)[0].n,2);
  } finally {
    await restored?.$client.end();await db.$client.end();
    await admin.unsafe(`DROP DATABASE IF EXISTS "${snapshot}" WITH (FORCE)`);
    await admin.end();await rm(directory,{recursive:true,force:true});
  }
});
