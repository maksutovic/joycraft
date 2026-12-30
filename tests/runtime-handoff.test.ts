import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const folder = 'docs/features/parts';
const queue = `${folder}/specs/.joycraft-spec-queue.json`;
const context = 'docs/context/parts.md';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

// Two independent reviews share one requirement. Their executable inputs differ.
function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-handoff-')));
  roots.push(root);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }).trim();
  const put = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const run = (tool: string, ...args: string[]) => {
    const result = spawnSync(process.execPath, [join(runtime, tool + '.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  put('.gitignore', '.joycraft/local/\n');
  put('AGENTS.md', '# Parts\n\nSee [parts](docs/context/parts.md).\n');
  put(context, '# Parts\n');
  put(`${folder}/brief.md`, '# Parts\n\n## Range\n\nTwo items.\n\n## Notes\n\nDraft.\n');
  const specs = [1, 2].map(id => {
    const file = `0${id}-part.md`;
    const path = `${folder}/specs/${file}`;
    put(path, `---\nid: ${id}\nstatus: in-review\n---\n# Part ${id}\n\n## acceptance\n\n- Return the part number.\n`);
    put(`part${id}.js`, `module.exports = ${id};\n`);
    put(`check${id}.js`, `require('node:assert').equal(require('./part${id}'), ${id});\n`);
    return { id, file, status: 'in-review', mode: 'batch', depends_on: [],
      verification: { inputs: [
        { path, kind: 'requirement' }, { path: `${folder}/brief.md`, kind: 'requirement', scope: { anchors: ['range'] } },
        { path: `part${id}.js`, kind: 'code' }, { path: `check${id}.js`, kind: 'check' },
        { path: `old${id}.js`, kind: 'fixture', state: 'absent' },
      ], criteria: [{ id: 'part', requirement: { path, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } };
  });
  put(queue, JSON.stringify({ schemaVersion: 1, feature: 'parts', specs }));
  git('add', '-A');
  git('commit', '-qm', 'build');
  for (const id of ['1', '2']) {
    const subject = JSON.parse(run('completion', 'snapshot', '--queue', queue, '--spec', id, '--out', `.joycraft/local/subject-${id}.json`));
    const report = `${folder}/specs/review-${id}.report.json`;
    const path = `${folder}/reviews/part${id}.log`;
    const argv = ['node', `check${id}.js`];
    const receipt = JSON.parse(run('evidence', 'run', '--receipt', path, '--', ...argv));
    expect(receipt.command.exitCode).toBe(0);
    put(report, JSON.stringify({ schemaVersion: 1, subject, implementerSessionId: 'builder',
      reviewer: { sessionId: 'reviewer', independent: true, scopeReviewed: true }, createdAt: new Date().toISOString(),
      verdict: 'PASS', unresolved: [], flows: [{ id: 'part', subjectIdentity: subject.identity, criteria: ['part'],
        representativeInput: id, expected: 'Return the part number', limits: ['Fixture only'],
        observations: [{ kind: 'runtime', method: 'test', result: 'PASS', actual: `Returned ${id}`, command: receipt.command,
          receipts: [{ path, sha256: createHash('sha256').update(readFileSync(join(root, path))).digest('hex') }] }] }] }));
    run('completion', 'finalize-review', '--queue', queue, '--spec', id, '--report', report);
  }
  git('add', '-A');
  git('commit', '-qm', 'review');
  return { root, put, run, git, status: () => JSON.parse(run('status', '--queue', queue)) };
}

it('[AC:handoff] reports exact changed and unavailable paths without reopening, including absence and scoped requirements', () => {
  const { root, put, status, git } = project();
  const accepted = readFileSync(join(root, queue), 'utf8');
  expect(status().recheck ?? []).toEqual([]);
  put('notes.txt', 'unrelated');
  put('part1.js', 'changed');
  put('part1.js', 'module.exports = 1;\n');
  put(`${folder}/brief.md`, '# Parts\n\n## Range\n\nTwo items.\n\n## Notes\n\nFinal.\n');
  expect(status().recheck ?? []).toEqual([]);
  put('old1.js', 'resurrected');
  put('part1.js', 'module.exports = 0;\n');
  rmSync(join(root, 'check1.js'));
  const before = git('status', '--porcelain');
  const report = status();
  expect(report.recheck).toEqual([expect.objectContaining({
    feature: 'parts', specId: 1, paths: ['old1.js', 'part1.js'], unavailable: ['check1.js'], next: expect.stringMatching(/rerun/i),
  })]);
  expect(report.features[0].specs.map((s: { queue: string }) => s.queue)).toEqual(['done', 'done']);
  expect(readFileSync(join(root, queue), 'utf8')).toBe(accepted);
  expect(git('status', '--porcelain')).toBe(before);
  put(`${folder}/brief.md`, '# Parts\n\n## Range\n\nThree items.\n');
  expect(status().recheck[1].paths).toEqual([`${folder}/brief.md`]);
  put(`${folder}/specs/review-1.report.json`, '{}');
  const missing = status();
  expect(missing.unreadReports).toHaveLength(1);
  expect(missing.readyToArchive).toEqual([]);
  expect(missing.notReadyToArchive[0].blockers).toEqual([`spec 1's accepted report ${folder}/specs/review-1.report.json is changed`]);
  expect(missing.recheck[0].unavailable).toEqual([`${folder}/specs/review-1.report.json`]);
});

it('[AC:handoff] a shared brief that cannot be read preserves both rechecks and leaves archive readiness unknown', () => {
  const { root, put, status, git } = project();
  const brief = `${folder}/brief.md`;
  const file = join(root, brief);
  const original = readFileSync(file, 'utf8');
  const accepted = readFileSync(join(root, queue), 'utf8');
  put('part1.js', 'changed');
  put('copy.md', original);
  rmSync(file);
  for (const replace of [
    () => mkdirSync(file),
    () => symlinkSync(join(root, 'copy.md'), file),
    () => symlinkSync(join(root, 'missing.md'), file),
    () => symlinkSync(join(root, folder), file, 'dir'),
    () => {}, // missing
  ]) {
    replace();
    const before = git('status', '--porcelain');
    const report = status();
    expect(report.recheck).toEqual([
      expect.objectContaining({ specId: 1, paths: ['part1.js'], unavailable: [brief] }),
      expect.objectContaining({ specId: 2, paths: [], unavailable: [brief] }),
    ]);
    expect(report.readyToArchive).toEqual([]);
    expect(report.unreadDecisions).toMatchObject([{ feature: 'parts', path: brief }]);
    expect(readFileSync(join(root, queue), 'utf8')).toBe(accepted);
    expect(git('status', '--porcelain')).toBe(before);
    rmSync(file, { recursive: true, force: true });
  }
  put(brief, original);
  const restored = status();
  expect(restored.readyToArchive).toEqual([{ feature: 'parts', folder, openDecisions: [] }]);
  expect(restored.recheck).toMatchObject([{ specId: 1, paths: ['part1.js'], unavailable: [] }]);
});

it('[AC:handoff] distinguishes invalid decisions from an open decision in a readable brief', () => {
  const { root, put, status } = project();
  const brief = `${folder}/brief.md`;
  const body = readFileSync(join(root, brief), 'utf8');
  for (const decisions of ['[invalid]', '[{"status":"open"}]']) {
    put(brief, `---\ndecisions: ${decisions}\n---\n${body}`);
    const invalid = status();
    expect(invalid.readyToArchive).toEqual([]);
    expect(invalid.unreadDecisions).toMatchObject([{ feature: 'parts', path: brief, reason: expect.stringMatching(/decision/i) }]);
    expect(invalid.recheck).toMatchObject([{ specId: 1, paths: [brief] }, { specId: 2, paths: [brief] }]);
  }
  put(brief, '---\ndecisions: [\n');
  expect(status().readyToArchive).toEqual([]);
  put(brief, `---\ndecisions: [{"id":"D1","status":"open"}]\n---\n${body}`);
  const valid = status();
  // 2.0 (Neon S5): an open decision blocks the archive, so the feature is not ready; it is listed with its blockers.
  expect(valid.readyToArchive).toEqual([]);
  expect(valid.notReadyToArchive).toEqual([{ feature: 'parts', folder, openDecisions: ['D1'], blockers: ['open decision D1'] }]);
  expect(valid.unreadDecisions ?? []).toEqual([]);
});

it('[AC:targeted] [AC:handoff] close identifies the affected spec and path without making byte drift a veto', () => {
  const { run, put, git, status } = project();
  put('check2.js', '// edited check\n');
  git('commit', '-qam', 'edit one check');
  expect(status().recheck).toEqual([expect.objectContaining({ specId: 2, paths: ['check2.js'] })]);
  const out = run('close', '--feature', 'parts', '--session', 'fixture', '--context', context);
  expect(out).toContain('2 of 2 specs done');
  expect(out).toMatch(/Recheck.*spec 2.*check2\.js/i);
  expect(out).not.toMatch(/Recheck.*spec 1/i);
  expect(git('status', '--porcelain')).toBe('');
});

it('[AC:closure] never takes the recorded-job shortcut for a promoted feature, even with --accept', () => {
  const { root, git, put } = project();
  put(`${folder}/brief.md`, '# Parts\n\n## Done when\n\n- Check part one. test: check1.js\n\nLook: not needed: library code\n');
  const before = readFileSync(join(root, queue), 'utf8');
  const head = git('rev-parse', 'HEAD');
  const refuse = (args: string[]) => {
    const result = spawnSync(process.execPath, [join(runtime, 'close.mjs'), 'parts', '-m', 'feat: skipped', ...args], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('--feature parts');
    expect(git('rev-parse', 'HEAD')).toBe(head);
  };
  refuse([]);
  refuse(['--accept']);
  expect(readFileSync(join(root, queue), 'utf8')).toBe(before);
  rmSync(join(root, queue));
  refuse(['--accept']);
  git('add', '--', queue);
  refuse(['--accept']);
  expect(git('diff', '--cached', '--name-only')).toBe(queue);
});
