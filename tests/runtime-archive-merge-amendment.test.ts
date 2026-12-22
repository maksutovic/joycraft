import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Bugfix: docs/bugfixes/archive/merge-commit-brief-amendment.md
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'archive.mjs');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const hash = (body: string) => createHash('sha256').update(Buffer.from(body)).digest('hex');

const source = 'docs/features/f';
const brief = `${source}/brief.md`;
const header = '---\ndecisions: [{"id":"D1","status":"clarified","answer":"yes"}]\n---\n';
const v1 = `${header}# Brief v1\n`, v2 = `${header}# Brief v2\n`, v3 = `${header}# Brief v3\n`;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** main lacks the brief; the feature branch adds it (accepted) and amends it once. */
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-archive-merge-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  put(join(root, 'README.md'), 'x\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'init');
  git(root, 'checkout', '-q', '-b', 'feature');
  put(join(root, brief), v1);
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'accepted brief');
  const accepted = git(root, 'rev-parse', 'HEAD');
  put(join(root, brief), v2);
  git(root, 'commit', '-q', '-am', 'amend brief');
  const amendment = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', 'main');
  put(join(root, 'other.txt'), 'main moved on\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'main work');
  return { root, accepted, amendment };
}

function writeRecord(root: string, amendments: Array<{ commit: string; from: string | null; to: string | null }>) {
  const digest = (body: string | null) => body === null ? null : hash(body);
  put(join(root, source, 'brief-amendments.json'), JSON.stringify({ schemaVersion: 1, kind: 'joycraft-brief-amendments', brief,
    amendments: amendments.map(({ commit, from, to }) => ({ commit, fromSha256: digest(from), toSha256: digest(to), decisions: ['D1'], summary: 'Owner-directed change.' })) }));
}

describe('archive brief amendments across a merge commit', () => {
  it('[AC:merge-keeps-parent-brief] a --no-ff merge into a main without the brief needs no amendment record', async () => {
    const { root, accepted, amendment } = fixture();
    git(root, 'merge', '-q', '--no-ff', '-m', 'merge feature', 'feature');
    const merge = git(root, 'rev-parse', 'HEAD');
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }]);
    const { historicalRequirement } = await import(runtime);
    const record = historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    expect(record.acceptedCommit).toBe(accepted);
    expect(record.laterCommits).toEqual([amendment, merge]);
    expect(record.amendments.map((item: { commit: string }) => item.commit)).toEqual([amendment]);
  });

  it('[AC:merge-changes-brief] a merge whose brief differs from every parent still needs its own record', async () => {
    const { root, amendment } = fixture();
    git(root, 'merge', '-q', '--no-ff', '--no-commit', 'feature');
    put(join(root, brief), v3);
    git(root, 'add', brief); git(root, 'commit', '-q', '-m', 'merge feature with an edit');
    const merge = git(root, 'rev-parse', 'HEAD');
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }]);
    const { historicalRequirement } = await import(runtime);
    const check = () => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    expect(check).toThrow(`commit ${merge} has no single amendment record`);
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }, { commit: merge, from: '', to: v3 }]);
    expect(check).toThrow(`Brief amendment ${merge} does not match its commit's brief bytes`);
  });

  // Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/05-amendment-message.md
  it('[AC:spec-5-1] a missing amendment record names each later commit with its hashes and the reference that shows the record', async () => {
    const { root, amendment } = fixture();
    git(root, 'checkout', '-q', 'feature');
    const { historicalRequirement } = await import(runtime);
    const check = () => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    const entry = `${amendment} (fromSha256 ${hash(v1)}, toSha256 ${hash(v2)})`;
    expect(check).toThrow(`no ${source}/brief-amendments.json records its amendments; add one entry for each later brief commit, with the answered owner decision that authorized it, as .joycraft/references/archive.md shows for brief-amendments.json: ${entry})`);
    put(join(root, source, 'brief-amendments.json'), JSON.stringify({ schemaVersion: 1, kind: 'joycraft-brief-amendments', brief, amendments: [] }));
    expect(check).toThrow(`commit ${amendment} has no single amendment record; add one entry with the answered owner decision that authorized it, as .joycraft/references/archive.md shows for brief-amendments.json: ${entry})`);
    // The named hashes are the ones the record must carry.
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }]);
    expect(check().amendments.map((item: { commit: string }) => item.commit)).toEqual([amendment]);
  });

  // Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/06-amendment-absent-brief.md
  it('[AC:spec-6-1] a commit whose first parent has no brief is named with fromSha256 null, and a record with null passes', async () => {
    const { root, amendment } = fixture();
    git(root, 'merge', '-q', '--no-ff', '--no-commit', 'feature');
    put(join(root, brief), v3);
    git(root, 'add', brief); git(root, 'commit', '-q', '-m', 'merge feature with an edit');
    const merge = git(root, 'rev-parse', 'HEAD');
    const { historicalRequirement } = await import(runtime);
    const check = () => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }]);
    expect(check).toThrow(`${merge} (fromSha256 null, toSha256 ${hash(v3)})`);
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }, { commit: merge, from: '', to: v3 }]);
    expect(check).toThrow(`Brief amendment ${merge} does not match its commit's brief bytes`);
    writeRecord(root, [{ commit: amendment, from: v1, to: v2 }, { commit: merge, from: null, to: v3 }]);
    expect(check().amendments).toEqual([
      { commit: amendment, fromSha256: hash(v1), toSha256: hash(v2), decisions: ['D1'], summary: 'Owner-directed change.' },
      { commit: merge, fromSha256: null, toSha256: hash(v3), decisions: ['D1'], summary: 'Owner-directed change.' },
    ]);
  });

  it('[AC:spec-6-2] with two later brief commits and no record, the refusal names both in commit order joined by "; "', async () => {
    const { root, amendment } = fixture();
    git(root, 'checkout', '-q', 'feature');
    put(join(root, brief), v3);
    git(root, 'commit', '-q', '-am', 'amend brief again');
    const second = git(root, 'rev-parse', 'HEAD');
    const { historicalRequirement } = await import(runtime);
    const check = () => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    expect(check).toThrow(`: ${amendment} (fromSha256 ${hash(v1)}, toSha256 ${hash(v2)}); ${second} (fromSha256 ${hash(v2)}, toSha256 ${hash(v3)}))`);
  });

  it('[AC:decision-commits-need-no-record] a commit that only adds or answers a decision needs no record; a changed answer or changed text does', async () => {
    const { root, accepted } = fixture();
    git(root, 'checkout', '-q', '-B', 'work', accepted);
    const { historicalRequirement } = await import(runtime);
    const check = () => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes);
    const d1 = { id: 'D1', status: 'clarified', answer: 'yes' }, open = { id: 'D2', status: 'open', question: 'Links?', answer: null };
    const write = (records: unknown[], body = '# Brief v1\n') => { put(join(root, brief), `---\ndecisions: ${JSON.stringify(records, null, 2)}\n---\n${body}`); git(root, 'commit', '-q', '-am', 'brief'); };
    write([d1, open]);
    expect(check().amendments).toEqual([]);
    write([d1, { ...open, status: 'clarified', answer: 'limited' }]);
    expect(check().amendments).toEqual([]);
    expect(check().laterCommits).toHaveLength(2);
    const no = { id: 'D3', status: 'discarded', question: 'E-mail it too?', answer: null }, both = [d1, { ...open, status: 'clarified', answer: 'limited' }];
    write([...both, no]);
    expect(check().amendments).toEqual([]);
    // Each of these changes what the user already settled, so each needs a record: a "no" and a doubled ID too.
    const settled = git(root, 'rev-parse', 'HEAD');
    for (const [records, body] of [[[...both, { ...no, status: 'clarified', answer: 'yes' }]], [[{ ...d1, answer: 'no' }, ...both, no]], [[d1, { ...open, status: 'clarified', answer: 'offline' }]], [[d1]], [[d1, { ...open, status: 'clarified', answer: 'limited' }], '# Brief v2\n']] as [unknown[], string?][]) {
      write(records, body);
      expect(check).toThrow('add one entry for each later brief commit');
      git(root, 'reset', '-q', '--hard', settled);
    }
  });

  it('[AC:decision-commits-need-no-record] a brief with no decisions list can gain one', async () => {
    const { root, accepted } = fixture();
    git(root, 'checkout', '-q', '-B', 'work', accepted);
    const plain = '---\nfeature: f\n---\n# Brief\ndecisions: none yet\n';
    put(join(root, brief), plain); git(root, 'commit', '-q', '-am', 'plain');
    put(join(root, brief), plain.replace('feature: f\n', 'feature: f\ndecisions: [{"id":"D2","status":"open","question":"Links?"}]\n')); git(root, 'commit', '-q', '-am', 'question');
    const { historicalRequirement } = await import(runtime);
    expect(historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(plain) }, (bytes: Buffer) => bytes).amendments).toEqual([]);
  });

  it('[AC:r6-squash] after a squash merge dropped the accepted brief, the refusal names the way out', async () => {
    const { root, accepted } = fixture();
    git(root, 'checkout', '-q', '-B', 'work', accepted);
    put(join(root, brief), '# Brief, changed\n'); git(root, 'commit', '-q', '-am', 'changed');
    git(root, 'checkout', '-q', '--orphan', 'squashed'); git(root, 'commit', '-q', '-m', 'feat: x (#1)');
    const { historicalRequirement } = await import(runtime);
    expect(() => historicalRequirement(root, source, { path: brief, kind: 'requirement', sha256: hash(v1) }, (bytes: Buffer) => bytes)).toThrow(/A squash merge .* --as-is/);
  });
});
