import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = process.cwd();
const demoDist = resolve(root, 'dist-demo');

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts });
}

// 1. Build demo bundle
run(process.execPath, [resolve(root, 'scripts/build.mjs'), '--demo'], { cwd: root });

// 2. Get origin remote URL
const remoteUrl = execFileSync('git', ['remote', 'get-url', 'origin'], {
  cwd: root,
  encoding: 'utf8',
}).trim();

// 3. Stage into a temp directory and push orphan gh-pages branch
const stageDir = mkdtempSync(join(tmpdir(), 'flip-it-gh-pages-'));
try {
  cpSync(demoDist, stageDir, { recursive: true });
  writeFileSync(join(stageDir, '.nojekyll'), '');

  run('git', ['init', '-b', 'gh-pages'], { cwd: stageDir });
  run('git', ['add', '-A'], { cwd: stageDir });
  run(
    'git',
    [
      '-c',
      'user.name=flip-it-bot',
      '-c',
      'user.email=flip-it-bot@users.noreply.github.com',
      'commit',
      '-m',
      'chore: publish manual test page to gh-pages',
    ],
    { cwd: stageDir },
  );
  run('git', ['remote', 'add', 'origin', remoteUrl], { cwd: stageDir });
  run('git', ['push', '--force', 'origin', 'gh-pages'], { cwd: stageDir });
} finally {
  rmSync(stageDir, { recursive: true, force: true });
}

// 4. Enable GitHub Pages (ignore 409 if already enabled)
try {
  execFileSync(
    'gh',
    [
      'api',
      '-X',
      'POST',
      'repos/Westbrook/flip-it/pages',
      '-f',
      'source[branch]=gh-pages',
      '-f',
      'source[path]=/',
    ],
    { cwd: root, stdio: 'pipe' },
  );
  console.log('GitHub Pages enabled on gh-pages branch.');
} catch (err) {
  const stderr = err && typeof err === 'object' && 'stderr' in err ? String(err.stderr) : '';
  const stdout = err && typeof err === 'object' && 'stdout' in err ? String(err.stdout) : '';
  const combined = `${stdout}\n${stderr}`;
  if (combined.includes('already exists') || combined.includes('409')) {
    console.log('GitHub Pages is already enabled.');
  } else {
    console.error('Warning enabling GitHub Pages:', combined.trim());
    throw err;
  }
}

console.log('Published manual test page: https://westbrook.github.io/flip-it/');
