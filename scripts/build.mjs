import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const root = process.cwd();
const isDemoOnly = process.argv.includes('--demo');

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

async function buildLibrary() {
  const outDir = resolve(root, 'dist');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const entrypoints = [
    { name: 'index', entry: resolve(root, 'src/index.ts') },
    { name: 'headless', entry: resolve(root, 'src/headless.ts') },
    { name: 'testing', entry: resolve(root, 'src/testing.ts') },
  ];

  console.log('Building library entrypoints...');
  for (const { name, entry } of entrypoints) {
    const outfile = resolve(outDir, `${name}.js`);
    await esbuild.build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: 'esm',
      target: 'es2022',
      minify: true,
      sourcemap: true,
      treeShaking: true,
      platform: 'neutral',
    });
    const code = readFileSync(outfile);
    const gz = gzipSync(code);
    console.log(
      `  dist/${name}.js — raw: ${formatBytes(code.byteLength)}, gzip: ${formatBytes(gz.byteLength)}`,
    );
  }
}

async function buildDemo() {
  const outDir = resolve(root, 'dist-demo');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  console.log('Building demo bundle...');
  await esbuild.build({
    entryPoints: [resolve(root, 'demo/main.ts')],
    outfile: resolve(outDir, 'main.js'),
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: true,
    platform: 'browser',
  });
  copyFileSync(resolve(root, 'demo/index.html'), resolve(outDir, 'index.html'));
  const code = readFileSync(resolve(outDir, 'main.js'));
  const gz = gzipSync(code);
  console.log(
    `  dist-demo/main.js — raw: ${formatBytes(code.byteLength)}, gzip: ${formatBytes(gz.byteLength)}`,
  );
}

if (isDemoOnly) {
  await buildDemo();
} else {
  await buildLibrary();
}
