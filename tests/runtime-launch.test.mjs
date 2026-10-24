import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchServer } from '../apps/runtime-agent/src/docker.ts';

test('launch reports host preparation failures without leaking subprocess arguments and removes partial files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'runtime-launch-'));
  const originalPath = process.env.PATH;
  let files;
  try {
    await mkdir(join(root, 'bin'));
    await writeFile(join(root, 'server.mjs'), 'console.log("fixture")');
    const archive = join(root, 'server.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', root, 'server.mjs']);
    const body = await readFile(archive);
    files = createServer((_req, res) => res.end(body));
    files.listen(0, '127.0.0.1');
    await once(files, 'listening');
    const desired = {
      id: 'srv_game_ab_1', gameId: 'game_ab', sha256: createHash('sha256').update(body).digest('hex'),
      bundleUrl: `http://127.0.0.1:${files.address().port}/private?signature=private-signature`,
      startCommand: 'node server.mjs', healthPath: '/health', secrets: { GAME_KEY: 'private-game-key' },
      restartNonce: 0, serving: false, wakeRequestedAt: Date.now(),
    };
    process.env.PATH = `${join(root, 'bin')}:${originalPath}`;
    for (const [stderr, expected] of [
      ['ERROR: mkdir /root/.docker: read-only file system', 'runtime_filesystem_readonly'],
      ['private-signature private-game-key unexpected Docker failure', 'server_image_build_failed'],
    ]) {
      await writeFile(join(root, 'bin', 'docker'), `#!${process.execPath}\nif(process.argv[2]==='build'){console.error(${JSON.stringify(stderr)});process.exit(1)}\n`, { mode: 0o755 });
      await assert.rejects(launchServer(desired, root), error => {
        assert.equal(error.message, expected);
        assert.match(error.runtimeLogs, /Runtime stage: image_build/);
        assert.doesNotMatch(error.message + error.runtimeLogs, /private-signature|private-game-key/);
        return true;
      });
      await assert.rejects(readFile(join(root, desired.id, 'bundle.tar.gz')), { code: 'ENOENT' });
    }
  } finally {
    if (originalPath === undefined) delete process.env.PATH; else process.env.PATH = originalPath;
    files?.closeAllConnections(); files?.close();
    await rm(root, { recursive: true, force: true });
  }
});
