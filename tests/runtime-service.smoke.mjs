// Run with the production systemd sandbox; uses an isolated synthetic server only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
const { launchServer, stopServer, assertRuntime, docker } = await import(process.env.RUNTIME_AGENT_MODULE ?? '../apps/runtime-agent/dist/docker.js');
await assertRuntime();
const root = await mkdtemp('/var/lib/flumen-runtime/service-smoke-');
let files, target;
try {
  await writeFile(join(root, 'server.mjs'), `import http from 'node:http';http.createServer((req,res)=>res.end(req.url==='/health'?'ok':'systemd smoke')).listen(8080,'0.0.0.0');`);
  const archive = join(root, 'server.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', root, 'server.mjs']);
  const body = await readFile(archive);
  files = createServer((_req, res) => res.end(body));
  files.listen(0, '127.0.0.1'); await once(files, 'listening');
  const gameId = `game_${randomBytes(16).toString('hex')}`;
  target = await launchServer({
    id: `srv_${gameId}_1`, gameId, sha256: createHash('sha256').update(body).digest('hex'),
    bundleUrl: `http://127.0.0.1:${files.address().port}/bundle`, startCommand: 'node server.mjs',
    healthPath: '/health', secrets: {}, restartNonce: 0, serving: false, wakeRequestedAt: Date.now(),
  }, root);
  const info = JSON.parse(await docker(['inspect', target.name]))[0];
  assert.equal(info.HostConfig.Runtime, 'runsc');
  assert.equal(info.HostConfig.ReadonlyRootfs, true);
  assert.equal(info.HostConfig.Memory, 512 * 1024 * 1024);
  assert.equal(info.Config.User, '65532:65532');
  assert.equal(await fetch(`http://127.0.0.1:${target.port}/`).then(r => r.text()), 'systemd smoke');
  console.log('Systemd runtime smoke passed: build, runsc startup, HTTP health, readonly game root, non-root user, and memory limit.');
} catch (error) {
  // launchServer already strips subprocess arguments; no raw environment or signed URLs.
  console.error(error.message, error.runtimeLogs ?? '');
  process.exitCode = 1;
} finally {
  if (target) await stopServer(target);
  files?.closeAllConnections(); files?.close();
  await rm(root, { recursive: true, force: true });
}
