import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Group A trial T-L3 T3: with no Lean installed, Codex queued a Lean proof spec, said the queue
// "passed validation" and never told the user that Lean was missing. queue-check now names it.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'queue-check.mjs');
const folder = 'docs/features/pages';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(status: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-queue-proof-')));
  dirs.push(root);
  const spec = `${folder}/specs/01-count.md`;
  put(join(root, folder, 'brief.md'), '# Pages\n\n## Goal\n\nText.\n');
  put(join(root, spec), `---\nid: 1\nstatus: ${status}\n---\n# Count\n\n## acceptance\n\n- Correct result. Check: count.test.mjs\n`);
  const proof = { file: 'Page.lean', theorem: 'countFits', statement: '∀ n limit : Nat, pageCount n limit = min n limit', implementation: 'page.mjs', bridge: ['node', 'count.test.mjs'] };
  const inputs = [[spec, 'requirement'], [`${folder}/brief.md`, 'requirement'], ['Page.lean', 'fixture'], ['page.mjs', 'code'], ['count.test.mjs', 'check']]
    .map(([path, kind]) => ({ path, kind }));
  const criteria = [{ id: 'page', proof, requiredKinds: ['structural', 'runtime'], requirement: { path: spec, anchor: 'acceptance' } }];
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'pages', specs: [{ id: 1, file: '01-count.md', mode: 'checkpoint', status, depends_on: [], verification: { inputs, criteria } }] }));
  return root;
}

/** PATH without any folder that holds a `lean`, plus `extra` first when given. */
function pathWithoutLean(extra?: string) {
  const kept = (process.env.PATH ?? '').split(delimiter).filter(dir => !['lean', 'lean.exe', 'lean.cmd'].some(bin => existsSync(join(dir, bin))));
  return [...(extra ? [extra] : []), ...kept].join(delimiter);
}

function fakeLean(version: string) {
  const bin = realpathSync(mkdtempSync(join(tmpdir(), 'jc-fake-lean-')));
  dirs.push(bin);
  put(join(bin, 'lean'), `#!/bin/sh\necho "${version}"\n`);
  chmodSync(join(bin, 'lean'), 0o755);
  return bin;
}

const check = (root: string, PATH: string) => spawnSync(process.execPath, [runtime, '--queue', queuePath, '--root', root], { encoding: 'utf8', env: { ...process.env, PATH } });

describe('queue-check names a missing Lean before a proof spec is queued', () => {
  it('[AC:2.0-lean-missing] a queued proof criterion with no Lean 4 on PATH is a gap that tells the user', () => {
    const result = check(fixture('todo'), pathWithoutLean());
    expect(result.status).toBe(2);
    const lines = result.stderr.trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('spec 1: criterion page declares a Lean proof, but `lean --version` finds no Lean 4 here.');
    expect(lines[0]).toContain('Tell the user, and offer to install Lean 4 or to use a property or bounded test instead.');
  });

  it.skipIf(process.platform === 'win32')('[AC:2.0-lean-missing] Lean 4 on PATH gives no gap; Lean 3 or a done spec give the same answer as before', () => {
    expect(check(fixture('todo'), pathWithoutLean(fakeLean('Lean (version 4.9.0, arm64-apple-darwin, commit 0)'))).status).toBe(0);
    const old = check(fixture('todo'), pathWithoutLean(fakeLean('Lean (version 3.51.1, commit 0)')));
    expect(old.status).toBe(2);
    expect(old.stderr).toContain('finds no Lean 4 here');
    expect(check(fixture('done'), pathWithoutLean()).status).toBe(0);
  });
});

describe('decompose checks for Lean before it queues a proof', () => {
  it('[AC:2.0-lean-missing] decompose queues no proof spec without Lean 4 and tells the user', () => {
    const text = readFileSync(join(__dirname, '..', 'payload', '.agents', 'skills', 'joycraft-decompose', 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');
    expect(text).toContain('only when the user asked for one and `lean --version` shows Lean 4. Without it, queue no proof spec: tell the user Lean is missing and offer to install it or use a property or bounded test.');
  });
});
