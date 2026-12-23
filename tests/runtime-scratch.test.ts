import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Review copies live in one place, are used again and go when the queue is done (scratch.mjs).
// Each test has its own system temp folder, so it never sees or removes a real copy.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const scratch = join(runtime, 'scratch.mjs');
const dirs: string[] = [];
const agents: ChildProcess[] = [];
afterEach(() => {
  for (const agent of agents.splice(0)) agent.kill('SIGKILL');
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

/** Another agent: a process that stays alive and runs one command at a time. */
function agent({ root, env }: ReturnType<typeof project>) {
  const child = spawn(process.execPath, ['-e', `process.on('message', args => { const r = require('node:child_process').spawnSync(process.execPath, args, { encoding: 'utf8' }); process.send(r.status === 0 ? r.stdout.trim() : 'failed: ' + r.stderr); });`], { cwd: root, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  agents.push(child);
  return {
    take: async (slug: string): Promise<string> => { child.send([scratch, 'take', slug]); return (await once(child, 'message'))[0]; },
    kill: async () => { child.kill('SIGKILL'); await once(child, 'close'); },
  };
}

describe('scratch.mjs', () => {
  it('gives the project as it is now: tracked and new files, the packages, a Git folder of its own, and no .env', () => {
    const { root, temp, ok } = project();
    put(join(root, 'src/price.js'), 'edited\n');
    const copy = ok(['take', 'shop']);
    expect(copy).toMatch(new RegExp(`^${join(temp, 'joycraft')}/shop-[0-9a-f]{10}/shop/1$`));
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

  it('gives a released copy again: files set back, packages kept, and copied anew only after an install', () => {
    const { root, ok } = project();
    const copy = ok(['take', 'shop']);
    put(join(copy, 'src/price.js'), 'broken\n');
    put(join(copy, 'src/probe.js'), 'probe\n');
    rmSync(join(copy, 'src/new.js'));
    // Only a second copy of the packages would lose this mark.
    put(join(copy, 'node_modules/dep/mark'), 'first copy\n');
    ok(['release', copy]);
    put(join(root, 'src/later.js'), 'later\n');
    expect(ok(['take', 'shop'])).toBe(copy);
    expect(readdirSync(join(copy, 'src')).sort()).toEqual(['later.js', 'new.js', 'price.js']);
    expect(readFileSync(join(copy, 'src/price.js'), 'utf8')).toBe('good\n');
    expect(existsSync(join(copy, 'node_modules/dep/mark'))).toBe(true);

    ok(['release', copy]);
    put(join(root, 'node_modules/added/index.js'), 'added\n');
    expect(ok(['take', 'shop'])).toBe(copy);
    expect(existsSync(join(copy, 'node_modules/added/index.js'))).toBe(true);
    expect(existsSync(join(copy, 'node_modules/dep/mark'))).toBe(false);
  });

  it('two reviewers at the same time get two copies', async () => {
    const at = project();
    const copies = await Promise.all([agent(at).take('shop'), agent(at).take('shop')]);
    expect(copies.map(copy => copy.slice(-2)).sort()).toEqual(['/1', '/2']);
    for (const copy of copies) expect(readFileSync(join(copy, 'node_modules/dep/index.js'), 'utf8')).toBe('dep\n');
  });

  it('clean removes only our own free copies, from any worktree: a copy in use, a foreign folder, a link and another project stay', async () => {
    const at = project(), other = agent(at);
    const linked = join(dirname(at.root), 'linked');
    git(at.root, 'worktree', 'add', '-q', '-b', 'side', linked);
    const held = await other.take('shop');
    const mine = at.ok(['take', 'shop'], linked);
    expect(dirname(mine)).toBe(dirname(held));
    // Beside ours: a folder with no owner file, one whose owner file names another project, and a link to work.
    const home = dirname(held), work = join(dirname(at.root), 'work');
    put(join(home, 'theirs/keep.txt'), 'keep\n');
    put(join(home, '7/keep.txt'), 'keep\n');
    put(join(home, '7.json'), JSON.stringify({ ...JSON.parse(readFileSync(`${held}.json`, 'utf8')), repository: '/another/project' }));
    put(join(work, 'keep.txt'), 'keep\n');
    symlinkSync(work, join(home, 'link'));
    const lines = at.ok(['clean', 'shop']).split('\n');
    expect(lines[0]).toMatch(/^Removed 1 review copy, /);
    expect(lines.filter(line => line.startsWith('Kept: '))).toEqual([expect.stringMatching(new RegExp(`^Kept: ${held} is in use by process \\d+\\.$`))]);
    expect(lines.filter(line => line.startsWith('Left alone: '))).toHaveLength(4);
    expect(existsSync(mine)).toBe(false);
    expect(existsSync(join(held, 'src/price.js'))).toBe(true);
    for (const kept of [join(home, 'theirs/keep.txt'), join(home, '7/keep.txt'), join(home, 'link'), join(work, 'keep.txt')]) expect(existsSync(kept), kept).toBe(true);
  });

  it('--stale leaves a running queue alone and finds the copies of a killed run and of a finished queue', async () => {
    const at = project(), other = agent(at);
    const copy = await other.take('shop');
    expect(at.ok(['clean', '--stale'])).toMatch(/^Removed 0 review copies/);
    expect(at.ok(['list'])).toMatch(new RegExp(`^${copy}  1 MB  0 min  in use by process \\d+$`));
    await other.kill();
    expect(at.ok(['list'])).toMatch(/ old$/);
    expect(at.ok(['clean', '--stale'])).toMatch(/^Removed 1 review copy, /);
    expect(existsSync(copy)).toBe(false);

    const free = at.ok(['take', 'shop']);
    at.ok(['release', free]);
    expect(at.ok(['clean', '--stale'])).toMatch(/^Removed 0 /);
    put(join(at.root, 'docs/features/shop/specs/.joycraft-spec-queue.json'), JSON.stringify({ specs: [{ id: 1, status: 'done' }] }));
    expect(at.ok(['clean', '--stale'])).toMatch(/^Removed 1 /);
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

  it('the start of a session names old copies once, and says nothing without one', async () => {
    const at = project(), other = agent(at);
    put(join(at.root, '.joycraft/installation.json'), JSON.stringify({ joycraft: '2.0.0' }));
    // Updates off: no network, and the line about copies still comes.
    put(join(at.root, '.joycraft/local/preferences.json'), JSON.stringify({ update: { policy: 'off' } }));
    const start = () => { const result = at.run('update-check.mjs', ['check']); expect(result.status, result.stderr).toBe(0); return result.stdout; };
    expect(start()).toBe('');
    await other.take('shop');
    expect(start()).toBe('');
    await other.kill();
    expect(start()).toBe('1 old review copy, 1 MB: node .joycraft/runtime/scratch.mjs clean --stale\n');
    expect(start()).toBe('');
  });
});
