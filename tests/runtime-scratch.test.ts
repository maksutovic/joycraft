import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Review copies live in one place, are new each time and go when they are released or the queue is done (scratch.mjs).
// Each test has its own system temp folder, so it never sees or removes a real copy.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const scratch = join(runtime, 'scratch.mjs');
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A project with one commit, a new file, an ignored secret and installed packages, and a temp folder of its own. */
function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-scratch-')));
  dirs.push(dir);
  const root = join(dir, 'shop'), temp = join(dir, 'tmp');
  mkdirSync(temp);
  put(join(root, '.gitignore'), 'node_modules/\n.env\n.joycraft/local/\n');
  put(join(root, 'src/price.js'), 'good\n');
  put(join(root, 'docs/features/shop/brief.md'), '# Shop\n\n## Done when\n\n1. It works. not checked: no page\n\n- Look: OK\n');
  git(dir, 'init', '-q', '-b', 'main', root);
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  put(join(root, 'src/new.js'), 'new\n');
  put(join(root, '.env'), 'SECRET=1\n');
  put(join(root, 'node_modules/dep/index.js'), 'dep\n');
  symlinkSync('dep', join(root, 'node_modules/alias'));
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp };
  const run = (script: string, args: string[], cwd = root) => spawnSync(process.execPath, [join(runtime, script), ...args], { cwd, env, encoding: 'utf8' });
  const ok = (args: string[], cwd = root) => {
    const result = run('scratch.mjs', args, cwd);
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trim();
  };
  return { root, temp, env, run, ok };
}

/** Make every record of the project's copies two days old. */
function age(root: string) {
  const dir = join(root, '.joycraft/local/copies');
  for (const name of readdirSync(dir)) {
    const record = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    writeFileSync(join(dir, name), JSON.stringify({ ...record, takenAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }));
  }
}

describe('scratch.mjs', () => {
  it('gives the project as it is now: tracked and new files, the packages, a Git folder of its own, and no .env', () => {
    const { root, temp, ok } = project();
    put(join(root, 'src/price.js'), 'edited\n');
    const copy = ok(['take', 'shop']);
    expect(copy).toMatch(new RegExp(`^${temp}/joycraft-${process.getuid?.() ?? 'user'}/r-\\w{6}/shop$`));
    expect(readFileSync(join(copy, 'src/price.js'), 'utf8')).toBe('edited\n');
    expect(readFileSync(join(copy, 'src/new.js'), 'utf8')).toBe('new\n');
    // A link in the packages stays a link inside the copy, not a way back to the project.
    expect(realpathSync(join(copy, 'node_modules/alias'))).toBe(join(copy, 'node_modules/dep'));
    expect(existsSync(join(copy, '.env'))).toBe(false);
    // A reviewer can restore the committed file here; the project's own index and files do not change.
    git(copy, 'checkout', 'HEAD', '--', 'src/price.js');
    git(copy, 'add', '-A');
    expect(readFileSync(join(copy, 'src/price.js'), 'utf8')).toBe('good\n');
    expect(readFileSync(join(root, 'src/price.js'), 'utf8')).toBe('edited\n');
    expect(git(root, 'status', '--porcelain').split('\n').map(line => line.trim())).toEqual(['M src/price.js', '?? src/new.js']);
  });

  it('makes a new copy each time: nothing of the last reviewer and no old package comes back', () => {
    const { root, temp, ok } = project();
    put(join(root, 'node_modules/.client/index.js'), 'client 1\n');
    const first = ok(['take', 'shop']);
    put(join(first, 'node_modules/dep/index.js'), 'broken by a reviewer\n');
    ok(['release', first]);
    // Released: the whole folder is gone at once, and only the empty home is left.
    expect(readdirSync(join(temp, readdirSync(temp)[0]))).toEqual([]);
    // A generated package changes without an install.
    put(join(root, 'node_modules/.client/index.js'), 'client 2\n');
    const second = ok(['take', 'shop']), third = ok(['take', 'shop']);
    expect(new Set([first, second, third]).size).toBe(3);
    for (const copy of [second, third]) {
      expect(readFileSync(join(copy, 'node_modules/dep/index.js'), 'utf8')).toBe('dep\n');
      expect(readFileSync(join(copy, 'node_modules/.client/index.js'), 'utf8')).toBe('client 2\n');
    }
  });

  it('never follows a link that took the place of a copy', () => {
    const { root, ok, run } = project();
    const work = join(dirname(root), 'work');
    put(join(work, 'keep.txt'), 'keep\n');
    // The folder of the copy itself, with a copied owner file behind the link, and the project folder in it.
    const outer = ok(['take', 'shop']), inner = ok(['take', 'shop']);
    writeFileSync(join(work, '.joycraft-copy.json'), readFileSync(join(dirname(outer), '.joycraft-copy.json')));
    rmSync(dirname(outer), { recursive: true });
    symlinkSync(work, dirname(outer));
    rmSync(inner, { recursive: true });
    symlinkSync(work, inner);
    expect(run('scratch.mjs', ['release', outer]).status).toBe(1);
    ok(['take', 'shop']);
    expect(ok(['clean', 'shop'])).toMatch(/^Removed 2 review copies, .*\nLeft alone: /);
    expect(readdirSync(work).sort()).toEqual(['.joycraft-copy.json', 'keep.txt']);
    expect(existsSync(dirname(inner))).toBe(false);
  });

  it('clean finds the copies from a linked worktree and with another TMPDIR, and removes only our own', () => {
    const { root, temp, env, ok } = project();
    const linked = join(dirname(root), 'linked'), elsewhere = join(dirname(root), 'tmp2');
    mkdirSync(elsewhere);
    git(root, 'worktree', 'add', '-q', '-b', 'side', linked);
    const mine = [ok(['take', 'shop']), ok(['take', 'shop'], linked)], other = ok(['take', 'other-job']), foreign = ok(['take', 'shop']);
    // One folder now belongs to another project, and one was never ours.
    const owner = join(dirname(foreign), '.joycraft-copy.json');
    writeFileSync(owner, JSON.stringify({ ...JSON.parse(readFileSync(owner, 'utf8')), project: '/another/project' }));
    put(join(temp, 'theirs/keep.txt'), 'keep\n');
    put(join(root, '.joycraft/local/copies/theirs.json'), JSON.stringify({ folder: join(temp, 'theirs'), slug: 'shop', takenAt: new Date().toISOString() }));
    const result = spawnSync(process.execPath, [scratch, 'clean', 'shop'], { cwd: linked, env: { ...env, TMPDIR: elsewhere, TEMP: elsewhere, TMP: elsewhere }, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/^Removed 2 review copies, /);
    expect(result.stdout.match(/^Left alone: /gm)).toHaveLength(2);
    expect(mine.map(copy => existsSync(dirname(copy)))).toEqual([false, false]);
    for (const kept of [other, foreign, join(temp, 'theirs/keep.txt')]) expect(existsSync(kept), kept).toBe(true);
    // Git ignores the records.
    expect(git(root, 'status', '--porcelain')).toBe('?? src/new.js');
  });

  it('a killed take leaves a copy that clean finds', async () => {
    const { root, temp, env, ok } = project();
    const bin = join(dirname(root), 'bin'), pid = join(bin, 'pid');
    const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    // This git waits at the step after the files are copied.
    put(join(bin, 'git'), `#!/bin/sh\nif [ "$1" = init ]; then echo $$ > '${pid}.new'; mv '${pid}.new' '${pid}'; exec sleep 60; fi\nexec '${real}' "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const child = spawn(process.execPath, [scratch, 'take', 'shop'], { cwd: root, env: { ...env, PATH: `${bin}:${env.PATH}` }, stdio: 'ignore' });
    const ended = once(child, 'exit');
    try { await expect.poll(() => existsSync(pid), { timeout: 15_000 }).toBe(true); } finally {
      child.kill('SIGKILL');
      if (existsSync(pid)) process.kill(Number(readFileSync(pid, 'utf8')), 'SIGKILL');
    }
    await ended;
    const home = join(temp, readdirSync(temp)[0]);
    expect(readdirSync(home)).toHaveLength(1);
    expect(ok(['clean', 'shop'])).toMatch(/^Removed 1 review copy, /);
    expect(readdirSync(home)).toEqual([]);
  });

  it('--stale removes only copies older than a day', () => {
    const { root, ok } = project();
    const old = ok(['take', 'shop']);
    age(root);
    const fresh = ok(['take', 'shop']);
    expect(ok(['clean', '--stale'])).toMatch(/^Removed 1 review copy, /);
    expect([old, fresh].map(copy => existsSync(copy))).toEqual([false, true]);
  });

  it('copies a tracked folder that is now a link as that link', () => {
    const { root, ok } = project();
    put(join(root, 'assets/logo.txt'), 'logo\n');
    git(root, 'add', 'assets');
    git(root, 'commit', '-q', '-m', 'assets');
    rmSync(join(root, 'assets'), { recursive: true });
    symlinkSync('src', join(root, 'assets'));
    const copy = ok(['take', 'shop']);
    expect(readlinkSync(join(copy, 'assets'))).toBe('src');
    expect(readdirSync(join(copy, 'src')).sort()).toEqual(['new.js', 'price.js']);
  });

  it('prints only the path, and beside it what the copy lacks and how to run tests without an install', () => {
    const { root, run } = project();
    expect(run('scratch.mjs', ['take', 'shop']).stderr).toBe('');
    put(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
    git(root, 'update-index', '--add', '--cacheinfo', `160000,${git(root, 'rev-parse', 'HEAD')},libs/engine`);
    const result = run('scratch.mjs', ['take', 'shop']);
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(result.stdout.trim())).toBe(true);
    expect(result.stderr).toContain('Not in the copy: the Git submodules libs/engine.');
    expect(result.stderr).toContain('pnpm_config_verify_deps_before_run=false pnpm test');
  });

  it('refuses a slug that is a path, and says what to do in a project without Git', () => {
    const { root, temp, run } = project();
    for (const slug of ['2026-12-23-..', '..', 'a/b', '--stale']) {
      const result = run('scratch.mjs', ['take', slug]);
      expect(result.status, slug).toBe(1);
      expect(result.stderr).toContain(`Not a slug: ${slug}`);
    }
    rmSync(join(root, '.git'), { recursive: true });
    const result = run('scratch.mjs', ['take', 'shop']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Scratch stopped: This project has no Git, .* Run git init .*\n$/);
    expect(readdirSync(temp)).toEqual([]);
  });

  it('the close of a small job removes its copies, and only a line says so when it cannot', () => {
    const first = project();
    const copy = first.ok(['take', 'shop']), kept = first.ok(['take', 'another-job']);
    const closed = first.run('close.mjs', ['shop', '-m', 'feat: shop']);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toMatch(/^Note: Removed 1 review copy, /m);
    expect(existsSync(copy)).toBe(false);
    expect(existsSync(kept)).toBe(true);

    const second = project();
    const stuck = join(second.ok(['take', 'shop']), 'src');
    chmodSync(stuck, 0o555);
    try {
      const result = second.run('close.mjs', ['shop', '-m', 'feat: shop']);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout.split('\n').filter(line => line.startsWith('Note: Not removed: '))).toHaveLength(1);
      expect(git(second.root, 'log', '-1', '--format=%s')).toBe('feat: shop');
    } finally { chmodSync(stuck, 0o755); }
  });

  it('the start of a session names copies older than a day once, and says nothing without one', () => {
    const at = project();
    put(join(at.root, '.joycraft/installation.json'), JSON.stringify({ joycraft: '2.0.0' }));
    // Updates off: no network, and the line about copies still comes.
    put(join(at.root, '.joycraft/local/preferences.json'), JSON.stringify({ update: { policy: 'off' } }));
    const start = () => { const result = at.run('update-check.mjs', ['check']); expect(result.status, result.stderr).toBe(0); return result.stdout; };
    expect(start()).toBe('');
    at.ok(['take', 'shop']);
    expect(start()).toBe('');
    age(at.root);
    expect(start()).toBe('1 old review copy, 1 MB: node .joycraft/runtime/scratch.mjs clean --stale\n');
    expect(start()).toBe('');
  });
});
