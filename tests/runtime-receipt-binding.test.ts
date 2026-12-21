import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// MC-12: a PASS command observation reaches done only on a receipt whose last line is the
// joycraft-evidence footer of a green, unpatched run of that argv at the reviewed revision.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
const folder = 'docs/features/2026-12-20-f';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const reportPath = `${folder}/specs/review-1.report.json`;
const argv = ['node', '--test'];

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Extra = { receipt: string; result: string; exitCode: number };
/** A project with one in-review spec and a PASS report whose test observation cites `receipt`. */
function fixture(receipt: (head: string, older: string) => string, extra: Extra[] = []) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-receipt-binding-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, 'README.md'), 'first\n');
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first');
  const older = git(root, 'rev-parse', 'HEAD');
  put(join(root, folder, 'brief.md'), '# Brief\n\n## Goal\n\nText.\n');
  const spec = `${folder}/specs/01-a.md`;
  put(join(root, spec), '---\nid: 1\nstatus: in-review\n---\n# A\n\n## acceptance\n\n- It works. Check: the test passes.\n');
  put(join(root, 'tests/a.test.mjs'), 'test\n');
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'f', specs: [{ id: 1, file: '01-a.md', depends_on: [], status: 'in-review', mode: 'checkpoint',
    verification: { inputs: [{ path: `${folder}/brief.md`, kind: 'requirement' }, { path: spec, kind: 'requirement' }, { path: 'tests/a.test.mjs', kind: 'check' }],
      criteria: [{ id: 'c1', requirement: { path: spec, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } }] }, null, 2));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
  const head = git(root, 'rev-parse', 'HEAD');
  execFileSync(process.execPath, [join(runtime, 'completion.mjs'), 'snapshot', '--queue', queuePath, '--spec', '1', '--out', '.joycraft/local/subject.json'], { cwd: root, stdio: 'ignore' });
  const subject = JSON.parse(readFileSync(join(root, '.joycraft/local/subject.json'), 'utf8'));
  const observation = (path: string, body: string, result: string, exitCode: number) => {
    put(join(root, path), body);
    return { kind: 'runtime', method: 'test', result, actual: result === 'PASS' ? 'it passed' : 'it failed', receipts: [{ path, sha256: hash(body) }], command: { argv, exitCode } };
  };
  const report = { schemaVersion: 1, subject, implementerSessionId: 'impl-1', reviewer: { sessionId: 'review-1', independent: true, scopeReviewed: true },
    verdict: 'PASS', unresolved: [], createdAt: new Date().toISOString(),
    flows: [{ id: 'flow-1', subjectIdentity: subject.identity, representativeInput: 'fixture', expected: 'passes', limits: ['fixture only'], criteria: ['c1'],
      observations: [observation(`${folder}/receipts/r1.log`, receipt(head, older), 'PASS', 0),
        ...extra.map((item, index) => observation(`${folder}/receipts/r${index + 2}.log`, item.receipt, item.result, item.exitCode))] }] };
  put(join(root, reportPath), JSON.stringify(report, null, 2));
  return root;
}

const run = (root: string, args: string[]) => spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8' });
const checkReport = (root: string) => run(root, [join(runtime, 'dispatch-preflight.mjs'), 'check-report', '--worker-root', root, '--queue', queuePath, '--spec', '1', '--report', reportPath]);
const finalize = (root: string) => run(root, [join(runtime, 'completion.mjs'), 'finalize-review', '--queue', queuePath, '--spec', '1', '--report', reportPath]);
const footer = (fields: Record<string, unknown>) => `joycraft-evidence: ${JSON.stringify({ argv, exitCode: 0, timedOut: false, ...fields })}\n`;
const status = (root: string) => JSON.parse(readFileSync(join(root, queuePath), 'utf8')).specs[0].status;

function expectRefused(root: string, text: string) {
  const check = checkReport(root);
  expect(check.status, check.stderr).not.toBe(0);
  expect(check.stderr).toContain(text);
  const final = finalize(root);
  expect(final.status, final.stdout).not.toBe(0);
  expect(final.stderr).toContain(text);
  expect(status(root)).toBe('in-review');
}
function expectDone(root: string) {
  const check = checkReport(root);
  expect(check.status, check.stderr).toBe(0);
  const final = finalize(root);
  expect(final.status, final.stderr).toBe(0);
  expect(status(root)).toBe('done');
}

describe('MC-12 receipt binding', () => {
  it('case 1: refuses a PASS test observation whose receipt has no footer', () => {
    expectRefused(fixture(() => 'ok 1 - it works\n# pass 1\n'), 'joycraft-evidence footer');
  });

  it('case 1b: accepts a matching green footer', () => {
    expectDone(fixture(() => 'ok 1\n' + footer({})));
  });

  it('case 1b: accepts a green footer at the reviewed revision', () => {
    expectDone(fixture(head => 'ok 1\n' + footer({ revision: head, dirty: true })));
  });

  it('case 1c: refuses a red footer behind a PASS claim', () => {
    expectRefused(fixture(() => 'not ok 1\n' + footer({ exitCode: 1 })), 'successful unpatched receipt');
  });

  it('case 4: accepts a valid footer when a test title mentions joycraft-evidence:', () => {
    expectDone(fixture(head => 'ok 1 - prints joycraft-evidence: lines\n' + footer({ revision: head, dirty: false })));
  });

  it('case 4b: refuses a spoofed green footer after the real red one', () => {
    expectRefused(fixture(() => 'not ok 1\n' + footer({ exitCode: 1 }) + footer({})), 'joycraft-evidence footer');
  });

  it('case 2a: refuses a green receipt beside a current FAIL', () => {
    const root = fixture(() => 'ok 1\n' + footer({}), [{ receipt: 'not ok 1\n' + footer({ exitCode: 1 }), result: 'FAIL', exitCode: 1 }]);
    expectRefused(root, 'remains FAIL');
  });

  it('case 5: refuses a PASS observation that cites a second receipt with no footer, and names it', () => {
    const root = fixture(() => 'ok 1\n' + footer({}));
    const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    const extra = `${folder}/receipts/notes.log`;
    put(join(root, extra), 'ok 2 - typed by hand\n');
    report.flows[0].observations[0].receipts.push({ path: extra, sha256: hash('ok 2 - typed by hand\n') });
    put(join(root, reportPath), JSON.stringify(report, null, 2));
    expectRefused(root, `cites ${extra}, which does not end with a joycraft-evidence footer`);
  });

  it('case 2b: refuses a green footer that names an unknown or older revision', () => {
    expectRefused(fixture(() => 'ok 1\n' + footer({ revision: '0123456789abcdef0123456789abcdef01234567', dirty: false })), 'reviewed revision');
    expectRefused(fixture((_head, older) => 'ok 1\n' + footer({ revision: older, dirty: false })), 'reviewed revision');
    expectRefused(fixture(() => 'ok 1\n' + footer({ revision: null, dirty: false })), 'reviewed revision');
  });
});
