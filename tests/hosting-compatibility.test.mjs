import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLATFORM_DATABASE_URL ??= 'postgresql://flumen:flumen@127.0.0.1:1/unused';
const { packageBuild, packageSourceDir } = await import('../packages/games-publish/src/archive.js');
const { validateVirtualFiles, writeVirtualArchive, inspectPublishArchive } = await import('../packages/platform-publish/src/archive.ts');
const { extractArchive, prepareWebBuild, validateWebBuild } = await import('../apps/platform-worker/src/deploy.ts');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'flumen-hosting-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('CLI directory and MCP inline/ZIP accept Apache config, while deployed files omit it with a warning', async t => {
  const root = await fixture(t);
  const html = '<!doctype html><script src="assets/main.js"></script>';
  const files = [
    { path: 'index.html', content: html },
    { path: 'assets/main.js', content: 'window.ready = true;' },
    { path: '.htaccess', content: 'RewriteEngine On\n' },
    { path: 'assets/.HTACCESS', content: 'Header set X-Example old-apache-setting\n' },
  ];
  assert.equal(validateVirtualFiles(files).length, 4);
  const source = join(root, 'source');
  await mkdir(join(source, 'assets'), { recursive: true });
  for (const file of files) await writeFile(join(source, file.path), file.content);
  const packaged = await packageBuild(source);
  t.after(() => rm(packaged.temp, { recursive: true, force: true }));
  const inlineZip = join(root, 'inline.zip');
  await writeVirtualArchive(files, inlineZip);
  for (const [name, archive] of [['cli', packaged.archive], ['mcp', inlineZip]]) {
    assert.equal((await inspectPublishArchive(archive)).kind, 'static');
    const output = join(root, name); await mkdir(output);
    await extractArchive(archive, output);
    const warnings = await prepareWebBuild(output, 'html5');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /unsupported_host_config: omitted 2 .*does not apply Apache rules/);
    await assert.rejects(access(join(output, '.htaccess')), { code: 'ENOENT' });
    await assert.rejects(access(join(output, 'assets/.HTACCESS')), { code: 'ENOENT' });
    assert.equal(await readFile(join(output, 'index.html'), 'utf8'), html);
    assert.equal(await readFile(join(output, 'assets/main.js'), 'utf8'), files[1].content);
    assert.deepEqual(await prepareWebBuild(output, 'html5'), []);
  }
  assert.equal(await readFile(join(source, '.htaccess'), 'utf8'), files[2].content);
  await writeFile(join(source, 'package.json'), '{"scripts":{"build":"node build.js"}}');
  const sourceZip = await packageSourceDir(source);
  t.after(() => rm(sourceZip.temp, { recursive: true, force: true }));
  assert.equal((await inspectPublishArchive(sourceZip.archive)).kind, 'source');
});

test('accepting .htaccess never admits secrets, password files or unknown hidden files', async t => {
  const root = await fixture(t);
  await writeFile(join(root, 'index.html'), 'ok');
  for (const path of ['.htpasswd', '.env', '.env.production', '.npmrc', 'credentials.json', 'private.key', '.unknown']) {
    assert.throws(() => validateVirtualFiles([{ path, content: 'private' }]), /forbidden_path/);
    await writeFile(join(root, path), 'private');
    await assert.rejects(packageBuild(root), /hidden or sensitive/);
    await rm(join(root, path));
  }
});

test('HTTPS analytics, CDN styles and import maps are supported without changing the game HTML', async t => {
  const root = await fixture(t);
  const html = `<!doctype html>
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST"></script>
    <script src="//cdn.example/game.js"></script>
    <link rel="stylesheet" href="https://cdn.example/game.css">
    <script type="importmap">{"imports":{"engine":"https://cdn.example/engine.js"}}</script>`;
  await writeFile(join(root, 'index.html'), html);
  assert.deepEqual(await prepareWebBuild(root, 'html5'), []);
  assert.equal(await readFile(join(root, 'index.html'), 'utf8'), html);
  await writeFile(join(root, 'index.html'), html.replaceAll('https://', 'http://'));
  const warnings = await validateWebBuild(root, 'html5');
  assert.equal(warnings.length, 3);
  assert.ok(warnings.every(w => w.startsWith('insecure_external_') && w.includes('mixed-content')));
});

test('every game delivery configuration permits HTTPS dependencies and retains embedding isolation', async () => {
  for (const file of ['infra/caddy/Caddyfile.platform', 'infra/caddy/Caddyfile.platform-prod', 'infra/caddy/preview-origins.example', 'infra/caddy/preview_tls.py', 'infra/gcp/game_cdn.py', 'apps/game-edge/src/index.ts']) {
    const source = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    const policy = source.match(/default-src [^"\n]+/)[0];
    const directives = new Map(policy.split(';').map(part => { const [name, ...values] = part.trim().split(/\s+/); return [name, values]; }));
    for (const name of ['script-src', 'style-src', 'font-src']) assert.ok(directives.get(name).includes('https:'), `${file}: ${name}`);
    assert.equal(directives.get('script-src').includes('*'), false, file);
    assert.ok(directives.has('frame-ancestors'), file);
    assert.equal(directives.get('frame-ancestors').includes('*'), false, file);
  }
});
