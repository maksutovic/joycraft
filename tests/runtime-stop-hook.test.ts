import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Spec 4 (runtime-fixes-restate): a repeated stop is let through when only the user can act,
// and the gate skips the worktree listing.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const listing = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../payload/.joycraft/runtime/worktrees.mjs', async original => {
  const actual = await original<Record<string, unknown>>();
  return { ...actual, listWorktrees: (...args: unknown[]) => { listing.calls += 1; return (actual.listWorktrees as (...a: unknown[]) => unknown)(...args); } };
});

const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const folder = 'docs/features/x';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

type Kind = 'legacy' | 'journal' | 'unaccepted' | 'report';
/** A project with one spec per kind: a legacy acceptance whose decision file is missing,
 * a drift under a pending completion journal, a done spec with no acceptance, or one whose accepted report changed. */
function fixture(kinds: Kind[]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-stop-hook-')));
  dirs.push(root);
  const specs = kinds.map((kind, index) => {
    const id = index + 1;
    const file = `0${id}-${kind}.md`;
    const base = { id, file, mode: 'batch', depends_on: [], verification: { inputs: [] } };
    if (kind === 'legacy') {
      put(join(root, folder, 'specs', file), `---\nid: ${id}\nstatus: done\n---\n# L\n`);
      return { ...base, status: 'done', ownerAcceptance: { path: `${folder}/specs/missing.json`, sha256: '0'.repeat(64), legacy: true } };
    }
    if (kind === 'journal') {
      put(join(root, folder, 'specs', file), `---\nid: ${id}\nstatus: todo\n---\n# J\n`);
      put(join(root, folder, 'specs', '.joycraft-completion.pending.json'), '{}\n');
      return { ...base, status: 'in-review' };
    }
    put(join(root, folder, 'specs', file), `---\nid: ${id}\nstatus: done\n---\n# U\n`);
    if (kind === 'report') {
      put(join(root, folder, 'specs/review.json'), '{ "verdict": "PASS" }\n');
      return { ...base, status: 'done', acceptedReport: { path: `${folder}/specs/review.json`, sha256: '0'.repeat(64) } };
    }
    return { ...base, status: 'done' };
  });
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'x', specs }, null, 2));
  return root;
}

const check = (root: string, event?: object) => spawnSync(process.execPath, [join(runtime, 'gate.mjs'), 'check', '--root', root],
  { cwd: root, encoding: 'utf8', input: event === undefined ? '' : JSON.stringify(event) });

describe('gate.mjs check as the Stop hook', () => {
  it('[AC:spec-4-1] a repeated stop with only person-only failures exits 0 and prints them once for the user', () => {
    for (const kinds of [['legacy'], ['journal'], ['legacy', 'journal']] as Kind[][]) {
      const result = check(fixture(kinds), { stop_hook_active: true });
      expect(result.status, result.stderr).toBe(0);
      const shown = `${result.stdout}${result.stderr}`;
      if (kinds.includes('legacy')) expect(shown.match(/decision file .* is missing or changed/g)).toHaveLength(1);
      if (kinds.includes('journal')) expect(shown.match(/A completion journal is pending/g)).toHaveLength(1);
      expect(shown).not.toMatch(/do not ask the user again/);
      expect(JSON.parse(result.stdout).systemMessage).toMatch(/stop and tell the user/);
    }
  });

  it('[AC:rc16-gate-person] a changed accepted report stops once, names a formatting commit hook, and lets the repeated stop through', () => {
    const root = fixture(['report']);
    const first = check(root);
    expect(first.status).toBe(2);
    expect(first.stderr).toContain('a commit hook that formats JSON (Prettier, lint-staged) is a likely cause');
    expect(first.stderr).toMatch(/An earlier commit can hold the accepted bytes \(git log -- \S+review\.json\)\. If none does, .* --as-is --owner-instruction/);
    const again = check(root, { stop_hook_active: true });
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout).systemMessage).toContain('changed since its acceptance');
  });

  it('[AC:r4-gate-verdict] a hand-marked done whose report says FAIL, or nothing, is found', () => {
    for (const [body, says] of [['{ "verdict": "FAIL" }\n', 'FAIL'], ['{}\n', 'nothing']]) {
      const root = fixture(['report']);
      put(join(root, folder, 'specs/review.json'), body);
      const queue = JSON.parse(readFileSync(join(root, queuePath), 'utf8'));
      for (const spec of queue.specs) if (spec.acceptedReport) spec.acceptedReport.sha256 = createHash('sha256').update(body).digest('hex');
      put(join(root, queuePath), JSON.stringify(queue));
      const result = check(root);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(`says ${says}, not PASS`);
    }
  });

  it('[AC:r5-gate-read-only] a failure in a read-only folder tells the agent to stop and tell the user, never to edit or restore', () => {
    for (const kind of ['unaccepted', 'report', 'legacy', 'journal'] as Kind[]) {
      const root = fixture([kind]);
      put(join(root, 'joycraft.yaml'), 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n  readOnly: [docs]\n');
      const first = check(root);
      expect(first.status, kind).toBe(2);
      expect(first.stderr).toContain('It is in docs/, a read-only folder (paths.readOnly in joycraft.yaml), so do not edit it. Stop and tell the user.');
      expect(first.stderr, kind).not.toMatch(/Set it back|Restore it|recover --queue|Repair/);
      expect(check(root, { stop_hook_active: true }).status).toBe(0);
    }
  });

  it('[AC:spec-4-2] a repeated stop with an agent-fixable failure still exits 2', () => {
    for (const kinds of [['unaccepted'], ['unaccepted', 'legacy']] as Kind[][]) {
      const result = check(fixture(kinds), { stop_hook_active: true });
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/is done with no accepted report/);
      expect(result.stderr).toMatch(/blocked before for the same reason/);
    }
  });

  it('[AC:spec-4-3] a first stop blocks for both kinds, as before', () => {
    for (const kinds of [['legacy'], ['journal'], ['unaccepted']] as Kind[][]) {
      for (const event of [{ stop_hook_active: false }, undefined]) {
        const result = check(fixture(kinds), event);
        expect(result.status).toBe(2);
        expect(result.stderr).toMatch(/^Joycraft gate: /);
        expect(result.stderr).not.toMatch(/blocked before/);
      }
    }
  });

  it('[AC:spec-4-4] checkGates skips the worktree listing; projectStatus still lists worktrees', async () => {
    const { checkGates } = await import('../payload/.joycraft/runtime/gate.mjs');
    const { projectStatus } = await import('../payload/.joycraft/runtime/status.mjs');
    const root = fixture(['unaccepted']);
    listing.calls = 0;
    expect(checkGates(root).failures).toHaveLength(1);
    expect(listing.calls).toBe(0);
    const status = projectStatus({ root });
    expect(listing.calls).toBe(1);
    expect(status).toHaveProperty('worktrees');
  });
});

it('[AC:r6-hook-bytes] hook --on, --off and --plan refuse settings that are not UTF-8, and change no byte', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-stop-hook-')));
  dirs.push(root);
  const file = join(root, '.claude/settings.json');
  put(join(root, '.joycraft/installation.json'), JSON.stringify({ schemaVersion: 1, hosts: ['claude'], files: [] }));
  const hook = { hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR"/.joycraft/runtime/gate.mjs check --root "$CLAUDE_PROJECT_DIR"' }] };
  for (const [action, hooks] of [['--on', {}], ['--plan', {}], ['--off', { Stop: [hook] }]] as const) {
    const bytes = Buffer.from(JSON.stringify({ env: { CITY: 'Montr\u00e9al' }, hooks }), 'latin1');
    put(file, '');
    writeFileSync(file, bytes);
    const result = spawnSync(process.execPath, [join(runtime, 'gate.mjs'), 'hook', action, '--root', root], { cwd: root, encoding: 'utf8' });
    expect(result.status, action).not.toBe(0);
    expect(result.stderr).toContain('.claude/settings.json is not UTF-8 text');
    expect(readFileSync(file).equals(bytes)).toBe(true);
  }
});
