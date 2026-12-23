import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mapPage, mapRows, mapView } from '../payload/.joycraft/runtime/map-view.mjs';

const script = join(__dirname, '../payload/.joycraft/runtime/map-view.mjs');
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const MAP = `# App

Rules.

## Context Map

| Document | Read it when… |
|---|---|
| [Billing](joycraft/context/billing.md) | Changing **prices** or \`src/pay\` |
| \`joycraft/context/gone.md\` | Never \\| ever |
| \`docs/\` | Looking for guides |

**Records** (search them):

| Document | Search it when… |
|---|---|
| \`joycraft/context/log.md\` | You need why |

## Commands

| \`not/a/page.md\` | outside the map |
`;
function project(git = true) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-map-')));
  dirs.push(root);
  put(root, '.joycraft/keep', '');
  put(root, 'AGENTS.md', MAP);
  put(root, 'joycraft.yaml', 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n');
  put(root, 'joycraft/context/billing.md', '# How billing works\n\nSee [old](missing.md). One two three.\n');
  put(root, 'joycraft/context/log.md', '---\n# not the title\n---\n# Log\n');
  put(root, 'docs/guide.md', '# Guide\n');
  if (git) for (const args of [['init', '-q'], ['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'x', '--date', '2026-01-02T12:00:00Z']]) {
    expect(spawnSync('git', args, { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: '2026-01-02T12:00:00Z' } }).status).toBe(0);
  }
  return root;
}

describe('the Context Map as data', () => {
  it('[AC:map-data] reads each row once, with when to read it and its group, and nothing outside the map', () => {
    expect(mapRows(MAP)).toEqual([
      { path: 'joycraft/context/billing.md', when: 'Changing prices or src/pay' },
      { path: 'joycraft/context/gone.md', when: 'Never | ever' },
      { path: 'docs/', when: 'Looking for guides' },
      { path: 'joycraft/context/log.md', when: 'You need why', group: 'Records' },
    ]);
  });

  it('[AC:map-data] a path in the "when" column is not the page, also when that column is first', () => {
    expect(mapRows('## Context Map\n\n| When | Page |\n|---|---|\n| Changing `docs/pay.md` | `docs/billing.md` |\n')).toEqual([{ path: 'docs/billing.md', when: 'Changing docs/pay.md' }]);
    // One column says both, or the table has only one column.
    expect(mapRows('## Context Map\n\n| Document (and when to read it) | Owner |\n|---|---|\n| `docs/billing.md` | Ana |\n')).toEqual([{ path: 'docs/billing.md', when: 'Ana' }]);
    expect(mapRows('## Context Map\n\n| When to read |\n|---|\n| `docs/billing.md` |\n')).toEqual([{ path: 'docs/billing.md', when: '' }]);
  });

  it('[AC:map-data] a pattern stands for a folder, and one page that cannot be read does not stop the map', () => {
    const root = project();
    put(root, 'docs/adr/1.md', '# One\n');
    put(root, 'AGENTS.md', '## Context Map\n\n| Page | When |\n|---|---|\n| `docs/adr/*.md` | Why |\n| `gone/*.md` | Never |\n| `joycraft/context/log.md` | Then |\n| `joycraft/context/billing.md` | Pay |\n| `../other/x.md` | Out |\n');
    chmodSync(join(root, 'joycraft/context/log.md'), 0o000);
    const [many, gone, locked, billing] = mapView({ root }).pages as any[];
    expect([many.folder, many.missing, gone.missing]).toEqual([true, undefined, true]);
    // A row that leads out of the project does not take the other pages' days away.
    expect(billing.changed).toBe('2026-01-02');
    // An administrator can read every file.
    if (process.getuid?.() !== 0 && process.platform !== 'win32') expect(locked.findings[0].detail).toMatch(/^This page cannot be read/);
    rmSync(join(root, 'AGENTS.md'));
    expect(() => mapPage({ root, page: 'docs/adr/1.md' })).toThrow(/no AGENTS\.md/);
  });

  it('[AC:map-data] gives each page its title, size, last change and findings, and says which page is not there', () => {
    const view = mapView({ root: project() });
    const [billing, gone, docs, log] = view.pages;
    expect(billing).toMatchObject({ title: 'How billing works', words: 9, changed: '2026-01-02' });
    expect(billing.findings.map((item: any) => item.check)).toContain('broken-link');
    expect(gone).toMatchObject({ missing: true });
    expect(docs).toMatchObject({ folder: true });
    expect(log).toMatchObject({ title: 'Log', findings: [] });
    expect(view.entry).toMatchObject({ path: 'AGENTS.md', title: 'App', hasMap: true });
    expect(view.others.every((item: any) => item.path !== 'joycraft/context/billing.md')).toBe(true);
  });

  it('[AC:map-data] works without Git and without a map, and says what to do with no AGENTS.md', () => {
    const root = project(false);
    expect(mapView({ root }).pages[0].changed).toBeUndefined();
    put(root, 'AGENTS.md', '# App\n');
    expect([mapView({ root }).entry.hasMap, mapView({ root }).pages]).toEqual([false, []]);
    rmSync(join(root, 'AGENTS.md'));
    const ran = spawnSync(process.execPath, [script, '--root', root], { encoding: 'utf8' });
    expect([ran.status, ran.stderr]).toEqual([1, expect.stringContaining('set up Joycraft')]);
  });

  it('[AC:map-data] shows the text of a mapped page and of no other file', () => {
    const root = project();
    expect(mapPage({ root, page: 'joycraft/context/billing.md' }).text).toContain('# How billing works');
    expect(mapPage({ root, page: 'AGENTS.md' }).text).toBe(MAP);
    for (const page of ['joycraft.yaml', '../outside.md', 'not/a/page.md']) expect(() => mapPage({ root, page }), page).toThrow(/not on the Context Map/);
    const outside = project(false);
    rmSync(join(root, 'joycraft/context/log.md'));
    symlinkSync(join(outside, 'joycraft.yaml'), join(root, 'joycraft/context/log.md'));
    expect(() => mapPage({ root, page: 'joycraft/context/log.md' })).toThrow(/not in this project/);
    expect(mapView({ root }).pages.at(-1)).toMatchObject({ missing: true });
  });
});
