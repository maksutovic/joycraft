import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// sl3-05: close.mjs --feature ends the session of a queue whose specs are all done.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const closeScript = join(runtime, 'close.mjs');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-feature-home-')));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'none') };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const hash = (body: string) => createHash('sha256').update(Buffer.from(body)).digest('hex');
const folder = 'docs/features/x';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const context = 'docs/context/decision-log.md';

const dirs: string[] = [home];
afterEach(() => { vi.useRealTimers(); for (const dir of dirs.splice(1)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
afterAll(() => rmSync(home, { recursive: true, force: true }));

/** A feature `x` with two legacy-accepted done specs; spec 2's frontmatter lags (status --fix repairs it). */
function fixture({ inReview = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-feature-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  put(join(root, 'AGENTS.md'), '# Demo\n\nSee [decisions](docs/context/decision-log.md).\n');
  put(join(root, context), '# Decisions\n');
  put(join(root, `${folder}/brief.md`), '# Brief\n');
  const decision = JSON.stringify({ schemaVersion: 1, kind: 'legacy', queuePath, statement: 'Accept it as it is.', statedAt: '2026-11-21T00:00:00Z', specs: [1, 2], reason: 'Done before the gates.' });
  put(join(root, `${folder}/specs/legacy.json`), decision);
  const owner = { path: `${folder}/specs/legacy.json`, sha256: hash(decision), legacy: true };
  put(join(root, `${folder}/specs/01-a.md`), '---\nid: 1\nstatus: done\n---\n# A\n');
  put(join(root, `${folder}/specs/02-b.md`), '---\nid: 2\nstatus: in-review\n---\n# B\n');
  const spec = (id: number, file: string, done: boolean) => ({ id, file, status: done ? 'done' : 'in-review', mode: 'batch', depends_on: [], verification: { inputs: [] }, ...(done ? { ownerAcceptance: owner } : {}) });
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'x', specs: [spec(1, '01-a.md', true), spec(2, '02-b.md', !inReview)] }, null, 2));
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  const claim = spawnSync(process.execPath, [join(runtime, 'coordinator.mjs'), 'claim', '--queue', queuePath, '--session', 's1'], { cwd: root, env, encoding: 'utf8' });
  expect(claim.status, claim.stderr).toBe(0);
  return root;
}

const lease = (root: string) => join(root, '.joycraft/local/coordinators/x.json');
const runClose = (root: string, ...args: string[]) => spawnSync(process.execPath, [closeScript, '--feature', 'x', '--session', 's1', ...args, '--root', root], { cwd: root, env, encoding: 'utf8' });
const files = (dir: string, base = dir): string[] => readdirSync(dir).flatMap(name => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? files(full, base) : [full.slice(base.length + 1)];
}).sort();

describe('close.mjs --feature', () => {
  it('removes the review copies of the feature when its queue ends, and leaves those of another one', () => {
    const root = fixture();
    const temp = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-feature-tmp-')));
    dirs.push(temp);
    const run = (script: string, ...args: string[]) => {
      const result = spawnSync(process.execPath, [join(runtime, script), ...args], { cwd: root, env: { ...env, TMPDIR: temp, TEMP: temp, TMP: temp }, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
      return result.stdout.trim();
    };
    // Two reviewers forgot to release their copy.
    const forgotten = [run('scratch.mjs', 'take', 'x'), run('scratch.mjs', 'take', 'x')], other = run('scratch.mjs', 'take', 'y');
    expect(run('close.mjs', '--feature', 'x', '--session', 's1', '--context', context, '--root', root)).toMatch(/^Note: Removed 2 review copies, /m);
    expect([...forgotten, other].map(copy => existsSync(copy))).toEqual([false, false, true]);
  });

  it('repeats what the preflight found broken, when it refuses and when it closes', () => {
    const root = fixture();
    const fails = (tool: string) => ({ tool, result: 'fails', why: 'it does not answer', fix: `Repair ${tool}.`, specs: [] });
    put(join(root, '.joycraft/local/preflight/x.json'), JSON.stringify({ schemaVersion: 1, queue: queuePath, runs: [{ at: '2026-12-23T00:00:00Z', rows: [fails('ledger'), fails('Git')], waiting: [] }] }));
    put(join(root, 'todo.txt'), 'x');
    expect(runClose(root, '--context', context).stderr).toContain('- ledger: it does not answer. To do: Repair ledger.\n- Git: ');
    rmSync(join(root, 'todo.txt'));
    const closed = runClose(root, '--context', context);
    expect(closed.status, closed.stderr).toBe(0);
    // It closed on a clean tree, so what was said about Git is settled.
    expect(closed.stdout).toContain('- ledger: it does not answer. To do: Repair ledger.');
    expect(closed.stdout).not.toContain('- Git: ');
  });

  // Spec: docs/features/2026-11-29-promises-trial-fixes/specs/02-hold-order.md
  const brokenPromise = (root: string) => {
    const counter = join(realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-promise-'))), 'runs.txt');
    dirs.push(dirname(counter));
    put(join(root, 'docs/context/promises.md'), `# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n| It holds | \`echo run >> '${counter}'; exit 4\` | Counted |\n`);
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'promises');
    return counter;
  };

  it('[AC:spec-2-1] a broken promise holds before the archive: exit 3, one run, one Hold the push line, folder not moved', () => {
    const root = fixture();
    const counter = brokenPromise(root);
    const result = runClose(root, '--context', context);
    expect(result.status, result.stderr).toBe(3);
    expect(readFileSync(counter, 'utf8')).toBe('run\n');
    const held = result.stdout.split('\n').filter(line => line.startsWith('Hold the push'));
    expect(held).toHaveLength(1);
    expect(held[0]).toContain('docs/context/promises.md:5: Promise broke: It holds');
    expect(existsSync(join(root, folder, 'brief.md'))).toBe(true);
    expect(existsSync(join(root, 'docs/archive/x'))).toBe(false);
    expect(git(root, 'log', '--format=%s')).not.toMatch(/docs: archive/);
    expect(git(root, 'log', '-1', '--format=%s')).toBe('docs: session-end records');
  });

  it('[AC:spec-2-2] accepted promise archives: --accept-promise <page>:<line> continues, notes the row, exits 0', () => {
    const root = fixture();
    brokenPromise(root);
    const wrong = runClose(root, '--context', context, '--accept-promise', 'docs/context/promises.md:9');
    expect(wrong.status, wrong.stderr).toBe(3);
    expect(existsSync(join(root, folder, 'brief.md'))).toBe(true);
    const result = runClose(root, '--context', context, '--accept-promise', 'docs/context/promises.md:5');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toMatch(/^Hold the push/m);
    expect(result.stdout).toMatch(/^Note: promise accepted: docs\/context\/promises\.md:5: Promise broke: It holds/m);
    expect(existsSync(join(root, 'docs/archive/x/feature/brief.md'))).toBe(true);
    expect(git(root, 'log', '-1', '--format=%s')).toBe('docs: archive x');
  });

  it('[AC:r4-race] a file written while the checks run is not taken into the archive commit', () => {
    const root = fixture();
    put(join(root, 'docs/context/promises.md'), '# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n| It holds | `echo idea > secret-idea.js` | Writes |\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'promises');
    const result = runClose(root, '--context', context);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('nothing was moved. These files changed while the checks ran: secret-idea.js');
    expect(existsSync(join(root, folder, 'brief.md'))).toBe(true);
    expect(git(root, 'status', '--porcelain')).toBe('?? secret-idea.js');
  });

  it('[AC:r5-race-name] a tracked file that a check changes is named in full, with the .gitignore hint', () => {
    const root = fixture();
    put(join(root, 'docs/context/promises.md'), '# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n| It holds | `echo new > a-report.txt` | Writes |\n');
    put(join(root, 'a-report.txt'), 'old\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'promises');
    const result = runClose(root, '--context', context);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('These files changed while the checks ran: a-report.txt.');
    expect(result.stderr).toContain('let Git ignore that file or change the check');
  });

  it('[AC:r4-plain-docs] a plain file at docs/features does not crash status, gate, cleanup or close', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-plain-')));
    dirs.push(root);
    git(root, 'init', '-q', '-b', 'main');
    put(join(root, 'joycraft.yaml'), 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n');
    put(join(root, 'docs/features'), 'mine\n');
    git(root, 'add', '.'); git(root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'init');
    for (const [script, ...args] of [['status.mjs'], ['gate.mjs', 'check'], ['cleanup.mjs'], ['close.mjs', '--feature', 'x', '--session', 's', '--context', 'a.md']]) {
      const result = spawnSync(process.execPath, [join(runtime, script), ...args], { cwd: root, env, encoding: 'utf8' });
      expect(result.stderr, script).not.toMatch(/ENOTDIR/);
      if (script !== 'close.mjs') expect(result.status, `${script} ${result.stderr}`).toBe(0);
      else expect(result.stderr).toContain('There is no queue at joycraft/features/x');
    }
  });

  it('[AC:spec-2-3] a passing promise closes as today with exit 0', () => {
    const root = fixture();
    put(join(root, 'docs/context/promises.md'), '# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n| It holds | `true` | Passes |\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'promises');
    const result = runClose(root, '--context', context);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toMatch(/Hold the push/);
    expect(existsSync(join(root, 'docs/archive/x/feature/brief.md'))).toBe(true);
  });

  it('[AC:spec-2-5] the usage line names --accept-promise', () => {
    const result = spawnSync(process.execPath, [closeScript, '--feature'], { env, encoding: 'utf8' });
    expect(result.stderr).toMatch(/--feature <slug>[^\n|]*\[--accept-promise <page>:<line>\]/);
  });

  it('[AC:sl3-05-close] a done, accepted queue closes with at most 2 commits, an archived folder, a released lease and the one line', () => {
    const root = fixture();
    const before = Number(git(root, 'rev-list', '--count', 'HEAD'));
    expect(existsSync(lease(root))).toBe(true);
    const result = runClose(root, '--context', context);
    expect(result.status, result.stderr).toBe(0);
    const lines = result.stdout.trim().split('\n');
    expect(lines).toHaveLength(1);
    const added = Number(git(root, 'rev-list', '--count', 'HEAD')) - before;
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThanOrEqual(2);
    const hashes = git(root, 'log', `-${added}`, '--format=%h').split('\n').reverse();
    expect(lines[0]).toBe(`Path: feature. 2 of 2 specs done (spec 1, 2 accepted by the user without a PASS review). Commits: ${hashes.join(', ')}. Archive: docs/archive/x.`);
    expect(git(root, 'log', `-${added}`, '--format=%s').split('\n').reverse()).toEqual(['docs: session-end records', 'docs: archive x']);
    expect(existsSync(join(root, folder))).toBe(false);
    expect(existsSync(join(root, 'docs/archive/x/feature/brief.md'))).toBe(true);
    expect(readFileSync(join(root, 'docs/archive/x/feature/specs/02-b.md'), 'utf8')).toContain('status: done');
    expect(existsSync(lease(root))).toBe(false);
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('[AC:sl3-05-refuse] an in-review spec, a dirty tree and a missing context page give exit 2, all three named, nothing changed', () => {
    const root = fixture({ inReview: true });
    put(join(root, 'scratch.txt'), 'work in progress\n');
    const state = () => ({ head: git(root, 'rev-parse', 'HEAD'), status: git(root, 'status', '--porcelain', '--untracked-files=all'), files: files(root).filter(file => !file.startsWith('.git/')), lease: readFileSync(lease(root), 'utf8') });
    const before = state();
    const result = runClose(root, '--context', `${context},docs/context/missing.md`);
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^Close stopped: nothing was changed\./);
    expect(result.stderr).toContain('Spec 2 (02-b.md) is in-review, not done.');
    expect(result.stderr).toMatch(/The tree has 1 uncommitted change/);
    expect(result.stderr).toContain('Context page docs/context/missing.md does not exist.');
    expect(state()).toEqual(before);
  });

  it('[AC:rc16-readonly-commit] a commit of the queue that changed a read-only folder is named at close', () => {
    const root = fixture();
    put(join(root, 'joycraft.yaml'), 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [Wiki]\n');
    put(join(root, 'Wiki/pricing.md'), 'agent text\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'feat: spec 1');
    const hash = git(root, 'rev-parse', '--short', 'HEAD');
    put(join(root, 'src/a.js'), '1\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'feat: spec 2');
    const result = runClose(root, '--context', context);
    expect(result.status, result.stderr).toBe(0);
    const notes = result.stdout.split('\n').filter(line => line.includes('read-only folder'));
    expect(notes).toEqual([expect.stringContaining(`commit ${hash} changed Wiki/pricing.md`)]);
  });

  it('[AC:rc16-readonly-commit] the commit is named also when the lease starts after it, or is gone', () => {
    const root = fixture();
    put(join(root, 'joycraft.yaml'), 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [Wiki]\n');
    put(join(root, 'Wiki/pricing.md'), 'agent text\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'feat: spec 1');
    rmSync(lease(root));
    const result = runClose(root, '--context', context);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('changed Wiki/pricing.md in a read-only folder');
  });

  it('[AC:r3-hook-refusal] a commit hook that refuses the archive commit: the printed git commit finishes the close', () => {
    const root = fixture();
    const hook = join(root, '.git/hooks/pre-commit');
    put(hook, '#!/bin/sh\nif git diff --cached --name-only | grep -q docs/archive/; then echo "no archive today" >&2; exit 1; fi\n');
    chmodSync(hook, 0o755);
    const result = runClose(root, '--context', context);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('no archive today');
    expect(result.stderr).toContain('The feature is already moved to docs/archive/x and staged: do not close again.');
    const command = /then run (git commit -m '[^']+')/.exec(result.stderr)![1];
    rmSync(hook);
    execFileSync('sh', ['-c', command], { cwd: root, env, stdio: 'ignore' });
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(git(root, 'log', '-1', '--format=%s')).toBe('docs: archive x');
    expect(git(root, 'ls-tree', '-r', '--name-only', 'HEAD')).toContain('docs/archive/x/feature/brief.md');
  });

  it('[AC:sl3-05-refuse] another session\'s lease stops the close', () => {
    const root = fixture();
    const result = spawnSync(process.execPath, [closeScript, '--feature', 'x', '--session', 's2', '--context', context, '--root', root], { cwd: root, env, encoding: 'utf8' });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Queue x is coordinated by session s1, not s2.');
    expect(existsSync(join(root, folder))).toBe(true);
  });

  it('[AC:sl3-05-same-checks] [AC:spec-10-1] the archive is byte-equal to the one the manual session-end steps write', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T12:00:00Z'));
    const load = async (name: string) => import(join(runtime, name));
    const [{ close }, { projectStatus }, { checkGates }, { tidyVerify }, { pruneWorktrees }, { release }, { archiveFeature }] = await Promise.all(
      ['close.mjs', 'status.mjs', 'gate.mjs', 'cleanup.mjs', 'worktrees.mjs', 'coordinator.mjs', 'archive.mjs'].map(load));

    const command = fixture();
    close(['--feature', 'x', '--session', 's1', '--context', context, '--root', command]);

    // The session-end skill's steps, one by one.
    const manual = fixture();
    projectStatus({ root: manual, fix: true });
    expect(checkGates(manual).failures).toEqual([]);
    git(manual, 'commit', '-q', '-a', '-m', 'docs: session-end records');
    expect(tidyVerify({ root: manual }).message).toBeNull();
    pruneWorktrees({ root: manual, apply: true });
    release({ root: manual, queuePath, session: 's1' });
    put(join(manual, '.joycraft/local/attestation.json'), JSON.stringify({ schemaVersion: 1, phase: 'session-end', host: { sessionId: 's1', quiescent: true, activeWorkers: [], dependentWork: [] }, durableContext: { carried: true, references: [context] } }));
    archiveFeature({ root: manual, feature: 'x', phase: 'session-end', attestation: '.joycraft/local/attestation.json', apply: true });

    const archived = (root: string) => join(root, 'docs/archive/x');
    expect(files(archived(command))).toEqual(files(archived(manual)));
    expect(files(archived(command)).length).toBeGreaterThan(3);
    for (const file of files(archived(manual))) {
      expect(readFileSync(join(archived(command), file)).equals(readFileSync(join(archived(manual), file))), file).toBe(true);
    }
  }, 20000);

  // 2.0 B3: an archive commit never holds only deletions.
  for (const [name, pattern, shown] of [['the archive folder', 'docs/archive/', 'docs/archive/x/feature/brief.md'], ['a log pattern', '*.log', 'docs/archive/x/feature/specs/run.log']]) {
    it(`[AC:2.0-ignored-archive] ${name} in .gitignore refuses before the move; after the fix a clone holds every archived byte`, () => {
      const root = fixture();
      put(join(root, `${folder}/specs/run.log`), 'receipt\n');
      git(root, 'add', '-f', `${folder}/specs/run.log`);
      put(join(root, '.gitignore'), `${pattern}\n`);
      git(root, 'add', '.gitignore');
      git(root, 'commit', '-q', '-m', 'ignore');
      const head = git(root, 'rev-parse', 'HEAD');
      const refused = runClose(root, '--context', context);
      expect(refused.status, refused.stderr).toBe(2);
      expect(refused.stderr).toContain('Git ignores');
      expect(refused.stderr).toContain(shown);
      expect(git(root, 'rev-parse', 'HEAD')).toBe(head);
      expect(existsSync(join(root, folder, 'brief.md'))).toBe(true);
      expect(existsSync(join(root, 'docs/archive/x'))).toBe(false);
      expect(existsSync(lease(root))).toBe(true);

      put(join(root, '.gitignore'), '');
      git(root, 'commit', '-q', '-am', 'keep the archive');
      const result = runClose(root, '--context', context);
      expect(result.status, result.stderr).toBe(0);
      const clone = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-clone-')));
      dirs.push(clone);
      git(clone, 'clone', '-q', root, '.');
      const archived = files(join(root, 'docs/archive/x'));
      expect(files(join(clone, 'docs/archive/x'))).toEqual(archived);
      for (const file of archived) expect(readFileSync(join(clone, 'docs/archive/x', file)).equals(readFileSync(join(root, 'docs/archive/x', file))), file).toBe(true);
    }, 20000);
  }
});

