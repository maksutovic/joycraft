import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { openLine, standing } from '../payload/.joycraft/runtime/standing.mjs';

const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const installed = '.joycraft/runtime/standing.mjs';
const vitest = join(__dirname, '..', 'node_modules', 'vitest', 'vitest.mjs');
const vitestModule = join(__dirname, '..', 'node_modules', 'vitest', 'dist', 'index.js');
const PAGE = 'docs/context/promises.md';
const page = (rows: string[], after = '') => `# Promises\n\n| Promise | Check | Why |\n|---|---|---|\n${rows.join('\n')}\n${after}`;
const agreed = (line: string) => `\n## Agreed changes\n\n- 2026-12-22 ${line}\n`;

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
/** Waits until the process ended; fails after ten seconds. */
async function gone(pid: number) {
  expect(pid).toBeGreaterThan(1);
  for (let at = 0; at < 100; at += 1) { try { process.kill(pid, 0); } catch { return; } await sleep(100); }
  process.kill(pid, 'SIGKILL');
  throw new Error(`process ${pid} still ran`);
}

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const git = (root: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const commit = (root: string, files: Record<string, string>) => { for (const [file, body] of Object.entries(files)) put(root, file, body); git(root, 'add', '-A'); git(root, 'commit', '-q', '--allow-empty', '-m', 'work'); };
// The command checks the project it is installed in, so its tests need a real copy.
const install = (root: string) => { cpSync(runtime, join(root, '.joycraft', 'runtime'), { recursive: true }); return root; };
const command = (root: string, ...args: string[]) => spawnSync('node', [join(root, installed), ...args], { cwd: root, encoding: 'utf8' });
function project(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-standing-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  commit(root, { [installed]: '// a stand-in\n', ...files });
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

  it('shows the sentences of a failing Vitest run, not its summary', () => {
    const root = project({ [PAGE]: page([`| Screens open fast | \`node "${vitest}" run --root . test/screens.test.ts\` | x |`]), 'package.json': '{"type":"module"}',
      'test/screens.test.ts': `import { expect, it } from ${JSON.stringify(vitestModule)};
it('every route is on the list', () => { expect(['/news'], 'new screens that this check does not open yet').toEqual([]); });
it.each(['/a', '/b', '/c', '/d', '/e'])('%s', route => {
  const wrong = [\`calls an outside service while it opens: 8 times in 8 opens (rates.example:443)\`];
  if (route === '/e') wrong.push('asks the database more when there is more data: 3 statements per open, 21 with ten times the rows');
  expect(wrong.map(text => \`wrong: \${route} \${text}\`).join('\\n')).toBe('');
});
` });
    const [found] = stops(root);
    const reasons = found.split('\n').slice(1).map(line => line.trim());
    expect(reasons[0]).toMatch(/^AssertionError: new screens that this check does not open yet/);
    for (const route of ['/a', '/b', '/c', '/d', '/e']) expect(found).toContain(`wrong: ${route} calls an outside service while it opens: 8 times in 8 opens (rates.example:443)`);
    expect(found).toContain('wrong: /e asks the database more when there is more data: 3 statements per open, 21 with ten times the rows');
    expect(reasons).toHaveLength(7);
  }, 120_000);

  it('keeps the output of a check that runs out of time, ends the server it started and takes the limit from joycraft.yaml', async () => {
    const root = project({ [PAGE]: page(['| Fast | `node start.cjs` | x |']), 'joycraft.yaml': 'standing:\n  timeout: 4\n',
      'start.cjs': `const { spawn } = require('node:child_process');
const server = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
server.unref();
require('node:fs').writeFileSync('server.pid', String(server.pid));
console.log('opened 3 of 9 screens');
setInterval(() => {}, 1000);
` });
    const [found] = stops(root);
    expect(found).toContain('Timed out after 4s; a check that needs longer: raise standing.timeout in joycraft.yaml');
    expect(found).toContain('\n    opened 3 of 9 screens');
    const pid = Number(readFileSync(join(root, 'server.pid'), 'utf8'));
    await new Promise(done => setTimeout(done, 200));
    expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
  }, 120_000);

  it('ends what a passing check leaves behind and does not call it a time-out', async () => {
    const root = project({ [PAGE]: page(['| Fast | `sleep 300 & echo $! > left.pid` | x |']) });
    expect(stops(root)).toEqual([]);
    await gone(Number(readFileSync(join(root, 'left.pid'), 'utf8')));
  }, 120_000);

  it.each(['SIGINT', 'SIGTERM'] as const)('ends the running check when the command gets %s', async signal => {
    const root = install(project({ [PAGE]: page(['| Fast | `echo $$ > run.pid; sleep 300; true` | x |']) }));
    const child = spawn('node', [join(root, installed)], { cwd: root, stdio: 'ignore' });
    const file = join(root, 'run.pid');
    for (let at = 0; at < 300 && !(existsSync(file) && readFileSync(file, 'utf8').trim()); at += 1) await sleep(100);
    child.kill(signal);
    await gone(Number(readFileSync(file, 'utf8')));
  }, 120_000);

  it('keeps the Git variables of a hook away from a check', () => {
    const root = install(project({ [PAGE]: page(['| Safe | `exit 0` | x |', '| Fast | `cd "$(mktemp -d)" && git init -q && echo a > a && git add -A && git -c user.name=t -c user.email=t@example.com commit -qm x` | x |']) }));
    commit(root, {});
    const tree = `${root}-linked`;
    dirs.push(tree);
    git(root, 'worktree', 'add', '-q', '-b', 'side', tree);
    const head = git(tree, 'rev-parse', 'HEAD');
    const hook = (folder: string) => spawnSync('node', [join(tree, installed)], { cwd: folder, encoding: 'utf8', env: { ...process.env, GIT_DIR: git(tree, 'rev-parse', '--absolute-git-dir'), GIT_PREFIX: '' } });
    expect(hook(tree)).toMatchObject({ status: 0, stdout: '' });
    expect(git(tree, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(root, 'config', '--get', 'core.bare')).toBe('false');
  }, 120_000);

  it('finds a lost row from a hook in a linked worktree that first enters a package folder', () => {
    const root = project({ 'pkg/a.txt': '1' });
    install(join(root, 'pkg'));
    commit(root, { [`pkg/${PAGE}`]: page(['| Fast | `true` | x |']) });
    commit(root, { [`pkg/${PAGE}`]: page([]) });
    const tree = `${root}-linked`;
    dirs.push(tree);
    git(root, 'worktree', 'add', '-q', '-b', 'side', tree);
    const hook = spawnSync('node', [installed], { cwd: join(tree, 'pkg'), encoding: 'utf8', env: { ...process.env, GIT_DIR: git(tree, 'rev-parse', '--absolute-git-dir'), GIT_PREFIX: '' } });
    expect(hook).toMatchObject({ status: 2, stdout: expect.stringContaining('for "Fast" was changed or removed') });
  }, 120_000);

  it('checks the project it is installed in, from whatever folder it runs', () => {
    const root = project({ 'src/a.txt': '1' });
    const inner = install(join(root, 'pkg'));
    commit(root, { [`pkg/${PAGE}`]: page(['| Fast | `false` | x |']) });
    for (const folder of [root, join(root, 'src'), inner]) expect(spawnSync('node', [join(inner, installed)], { cwd: folder, encoding: 'utf8' }).status, folder).toBe(2);
  }, 120_000);

  it('takes no date that does not exist', () => {
    const root = project({ [PAGE]: page(['| Reports are fast | `false` | Known problem until 2027-99-99: "after the demo" |']) });
    expect(standing({ root, today: '2026-12-31' })).toMatchObject({ stop: [expect.stringContaining('Reports are fast')], open: [] });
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

  it('is red for a deleted row also when standing.since moves to a later day', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |', '| Safe | `exit 0` | x |']), 'joycraft.yaml': 'standing:\n  since: 2026-01-01\n' });
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |']), 'joycraft.yaml': 'standing:\n  since: 2090-01-01\n' });
    expect(stops(root)).toEqual([expect.stringContaining('`true` for "Fast" was changed or removed')]);
  });

  it('shows the changed lines of a check file, the removed ones first, and does not stop for it', () => {
    const check = (most: number, screens: string[]) => `const screens = [\n${screens.map(name => `  '${name}',\n`).join('')}];\n// the limit\nconst most = ${most};\nprocess.exit(screens.length > most ? 1 : 0);\n`;
    const many = Array.from({ length: 30 }, (_, at) => `/new-${at}`);
    const root = project({ [PAGE]: page(['| Few calls | `node test/calls.mjs` | x |', '| Few calls again | `node ./test/calls.mjs` | x |']), 'test/calls.mjs': check(99, ['/a']) });
    commit(root, { 'test/calls.mjs': check(500, ['/a', ...many]) });
    const { stop, look } = standing({ root });
    expect(stop).toEqual([]);
    expect(look).toHaveLength(1);
    expect(look[0]).toMatch(/^test\/calls\.mjs changed since [0-9a-f]{8}\./);
    expect(look[0].split('\n').slice(1, 4)).toEqual(['    -const most = 99;', '    +const most = 500;', "    +  '/new-0',"]);
    expect(look[0]).toMatch(/\n {4}\(12 more\)$/);
    expect(command(install(root))).toMatchObject({ status: 0, stdout: expect.stringContaining('Look at:') });
    commit(root, { 'a.txt': '1' });
    expect(standing({ root }).look).toEqual([]);
  });

  it('names changes that a push would leave behind', () => {
    const root = project({ [PAGE]: page(['| Fast | `test "$(cat calls.txt)" -lt 3` | x |']), 'calls.txt': '9' });
    put(root, 'calls.txt', '1');
    expect(standing({ root })).toMatchObject({ stop: [], look: ['The checks ran on your files, not on the last commit. Not committed: calls.txt.'] });
  });

  const fast = page(['| Fast | `true` | x |']);
  it.each<[string, Record<string, string>, string?]>([
    ['a renamed column', { [PAGE]: fast.replace('| Why |', '| Reason |') }],
    ['a table in a code fence', { [PAGE]: `\`\`\`\n${fast}\`\`\`\n` }],
    ['another context folder', { 'joycraft.yaml': 'paths:\n  context: docs/notes\n', 'docs/notes/promises.md': '# Quite another text\n' }],
    ['a moved and rewritten page', { 'joycraft.yaml': 'paths:\n  context: docs/notes\n', 'docs/notes/promises.md': '# Quite another text\n' }, PAGE],
    ['a dropped row with two cells', { [PAGE]: page([]) }, undefined],
  ])('is red after %s', (name, files, gone) => {
    const root = project({ [PAGE]: name.includes('two cells') ? page(['| Fast | `true` |']) : fast });
    if (gone) git(root, 'rm', '-q', gone);
    commit(root, files);
    expect(stops(root)).toEqual([expect.stringContaining('`true` for "Fast" was changed or removed')]);
  });

  it('is red when a merge commit drops a row', () => {
    const root = project({ [PAGE]: page(['| Safe | `exit 0` | x |']) });
    git(root, 'checkout', '-q', '-b', 'work');
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |', '| Fast | `true` | x |']) });
    git(root, 'checkout', '-q', 'main');
    commit(root, { 'a.txt': '1' });
    git(root, 'merge', '-q', '--no-ff', '--no-commit', 'work');
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |']) });
    expect(git(root, 'rev-list', '--merges', '--count', 'HEAD')).toBe('1');
    expect(stops(root)).toEqual([expect.stringContaining('`true` for "Fast"')]);
  }, 120_000);

  it('takes no example in a code fence for a row', () => {
    const example = (name: string) => page(['| Safe | `exit 0` | x |'], `\n\`\`\`\n| Promise | Check | Why |\n|---|---|---|\n| ${name} | \`npm run ${name}\` | x |\n\`\`\`\n`);
    const root = project({ [PAGE]: example('one') });
    commit(root, { [PAGE]: example('two') });
    expect(stops(root)).toEqual([]);
  });

  it('does not count what was lost before the check came', () => {
    const root = project({ [installed]: '', [PAGE]: page(['| Old | `true` | x |', '| Safe | `exit 0` | x |']) });
    git(root, 'rm', '-q', installed);
    git(root, 'commit', '-q', '--amend', '-m', 'before the check');
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |']) });
    commit(root, { [installed]: '// the check\n' });
    expect(stops(root)).toEqual([]);
    commit(root, { [PAGE]: page([]), 'joycraft.yaml': 'standing:\n  since: 2090-01-01\n' });
    expect(stops(root)).toEqual([expect.stringContaining('`exit 0` for "Safe"')]);
  });

  it('is red when there is no Git history to read', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    rmSync(join(root, '.git'), { recursive: true });
    expect(stops(root)).toEqual([expect.stringContaining('Cannot read the Git history')]);
    git(root, 'init', '-q');
    expect(stops(root)).toEqual([]);
  });

  it('says so when it cannot see the history', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    commit(root, { 'a.txt': '1' });
    const clone = realpathSync(mkdtempSync(join(tmpdir(), 'jc-standing-')));
    dirs.push(clone);
    git(clone, 'clone', '-q', '--depth', '1', `file://${root}`, '.');
    expect(stops(clone)).toEqual([expect.stringContaining('no history')]);
    expect(standing({ root, base: 'no-such-commit' })).toMatchObject({ stop: [], look: [expect.stringContaining('no-such-commit')] });
  });
});

describe('the standing check reads the paperwork', () => {
  const spec = (status: string, body = '') => `---\nstatus: ${status}\n---\n# Spec\n${body}`;
  const folder = 'docs/features/2026-12-01-speed';

  it('is red when a spec says done and no queue lists it, and names the setting for old paperwork', () => {
    const root = project({ 'docs/features/2025-01-01-old/specs/01-a.md': spec('done') });
    expect(stops(root)).toEqual([]);
    commit(root, { [`${folder}/specs/01-a.md`]: spec('done'), [`${folder}/specs/02-b.md`]: spec('todo'), [`${folder}/specs/03-c.md`]: spec('done') });
    expect(stops(root)).toEqual([expect.stringMatching(/01-a\.md, 03-c\.md\.[^]*standing\.since/)]);
  });

  const limits = (root: string) => (line: string, more: Record<string, string> = {}) => {
    put(root, `${folder}/brief.md`, `---\noption: under 9 s\n---\n# Speed\n\n${line}\n\n\`\`\`\nunder 7 ms\n\`\`\`\n`);
    for (const [file, body] of Object.entries(more)) put(root, file, body);
    return stops(root);
  };

  it('knows the common wordings of a limit, and each limit on a line', () => {
    const red = limits(project({ 'README.md': 'x' }));
    for (const line of ['It is faster than 1 second.', 'It opens within one second.', 'It takes 1 second or less.', 'It must not exceed 300 ms.']) expect.soft(red(line), line).toHaveLength(1);
    expect(red('Opens under 2 s and saves in at most 300 ms.')).toEqual([expect.stringContaining('(2 s, 300 ms)')]);
  });

  it('takes no "Phase 1 screens" for 1 s', () => {
    expect(limits(project({ 'README.md': 'x' }))('Opens under 1 s.', { [PAGE]: page(['| Phase 1 screens open | `true` | x |']) })).toHaveLength(1);
  });

  it('takes 1 s and 1000 ms for 1 second', () => {
    for (const kept of ['1 s', '1000 ms', '1.0 sec']) expect(limits(project({ 'README.md': 'x' }))('Opens in under 1 second.', { [PAGE]: page([`| Each opens under ${kept} | \`true\` | x |`]) }), kept).toEqual([]);
  });

  it('is red when a brief states a limit that nothing keeps', () => {
    const red = limits(project({ 'README.md': 'x' }));
    expect(red('Each page opens in under 1.5 s.')).toEqual([expect.stringContaining(`${folder}/brief.md:6 states a limit (1.5 s)`)]);
    expect(red('The bundle is at most 250 KB.')).toHaveLength(1);
    expect(red('A read makes no more than 3 queries.')).toHaveLength(1);
    expect(red('Each page opens in under 1.5 s. test: test/speed.mjs')).toEqual([]);
    expect(red('Each page opens in under 1.5 s (not checked: only on the live site)')).toEqual([]);
    expect(red('The work took 3 days and 5 s.')).toEqual([]);
    expect(red('The bundle is under 250 KB.')).toHaveLength(1);
    expect(red('The bundle is under 250 KB.', { [PAGE]: page(['| The bundle is under 250 KB | `true` | x |']) })).toEqual([]);
    expect(red('The bundle is under 250 KB.', { [PAGE]: '', [`${folder}/specs/01-a.md`]: spec('todo', '- under 250KB test: test/size.mjs\n') })).toEqual([]);
  }, 120_000);

  it('leaves paperwork from before standing.since alone', () => {
    const root = project({ [`${folder}/specs/01-a.md`]: spec('done'), [`${folder}/brief.md`]: 'under 2 s\n', 'joycraft.yaml': 'standing:\n  since: 2999-01-01\n' });
    expect(stops(root)).toEqual([]);
    put(root, `${folder}/brief.md`, 'under 3 s\n');
    expect(stops(root)).toHaveLength(1);
  });
});

describe('the standing check as a command', () => {
  const run = (root: string, ...args: string[]) => { commit(install(root), {}); return command(root, ...args); };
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
    expect(run(project({ 'joycraft.yaml': 'standing:\n  timeout: 0\n' }))).toMatchObject({ status: 1, stderr: expect.stringContaining('standing.timeout') });
  });
});
