import { mkdir, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
await copyFile('index.html', 'dist/index.html');
await build({ entryPoints: ['main.js'], bundle: true, format: 'esm', outfile: 'dist/main.js' });
