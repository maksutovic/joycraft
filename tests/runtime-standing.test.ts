import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

  it('ignores GitHub Actions workflow-command lines in failure reasons', () => {
    const root = project({
      [PAGE]: page(['| Fast | `node fail.cjs` | x |']),
      'fail.cjs': [
        "console.log('wrong: /a took too long');",
        "console.log('::error file=test/a.test.ts,line=1::AssertionError: duplicate');",
        "console.log('::warning ::extra');",
        'process.exit(1);',
      ].join('\n'),
    });
    const [found] = stops(root);
    const reasons = found.split('\n').slice(1).map(line => line.trim());
    expect(reasons).toEqual(['wrong: /a took too long']);
  });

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

  it.each<[string, string]>([
    ['in a second table', `${page(['| Safe | \`true\` | x |'])}\n## More\n\n| Promise | Check | Why |\n|---|---|---|\n| Fast | \`false\` | x |\n`],
    ['after an empty line', page(['| Safe | `true` | x |', '', '| Fast | `false` | x |'])],
    ['in a table with a fourth column', '| Promise | Check | Why | Owner |\n|---|---|---|---|\n| Fast | `false` | x | me |\n'],
    ['in a table with a bold header', '| **Promise** | **Check** | **Why** |\n|---|---|---|\n| Fast | `false` | x |\n'],
    ['in a table with its columns in another order', '| Check | Promise | Reason |\n|---|---|---|\n| `false` | Fast | x |\n'],
  ])('runs a check %s', (_, text) => {
    expect(stops(project({ [PAGE]: text }))).toEqual([expect.stringMatching(/:\d+ Fast \(false exit 1\)/)]);
  });

  it.each<[string, string, number]>([
    ['with two commands', page(['| Fast | `true` and `false` | x |']), 5],
    ['with an open backtick', page(['| Fast | `true | x |']), 5],
    ['below no table', '# Promises\n\n| Fast | `true` | x |\n', 3],
  ])('is red and names the line of a row %s', (_, text, line) => {
    expect(stops(project({ [PAGE]: text }))).toEqual([expect.stringContaining(`${PAGE}:${line} "Fast" has no command that can be read`)]);
  });

  it('leaves other tables and the agreed changes alone', () => {
    const other = '\n| Command | Use |\n|---|---|\n| `exit 9` | Never run this |\n\nUse `a | b` with care.\n' + ['Date | Checked by | Note', 'Screen | Last checked | Time', 'Promise | Dropped on | Note', 'Problem | Check | Until', 'Promise | Last check | Result'].map(names => `\n| ${names} |\n|---|---|---|\n| \`exit 9\` | \`exit 9\` | x |\n`).join('') + '\n<!-- off for now\n| Slow | `exit 9` | x |\n-->\n\n## Agreed changes\n\n| Date | Promise | Words |\n|---|---|---|\n| 2026-12-22 | Slow | "drop `x`" |\n';
    expect(stops(project({ [PAGE]: page(['| Fast | `true` | x |'], other) }))).toEqual([]);
  });

  it.each(['Promise | How to check | Why', 'Promise | Checked by | Why', 'Promise | Test | Why', 'Guarantee | Check | Why', 'What we promise | Check | Why', 'Versprechen | Prüfung | Grund'])('names a table it does not read: %s', names => {
    const table = (cell: string) => page([], `\n| ${names} |\n|---|---|---|\n| Fast | ${cell} | x |\n| Safe | ${cell} | x |\n`);
    expect(standing({ root: project({ [PAGE]: table('`false`') }) })).toEqual({ stop: [], open: [], look: [expect.stringMatching(/promises\.md:7 is a table that is not read.*\| Promise \| Check \| Why \|/)] });
    expect(standing({ root: project({ [PAGE]: table('false') }) })).toEqual({ stop: [], open: [], look: [] });
  });

  it('names a table in a quote and does not run it', () => {
    const quoted = page(['| Fast | `false` | x |']).replace(/^\|/gm, '> |');
    expect(standing({ root: project({ [PAGE]: quoted }) })).toEqual({ stop: [], open: [], look: [expect.stringContaining(`${PAGE}:3 is a table that is not read`)] });
  });

  it.each(['---', '-', '|---|---|---|'])('runs the last row of a table also when %s follows it', line => {
    expect(stops(project({ [PAGE]: page(['| Fast | `false` | x |', line]) }))).toEqual([expect.stringContaining(':5 Fast (false exit 1)')]);
  });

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
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD^');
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
  // `origin/main` is where the work started; the hook and CI find the same commit.
  const pushed = (files: Record<string, string>) => { const root = project(files); git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); return root; };

  it('is red when a row of the base is gone, also many commits later, until the page holds the user\'s words', () => {
    const root = pushed({ [PAGE]: page(['| Fast | `true` | x |', '| Safe | `exit 0` | x |']) });
    put(root, PAGE, page(['| Safe | `exit 0` | x |']));
    expect(stops(root)).toEqual([expect.stringContaining('`true` for "Fast" was changed or removed')]);
    commit(root, {});
    commit(root, { 'a.txt': '1' });
    expect(stops(root)).toHaveLength(1);
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |'], agreed('Fast: agreed')) });
    expect(stops(root)).toHaveLength(1);
    commit(root, { [PAGE]: page(['| Safe | `exit 0` | x |'], agreed('Fast: "drop it, that page is gone"')) });
    expect(stops(root)).toEqual([]);
  });

  it('is green when the row is put back, and when a new row changed before it was pushed', () => {
    const root = pushed({ [PAGE]: page(['| Fast | `true` | x |']) });
    commit(root, { [PAGE]: page(['| Fast | `true ; true` | x |', '| New | `ture` | x |']) });
    commit(root, { [PAGE]: page(['| Fast | `true` | x |', '| New | `true ; exit 0` | x |']) });
    expect(stops(root)).toEqual([]);
  });

  it('takes one yes for a check that changed twice, and no yes from an earlier push', () => {
    const root = pushed({ [PAGE]: page(['| Fast | `true` | x |']) });
    commit(root, { [PAGE]: page(['| Fast | `true ; true` | x |']) });
    commit(root, { [PAGE]: page(['| Fast | `true ; exit 0` | x |'], agreed('Fast: "fine"')) });
    expect(stops(root)).toEqual([]);
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit(root, { [PAGE]: page(['| Fast | `exit 0` | x |'], agreed('Fast: "fine"')) });
    expect(stops(root)).toHaveLength(1);
  });

  it('compares with where the work left the given commit, not with what came after', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    git(root, 'checkout', '-q', '-b', 'work');
    commit(root, { 'a.txt': '1' });
    git(root, 'checkout', '-q', 'main');
    commit(root, { [PAGE]: page(['| Fast | `true` | x |', '| Later | `exit 0` | x |']) });
    git(root, 'checkout', '-q', 'work');
    expect(stops(root, { base: 'main' })).toEqual([]);
    commit(root, { [PAGE]: page([]) });
    commit(root, { 'a.txt': '2' });
    expect(stops(root, { base: 'main' })).toEqual([expect.stringContaining('for "Fast"')]);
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

  it('shows the changed lines of a check file, the removed ones first, and does not stop for it', () => {
    const check = (most: number, screens: string[]) => `const screens = [\n${screens.map(name => `  '${name}',\n`).join('')}];\n// the limit\nconst most = ${most};\nprocess.exit(screens.length > most ? 1 : 0);\n`;
    const many = Array.from({ length: 30 }, (_, at) => `/new-${at}`);
    const root = project({ [PAGE]: page(['| Few calls | `node test/calls.mjs` | x |', '| Few calls again | `node ./test/calls.mjs` | x |']), 'test/calls.mjs': check(99, ['/a']) });
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit(root, { 'test/calls.mjs': check(500, ['/a', ...many]) });
    const { stop, look } = standing({ root });
    expect(stop).toEqual([]);
    expect(look).toHaveLength(1);
    expect(look[0]).toMatch(/^test\/calls\.mjs changed since [0-9a-f]{8}\./);
    expect(look[0].split('\n').slice(1, 4)).toEqual(['    -const most = 99;', '    +const most = 500;', "    +  '/new-0',"]);
    expect(look[0]).toMatch(/\n {4}\(12 more\)$/);
    expect(command(install(root))).toMatchObject({ status: 0, stdout: expect.stringContaining('Look at:') });
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    commit(root, { 'a.txt': '1' });
    expect(standing({ root }).look).toEqual([]);
  });

  it('names changes that a push would leave behind', () => {
    const root = project({ [PAGE]: page(['| Fast | `test "$(cat calls.txt)" -lt 3` | x |']), 'calls.txt': '9' });
    put(root, 'calls.txt', '1');
    expect(standing({ root }).look[0]).toBe('The checks ran on your files, not on the last commit. Not committed: calls.txt.');
    put(root, 'src/new.mjs', '');
    expect(standing({ root })).toMatchObject({ stop: [], look: ['The checks ran on your files, not on the last commit. Not committed: calls.txt. Not in Git: src/new.mjs.', expect.stringContaining('calls.txt changed')] });
  });

  const fast = page(['| Fast | `true` | x |']);
  it.each<[string, Record<string, string>, string?]>([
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

  it('takes no example in a code fence for a row', () => {
    const example = (name: string) => page(['| Safe | `exit 0` | x |'], `\n\`\`\`\n| Promise | Check | Why |\n|---|---|---|\n| ${name} | \`npm run ${name}\` | x |\n\`\`\`\n`);
    const root = project({ [PAGE]: example('one') });
    commit(root, { [PAGE]: example('two') });
    expect(stops(root)).toEqual([]);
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
    const result = standing({ root });
    expect(result.stop).toEqual([]);
    return result.look.filter((item: string) => item.includes('states a limit'));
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

  it('warns in look (never stops) when a brief states a limit that nothing keeps', () => {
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

  it('leaves old paperwork alone after our own move of the folders, and counts new work also after it moved', () => {
    const root = install(project({ 'docs/context/decision-log.md': '# Decisions\n', 'docs/archive/a/brief.md': '# A\n', [`${folder}/brief.md`]: '# Speed\n\nOpens under 2 s.\n', [`${folder}/specs/01-a.md`]: spec('done'), 'joycraft.yaml': 'standing:\n  stage: released\n' }));
    git(root, 'rm', '-q', '--cached', installed);
    git(root, 'commit', '-q', '--amend', '-m', 'before the check');
    commit(root, {});
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([]);
    const moved = spawnSync('node', [join(root, '.joycraft/runtime/layout.mjs'), 'move', '--yes'], { cwd: root, encoding: 'utf8' });
    expect(moved.status, moved.stderr).toBe(0);
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([]);
    commit(root, {});
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([]);
    commit(root, { 'joycraft/features/new/brief.md': 'under 3 s\n' });
    git(root, 'mv', 'joycraft/features/new', 'joycraft/features/newer');
    commit(root, {});
    const after = standing({ root });
    expect(after.stop).toEqual([]);
    expect(after.look.filter((item: string) => item.includes('states a limit'))).toEqual([expect.stringContaining('joycraft/features/newer/brief.md:1')]);
  }, 120_000);

  it('does not count a branch from before the check that is merged later', () => {
    const root = project({});
    git(root, 'rm', '-q', installed);
    git(root, 'commit', '-q', '--amend', '--allow-empty', '-m', 'before the check');
    git(root, 'checkout', '-q', '-b', 'work');
    put(root, `${folder}/brief.md`, 'under 2 s\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '--date', '2025-01-01T00:00:00Z', '-m', 'old work');
    git(root, 'checkout', '-q', 'main');
    commit(root, { [installed]: '// the check\n' });
    git(root, 'merge', '-q', '--no-edit', 'work');
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([]);
  });

  it('is green after the remedy that it prints, with the date of today', () => {
    const root = project({});
    commit(root, { [`${folder}/brief.md`]: 'under 2 s\n' });
    expect(standing({ root }).stop).toEqual([]);
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toHaveLength(1);
    commit(root, { 'joycraft.yaml': `standing:\n  since: ${git(root, 'log', '-1', '--format=%as')}\n` });
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([]);
  });

  it('leaves paperwork from up to standing.since alone', () => {
    const root = project({});
    const add = (name: string, date: string) => { put(root, `docs/features/${name}/brief.md`, 'under 2 s\n'); git(root, 'add', '-A'); git(root, 'commit', '-q', '--date', `${date}T12:00:00Z`, '-m', name); };
    commit(root, { 'joycraft.yaml': 'standing:\n  since: 2090-01-02\n' });
    add('old', '2090-01-01');
    add('new', '2090-01-04');
    expect(standing({ root }).stop).toEqual([]);
    expect(standing({ root }).look.filter((item: string) => item.includes('states a limit'))).toEqual([expect.stringContaining('docs/features/new/brief.md:1')]);
  });
});

describe('the standing check as a command', () => {
  const run = (root: string, ...args: string[]) => { commit(install(root), {}); git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD^'); return command(root, ...args); };
  const row = page(['| Fast | `false` | x |']);

  it('blocks a released project and only warns one that is being built', () => {
    const released = run(project({ [PAGE]: row }));
    expect(released.status).toBe(2);
    expect(released.stdout).toContain('Standing check: 1 problem\n');
    const building = run(project({ [PAGE]: row, 'joycraft.yaml': 'standing:\n  stage: building\n' }));
    expect(building.status).toBe(0);
    expect(building.stdout).toContain('only a warning');
  });

  it('in the hook compares with what the remote has, and runs nothing for a tag or a deleted branch', () => {
    const root = install(project({ [PAGE]: page(['| Fast | `echo ran >> .git/ran` | x |', '| Safe | `exit 0` | x |']) }));
    commit(root, {});
    const bare = realpathSync(mkdtempSync(join(tmpdir(), 'jc-standing-')));
    dirs.push(bare);
    git(bare, 'init', '-q', '--bare');
    git(root, 'remote', 'add', 'origin', bare);
    put(root, '.git/hooks/pre-push', `#!/bin/sh\nexec node ${installed} --push\n`);
    chmodSync(join(root, '.git/hooks/pre-push'), 0o755);
    const push = (...args: string[]) => spawnSync('git', ['push', 'origin', ...args], { cwd: root, encoding: 'utf8' });
    const ran = () => (existsSync(join(root, '.git/ran')) ? readFileSync(join(root, '.git/ran'), 'utf8').split('\n').length - 1 : 0);
    expect(push('main').status).toBe(0);
    expect(push('main:work').status).toBe(0);
    expect(ran()).toBe(2);
    git(root, 'update-ref', 'refs/tags/v1', 'HEAD');
    expect(push('v1').status).toBe(0);
    expect(push('--delete', 'work').status).toBe(0);
    expect(ran()).toBe(2);
    const row = '| Fast | `echo ran >> .git/ran` | x |';
    commit(root, { [PAGE]: page([row]) });
    commit(root, { 'a.txt': '1' });
    expect(push('main')).toMatchObject({ status: 1, stdout: expect.stringContaining('`exit 0` for "Safe"') });
    commit(root, { [PAGE]: page([row, '| Safe | `exit 0` | x |']) });
    expect(push('main').status).toBe(0);
  }, 120_000);

  it('waits for a late list from Git, and not for one that never comes', async () => {
    const root = install(project({ [PAGE]: page(['| Fast | `false` | x |']) }));
    commit(root, {});
    const zero = '0'.repeat(40), head = git(root, 'rev-parse', 'HEAD');
    const push = async (feed: (stdin: NodeJS.WritableStream) => void) => {
      const child = spawn('node', [installed, '--push'], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', part => { out += part; });
      child.stderr.on('data', part => { out += part; });
      feed(child.stdin);
      const code = await new Promise(done => child.on('close', done));
      return { code, out };
    };
    const tags = Array.from({ length: 4000 }, (_, at) => `refs/tags/v${at} ${head} refs/tags/v${at} ${zero}\n`).join('');
    const red = { code: 2, out: expect.stringContaining('Fast (') };
    const [late, long, open, half] = await Promise.all([
      push(stdin => { setTimeout(() => stdin.end(`refs/tags/v1 ${head} refs/tags/v1 ${zero}\n`), 1000); }),
      push(stdin => { stdin.write(tags.slice(0, 90_000)); setTimeout(() => stdin.end(tags.slice(90_000)), 500); }),
      push(() => {}),
      push(stdin => { stdin.write(`refs/tags/v1 ${head} refs/tags/v1 ${zero}\n`); }),
    ]);
    expect(late).toEqual({ code: 0, out: '' });
    expect(long).toEqual({ code: 0, out: '' });
    expect(open).toEqual(red);
    expect(half).toEqual(red);
  }, 60_000);

  it('says so when only the last commit was compared', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    expect(standing({ root }).look).toEqual([]);
    commit(root, { 'a.txt': '1' });
    expect(standing({ root }).look).toEqual([expect.stringContaining('only the last commit was compared')]);
    // The first push of all, a commit that is already pushed, and work since the last push.
    expect(standing({ root, push: true }).look).toEqual([]);
    for (const pushed of ['HEAD', 'HEAD^']) {
      git(root, 'update-ref', 'refs/remotes/origin/main', pushed);
      expect(standing({ root }).look).toEqual([]);
    }
  });

  it('says once that it is running when a check takes more than two seconds', () => {
    const result = run(project({ [PAGE]: page(['| Fast | `sleep 3` | x |', '| Fast too | `sleep 4` | x |']) }));
    expect(result).toMatchObject({ status: 0, stdout: '', stderr: 'The standing check runs the checks of the promises page. This can take minutes.\n' });
  }, 120_000);

  it('prints nothing on an ordinary day and takes the zeros of a new branch', () => {
    const root = project({ [PAGE]: page(['| Fast | `true` | x |']) });
    expect(run(root, '--base', '0'.repeat(40))).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(run(root, '--bass')).toMatchObject({ status: 1 });
    for (const none of [['--base'], ['--base', '']]) expect(run(root, ...none)).toMatchObject({ status: 0, stdout: '', stderr: '' });
    expect(run(project({ 'joycraft.yaml': 'standing:\n  stage: live\n' }))).toMatchObject({ status: 1, stderr: expect.stringContaining('building or released') });
    expect(run(project({ 'joycraft.yaml': 'standing:\n  timeout: 0\n' }))).toMatchObject({ status: 1, stderr: expect.stringContaining('standing.timeout') });
  });
});
