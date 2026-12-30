import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
    expectDone(fixture(head => 'ok 1\n' + footer({ revision: head })));
  });

  it('case 1b: accepts a green footer at the reviewed revision', () => {
    expectDone(fixture(head => 'ok 1\n' + footer({ revision: head, dirty: true })));
  });

  it('case 1c: refuses a red footer behind a PASS claim', () => {
    expectRefused(fixture(head => 'not ok 1\n' + footer({ exitCode: 1, revision: head })), 'successful unpatched receipt');
  });

  it('case 4: accepts a valid footer when a test title mentions joycraft-evidence:', () => {
    expectDone(fixture(head => 'ok 1 - prints joycraft-evidence: lines\n' + footer({ revision: head, dirty: false })));
  });

  it('case 4b: refuses a spoofed green footer after the real red one', () => {
    expectRefused(fixture(() => 'not ok 1\n' + footer({ exitCode: 1 }) + footer({})), 'joycraft-evidence footer');
  });

  it('case 2a: refuses a green receipt beside a current FAIL', () => {
    const root = fixture(head => 'ok 1\n' + footer({ revision: head }), [{ receipt: 'not ok 1\n' + footer({ exitCode: 1 }), result: 'FAIL', exitCode: 1 }]);
    expectRefused(root, 'remains FAIL');
  });

  it('case 5: refuses a PASS observation that cites a second receipt with no footer, and names it', () => {
    const root = fixture(head => 'ok 1\n' + footer({ revision: head }));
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

  it('[AC:rc16-revision] a new PASS needs a footer with a revision; a report accepted before without one stays valid', () => {
    const root = fixture(() => 'ok 1\n' + footer({}));
    expectRefused(root, 'names no revision');
    // The same report, accepted by a version that did not ask for the revision.
    const queue = JSON.parse(readFileSync(join(root, queuePath), 'utf8'));
    Object.assign(queue.specs[0], { status: 'done', acceptedReport: { path: reportPath, sha256: hash(readFileSync(join(root, reportPath), 'utf8')) } });
    put(join(root, queuePath), JSON.stringify(queue, null, 2));
    const spec = join(root, folder, 'specs/01-a.md');
    put(spec, readFileSync(spec, 'utf8').replace('status: in-review', 'status: done'));
    const again = finalize(root);
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ status: 'done', unchanged: true });
  });

  it('[AC:rc16-contradiction] a failing and a passing run of one command on the same code are refused; an honest red run is not', () => {
    const withRed = (red: Record<string, unknown>, green: Record<string, unknown> = {}) => {
      const root = fixture(head => 'ok 1\n' + footer({ revision: head, ...green }));
      const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
      const path = `${folder}/receipts/red.log`;
      const body = 'not ok 1\n' + footer({ exitCode: 1, revision: report.subject.implementationRevision, ...red });
      put(join(root, path), body);
      report.flows[0].observations[0].receipts.push({ path, sha256: hash(body) });
      put(join(root, reportPath), JSON.stringify(report, null, 2));
      return root;
    };
    const message = `cites a failing run (${folder}/receipts/red.log) and a passing run (${folder}/receipts/r1.log)`;
    expectRefused(withRed({}), message);
    expectRefused(withRed({ changes: 'a', dirty: true }, { changes: 'a', dirty: true }), message);
    // A saved fault, a scratch copy with the change reverted, a timeout run once more, another command.
    for (const red of [{ patch: { path: 'fault.diff', restored: true } }, { dirty: true }, { exitCode: null, timedOut: true }, { argv: ['node', 'other.mjs'] }]) expectDone(withRed(red));
    expectDone(withRed({ changes: 'b', dirty: true }, { changes: 'a', dirty: true }));
  });

  it('[AC:rc16-changes] evidence.mjs records the uncommitted changes, so two runs at one commit can be told apart', () => {
    const root = fixture(head => 'ok 1\n' + footer({ revision: head }));
    const changes = (name: string) => {
      const path = `${folder}/receipts/${name}.log`;
      expect(run(root, [join(runtime, 'evidence.mjs'), 'run', '--receipt', path, '--', process.execPath, '-e', '0']).status).toBe(0);
      return JSON.parse(readFileSync(join(root, path), 'utf8').trimEnd().split('\n').at(-1)!.replace('joycraft-evidence: ', '')).changes;
    };
    const first = changes('one');
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    // The new receipt is untracked: it does not change the code.
    expect(changes('two')).toBe(first);
    put(join(root, 'README.md'), 'edited\n');
    expect(changes('three')).not.toBe(first);
  });

  it('[AC:rc16-readonly-receipt] evidence.mjs refuses a receipt in a read-only folder, also in another letter case', () => {
    const root = fixture(head => 'ok 1\n' + footer({ revision: head }));
    put(join(root, 'joycraft.yaml'), 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [Wiki]\n');
    put(join(root, 'Wiki/a.md'), 'x\n');
    put(join(root, '.gitignore'), '*.log\n');
    // On a file system that knows letter case, `wiki` is another folder.
    for (const target of ['Wiki', ...(existsSync(join(root, 'wiki')) ? ['wiki'] : [])]) {
      const result = run(root, [join(runtime, 'evidence.mjs'), 'run', '--receipt', `${target}/r.log`, '--', process.execPath, '-e', '0']);
      expect(result.status, target).toBe(2);
      expect(result.stderr).toContain('read-only folder');
      expect(existsSync(join(root, 'Wiki/r.log'))).toBe(false);
      const snap = run(root, [join(runtime, 'completion.mjs'), 'snapshot', '--queue', queuePath, '--spec', '1', '--out', `${target}/s.json`]);
      expect(snap.status, target).toBe(1);
      expect(snap.stderr).toContain('read-only folder');
    }
  });

  it('[AC:rc16-ignored-logs] submit names the ignore rule that drops the receipts and the two lines that keep them', () => {
    const root = fixture(head => 'ok 1\n' + footer({ revision: head }));
    const queue = JSON.parse(readFileSync(join(root, queuePath), 'utf8'));
    queue.specs[0].status = 'todo';
    put(join(root, queuePath), JSON.stringify(queue, null, 2));
    const spec = join(root, folder, 'specs/01-a.md');
    const body = readFileSync(spec, 'utf8').replace('status: in-review', 'status: todo');
    put(spec, body);
    put(join(root, '.gitignore'), '.joycraft/local/\n*.log\n');
    const submit = () => run(root, [join(runtime, 'completion.mjs'), 'submit', '--queue', queuePath, '--spec', '1']);
    const warned = submit();
    expect(warned.status, warned.stderr).toBe(0);
    expect(warned.stderr).toContain('.gitignore:2: *.log');
    const lines = warned.stderr.split('\n').filter(line => line.startsWith('!'));
    expect(lines).toEqual(['!docs/features/**/*.log', '!docs/archive/**/*.log']);
    // The printed lines work: Git keeps the receipts, and the warning is gone.
    put(join(root, '.gitignore'), `.joycraft/local/\n*.log\n${lines.join('\n')}\n`);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toContain('receipts/r1.log');
    put(join(root, queuePath), JSON.stringify(queue, null, 2)); put(spec, body);
    const quiet = submit();
    expect(quiet.status, quiet.stderr).toBe(0);
    expect(quiet.stderr).not.toContain('Git ignores');
  });
});
