import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const root = process.cwd();
const isDemoOnly = process.argv.includes('--demo');
const enReveRoot = process.env.EN_REVE_ROOT || '/tmp/en-reve';

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(2)} kB`;
}

function createEnReveResolvePlugin(repoRoot) {
  const pkgDirs = {
    '@en-reve/elements': resolve(repoRoot, 'packages/elements/dist'),
    '@en-reve/primitives': resolve(repoRoot, 'packages/primitives/dist'),
    '@en-reve/styles': resolve(repoRoot, 'packages/styles/dist'),
    '@en-reve/tokens': resolve(repoRoot, 'packages/tokens/dist'),
  };
  return {
    name: 'en-reve-resolve',
    setup(build) {
      build.onResolve(
        { filter: /^@en-reve\/(elements|primitives|styles|tokens)(\/.*)?$/ },
        (args) => {
          const match = /^(@en-reve\/(?:elements|primitives|styles|tokens))(?:\/(.*))?$/.exec(
            args.path,
          );
          if (!match) return null;
          const pkgName = match[1];
          const subpath = match[2] || 'index.js';
          const distDir = pkgDirs[pkgName];
          const candidate = resolve(distDir, subpath);
          if (!existsSync(candidate)) {
            return {
              errors: [
                {
                  text: `Missing built En Reve module ${args.path} (${candidate}). Build @en-reve packages or set EN_REVE_ROOT.`,
                },
              ],
            };
          }
          return { path: candidate };
        },
      );
    },
  };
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
  if (!existsSync(resolve(enReveRoot, 'packages/elements/dist'))) {
    throw new Error(
      `En Reve build not found at ${enReveRoot}/packages/elements/dist. Clone https://github.com/Westbrook/en-reve and build @en-reve/{tokens,styles,primitives,elements}, or set EN_REVE_ROOT.`,
    );
  }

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
    nodePaths: [resolve(enReveRoot, 'node_modules')],
    plugins: [createEnReveResolvePlugin(enReveRoot)],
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

  const themeSource = readFileSync(resolve(root, 'demo/theme.css'));
  const themeHash = createHash('sha256').update(themeSource).digest('hex').slice(0, 8);
  const themeFileName = `theme.${themeHash}.css`;
  writeFileSync(resolve(outDir, themeFileName), themeSource);

  const html = readFileSync(resolve(root, 'demo/index.html'), 'utf8')
    .replace('src="./main.js"', `src="./${bundleFileName}"`)
    .replace('href="./theme.css"', `href="./${themeFileName}"`)
    .replace('id="badge-build">build: dev', `id="badge-build">build: ${shortHash}`);
  writeFileSync(resolve(outDir, 'index.html'), html, 'utf8');

  const code = readFileSync(resolve(outDir, bundleFileName));
  const gz = gzipSync(code);
  const themeGz = gzipSync(themeSource);
  console.log(
    `  dist-demo/${bundleFileName} (build: ${shortHash}) — raw: ${formatBytes(code.byteLength)}, gzip: ${formatBytes(gz.byteLength)}`,
  );
  console.log(
    `  dist-demo/${themeFileName} — raw: ${formatBytes(themeSource.byteLength)}, gzip: ${formatBytes(themeGz.byteLength)}`,
  );
}

if (isDemoOnly) {
  await buildDemo();
} else {
  await buildLibrary();
}
