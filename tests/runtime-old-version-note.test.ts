import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// A user started the app from the main folder and twice tested the old version, because the
// work was in a linked worktree. A close there says so; everywhere else it says nothing.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const context = 'docs/context/decision-log.md';
const NOTE = /^Note: .* does not have this work\./m;

function project(withGit = true) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-old-version-')));
  dirs.push(home);
  const main = join(home, 'app');
  put(join(main, 'AGENTS.md'), '# Demo\n');
  put(join(main, context), '# Decisions\n');
  put(join(main, 'docs/features/title/brief.md'), '# Title\n\n## Done when\n\n- It shows. not checked: a person looks\n\nLook: not needed: a test\n');
  if (withGit) {
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'config', 'user.name', 't'); git(main, 'config', 'user.email', 't@example.com');
    git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'init');
  }
  return { home, main };
}
const worktree = (home: string, main: string, ...args: string[]) => { const tree = join(home, 'tree'); git(main, 'worktree', 'add', '-q', ...args, tree); return tree; };
const close = (root: string, ...args: string[]) => {
  const result = spawnSync(process.execPath, [join(runtime, 'close.mjs'), ...args, '--root', root], { cwd: root, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
};
const note = (main: string, tree: string, branch = '') => `Note: ${main} does not have this work. It is in ${tree}${branch && `, branch ${branch}`}. An app started from ${main} is the old version. Tell the user where to start it, or offer to merge it there.`;

describe('the old-version note', () => {
  it('a small job closed in a linked worktree says where the work is', () => {
    const { home, main } = project();
    const tree = worktree(home, main, '-b', 'title');
    expect(close(tree, 'title', '-m', 'feat: title').split('\n')).toContain(note(main, tree, 'title'));
  });

  it('a detached worktree has no branch to name', () => {
    const { home, main } = project();
    const tree = worktree(home, main, '--detach');
    expect(close(tree, 'title', '-m', 'feat: title').split('\n')).toContain(note(main, tree));
  });

  it('a feature close says it too', () => {
    const { home, main } = project();
    const folder = 'docs/features/x', queue = `${folder}/specs/.joycraft-spec-queue.json`;
    const accepted = JSON.stringify({ schemaVersion: 1, kind: 'legacy', queuePath: queue, statement: 'Accept it.', statedAt: '2026-11-21T00:00:00Z', specs: [1], reason: 'Done before the gates.' });
    put(join(main, `${folder}/brief.md`), '# X\n');
    put(join(main, `${folder}/specs/legacy.json`), accepted);
    put(join(main, `${folder}/specs/01-a.md`), '---\nid: 1\nstatus: done\n---\n# A\n');
    const sha256 = createHash('sha256').update(accepted).digest('hex');
    put(join(main, queue), JSON.stringify({ schemaVersion: 1, feature: 'x', specs: [{ id: 1, file: '01-a.md', status: 'done', mode: 'batch', depends_on: [], verification: { inputs: [] }, ownerAcceptance: { path: `${folder}/specs/legacy.json`, sha256, legacy: true } }] }));
    git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'queue');
    const tree = worktree(home, main, '-b', 'x');
    expect(close(tree, '--feature', 'x', '--session', 's1', '--context', context).split('\n')).toContain(note(main, tree, 'x'));
  });

  it('says nothing in the main folder, with no Git, and beside a bare repository', () => {
    const { main } = project();
    expect(close(main, 'title', '-m', 'feat: title')).not.toMatch(NOTE);
    expect(close(project(false).main, 'title', '-m', 'feat: title')).not.toMatch(NOTE);
    const { home, main: source } = project();
    const bare = join(home, 'app.git'), tree = join(home, 'tree');
    git(home, 'clone', '-q', '--bare', source, bare);
    git(bare, 'worktree', 'add', '-q', '-b', 'title', tree);
    git(tree, 'config', 'user.name', 't'); git(tree, 'config', 'user.email', 't@example.com');
    expect(close(tree, 'title', '-m', 'feat: title')).not.toMatch(NOTE);
  });

  it('says nothing once the main folder has the commit', async () => {
    const { oldVersionNote } = await import(join(runtime, 'coordinator.mjs'));
    const { home, main } = project();
    const tree = worktree(home, main, '-b', 'title');
    expect(oldVersionNote(tree)).toEqual([]);
    close(tree, 'title', '-m', 'feat: title');
    expect(oldVersionNote(tree)).toHaveLength(1);
    git(main, 'merge', '-q', '--no-ff', '-m', 'merge', 'title');
    expect(oldVersionNote(tree)).toEqual([]);
  });

  it('wave-ctl finalize has it in its JSON', () => {
    const { home, main } = project();
    cpSync(join(runtime, '..'), join(main, '.joycraft'), { recursive: true });
    put(join(main, 'package.json'), JSON.stringify({ name: 'demo', private: true, type: 'module', scripts: { test: 'node --test tests/*.test.mjs' } }));
    put(join(main, 'tests/ok.test.mjs'), "import { test } from 'node:test';\ntest('ok', () => {});\n");
    git(main, 'add', '.'); git(main, 'commit', '-q', '-m', 'app');
    const tree = worktree(home, main, '-b', 'wave');
    const ctl = (...args: string[]) => {
      const result = spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: tree, encoding: 'utf8' });
      expect(result.status, result.stdout + result.stderr).toBe(0);
      return JSON.parse(result.stdout);
    };
    ctl('init', '--slug', 'notes', '--mode', 'wave', '--modules', 'a');
    put(join(tree, 'src/a.mjs'), 'export const a = 1;\n');
    const { receiptSha256 } = ctl('verify', '--slug', 'notes');
    expect(ctl('finalize', '--slug', 'notes', '--verdict', 'PASS', '--receipt', receiptSha256).oldVersion).toBe(note(main, tree, 'wave'));
    expect(readFileSync(join(main, 'AGENTS.md'), 'utf8')).toBe('# Demo\n');
  });
});
