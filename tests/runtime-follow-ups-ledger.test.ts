import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

// 1.10.2 spec 3: a handled follow-up, recorded in follow-ups.json, is no longer a question.
const payload = join(__dirname, '..', 'payload');
const runtime = join(payload, '.joycraft', 'runtime');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-follow-ups-home-')));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'none') };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const folder = 'docs/features/x';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const reportPath = `${folder}/specs/review-1.report.json`;
const ledgerPath = `${folder}/follow-ups.json`;
const receiptPath = `${folder}/receipts/spec-1.log`;
const context = 'docs/context/decision-log.md';

const dirs: string[] = [home];
afterEach(() => { for (const dir of dirs.splice(1)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
afterAll(() => rmSync(home, { recursive: true, force: true }));

const decisions = [
  { id: 'd-answered', status: 'clarified', question: 'Which?', answer: 'a' },
  { id: 'd-open', status: 'open', question: 'Which?' },
  { id: 'd-assigned', status: 'assigned', question: 'Which?', answer: 'pending owner' },
];
const followUp = (id: string, summary: string) => ({ id, class: 'follow-up', origin: 'new', summary });

const firstFindings: object[] = [followUp('f1', 'The empty list case is not decided.'), followUp('f2', 'The error text names no file.'), { id: 'n1', class: 'note', origin: 'new', summary: 'Class 1 test change.' }];

/** A report on spec 1's current subject at `file`. */
function writeReport(root: string, file: string, findings: object[], verdict = 'PASS') {
  const name = file.split('/').at(-1)!.replace('.report.json', '');
  const subjectFile = `.joycraft/local/${name}.json`, receipt_ = `${folder}/receipts/${name}.log`;
  execFileSync(process.execPath, [join(runtime, 'completion.mjs'), 'snapshot', '--queue', queuePath, '--spec', '1', '--out', subjectFile], { cwd: root, env, stdio: 'ignore' });
  const subject = JSON.parse(readFileSync(join(root, subjectFile), 'utf8'));
  const receipt = 'ok\njoycraft-evidence: ' + JSON.stringify({ argv: ['pnpm', 'test', 'tests/a.test.ts'], exitCode: 0, timedOut: false, revision: subject.implementationRevision }) + '\n';
  put(join(root, receipt_), receipt);
  const report = { schemaVersion: 1, subject, implementerSessionId: 'impl-1', reviewer: { sessionId: 'review-1', independent: true, scopeReviewed: true },
    verdict, unresolved: [], createdAt: new Date().toISOString(),
    flows: [{ id: 'flow-1', subjectIdentity: subject.identity, representativeInput: 'the fixture', expected: 'the test passes', limits: ['fixture only'], criteria: ['spec-1-1'],
      observations: [{ kind: 'runtime', method: 'test', result: verdict, actual: 'it passed', receipts: [{ path: receipt_, sha256: hash(receipt) }], command: { argv: ['pnpm', 'test', 'tests/a.test.ts'], exitCode: 0 } }] }],
    findings: findings };
  put(join(root, file), JSON.stringify(report, null, 2));
  return subject;
}
function review(root: string, file: string, findings = firstFindings) {
  writeReport(root, file, findings);
  const final = spawnSync(process.execPath, [join(runtime, 'completion.mjs'), 'finalize-review', '--queue', queuePath, '--spec', '1', '--report', file], { cwd: root, env, encoding: 'utf8' });
  expect(final.status, final.stderr).toBe(0);
}
/** The user accepts spec 1 on a review that said FAIL. */
function acceptFail(root: string) {
  const subject = writeReport(root, reportPath, [{ id: 'b1', class: 'blocking', origin: 'new', at: 'src/a.js:1', summary: 'The total is always 0.' }, followUp('f1', 'The log prints customer passwords.')], 'FAIL');
  const decision = `${folder}/specs/owner-1.json`;
  put(join(root, decision), JSON.stringify({ schemaVersion: 1, kind: 'owner-acceptance', queuePath, specId: 1, subjectIdentity: subject.identity, review: { path: reportPath, sha256: hash(readFileSync(join(root, reportPath))) },
    instruction: 'Ship it.', limitations: ['The total is 0.'], createdAt: new Date().toISOString() }));
  const accepted = spawnSync(process.execPath, [join(runtime, 'completion.mjs'), 'accept-owner', '--queue', queuePath, '--spec', '1', '--decision', decision], { cwd: root, env, encoding: 'utf8' });
  expect(accepted.status, accepted.stderr).toBe(0);
}

/** Feature `x`: spec 1 accepted by a PASS report with follow-ups f1 and f2; spec 2 legacy-done
 * (or in-review); the brief holds an answered and an assigned decision, and with `open` an open one. Committed, lease claimed. */
function fixture({ spec2Done = true, owner = false, open = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-follow-ups-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, 'AGENTS.md'), '# Demo\n\nSee [decisions](docs/context/decision-log.md).\n');
  put(join(root, context), '# Decisions\n');
  put(join(root, folder, 'brief.md'), `---\nfeature: x\ndecisions: ${JSON.stringify(decisions.filter(item => open || item.status !== 'open'), null, 2)}\n---\n# Brief\n\n## Goal\n\nText.\n`);
  const spec1 = `${folder}/specs/01-a.md`;
  put(join(root, spec1), '---\nid: 1\nstatus: in-review\n---\n# A\n\n## acceptance\n\n- It works. Check: the test passes.\n');
  put(join(root, `${folder}/specs/02-b.md`), `---\nid: 2\nstatus: ${spec2Done ? 'done' : 'in-review'}\n---\n# B\n`);
  const legacy = JSON.stringify({ schemaVersion: 1, kind: 'legacy', queuePath, statement: 'Accept it as it is.', statedAt: '2026-11-21T00:00:00Z', specs: [2], reason: 'Done before the gates.' });
  put(join(root, `${folder}/specs/legacy.json`), legacy);
  put(join(root, 'tests/a.test.ts'), 'test\n');
  const spec2 = { id: 2, file: '02-b.md', depends_on: [], mode: 'checkpoint', verification: { inputs: [] },
    ...(spec2Done ? { status: 'done', ownerAcceptance: { path: `${folder}/specs/legacy.json`, sha256: hash(legacy), legacy: true } } : { status: 'in-review' }) };
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'x', specs: [{ id: 1, file: '01-a.md', depends_on: [], status: 'in-review', mode: 'checkpoint',
    verification: { inputs: [{ path: `${folder}/brief.md`, kind: 'requirement' }, { path: spec1, kind: 'requirement' }, { path: 'tests/a.test.ts', kind: 'check' }],
      criteria: [{ id: 'spec-1-1', requirement: { path: spec1, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } }, spec2] }, null, 2));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
  if (owner) acceptFail(root); else review(root, reportPath);
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'review');
  const claim = spawnSync(process.execPath, [join(runtime, 'coordinator.mjs'), 'claim', '--queue', queuePath, '--session', 's1'], { cwd: root, env, encoding: 'utf8' });
  expect(claim.status, claim.stderr).toBe(0);
  return root;
}

const record = (root: string, ...args: string[]) => spawnSync(process.execPath, [join(runtime, 'follow-ups.mjs'), '--queue', queuePath, ...args], { cwd: root, env, encoding: 'utf8' });
const ledger = (root: string) => JSON.parse(readFileSync(join(root, ledgerPath), 'utf8'));
const writeLedger = (root: string, entries: unknown[]) => put(join(root, ledgerPath), JSON.stringify({ schemaVersion: 1, entries }, null, 2));
const questionIds = async (root: string) => {
  const { projectStatus } = await import(join(runtime, 'status.mjs'));
  const status = projectStatus({ root });
  return { ids: status.questions.map((item: { id: string }) => item.id), problems: status.problems };
};
const runClose = (root: string) => spawnSync(process.execPath, [join(runtime, 'close.mjs'), '--feature', 'x', '--session', 's1', '--context', context, '--root', root], { cwd: root, env, encoding: 'utf8' });
const commit = (root: string) => { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'docs: record follow-ups'); };

describe('follow-ups ledger', () => {
  it('[AC:close-prints-question] a refused close prints each open decision with its options, for the final message', () => {
    const root = fixture({ open: true });
    const brief = join(root, folder, 'brief.md');
    writeFileSync(brief, readFileSync(brief, 'utf8').replace(/"id": "d-open",\s+"status": "open",\s+"question": "Which\?"/, '"id": "d-open", "status": "open", "question": "What happens to old links?", "context": "Anyone can guess them.", "options": [{"value": "keep", "label": "Keep them"}, {"value": "off", "label": "Switch them off"}]'));
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'decided', by: 'd-open' }]);
    commit(root);
    const result = runClose(root);
    expect(result.status).toBe(2);
    const ask = result.stderr.split('end your final message with each question and its options')[1] ?? '';
    expect(ask).toContain('- What happens to old links? Anyone can guess them. Options: Keep them; Switch them off.');
    const [user, own] = ask.split('Handle these yourself first.');
    expect(user).toContain('Say also: answer before this branch is merged.');
    expect(own).toContain('- The error text names no file. (follow-up f2 on spec 1)');
    expect(own).not.toContain('f1');
    expect(ask).not.toContain('Which?');
  });

  it('[AC:r6-open-decision-holds] an open decision, or a brief that cannot be read, stops the close on its own', () => {
    const root = fixture({ open: true });
    for (const finding of ['f1', 'f2']) record(root, '--spec', '1', '--finding', finding, '--dismissed', 'Not a defect.', '--risk', 'none');
    commit(root);
    const held = runClose(root);
    expect(held.status).toBe(2);
    expect(held.stderr).toContain(`${folder}/brief.md has an open decision: d-open.`);
    expect(held.stderr.split('Only the user can answer the following.')[1]).toContain('- Which?');
    expect(held.stderr).not.toContain('Handle these yourself first.');
    const brief = join(root, folder, 'brief.md'), text = readFileSync(brief, 'utf8');
    writeFileSync(brief, text.replace('\n---\n# Brief', '\n# Brief')); commit(root);
    expect(runClose(root).stderr).toContain('Cannot check open decisions: Unclosed brief frontmatter');
    git(root, 'reset', '-q', '--hard', 'HEAD~1');
    writeFileSync(brief, text.replace('"status": "open"', '"status": "clarified", "answer": "keep"')); commit(root);
    expect(runClose(root).status).toBe(0);
  });

  it('[AC:r6-answer-asks-again] an answer that comes after --decided is a new question, until the change is built or the agent records that none is needed', async () => {
    const root = fixture({ open: true });
    record(root, '--spec', '1', '--finding', 'f2', '--dismissed', 'Not a defect.', '--risk', 'none');
    const asked = record(root, '--spec', '1', '--finding', 'f1', '--decided', 'd-open');
    expect(JSON.parse(asked.stdout).next).toContain('Commit the brief with only this decision added');
    commit(root);
    expect(runClose(root).stderr).toContain("It waits for the user's answer to d-open.");
    const brief = join(root, folder, 'brief.md');
    writeFileSync(brief, readFileSync(brief, 'utf8').replace('"status": "open"', '"status": "clarified", "answer": "switch them off"')); commit(root);
    expect((await questionIds(root)).ids).toEqual(['f1']);
    const answered = runClose(root);
    expect(answered.status).toBe(2);
    expect(answered.stderr).toContain('The user answered d-open: switch them off. When that asks for a change, append a fix spec');
    expect(answered.stderr).not.toContain('Only the user can answer');
    expect(record(root, '--spec', '1', '--finding', 'f1', '--decided', 'd-open').status).toBe(0);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toContain('Decided: spec 1 f1: The empty list case is not decided. | d-open: switch them off');
  });

  it('[AC:r6-answer-asks-again] a shelved decision without an answer in words leaves its finding a question', async () => {
    const root = fixture({ open: true });
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'decided', by: 'd-open' }]);
    const brief = join(root, folder, 'brief.md'), text = readFileSync(brief, 'utf8');
    for (const status of ['backlogged', 'discarded', 'clarified', 'pending']) {
      writeFileSync(brief, text.replace('"status": "open"', `"status": "${status}"`));
      expect((await questionIds(root)).ids).toContain('f1');
    }
    writeFileSync(brief, text.replace('"status": "open"', '"status": "backlogged", "answer": "Later, after the launch."'));
    expect((await questionIds(root)).ids).not.toContain('f1');
  });

  it('[AC:r6-every-finding-named] close names what became of each follow-up, and a spec cannot fix a finding of its own accepted review', () => {
    const root = fixture();
    const earlier = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    put(join(root, `${folder}/specs/review-0.report.json`), JSON.stringify({ ...earlier, verdict: 'FAIL', findings: [...firstFindings, followUp('f9', 'Any visitor can read the log.')] }));
    const own = record(root, '--spec', '1', '--finding', 'f1', '--fixed', '1');
    expect(own.status).toBe(2);
    expect(own.stderr).toContain('so spec 1 did not fix it');
    const silent = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', 'Was there before.');
    expect(silent.status).toBe(2);
    expect(silent.stderr).toContain('--dismissed needs --risk none|security|data-loss');
    const risky = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', 'Was there before.', '--risk', 'security');
    expect(risky.status).toBe(2);
    expect(risky.stderr).toContain('A security finding is not dismissed');
    expect(existsSync(join(root, ledgerPath))).toBe(false);
    record(root, '--spec', '1', '--finding', 'f1', '--dismissed', 'Was there before.', '--risk', 'none');
    record(root, '--spec', '1', '--finding', 'f2', '--fixed', '2');
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toContain('Dismissed: spec 1 f1: The empty list case is not decided. | Was there before.');
    expect(closed.stdout).toContain('Fixed: spec 1 f2: The error text names no file. | by spec 2');
    expect(closed.stdout).toContain('Open at review: spec 1 f9: Any visitor can read the log. | from an earlier review');
    expect(closed.stdout.match(/The empty list case/g)).toHaveLength(1);
  });

  it('[AC:spec-3-1] follow-ups.mjs records fixed, decided and dismissed entries and refuses what the accepted report or queue lacks', () => {
    const root = fixture();
    expect(record(root, '--spec', '1', '--finding', 'f1', '--fixed', '2').status).toBe(0);
    expect(record(root, '--spec', '1', '--finding', 'f2', '--decided', 'd-answered').status).toBe(0);
    let entries = ledger(root).entries;
    expect(ledger(root).schemaVersion).toBe(1);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ spec: 1, finding: 'f1', outcome: 'fixed' });
    expect(String(entries[0].by)).toBe('2');
    expect(entries[1]).toMatchObject({ spec: 1, finding: 'f2', outcome: 'decided', by: 'd-answered' });
    // A second answer for the same finding replaces the first.
    const dismissed = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', 'Not a defect: the list is never empty.', '--risk', 'none');
    expect(dismissed.status, dismissed.stderr).toBe(0);
    entries = ledger(root).entries;
    expect(entries).toHaveLength(2);
    expect(entries.find((entry: { finding: string }) => entry.finding === 'f1')).toMatchObject({ spec: 1, outcome: 'dismissed', reason: 'Not a defect: the list is never empty.' });

    const before = readFileSync(join(root, ledgerPath), 'utf8');
    const refusals: [string[], RegExp][] = [
      [['--spec', '9', '--finding', 'f1', '--dismissed', 'x', '--risk', 'none'], /spec 9/i],
      [['--spec', '2', '--finding', 'f1', '--dismissed', 'x', '--risk', 'none'], /accepted report/i],
      [['--spec', '1', '--finding', 'f9', '--dismissed', 'x', '--risk', 'none'], /f9/],
      [['--spec', '1', '--finding', 'f1', '--fixed', '9'], /9/],
      [['--spec', '1', '--finding', 'f1', '--decided', 'd-missing'], /d-missing/],
      [['--spec', '1', '--finding', 'f1', '--dismissed', '  ', '--risk', 'none'], /reason/i],
      [['--spec', '1', '--finding', 'f1'], /--fixed|--decided|--dismissed/],
      [['--spec', '1', '--finding', 'f1', '--fixed', '2', '--dismissed', 'x', '--risk', 'none'], /one of/i],
    ];
    for (const [args, message] of refusals) {
      const refused = record(root, ...args);
      expect(refused.status, args.join(' ')).toBe(2);
      expect(refused.stderr, args.join(' ')).toMatch(message);
    }
    expect(readFileSync(join(root, ledgerPath), 'utf8')).toBe(before);
  });

  it('[AC:spec-3-2] fixed by a done spec: no question; the other follow-up still is one', async () => {
    const root = fixture();
    expect((await questionIds(root)).ids).toEqual(['f1', 'f2']);
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'fixed', by: '2' }]);
    expect((await questionIds(root)).ids).toEqual(['f2']);
  });

  it('[AC:spec-3-2] fixed by a spec that is not done: still a question', async () => {
    const root = fixture({ spec2Done: false });
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'fixed', by: '2' }]);
    expect((await questionIds(root)).ids).toEqual(['f1', 'f2']);
  });

  it('[AC:spec-3-2] decided by an answered decision: no question; by an open or assigned one: still a question', async () => {
    const root = fixture({ open: true });
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'decided', by: 'd-answered' }, { spec: 1, finding: 'f2', outcome: 'decided', by: 'd-open' }]);
    expect((await questionIds(root)).ids).toEqual(['f2']);
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'decided', by: 'd-assigned' }]);
    expect((await questionIds(root)).ids).toEqual(['f1', 'f2']);
  });

  it('[AC:spec-3-2] dismissed with a reason: no question; with an empty reason: still a question', async () => {
    const root = fixture();
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'dismissed', reason: 'Not a defect.' }, { spec: 1, finding: 'f2', outcome: 'dismissed', reason: '' }]);
    expect((await questionIds(root)).ids).toEqual(['f2']);
  });

  it('[AC:spec-3-2] a malformed follow-ups.json is a problem naming the file, and every follow-up stays a question', async () => {
    const root = fixture();
    put(join(root, ledgerPath), '{ "schemaVersion": 1, "entries": [');
    const broken = await questionIds(root);
    expect(broken.ids).toEqual(['f1', 'f2']);
    expect(JSON.stringify(broken.problems)).toContain(ledgerPath);
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'won' }]);
    const wrong = await questionIds(root);
    expect(wrong.ids).toEqual(['f1', 'f2']);
    expect(JSON.stringify(wrong.problems)).toContain(ledgerPath);
  });

  it('[AC:spec-3-2] a malformed follow-ups.json makes gate check and close --feature name the file', () => {
    const root = fixture();
    put(join(root, ledgerPath), '{ "schemaVersion": 1, "entries": [');
    commit(root);
    const gate = spawnSync(process.execPath, [join(runtime, 'gate.mjs'), 'check', '--root', root], { cwd: root, env, encoding: 'utf8' });
    const gateText = `${gate.stdout}${gate.stderr}`;
    expect(gate.status).not.toBe(0);
    expect(gateText).toContain(`Joycraft gate: ${ledgerPath} does not parse`);
    expect(gateText).toContain(`Repair ${ledgerPath}`);
    expect(gateText).not.toContain('undefined');
    const closed = runClose(root);
    expect(closed.status).toBe(2);
    expect(closed.stderr).toContain(`Joycraft gate: ${ledgerPath} does not parse`);
    expect(closed.stderr).not.toContain('undefined');
    expect(existsSync(join(root, folder))).toBe(true);
  });

  it('[AC:spec-3-3] close refuses on exactly the unhandled follow-up, naming follow-ups.mjs, then archives with follow-ups.json once both are handled', () => {
    const root = fixture();
    expect(record(root, '--spec', '1', '--finding', 'f1', '--fixed', '2').status).toBe(0);
    commit(root);
    const refused = runClose(root);
    expect(refused.status).toBe(2);
    const lines = refused.stderr.split('\n').filter(line => line.includes('Status question'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('follow-up f2');
    expect(lines[0]).toContain('node .joycraft/runtime/follow-ups.mjs');
    expect(lines[0]).toContain('--finding f2');
    expect(existsSync(join(root, folder))).toBe(true);

    expect(record(root, '--spec', '1', '--finding', 'f2', '--decided', 'd-answered').status).toBe(0);
    commit(root);
    const ledgerBytes = readFileSync(join(root, ledgerPath));
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(existsSync(join(root, folder))).toBe(false);
    expect(readFileSync(join(root, 'docs/archive/x/feature/follow-ups.json')).equals(ledgerBytes)).toBe(true);
  });

  it('[AC:spec-3-4] a feature whose report holds old follow-ups closes once each is dismissed, with no report bytes changed', () => {
    const root = fixture();
    const reportBytes = readFileSync(join(root, reportPath));
    expect(runClose(root).status).toBe(2);
    for (const finding of ['f1', 'f2']) {
      const dismissed = record(root, '--spec', '1', '--finding', finding, '--dismissed', 'Bookkeeping from 1.10.0, not a defect.', '--risk', 'none');
      expect(dismissed.status, dismissed.stderr).toBe(0);
    }
    expect(readFileSync(join(root, reportPath)).equals(reportBytes)).toBe(true);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(readFileSync(join(root, 'docs/archive/x/feature/specs/review-1.report.json')).equals(reportBytes)).toBe(true);
  });

  it('[AC:spec-3-5] session end asks only the questions status lists and records each answer with follow-ups.mjs', () => {
    const skill = readFileSync(join(payload, '.agents/skills/joycraft-session-end/SKILL.md'), 'utf8').replace(/\s+/g, ' ');
    expect(skill).toMatch(/Ask the user only open decisions and status `questions`/);
    expect(skill).toContain('node .joycraft/runtime/follow-ups.mjs');
    expect(skill).toMatch(/decision in the brief[^.]*`--decided/);
    expect(skill).toMatch(/new spec[^.]*`--fixed[^.]*done/);
    expect(skill).toMatch(/"no"[^.]*`--dismissed[^.]*user's words/);
  });

  // Queue-stop fix 2: a reviewer follow-up whose recommended answer keeps the request never became a hold again.
  it('[AC:2.0-deferred-follow-up] --deferred keeps the follow-up for later: no question, no brief edit, listed by status and by close, which archives', async () => {
    const root = fixture();
    const brief = readFileSync(join(root, folder, 'brief.md'));
    for (const [finding, assumption] of [['f1', 'Assumed: an empty list prints only the header, as asked.'], ['f2', 'Assumed: keep the error text the user asked for.']]) {
      const deferred = record(root, '--spec', '1', '--finding', finding, '--deferred', assumption, '--risk', 'none');
      expect(deferred.status, deferred.stderr).toBe(0);
    }
    expect(ledger(root).entries[0]).toEqual({ spec: 1, finding: 'f1', outcome: 'deferred', report: hash(readFileSync(join(root, reportPath))), summary: 'The empty list case is not decided.', assumption: 'Assumed: an empty list prints only the header, as asked.', risk: 'none' });
    const refused = record(root, '--spec', '1', '--finding', 'f1', '--deferred', '  ', '--risk', 'none');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/assumption/);
    expect((await questionIds(root)).ids).toEqual([]);
    const { projectStatus } = await import(join(runtime, 'status.mjs'));
    expect(projectStatus({ root }).deferred).toEqual([
      { feature: 'x', specId: 1, finding: 'f1', summary: 'The empty list case is not decided.', assumption: 'Assumed: an empty list prints only the header, as asked.' },
      { feature: 'x', specId: 1, finding: 'f2', summary: 'The error text names no file.', assumption: 'Assumed: keep the error text the user asked for.' }]);
    expect(readFileSync(join(root, folder, 'brief.md')).equals(brief)).toBe(true);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    // The finding itself, straight after the first line, and in its count: a deferred risk cannot pass unread.
    const lines = closed.stdout.split('\n');
    expect(lines[0]).toContain('2 of 2 specs done (spec 2 accepted by the user without a PASS review; 2 follow-ups not fixed).');
    expect(lines.slice(1, 4)).toEqual(['Not fixed: spec 1 f1: The empty list case is not decided. | Assumed: an empty list prints only the header, as asked.',
      'Not fixed: spec 1 f2: The error text names no file. | Assumed: keep the error text the user asked for.',
      'Tell the user each "Not fixed" line, and each "Open at review" line that no later spec fixed. Ask before the push if one is a security or data-loss risk.']);
    expect(existsSync(join(root, folder))).toBe(false);
  });

  it('[AC:r5-notes-on-refusal] a refused archive commit still prints each finding that is not fixed', () => {
    const root = fixture();
    for (const finding of ['f1', 'f2']) expect(record(root, '--spec', '1', '--finding', finding, '--deferred', 'Assumed: as asked.', '--risk', 'none').status).toBe(0);
    commit(root);
    const hook = join(root, '.git/hooks/commit-msg');
    mkdirSync(join(root, '.git/hooks'), { recursive: true });
    writeFileSync(hook, '#!/bin/sh\necho "add a ticket number" >&2\nexit 1\n', { mode: 0o755 });
    const closed = runClose(root);
    expect(closed.status).toBe(1);
    expect(closed.stderr).toContain('do not close again');
    expect(closed.stderr).toContain('Not fixed: spec 1 f1: The empty list case is not decided.');
    expect(closed.stderr).toContain('Tell the user each "Not fixed" line');
  });

  it('[AC:r4-reopen-ledger] after a reopen the same ID is a new finding: it is asked, and close prints both', async () => {
    const root = fixture();
    for (const id of ['f1', 'f2']) record(root, '--spec', '1', '--finding', id, '--deferred', 'Assumed: later.', '--risk', 'none');
    put(join(root, 'tests/a.test.ts'), 'changed\n');
    commit(root);
    const reopened = spawnSync(process.execPath, [join(runtime, 'completion.mjs'), 'reopen', '--queue', queuePath, '--spec', '1', '--reason', 'the test changed'], { cwd: root, env, encoding: 'utf8' });
    expect(reopened.status, reopened.stderr).toBe(0);
    commit(root);
    review(root, `${folder}/specs/review-2.report.json`, [followUp('f1', 'Any visitor can read another customer\'s orders.')]);
    commit(root);
    expect((await questionIds(root)).ids).toEqual(['f1']);
    expect(runClose(root).status).toBe(2);
    record(root, '--spec', '1', '--finding', 'f1', '--deferred', 'Assumed: known.', '--risk', 'none');
    expect((await questionIds(root)).ids).toEqual([]);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    // The first review is from before the reopen: a fix since then is possible, so the line does not claim "Not fixed".
    expect(closed.stdout).toContain('Open at review: spec 1 f1: The empty list case is not decided.');
    expect(closed.stdout).toContain('1 follow-up not fixed');
    expect(closed.stdout).toContain('Not fixed: spec 1 f1: Any visitor can read another customer\'s orders.');
  });

  it('[AC:r4-owner-findings] close prints the findings of a FAIL review that the user accepted', () => {
    const root = fixture({ owner: true });
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toContain('Open at review: spec 1 b1: The total is always 0. | accepted by the user with the spec');
    expect(closed.stdout).toContain('Open at review: spec 1 f1: The log prints customer passwords.');
    expect(closed.stdout).not.toContain('Not fixed: ');
  });

  it('[AC:r4-crlf-text-auto] with `* text=auto` and Windows defaults no input counts as changed, and the printed repair still works', async () => {
    const root = fixture();
    for (const id of ['f1', 'f2']) record(root, '--spec', '1', '--finding', id, '--deferred', 'Assumed: later.', '--risk', 'none');
    put(join(root, '.gitattributes'), '* text=auto\n');
    commit(root);
    git(root, 'config', 'core.autocrlf', 'true'); git(root, 'config', 'core.eol', 'crlf');
    for (const place of [folder, 'tests']) { rmSync(join(root, place), { recursive: true }); git(root, 'checkout', '-q', '--', place); }
    await new Promise(done => setTimeout(done, 1100));
    git(root, 'status');
    expect(readFileSync(join(root, 'tests/a.test.ts'), 'utf8')).toBe('test\r\n');
    const { projectStatus } = await import(join(runtime, 'status.mjs'));
    expect(projectStatus({ root }).recheck).toBeUndefined();
    const { acceptedInputsChanged } = await import(join(runtime, 'completion.mjs'));
    expect(acceptedInputsChanged({ root, queuePath, queue: JSON.parse(readFileSync(join(root, queuePath), 'utf8')) })).toEqual([]);
    const stopped = runClose(root);
    expect(stopped.status).toBe(2);
    execFileSync('sh', ['-c', /Run (git rm .*), then close again/.exec(stopped.stderr)![1]], { cwd: root, env, stdio: 'ignore' });
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
  });

  it('[AC:r3-report-crlf] a Windows line-ending checkout is no change to a report, and the printed repair lets the feature close', async () => {
    const root = fixture();
    for (const id of ['f1', 'f2']) record(root, '--spec', '1', '--finding', id, '--deferred', 'Assumed: later.', '--risk', 'none');
    commit(root);
    rmSync(join(root, folder), { recursive: true });
    git(root, 'config', 'core.autocrlf', 'true');
    git(root, 'checkout', '-q', '--', folder);
    // Past Git's one-second racy window: the index now says every file is current.
    await new Promise(done => setTimeout(done, 1100));
    git(root, 'status');
    expect(readFileSync(join(root, reportPath), 'utf8')).toContain('\r\n');
    const { projectStatus } = await import(join(runtime, 'status.mjs'));
    expect(projectStatus({ root }).unreadReports).toEqual([]);
    const stopped = runClose(root);
    expect(stopped.status).toBe(2);
    execFileSync('sh', ['-c', /Run (git rm .*), then close again/.exec(stopped.stderr)![1]], { cwd: root, env, stdio: 'ignore' });
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
  });

  it('[AC:r3-other-report] a changed report of another feature is a note at close; the feature\'s own still stops it', () => {
    const root = fixture();
    for (const id of ['f1', 'f2']) record(root, '--spec', '1', '--finding', id, '--deferred', 'Assumed: later.', '--risk', 'none');
    const other = 'docs/features/y/specs';
    put(join(root, other, '01-a.md'), '---\nid: 1\nstatus: done\n---\n# A\n');
    put(join(root, other, 'r.json'), '{ "verdict": "PASS" }\n');
    put(join(root, other, '.joycraft-spec-queue.json'), JSON.stringify({ schemaVersion: 1, feature: 'y', specs: [{ id: 1, file: '01-a.md', status: 'done', mode: 'batch', depends_on: [], verification: { inputs: [] }, acceptedReport: { path: `${other}/r.json`, sha256: '0'.repeat(64) } }] }));
    commit(root);
    const good = readFileSync(join(root, reportPath));
    put(join(root, reportPath), JSON.stringify(JSON.parse(good.toString())));
    commit(root);
    const own = runClose(root);
    expect(own.status).toBe(2);
    expect(own.stderr).toContain('x spec 1\'s accepted report');
    expect(own.stderr).not.toContain('y spec 1');
    // The way out that the message names works for a report no commit can restore.
    expect(own.stderr).toContain('--as-is --owner-instruction');
    put(join(root, '.joycraft/local/attestation.json'), JSON.stringify({ schemaVersion: 1, phase: 'session-end', host: { sessionId: 's1', quiescent: true, activeWorkers: [], dependentWork: [] }, durableContext: { carried: true, references: [context] } }));
    const asIs = spawnSync(process.execPath, [join(runtime, 'archive.mjs'), 'archive', '--feature', 'x', '--phase', 'session-end', '--attestation', '.joycraft/local/attestation.json', '--as-is', '--owner-instruction', 'Archive it as it is.'], { cwd: root, env, encoding: 'utf8' });
    expect(asIs.status, asIs.stderr).toBe(0);
    writeFileSync(join(root, reportPath), good);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toMatch(/Note: another feature needs a look\. Joycraft gate: y spec 1's accepted report/);
  });

  it('[AC:security-not-deferred] a security or data-loss finding cannot be put off, and a risk must be named', () => {
    const root = fixture();
    const defer = (...risk: string[]) => record(root, '--spec', '1', '--finding', 'f1', '--deferred', 'Assumed: later.', ...risk);
    for (const risk of ['security', 'data-loss']) {
      const refused = defer('--risk', risk);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toMatch(/is not put off, wherever it came from\. Append a fix spec to this queue.*--fixed <spec>.*open brief decision/);
    }
    for (const risk of [[], ['--risk', 'low']]) {
      const refused = defer(...risk);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain('--deferred needs --risk none|security|data-loss');
    }
    expect(existsSync(join(root, ledgerPath))).toBe(false);
    // Nothing recorded, so the close still stops on the finding.
    expect(runClose(root).stderr).toContain('--fixed <spec> after a fix spec, always for a security or data-loss problem');
  });

  it('[AC:2.0-deferred-follow-up] close names the answers for an unhandled follow-up, and a dirty tree says the queue covers its own local commits', () => {
    const root = fixture();
    const refused = runClose(root);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('--deferred <assumption> --risk none when it is outside the spec or its recommended answer keeps the user\'s request (no question)');
    put(join(root, 'src/new.js'), 'x\n');
    const dirty = runClose(root);
    expect(dirty.stderr).toContain('The approved queue covers local commits of its own files: commit them by file name on the feature branch, with no question.');
  });

  it('allows explicit owner false-positive dismissal of security and data-loss findings with a substantive reason, while still refusing missing flag, deferral, or trivial reasons', async () => {
    const root = fixture();

    // Without --owner-false-positive, security and data-loss dismissals remain refused.
    for (const risk of ['security', 'data-loss']) {
      const bare = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', 'Confirmed false positive: input is validated upstream in parser.ts.', '--risk', risk);
      expect(bare.status, risk).toBe(2);
      expect(bare.stderr, risk).toContain(`A ${risk} finding is not dismissed`);
      expect(bare.stderr, risk).toContain('--owner-false-positive');
    }

    // Deferring a security/data-loss finding is never allowed, even with --owner-false-positive.
    const badDefer = record(root, '--spec', '1', '--finding', 'f1', '--deferred', 'Assumed safe for now.', '--risk', 'security', '--owner-false-positive');
    expect(badDefer.status).toBe(2);
    expect(badDefer.stderr).toMatch(/--owner-false-positive.*--dismissed/i);

    // Empty or trivial reasons are refused for owner false-positive dismissal.
    for (const weak of ['', '   ', 'ok', 'false positive', 'not a bug']) {
      const badReason = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', weak, '--risk', 'security', '--owner-false-positive');
      expect(badReason.status, JSON.stringify(weak)).toBe(2);
      expect(badReason.stderr, JSON.stringify(weak)).toMatch(/substantive reason|nonempty reason/i);
    }

    // A hand-edited ledger entry dismissing a security finding without owner false-positive metadata does not clear status questions.
    writeLedger(root, [{ spec: 1, finding: 'f1', outcome: 'dismissed', risk: 'security', reason: 'Unflagged security dismissal should not clear.' }]);
    expect((await questionIds(root)).ids).toEqual(['f1', 'f2']);

    // Explicit owner false-positive dismissal with a substantive reason succeeds and records audit fields.
    const secReason = 'Owner confirmed false positive: path is already canonicalized and confined by relativePath().';
    const dlReason = 'Owner confirmed false positive: write uses atomic temp-file rename with no partial overwrite.';
    const okSec = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', secReason, '--risk', 'security', '--owner-false-positive');
    expect(okSec.status, okSec.stderr).toBe(0);
    const okDl = record(root, '--spec', '1', '--finding', 'f2', '--dismissed', dlReason, '--risk', 'data-loss', '--owner-false-positive');
    expect(okDl.status, okDl.stderr).toBe(0);

    const entries = ledger(root).entries;
    expect(entries.find((entry: { finding: string }) => entry.finding === 'f1')).toMatchObject({
      spec: 1,
      finding: 'f1',
      outcome: 'dismissed',
      risk: 'security',
      classification: 'false-positive',
      dismissedBy: 'owner',
      reason: secReason,
    });
    expect(entries.find((entry: { finding: string }) => entry.finding === 'f2')).toMatchObject({
      spec: 1,
      finding: 'f2',
      outcome: 'dismissed',
      risk: 'data-loss',
      classification: 'false-positive',
      dismissedBy: 'owner',
      reason: dlReason,
    });

    expect((await questionIds(root)).ids).toEqual([]);
    commit(root);
    const closed = runClose(root);
    expect(closed.status, closed.stderr).toBe(0);
    expect(closed.stdout).toContain(`Dismissed: spec 1 f1: The empty list case is not decided. | ${secReason}`);
    expect(closed.stdout).toContain(`Dismissed: spec 1 f2: The error text names no file. | ${dlReason}`);
  });

  it('refuses bundled or reused reasons for security and data-loss owner false-positive dismissals', async () => {
    const root = fixture();

    // Bundled cross-finding phrases are refused for both security and data-loss.
    const bundled = [
      'Same logic as f1: owner dismissed the earlier objection.',
      'Covered by previous dismissal of f1 in review.',
      'See above: owner said not to wait on this.',
    ];
    for (const reason of bundled) {
      for (const risk of ['security', 'data-loss']) {
        const res = record(root, '--spec', '1', '--finding', 'f2', '--dismissed', reason, '--risk', risk, '--owner-false-positive');
        expect(res.status, `${risk}: ${reason}`).toBe(2);
        expect(res.stderr, `${risk}: ${reason}`).toContain('finding-specific owner false-positive reason');
      }
    }

    // Reusing the exact normalized reason from sibling f1 (even when f1 was --risk none) is refused for f2 --risk data-loss.
    const sharedReason = 'Owner confirmed not applicable to this path in review.';
    const f1None = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', sharedReason, '--risk', 'none');
    expect(f1None.status, f1None.stderr).toBe(0);
    const f2Reuse = record(root, '--spec', '1', '--finding', 'f2', '--dismissed', '  owner confirmed   not applicable to this path in review. ', '--risk', 'data-loss', '--owner-false-positive');
    expect(f2Reuse.status).toBe(2);
    expect(f2Reuse.stderr).toContain('"f1" already used that reason');

    // Re-recording the same finding (f1) with its own reason remains idempotent.
    const f1Again = record(root, '--spec', '1', '--finding', 'f1', '--dismissed', sharedReason, '--risk', 'security', '--owner-false-positive');
    expect(f1Again.status, f1Again.stderr).toBe(0);

    // Distinct finding-specific reasons on f1 and f2 succeed.
    const f2Distinct = record(root, '--spec', '1', '--finding', 'f2', '--dismissed', 'Owner confirmed write uses atomic temp-file rename with no data loss.', '--risk', 'data-loss', '--owner-false-positive');
    expect(f2Distinct.status, f2Distinct.stderr).toBe(0);
    expect((await questionIds(root)).ids).toEqual([]);
  });
});
