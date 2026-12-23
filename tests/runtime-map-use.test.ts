import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { commandEdits, commandReads, mapPages, mapUse, proposals, sessionUse } from '../payload/.joycraft/runtime/map-use.mjs';

const script = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'map-use.mjs');
const made: string[] = [];
afterEach(() => { for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function put(root: string, files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), text); }
}
function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-use-'))); made.push(root);
  put(root, {
    'AGENTS.md': '# Demo\n\n## Context Map\n\n| Read when | Page |\n|---|---|\n| Changing prices | [prices](docs/prices.md) |\n| Changing mail | [mail](docs/mail.md) |\n| Search when you need why | [log](docs/log.md) |\n| Gone | [gone](docs/gone.md) |\n| Questions | [pages](.joycraft/references/artifacts.md) |\n',
    'docs/prices.md': 'Prices live in `src/price.ts`, below `src/deep/`.\n', 'docs/mail.md': 'Mail is in `src/mail.ts`.\n', 'docs/log.md': 'Old.\n',
    'src/price.ts': '', 'src/mail.ts': '', 'src/deep/x.ts': '',
  });
  return root;
}
const claude = (cwd: string, at: string, name: string, input: object) => JSON.stringify({ cwd, timestamp: at, message: { content: [{ type: 'tool_use', name, input }] } });

describe('map-use: which map pages agents open, and when', () => {
  it('lists each page of the map that exists, with the files it names', () => {
    const pages = mapPages(project());
    expect(pages.map((item: { page: string }) => item.page)).toEqual(['docs/prices.md', 'docs/mail.md', 'docs/log.md']);
    expect(pages[0]).toMatchObject({ record: false, covers: ['src/price.ts'] });
    expect(pages[2]).toMatchObject({ record: true, covers: [] });
  });

  it('counts a shell command as a read only when it reads the page', () => {
    const page = 'docs/context/traps.md';
    for (const command of ['cat docs/context/traps.md', "sed -n '1,9p' docs/context/traps.md", 'git status && cat /x/docs/context/traps.md | head', 'cat docs/context/*.md', 'cat docs/context/{traps,other}.md', 'cd docs/context && cat traps.md', 'rg price docs/context/traps.md']) expect(commandReads(command, page), command).toBe(true);
    for (const command of ['git add docs/context/traps.md', "sed -i '' s/a/b/ docs/context/traps.md", 'cat docs/context/other.md', 'cat docs/context/x*.md', 'echo docs/context/traps.md', 'cat traps.md']) expect(commandReads(command, page), command).toBe(false);
  });

  it('tells a page read before the change from one read after it, in both log formats', async () => {
    const root = project(), home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-home-'))); made.push(home);
    const slug = root.replace(/[^A-Za-z0-9]/g, '-');
    put(home, {
      [`.claude/projects/${slug}/a.jsonl`]: [
        claude(root, '2026-12-01T10:00:00Z', 'Read', { file_path: `${root}/docs/prices.md` }),
        claude(root, '2026-12-01T10:01:00Z', 'Edit', { file_path: `${root}/src/price.ts`, new_string: 'SECRET-TEXT' }),
        claude(root, '2026-12-01T10:02:00Z', 'Edit', { file_path: `${root}/src/mail.ts` }),
        claude(root, '2026-12-01T10:03:00Z', 'Bash', { command: 'cat docs/mail.md' }), '{broken',
      ].join('\n'),
      // Another project whose folder name starts the same way.
      [`.claude/projects/${slug}-other/b.jsonl`]: claude(`${root}-other`, '2026-12-01T10:00:00Z', 'Read', { file_path: `${root}-other/docs/prices.md` }),
      '.codex/sessions/2026/12/02/c.jsonl': [
        JSON.stringify({ type: 'session_meta', timestamp: '2026-12-02T10:00:00Z', payload: { cwd: root } }),
        JSON.stringify({ type: 'response_item', timestamp: '2026-12-02T10:01:00Z', payload: { type: 'custom_tool_call', name: 'exec', input: 'await tools.run({cmd: "sed -n 1,5p docs/prices.md"})' } }),
        JSON.stringify({ type: 'response_item', timestamp: '2026-12-02T10:02:00Z', payload: { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Update File: src/price.ts\n*** End Patch' } }),
      ].join('\n'),
      '.codex/sessions/2026/12/02/d.jsonl': [
        JSON.stringify({ type: 'session_meta', payload: { cwd: '/elsewhere' } }),
        JSON.stringify({ type: 'response_item', payload: { type: 'function_call', arguments: '{"cmd":"cat docs/prices.md"}' } }),
      ].join('\n'),
    });
    const report = await mapUse({ root, home });
    expect(report).toMatchObject({ sessions: 2, editing: 2, editingAfterAPage: 2, from: '2026-12-01T10:00:00Z' });
    const [prices, mail, log] = report.pages;
    expect(prices).toMatchObject({ opened: 2, beforeFirstEdit: 2, changedItsFiles: 2, hadReadIt: 2, last: '2026-12-02' });
    expect(mail).toMatchObject({ opened: 1, beforeFirstEdit: 0, changedItsFiles: 1, hadReadIt: 0 });
    expect(log).toMatchObject({ opened: 0, last: null });
    expect((await mapUse({ root, home, since: '2026-12-02' })).sessions).toBe(1);
    // Counts and dates only.
    const run = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout).sessions).toBe(2);
    expect(run.stdout).not.toMatch(/SECRET-TEXT|sed -n|jc-map-home/);
  });

  it('does not blame a session that is older than the map row', async () => {
    const root = project();
    const git = (args: string[], date = '2026-12-05T00:00:00Z') => execFileSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
    git(['init', '-q']); git(['add', '-A']); git(['commit', '-qm', 'map']);
    const pages = mapPages(root), log = join(root, 'log.jsonl');
    const session = async (at: string) => { writeFileSync(log, claude(root, at, 'Edit', { file_path: `${root}/src/price.ts` })); return sessionUse(log, { pages, inProject: () => true }); };
    expect((await session('2026-12-01T10:00:00Z'))!.covered.size).toBe(0);
    expect([...(await session('2026-12-06T10:00:00Z'))!.covered]).toEqual([['docs/prices.md', false]]);
  });

  it('knows a record by the head of its table or by the type of its page', () => {
    const root = project();
    put(root, {
      'AGENTS.md': '## Context Map\n\n| Document | Read it when… |\n|---|---|\n| `docs/prices.md` | Changing prices |\n| `docs/old.md` | Old work |\n\n**Records**:\n\n| Document | Search it when… |\n|:---|---:|\n| `docs/log.md` | You need why |\n',
      'docs/old.md': '---\ntitle: Old\ntype: log\n---\nOld.\n',
    });
    expect(mapPages(root).map((item: { page: string; record: boolean }) => [item.page, item.record])).toEqual([['docs/prices.md', false], ['docs/old.md', true], ['docs/log.md', true]]);
  });

  it('sees the files that a shell command writes', () => {
    const root = project(), src = (file: string) => join(root, file);
    const edits = (command: string, cwd = root) => commandEdits(command, cwd);
    for (const command of ["sed -i '' 's/a/b/' src/price.ts", 'echo x >> src/price.ts', "cat > src/price.ts <<'EOF'\nif (a > src/mail.ts) {}\nEOF", 'cat a | tee src/price.ts', "python3 - <<'EOF'\np='src/price.ts'; open(p,'w').write('x')\nEOF", `cd ${root}/src && echo x > price.ts`]) expect(edits(command), command).toEqual([src('src/price.ts')]);
    for (const command of ['cat src/price.ts', "sed -n '1,9p' src/price.ts", 'pnpm test 2> src/price.ts', 'pnpm test > out.log 2>&1', "grep '=>' src/price.ts", "python3 -c \"print(open('src/price.ts').read())\""]) expect(edits(command), command).toEqual([]);
  });

  it('counts a session that started in a parent folder, and only its work in this project', async () => {
    const parent = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-parent-'))), home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-home-'))); made.push(parent, home);
    const root = join(parent, 'app');
    put(parent, { 'app/AGENTS.md': '## Context Map\n\n| Read when | Page |\n|---|---|\n| Prices | [p](docs/prices.md) |\n', 'app/docs/prices.md': 'In `src/price.ts`.\n', 'app/src/price.ts': '', 'other/docs/prices.md': '', 'other/src/price.ts': '' });
    const folder = `.claude/projects/${parent.replace(/[^A-Za-z0-9]/g, '-')}`;
    put(home, {
      [`${folder}/a.jsonl`]: [claude(parent, '2026-12-01T10:00:00Z', 'Read', { file_path: `${root}/docs/prices.md` }), claude(parent, '2026-12-01T10:01:00Z', 'Bash', { command: `sed -i '' s/a/b/ ${root}/src/price.ts` })].join('\n'),
      [`${folder}/b.jsonl`]: [claude(parent, '2026-12-01T10:00:00Z', 'Read', { file_path: `${parent}/other/docs/prices.md` }), claude(parent, '2026-12-01T10:01:00Z', 'Edit', { file_path: `${parent}/other/src/price.ts` })].join('\n'),
      // A worktree that was removed after the work.
      [`${folder}/d.jsonl`]: claude(parent, '2026-12-01T11:00:00Z', 'Bash', { command: `cd ${root}-worktrees/gone && echo x > src/price.ts` }),
      '.codex/sessions/2026/12/02/c.jsonl': [
        JSON.stringify({ type: 'session_meta', timestamp: '2026-12-02T10:00:00Z', payload: { cwd: parent } }),
        JSON.stringify({ type: 'response_item', timestamp: '2026-12-02T10:01:00Z', payload: { type: 'function_call', arguments: JSON.stringify({ cmd: 'echo x > src/price.ts', workdir: root }) } }),
      ].join('\n'),
    });
    const report = await mapUse({ root, home });
    expect(report).toMatchObject({ sessions: 3, editing: 3, editingAfterAPage: 1 });
    expect(report.pages[0]).toMatchObject({ opened: 1, changedItsFiles: 3, hadReadIt: 1 });
  });

  it.runIf(process.platform === 'darwin')('finds a log folder whose name has other letter case', async () => {
    const root = project(), home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-home-'))); made.push(home);
    put(home, { [`.claude/projects/${root.replace(/[^A-Za-z0-9]/g, '-').toUpperCase()}/a.jsonl`]: claude(root.toUpperCase(), '2026-12-01T10:00:00Z', 'Read', { file_path: `${root}/docs/prices.md` }) });
    expect((await mapUse({ root, home })).pages[0].opened).toBe(1);
  });

  it('counts work in a Joycraft worktree, not a scratch file in the local folder', async () => {
    const root = project(), log = join(root, 'log.jsonl');
    const edited = async (file: string) => { writeFileSync(log, claude(root, '2026-12-01T10:00:00Z', 'Edit', { file_path: `${root}/.joycraft/local/${file}` })); return (await sessionUse(log, { pages: mapPages(root), inProject: (cwd: string) => cwd.startsWith(root) }))!; };
    expect([...(await edited('worktrees/x/src/price.ts')).covered.keys()]).toEqual(['docs/prices.md']);
    expect((await edited('scratch/src/price.ts')).edits).toBe(0);
  });

  it('says that it cannot tell, not zero, when no edit was seen', async () => {
    const root = project(), home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-home-'))); made.push(home);
    put(home, { [`.claude/projects/${root.replace(/[^A-Za-z0-9]/g, '-')}/a.jsonl`]: claude(root, '2026-12-01T10:00:00Z', 'Read', { file_path: `${root}/docs/prices.md` }) });
    const report = await mapUse({ root, home });
    expect(report).toMatchObject({ sessions: 1, editing: 0, editingAfterAPage: null });
    expect(report.pages[0]).toMatchObject({ opened: 1, beforeFirstEdit: null, changedItsFiles: null, hadReadIt: null });
    expect(report.limits).toMatch(/^Cannot tell/);
  });

  it('proposes a cut only where the counts carry it, and never for a record', () => {
    const row = { page: 'p.md', record: false, words: 100, sessions: 30, opened: 5, changedItsFiles: 4, hadReadIt: 2 };
    const checks = (change: object) => proposals([{ ...row, ...change }]).map((item: { check: string }) => item.check);
    expect(checks({})).toEqual([]);
    expect(checks({ opened: 0 })).toEqual(['never-opened']);
    expect(checks({ opened: 0, sessions: 19 })).toEqual([]);
    expect(checks({ words: 3001 })).toEqual(['too-long']);
    expect(checks({ hadReadIt: 1 })).toEqual(['changed-unread']);
    expect(checks({ record: true, opened: 0, words: 9000, hadReadIt: 0 })).toEqual([]);
  });

  it('works with no logs, and refuses an unknown flag', async () => {
    const root = project();
    expect(await mapUse({ root, home: join(root, 'none') })).toMatchObject({ sessions: 0, from: null });
    expect(spawnSync(process.execPath, [script, '--send'], { encoding: 'utf8' })).toMatchObject({ status: 1 });
  });
});
