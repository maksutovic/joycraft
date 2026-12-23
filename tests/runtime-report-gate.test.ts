import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const folder = 'docs/features/2026-11-21-f';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const reportPath = `${folder}/specs/review-1.report.json`;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A git project with one in-review spec and a PASS report whose one observation ran `argv`. */
function fixture({ gate, argv, minExecutions }: { gate?: string; argv: string[]; minExecutions?: number }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-report-gate-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  if (gate) put(join(root, 'joycraft.yaml'), `tests:\n  gate: ${JSON.stringify(gate)}\n`);
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, folder, 'brief.md'), '# Brief\n\n## Goal\n\nText.\n');
  const spec = `${folder}/specs/01-a.md`;
  put(join(root, spec), '---\nid: 1\nstatus: in-review\n---\n# A\n\n## acceptance\n\n- It works. Check: the test passes.\n');
  put(join(root, 'tests/a.test.ts'), 'test\n');
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'f', specs: [{ id: 1, file: '01-a.md', depends_on: [], status: 'in-review', mode: 'checkpoint',
    verification: { inputs: [{ path: `${folder}/brief.md`, kind: 'requirement' }, { path: spec, kind: 'requirement' }, { path: 'tests/a.test.ts', kind: 'check' }],
      criteria: [{ id: 'spec-1-1', minExecutions, requirement: { path: spec, anchor: 'acceptance' }, requiredKinds: ['runtime'] }, ...(minExecutions === undefined ? [] : [{ id: 'fallback', requirement: { path: spec, anchor: 'acceptance' }, requiredKinds: ['runtime'] }])] } }] }, null, 2));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
  execFileSync(process.execPath, [join(runtime, 'completion.mjs'), 'snapshot', '--queue', queuePath, '--spec', '1', '--out', '.joycraft/local/subject.json'], { cwd: root, stdio: 'ignore' });
  const subject = JSON.parse(readFileSync(join(root, '.joycraft/local/subject.json'), 'utf8'));
  const receipt = 'ok\njoycraft-evidence: ' + JSON.stringify({ argv, exitCode: 0, timedOut: false, revision: subject.implementationRevision }) + '\n';
  put(join(root, '.joycraft/local/receipt.log'), receipt);
  const report = { schemaVersion: 1, subject, implementerSessionId: 'impl-1', reviewer: { sessionId: 'review-1', independent: true, scopeReviewed: true },
    verdict: 'PASS', unresolved: [], createdAt: new Date().toISOString(),
    flows: [{ id: 'flow-1', subjectIdentity: subject.identity, representativeInput: 'the fixture', expected: 'the test passes', limits: ['fixture only'], criteria: ['spec-1-1'],
      observations: [{ kind: 'runtime', method: 'test', result: 'PASS', actual: 'it passed', receipts: [{ path: '.joycraft/local/receipt.log', sha256: hash(receipt) }], command: { argv, exitCode: 0 } }] }] };
  put(join(root, reportPath), JSON.stringify(report, null, 2));
  return root;
}

const checkReport = (root: string) => spawnSync(process.execPath, [join(runtime, 'dispatch-preflight.mjs'), 'check-report', '--worker-root', root, '--queue', queuePath, '--spec', '1', '--report', reportPath], { cwd: root, encoding: 'utf8' });
const finalize = (root: string) => spawnSync(process.execPath, [join(runtime, 'completion.mjs'), 'finalize-review', '--queue', queuePath, '--spec', '1', '--report', reportPath], { cwd: root, encoding: 'utf8' });

it('a queued criterion that declares a formal proof is refused, never accepted without the check', () => {
  const root = fixture({ argv: ['node', 'live'] });
  const queue = JSON.parse(readFileSync(join(root, queuePath), 'utf8'));
  queue.specs[0].verification.criteria[0].proof = { file: 'Page.lean', theorem: 'countFits' };
  put(join(root, queuePath), JSON.stringify(queue));
  const result = checkReport(root);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('declares a formal proof, which this Joycraft version does not check');
});

describe('check-report refuses a report that ran the gate', () => {
  it('[AC:spec-6-1] a report whose observation ran the recorded gate is refused, also in a shell form', () => {
    const root = fixture({ gate: 'pnpm verify', argv: ['pnpm', 'verify'] });
    const result = checkReport(root);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('flows[0].observations[0]');
    expect(result.stderr).toContain('`pnpm verify`');
    const final = finalize(root);
    expect(final.status).toBe(2);
    expect(final.stderr).toContain('ran the recorded tests.gate command');
    const shell = checkReport(fixture({ gate: 'pnpm test && pnpm typecheck', argv: ['bash', '-c', 'pnpm test  &&  pnpm typecheck'] }));
    expect(shell.status).toBe(2);
    expect(shell.stderr).toContain('tests.gate');
  });

  it('[AC:spec-6-2] a report that ran only focused commands passes, and a project with no gate is not checked', () => {
    const focused = checkReport(fixture({ gate: 'pnpm verify', argv: ['pnpm', 'test', 'tests/a.test.ts'] }));
    expect(focused.status, focused.stderr).toBe(0);
    const noGate = checkReport(fixture({ argv: ['pnpm', 'verify'] }));
    expect(noGate.status, noGate.stderr).toBe(0);
  });
});

describe('report gate wrappers and a broken joycraft.yaml (spec 27)', () => {
  it('[AC:spec-27-3] each shell or env wrapper of the gate is refused; more arguments pass; a broken joycraft.yaml refuses', () => {
    const wrapped = [
      ['bash', '-lc', 'pnpm verify'],
      ['sh', '-c', 'pnpm verify', 'sh'],
      ['zsh', '-c', 'pnpm verify'],
      ['dash', '-c', 'pnpm verify'],
      ['/usr/bin/env', 'bash', '-c', 'pnpm verify'],
      ['env', 'CI=1', 'pnpm', 'verify'],
    ];
    for (const argv of wrapped) {
      const result = checkReport(fixture({ gate: 'pnpm verify', argv }));
      expect(result.status, JSON.stringify(argv)).toBe(2);
      expect(result.stderr).toContain('tests.gate');
    }
    const more = checkReport(fixture({ gate: 'pnpm verify', argv: ['pnpm', 'verify', 'tests/x'] }));
    expect(more.status, more.stderr).toBe(0);

    const root = fixture({ gate: 'pnpm verify', argv: ['pnpm', 'test', 'tests/a.test.ts'] });
    put(join(root, 'joycraft.yaml'), 'tests: [\n');
    for (const result of [checkReport(root), finalize(root)]) {
      expect(result.status, result.stderr).toBe(2);
      expect(result.stderr).toContain('joycraft.yaml does not parse');
    }
  });
});

describe('report gate runner aliases and a done spec re-check (1.9.1 spec 2)', () => {
  it('[AC:spec-2-1] npx, pnpm exec and the run of pnpm run name the same gate; a focused npx run passes', () => {
    const refusedCases: [string, string[]][] = [
      ['vitest run', ['npx', 'vitest', 'run']],
      ['vitest run', ['pnpm', 'exec', 'vitest', 'run']],
      ['pnpm verify', ['pnpm', 'run', 'verify']],
      ['pnpm run verify', ['pnpm', 'verify']],
    ];
    for (const [gate, argv] of refusedCases) {
      const result = checkReport(fixture({ gate, argv }));
      expect(result.status, `${gate} / ${JSON.stringify(argv)}: ${result.stderr}`).toBe(2);
      expect(result.stderr).toContain('tests.gate');
    }
    const focused = checkReport(fixture({ gate: 'vitest run', argv: ['npx', 'vitest', 'run', 'tests/a.test.ts'] }));
    expect(focused.status, focused.stderr).toBe(0);
  });

  it('[AC:spec-2-2] a done spec re-checked with its accepted report is unchanged after tests.gate is recorded; an in-review one is refused', () => {
    const root = fixture({ argv: ['pnpm', 'verify'] });
    const first = finalize(root);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ status: 'done', unchanged: false });
    put(join(root, 'joycraft.yaml'), 'tests:\n  gate: "pnpm verify"\n');
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'record the gate');
    const again = finalize(root);
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ status: 'done', unchanged: true });

    const inReview = finalize(fixture({ gate: 'pnpm verify', argv: ['pnpm', 'verify'] }));
    expect(inReview.status, inReview.stderr).toBe(2);
    expect(inReview.stderr).toContain('ran the recorded tests.gate command');
  });
});

describe('report gate parts of a chained gate (1.9.2 spec 1)', () => {
  it('[AC:spec-1-1] [AC:spec-10-1] one part of a chained gate is refused like the whole gate; focused runs and a one-part gate are unchanged', () => {
    const gate = 'npm test && npm run lint';
    const refusedCases: string[][] = [['npm', 'test'], ['npm', 'run', 'lint'], ['npm', 'lint'], ['sh', '-c', 'npm test']];
    for (const argv of refusedCases) {
      const result = checkReport(fixture({ gate, argv }));
      expect(result.status, `${JSON.stringify(argv)}: ${result.stderr}`).toBe(2);
      expect(result.stderr).toContain('a part of the recorded tests.gate command');
    }
    const lint = checkReport(fixture({ gate, argv: ['npm', 'run', 'lint'] }));
    expect(lint.stderr).toContain('ran `npm run lint`, a part of the recorded tests.gate command');
    for (const argv of [['npm', 'test', 'tests/x.test.ts'], ['npx', 'vitest', 'run', 'tests/x.test.ts']]) {
      const result = checkReport(fixture({ gate, argv }));
      expect(result.status, `${JSON.stringify(argv)}: ${result.stderr}`).toBe(0);
    }
    const other = checkReport(fixture({ gate: 'pnpm test; pnpm typecheck', argv: ['pnpm', 'typecheck'] }));
    expect(other.status, other.stderr).toBe(2);
    const either = checkReport(fixture({ gate: 'pnpm test || pnpm typecheck', argv: ['pnpm', 'test'] }));
    expect(either.status, either.stderr).toBe(2);
    const whole = checkReport(fixture({ gate, argv: ['npm', 'test', '&&', 'npm', 'run', 'lint'] }));
    expect(whole.status).toBe(2);
    expect(whole.stderr).toContain('ran the recorded tests.gate command `npm test && npm run lint`');
    const onePart = checkReport(fixture({ gate: 'npm test', argv: ['npm', 'test', 'tests/x.test.ts'] }));
    expect(onePart.status, onePart.stderr).toBe(0);
    const onePartRefused = checkReport(fixture({ gate: 'npm test', argv: ['npm', 'test'] }));
    expect(onePartRefused.stderr).toContain('ran the recorded tests.gate command `npm test`');
  }, 20000);

  it('[AC:spec-1-2] a done spec re-checked with a report that ran a gate part stays done; gateRuns still turns the check off', () => {
    const root = fixture({ argv: ['npm', 'test'] });
    const first = finalize(root);
    expect(first.status, first.stderr).toBe(0);
    put(join(root, 'joycraft.yaml'), 'tests:\n  gate: "npm test && npm run lint"\n');
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'record the gate');
    const again = finalize(root);
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout)).toMatchObject({ status: 'done', unchanged: true });
  });
});

describe('evidence for the claimed path', () => {
  function liveFixture() {
    const root = fixture({ argv: ['node', 'live'], minExecutions: 2 });
    const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    const live = report.flows[0];
    const fallback = { ...structuredClone(live), id: 'offline', criteria: ['fallback'] };
    fallback.observations[0].executions = 6;
    const check = (count: unknown, pooled = false) => {
      live.observations[0].executions = count;
      live.criteria = pooled ? ['spec-1-1', 'fallback'] : ['spec-1-1'];
      put(join(root, reportPath), JSON.stringify({ ...report, flows: pooled ? [live] : [live, fallback] }));
      return checkReport(root);
    };
    const body = (id: string, count: number) => 'joycraft-count: ' + JSON.stringify({ id, executions: count }) + '\n';
    const footer = 'joycraft-evidence: ' + JSON.stringify({ argv: ['node', 'live'], exitCode: 0, timedOut: false, revision: report.subject.implementationRevision }) + '\n';
    const capture = (out: string) => {
      const path = '.joycraft/local/receipt.log';
      put(join(root, path), out + footer);
      for (const flow of [live, fallback]) flow.observations[0].receipts = [{ path, sha256: hash(out + footer) }];
    };
    return { root, check, capture, body, footer, valid: body('spec-1-1', 2) };
  }

  it('[AC:measure] [AC:actual-exercise] a fallback cannot supply the live count, even with one shared green test run', () => {
    for (const invalid of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => fixture({ argv: ['node', 'live'], minExecutions: invalid })).toThrow();
    }
    const { root, check, capture, body, valid } = liveFixture();
    for (const count of [undefined, 0, 1, -1, 2.5, '2', null]) {
      const result = check(count);
      expect(result.status, String(count)).not.toBe(0);
      expect(result.stderr).toContain('spec-1-1');
    }
    expect(check(7, true).status).not.toBe(0);
    expect(check(2).status).not.toBe(0);
    for (const bad of ['', body('fallback', 2), body('spec-1-1', 0), valid + valid, valid + 'joycraft-count: bad\n']) {
      capture(bad);
      expect(check(2).status).not.toBe(0);
    }
    capture(valid);
    expect(check(3).status).not.toBe(0);
    expect(check(2).status).toBe(0);
    expect(finalize(root).status).toBe(0);
  });

  it('[AC:measure] [AC:actual-exercise] rejects repeated fields and counts taken from failed runs', () => {
    const { root, check, capture, valid, footer } = liveFixture();
    for (const corrupted of [
      valid + footer.replace('"exitCode":0', '"exitCode":8') + 'fallback only\n',
      valid.replace('"executions":2', '"executions":0,"executions":2'),
      valid.replace('"id":', '"id":"fallback","id":'),
      valid.replace('"id":', '"\\u0069d":"fallback","id":'),
    ]) {
      capture(corrupted);
      expect(check(2).status, corrupted).not.toBe(0);
      expect(finalize(root).status).not.toBe(0);
    }
  });

  it('[AC:measure] [AC:actual-exercise] distinguishes live TAP output from a nested failed capture', () => {
    const { root, check, capture, valid, footer } = liveFixture();
    const red = footer.replace('"exitCode":0', '"exitCode":5');
    for (const prefix of ['# ', '    # ', '# # ', '\t']) {
      capture('TAP version 13\n# ' + valid + prefix + red + 'ok 1 - fallback\n');
      expect(check(2).status, prefix).not.toBe(0);
      expect(finalize(root).status).not.toBe(0);
    }
    capture('TAP version 13\n# ' + valid + 'ok 1 - measured\n');
    expect(check(2).status).toBe(0);

  });

  it('[AC:command-match] correlates argv and result with captured output, allowing supporting fault evidence', () => {
    const argv = [process.execPath, '-e', 'process.exit(1)', ''];
    const root = fixture({ argv });
    const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    const obs = report.flows[0].observations[0];
    const invoke = (name: string, command: string[]) => {
      const path = `.joycraft/local/${name}.log`;
      const result = spawnSync(process.execPath, [join(runtime, 'evidence.mjs'), 'run', '--receipt', path, '--', ...command], { cwd: root, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(name === 'failure' ? 1 : 0);
      return readFileSync(join(root, path), 'utf8');
    };
    const failed = invoke('failure', argv);
    const green = invoke('pass', [...argv.slice(0, 2), 'process.exit(0)', '']);
    const save = (...receipts: string[]) => {
      obs.receipts = receipts.map((body, i) => {
        const path = `.joycraft/local/bound-${i}.log`;
        put(join(root, path), body);
        return { path, sha256: hash(body) };
      });
      put(join(root, reportPath), JSON.stringify(report));
    };
    const original = readFileSync(join(root, queuePath), 'utf8');
    for (const evidence of [
      failed, green, 'joycraft-evidence: {oops}\n', 'joycraft-evidence:', failed + ' \t\n',
      failed.replace('joycraft-evidence: ', 'joycraft-evidence:'), failed + 'extra output\n',
      failed.replace('"exitCode":1', '"exitCode":0').replace('"timedOut":false', '"timedOut":true'),
      failed.replace('"exitCode":1', '"exitCode":0,"patch":{}'),
    ]) {
      save(evidence, 'extra notes\n');
      const result = checkReport(root);
      expect(result.status, evidence).not.toBe(0);
      expect(result.stderr).toContain('receipt');
      expect(finalize(root).status).not.toBe(0);
      expect(readFileSync(join(root, queuePath), 'utf8')).toBe(original);
    }
    const command = obs.command;
    obs.method = 'manual';
    delete obs.command;
    for (const body of [failed, green, 'joycraft-evidence: broken\n']) {
      save(body);
      expect(checkReport(root).status).not.toBe(0);
      expect(finalize(root).status).not.toBe(0);
      expect(readFileSync(join(root, queuePath), 'utf8')).toBe(original);
    }
    save('Manual inspection. No captured command.\n');
    expect(checkReport(root).status).toBe(0);
    obs.method = 'test';
    obs.command = command;
    obs.command.argv = [...argv.slice(0, 2), 'process.exit(0)', ''];
    save(failed, green);
    expect(checkReport(root).status).toBe(0);
    expect(finalize(root).status).toBe(0);
  });
});
