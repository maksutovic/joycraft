import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { openLine, standing } from '../payload/.joycraft/runtime/standing.mjs';

const command = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'standing.mjs');
const PAGE = 'docs/context/promises.md';
const page = (rows: string[], after = '') => `# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n${rows.join('\n')}\n${after}`;
const agreed = (line: string) => `\n## Agreed changes\n\n- 2026-12-22 ${line}\n`;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const git = (root: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const commit = (root: string, files: Record<string, string>) => { for (const [file, body] of Object.entries(files)) put(root, file, body); git(root, 'add', '-A'); git(root, 'commit', '-q', '--allow-empty', '-m', 'work'); };
function project(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-standing-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, files);
  return root;
}
const stops = (root: string, options = {}): string[] => standing({ root, today: '2026-12-22', ...options }).stop;

describe('the standing check runs the promises page', () => {
  it('is quiet when every check passes', () => {
    expect(standing({ root: project({ [PAGE]: page(['| Fast | `true` | Users wait |']) }) })).toEqual({ stop: [], open: [], look: [] });
  });

  it('is red when a check fails, runs out of time, cannot run or is missing', () => {
    const root = project({ [PAGE]: page(['| Fails | `echo runs: 6 calls; exit 1` | x |', '| Hangs | `sleep 30` | x |', '| Gone | `no-such-tool-here` | x |', '| Empty | later | x |']) });
    const found = stops(root, { timeout: 0.5 });
    expect(found).toHaveLength(4);
    expect(found[0]).toContain(`${PAGE}:5 Fails`);
    expect(found[0]).toContain('runs: 6 calls');
    expect(found[1]).toMatch(/Hangs \(Timed out/);
    expect(found[2]).toMatch(/Gone \(Command not found/);
    expect(found[3]).toMatch(/"Empty" has no command/);
  });

  it('leaves a known problem open until its date, then is red', () => {
    const root = project({ [PAGE]: page(['| Reports are fast | `false` | Known problem until 2026-12-31: "after the demo" |']) });
    expect(standing({ root, today: '2026-12-31' })).toMatchObject({ stop: [], open: [expect.stringContaining('until 2026-12-31')] });
    expect(stops(root, { today: '2027-01-01' })).toEqual([expect.stringContaining('overdue since 2026-12-31')]);
    put(root, PAGE, page(['| Reports are fast | `false` | Known problem until 2026-12-31 |']));
    expect(stops(root)).toEqual([expect.stringContaining("needs the user's words")]);
    commit(root, { [PAGE]: page(['| Reports are fast | `true` | Known problem until 2026-12-31: "after the demo" |'], agreed('Reports are fast: "yes"')) });
    expect(standing({ root, today: '2026-12-22' })).toMatchObject({ stop: [], open: [expect.stringContaining('It passes again')] });
  });

  it('gives one line about known problems for the start of a session', () => {
    const root = project({ [PAGE]: page(['| B is fast. | `false` | Known problem until 2027-02-01: "later" |', '| A is fast | `false` | Known problem until 2027-01-05: "later" |', '| C | `true` | x |']) });
    expect(openLine(root, '2026-12-22')).toBe('2 known problems, first: A is fast (until 2027-01-05). Say "fix it" or "leave it until <date>".');
    expect(openLine(root, '2027-01-06')).toContain('overdue since 2027-01-05');
    expect(openLine(project({ [PAGE]: page(['| C | `true` | x |']) }), '2026-12-22')).toBeNull();
    expect(openLine(project({ 'README.md': 'x' }), '2026-12-22')).toBeNull();
  });
});

describe('the standing check sees a loosened check', () => {
  it('is red when a row left the page, also many commits later, until the page holds the user\'s words', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |', '| Safe | `exit 0` | x |']) });
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |']) });
    commit(root, { 'a.txt': '1' });
    commit(root, { 'a.txt': '2' });
    expect(stops(root)).toEqual([expect.stringContaining('`true` for "Fast" was changed or removed')]);
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |'], agreed('Fast: agreed')) });
    expect(stops(root)).toHaveLength(1);
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |'], agreed('Fast: "drop it, that page is gone"')) });
    expect(stops(root)).toEqual([]);
  });

  it('sees a change that is not committed yet, and one yes covers one change', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    put(root, PAGE, page(['| Fast | `true \\|\\| true` | x |']));
    expect(stops(root)).toHaveLength(1);
    commit(root, { [PAGE]: page(['| Fast | `true ; true` | x |'], agreed('Fast: "fine"')) });
    commit(root, { [PAGE]: page(['| Fast | `true ; true ; true` | x |'], agreed('Fast: "fine"')) });
    expect(stops(root)).toHaveLength(1);
  });

  it('is red when the whole page is deleted', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    rmSync(join(root, PAGE));
    commit(root, {});
    expect(stops(root)).toHaveLength(1);
  });

  it('is quiet when rows are added, reworded or moved', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |', '| Safe | `exit 0` | x |']) });
    commit(root, { [PAGE]: page(['| Safe always | `exit 0` | y |', '| New | `exit 0 ; true` | x |', '| Fast | `true` | x |']) });
    expect(stops(root)).toEqual([]);
  });

  it('names a check file whose earlier version fails on today\'s code, and does not stop for it', () => {
    const check = (most: number) => `import { readFileSync } from 'node:fs';\nif (Number(readFileSync('calls.txt', 'utf8')) > ${most}) { console.log('wrong: too many calls'); process.exit(1); }\n`;
    const root = project({ [PAGE]: page(['| Few calls | `node test/calls.mjs` | x |']), 'test/calls.mjs': check(2), 'calls.txt': '1' });
    commit(root, { 'calls.txt': '5', 'test/calls.mjs': check(9) });
    const { stop, look } = standing({ root });
    expect(stop).toEqual([]);
    expect(look).toEqual([expect.stringMatching(/^test\/calls\.mjs changed, and its version from [0-9a-f]{8} fails[^]*user's words\.\n {4}wrong: too many calls$/)]);
    expect(readdirSync(join(root, 'test'))).toEqual(['calls.mjs']);
    expect(spawnSync('node', [command], { cwd: root, encoding: 'utf8' })).toMatchObject({ status: 0, stdout: expect.stringContaining('Look at:') });
    // A stricter check, or one whose earlier version still passes, is not named.
    commit(root, { 'calls.txt': '1', 'test/calls.mjs': check(1) });
    expect(standing({ root }).look).toEqual([]);
  });

  it('says so when it cannot see the history', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    commit(root, { 'a.txt': '1' });
    const clone = realpathSync(mkdtempSync(join(tmpdir(), 'jc-standing-')));
    dirs.push(clone);
    git(clone, 'clone', '-q', '--depth', '1', `file://${root}`, '.');
    expect(stops(clone)).toEqual([expect.stringContaining('no history')]);
    expect(stops(root, { base: 'no-such-commit' })).toEqual([expect.stringContaining('no-such-commit')]);
  });
});

describe('the standing check reads the paperwork', () => {
  const spec = (status: string, body = '') => `---\nstatus: ${status}\n---\n# Spec\n${body}`;
  const folder = 'docs/features/2026-12-01-speed';

  it('is red when a spec says done and no queue lists it', () => {
    const root = project({ [`${folder}/specs/01-a.md`]: spec('done'), [`${folder}/specs/02-b.md`]: spec('todo'), [`${folder}/specs/03-c.md`]: spec('done') });
    expect(stops(root)).toEqual([expect.stringContaining(`${folder}/specs: done, but no review is on record: 01-a.md, 03-c.md.`)]);
  });

  it('is red when a brief states a limit that nothing keeps', () => {
    const root = project({ 'README.md': 'x' });
    const red = (line: string, more: Record<string, string> = {}) => {
      put(root, `${folder}/brief.md`, `---\noption: under 9 s\n---\n# Speed\n\n${line}\n\n\`\`\`\nunder 7 ms\n\`\`\`\n`);
      for (const [file, body] of Object.entries(more)) put(root, file, body);
      return stops(root);
    };
    expect(red('Each page opens in under 1.5 s.')).toEqual([expect.stringContaining(`${folder}/brief.md:6 states a limit (1.5 s)`)]);
    expect(red('The bundle is at most 250 KB.')).toHaveLength(1);
    expect(red('A read makes no more than 3 queries.')).toHaveLength(1);
    expect(red('Each page opens in under 1.5 s. test: test/speed.mjs')).toEqual([]);
    expect(red('Each page opens in under 1.5 s (not checked: only on the live site)')).toEqual([]);
    expect(red('The work took 3 days and 5 s.')).toEqual([]);
    expect(red('The bundle is under 250 KB.')).toHaveLength(1);
    expect(red('The bundle is under 250 KB.', { [PAGE]: page(['| The bundle is under 250 KB | `true` | x |']) })).toEqual([]);
    expect(red('The bundle is under 250 KB.', { [PAGE]: '', [`${folder}/specs/01-a.md`]: spec('todo', '- under 250KB test: test/size.mjs\n') })).toEqual([]);
  });

  it('leaves paperwork from before standing.since alone', () => {
    const root = project({ [`${folder}/specs/01-a.md`]: spec('done'), [`${folder}/brief.md`]: 'under 2 s\n', 'joycraft.yaml': 'standing:\n  since: 2999-01-01\n' });
    expect(stops(root)).toEqual([]);
    put(root, `${folder}/brief.md`, 'under 3 s\n');
    expect(stops(root)).toHaveLength(1);
  });
});

describe('the standing check as a command', () => {
  const run = (root: string, ...args: string[]) => spawnSync('node', [command, ...args], { cwd: root, encoding: 'utf8' });
  const row = page(['| Fast | `false` | x |']);

  it('blocks a released project and only warns one that is being built', () => {
    const released = run(project({ [PAGE]: row }));
    expect(released.status).toBe(2);
    expect(released.stdout).toContain('Standing check: 1 problem\n');
    const building = run(project({ [PAGE]: row, 'joycraft.yaml': 'standing:\n  stage: building\n' }));
    expect(building.status).toBe(0);
    expect(building.stdout).toContain('only a warning');
  });

  it('prints nothing on an ordinary day and takes the zeros of a new branch', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    expect(run(root, '--base', '0'.repeat(40))).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(run(root, '--bass')).toMatchObject({ status: 1 });
    expect(run(project({ 'joycraft.yaml': 'standing:\n  stage: live\n' }))).toMatchObject({ status: 1, stderr: expect.stringContaining('building or released') });
  });
});
