import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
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
  const result = await esbuild.build({
    entryPoints: [resolve(root, 'demo/main.ts')],
    outdir: outDir,
    entryNames: 'main.[hash]',
    bundle: true,
    format: 'esm',
    target: 'es2022',
    minify: true,
    sourcemap: true,
    metafile: true,
    platform: 'browser',
  });

  const jsOutputKey = Object.keys(result.metafile.outputs).find((key) =>
    /^main\.[^/]+\.js$/.test(basename(key)),
  );
  if (!jsOutputKey) {
    throw new Error('Could not locate hashed demo JS bundle in esbuild metafile');
  }
  const bundleFileName = basename(jsOutputKey);
  const hashMatch = /^main\.(.+)\.js$/.exec(bundleFileName);
  const shortHash = (hashMatch ? hashMatch[1] : 'unknown').toLowerCase();

  const html = readFileSync(resolve(root, 'demo/index.html'), 'utf8')
    .replace('src="./main.js"', `src="./${bundleFileName}"`)
    .replace('id="badge-build">build: dev', `id="badge-build">build: ${shortHash}`);
  writeFileSync(resolve(outDir, 'index.html'), html, 'utf8');

  const code = readFileSync(resolve(outDir, bundleFileName));
  const gz = gzipSync(code);
  console.log(
    `  dist-demo/${bundleFileName} (build: ${shortHash}) — raw: ${formatBytes(code.byteLength)}, gzip: ${formatBytes(gz.byteLength)}`,
  );
}

if (isDemoOnly) {
  await buildDemo();
} else {
  await buildLibrary();
}
