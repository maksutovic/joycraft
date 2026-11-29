import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { applyInstall, planInstall } from '../src/install-v1.js';

// Spec: docs/archive/2026-11-28-runtime-fixes-restate/feature/specs/06-diff-paths.md
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const folder = 'docs/features/2026-11-28-f';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const declared = 'src/café.ts';
const undeclared = 'src/ünused.ts';
const quoted = /^"|\\\d{3}/;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** A claimed queue whose one spec declares src/café.ts; both non-ASCII files change after the claim's base. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-changed-paths-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  applyInstall(planInstall(root, ['claude']));
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, folder, 'brief.md'), '# Brief\n\n## Goal\n\nText.\n');
  const spec = `${folder}/specs/01-a.md`;
  put(join(root, spec), '---\nid: 1\nstatus: todo\n---\n# A\n\n## acceptance\n\n- It works. Check: the tests pass.\n');
  put(join(root, declared), 'export const a = 1;\n');
  put(join(root, undeclared), 'export const b = 1;\n');
  put(join(root, 'tests/a.test.ts'), 'test\n');
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'f', specs: [{ id: 1, file: '01-a.md', depends_on: [], status: 'todo', mode: 'checkpoint',
    verification: { inputs: [{ path: `${folder}/brief.md`, kind: 'requirement' }, { path: spec, kind: 'requirement' }, { path: declared, kind: 'code' }, { path: 'tests/a.test.ts', kind: 'check' }],
      criteria: [{ id: 'spec-1-1', requirement: { path: spec, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } }] }, null, 2));
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  const claim = spawnSync(process.execPath, [join(root, '.joycraft/runtime/coordinator.mjs'), 'claim', '--queue', queuePath, '--session', 'lead-1', '--host', 'claude'], { cwd: root, encoding: 'utf8' });
  expect(claim.status, claim.stderr).toBe(0);
  put(join(root, declared), 'export const a = 2;\n');
  put(join(root, undeclared), 'export const b = 2;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'change');
  return root;
}

describe('changed-file lists keep non-ASCII names', () => {
  it('[AC:spec-6-1] the coordinator changed list holds src/café.ts, not a quoted octal string', async () => {
    const root = fixture();
    const { changedSinceBase } = await import(pathToFileURL(join(root, '.joycraft/runtime/coordinator.mjs')).href);
    const changed: string[] = changedSinceBase(root, 'f');
    expect(changed.sort()).toEqual([declared, undeclared].sort());
    for (const file of changed) expect(file).not.toMatch(quoted);
  });

  it('[AC:spec-6-2] submit lists the plain name, and a reviewer start keeps a declared non-ASCII input out of outside', () => {
    const root = fixture();
    const submit = spawnSync(process.execPath, [join(root, '.joycraft/runtime/completion.mjs'), 'submit', '--queue', queuePath, '--spec', '1'], { cwd: root, encoding: 'utf8' });
    expect(submit.status, submit.stderr).toBe(0);
    const submitted = JSON.parse(submit.stdout);
    expect(submitted.changed).toContain(declared);
    for (const file of submitted.changed) expect(file).not.toMatch(quoted);

    const review = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), '--queue', queuePath, '--spec', '1', '--role', 'reviewer', '--coordinator-session', 'lead-1'], { cwd: root, encoding: 'utf8' });
    expect(review.status, review.stderr).toBe(0);
    const { scope } = JSON.parse(review.stdout);
    expect(scope.changed).toContain(declared);
    expect(scope.outside ?? []).not.toContain(declared);
    expect(scope.outside).toContain(undeclared);
    for (const file of [...scope.changed, ...(scope.outside ?? [])]) expect(file).not.toMatch(quoted);
  });
});
