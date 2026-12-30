import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// sl2-04: a release the user only needs to hear about is one plain line, once per
// version per 7 days. An automatic update and a migration keep the JSON flow.
const repo = join(__dirname, '..');
const modulePath = join(repo, 'payload', '.joycraft', 'runtime', 'update-check.mjs');
const day = 24 * 60 * 60 * 1000;
const start = Date.UTC(2026, 10, 23);

type Main = (argv: string[], root: string, options: { fetcher: typeof fetch; now: number }) => Promise<unknown>;
const load = async (): Promise<{ main: Main }> => import(modulePath);

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(installed: string, update?: Record<string, unknown>) {
  const root = mkdtempSync(join(tmpdir(), 'jc-update-'));
  dirs.push(root);
  mkdirSync(join(root, '.joycraft', 'local'), { recursive: true });
  writeFileSync(join(root, '.joycraft', 'installation.json'), JSON.stringify({ joycraft: installed }));
  if (update) writeFileSync(join(root, '.joycraft', 'local', 'preferences.json'), JSON.stringify({ update }));
  return root;
}

// A stubbed registry: no test reads the live npm registry.
function registry(latest: string, notes: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const fetcher = (async (url: string) => {
    calls.push(url);
    const packument = { 'dist-tags': { latest }, versions: { [latest]: { joycraft: { release: latest, summary: 'Faster close.', ...notes } } } };
    return { ok: true, status: 200, json: async () => packument };
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

async function check(root: string, fetcher: typeof fetch, now: number) {
  const { main } = await load();
  const printed: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { printed.push(args.join(' ')); });
  const result = await main(['check'], root, { fetcher, now });
  vi.restoreAllMocks();
  return { printed, result: result as { action?: string } | null };
}

describe('update notice', () => {
  it('[AC:sl2-04] two checks in a row with a newer stable release: one plain line, then nothing', async () => {
    const root = project('1.9.3');
    const { fetcher } = registry('1.9.4');
    const first = await check(root, fetcher, start);
    expect(first.printed).toEqual(['Joycraft 1.9.4 is available (you have 1.9.3). Say "update Joycraft" to update, or "no Joycraft updates" to turn this off.']);
    expect(first.printed.join('')).not.toContain('{');
    const second = await check(root, fetcher, start + 1000);
    expect(second.printed).toEqual([]);
    const { update } = JSON.parse(readFileSync(join(root, '.joycraft', 'local', 'preferences.json'), 'utf8'));
    expect(update.snoozed).toEqual({ version: '1.9.4', until: start + 7 * day });
  });

  it('names the open known problems in the same line, also with updates off, and never stops on a bad page', async () => {
    const root = project('1.9.3');
    mkdirSync(join(root, 'docs', 'context'), { recursive: true });
    writeFileSync(join(root, 'docs', 'context', 'promises.md'), '| Promise | Check | Why |\n|---|---|---|\n| Reports open fast | `touch ran.txt` | Known problem until 2999-01-31: "after the demo" |\n');
    const open = 'Known problem: Reports open fast (until 2999-01-31). Say "fix it" or "leave it until <date>".';
    const { fetcher } = registry('1.9.4');
    expect((await check(root, fetcher, start)).printed).toEqual([expect.stringMatching(/^Known problem: Reports open fast .* Joycraft 1\.9\.4 is available/)]);
    expect((await check(root, fetcher, start + 1000)).printed).toEqual([open]);
    expect(existsSync(join(root, 'ran.txt'))).toBe(false);
    writeFileSync(join(root, 'joycraft.yaml'), 'standing:\n  stage: nonsense\n');
    expect((await check(root, fetcher, start + 2000)).printed).toEqual([]);
  });

  it('[AC:sl2-04] a minor release is a plain line too', async () => {
    const { printed } = await check(project('1.8.1'), registry('1.9.4').fetcher, start);
    expect(printed).toEqual([expect.stringMatching(/^Joycraft 1\.9\.4 is available \(you have 1\.8\.1\)\. Say "update Joycraft"/)]);
  });

  it('[AC:sl2-04] after 7 days the line prints again', async () => {
    const root = project('1.9.3');
    const { fetcher } = registry('1.9.4');
    expect((await check(root, fetcher, start)).printed).toHaveLength(1);
    expect((await check(root, fetcher, start + 7 * day - 1)).printed).toEqual([]);
    const later = await check(root, fetcher, start + 7 * day);
    expect(later.printed).toEqual([expect.stringContaining('Joycraft 1.9.4 is available (you have 1.9.3).')]);
  });

  it('[AC:sl2-04] an auto-safe patch still returns action apply, as JSON, every time', async () => {
    const root = project('1.9.3', { policy: 'auto-safe' });
    const { fetcher } = registry('1.9.4', { autoSafeEligible: true });
    for (const now of [start, start + 1000]) {
      const { printed, result } = await check(root, fetcher, now);
      expect(result?.action).toBe('apply');
      expect(JSON.parse(printed.join('\n'))).toMatchObject({ action: 'apply', latest: '1.9.4', kind: 'patch' });
    }
  });

  it('[AC:sl2-04] a migration keeps the JSON and asks', async () => {
    const { printed } = await check(project('1.9.3'), registry('2.0.0').fetcher, start);
    expect(JSON.parse(printed.join('\n'))).toMatchObject({ action: 'ask', kind: 'migration', latest: '2.0.0' });
  });

  it('[AC:sl2-04] policy off is silent and reads nothing', async () => {
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(project('1.9.3', { policy: 'off' }), fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
  });

  it('[AC:r6-pin-major] a pinned project hears of a new major once in seven days, not in every session', async () => {
    const root = project('1.9.3', { pin: true });
    const { fetcher } = registry('2.0.0');
    expect((await check(root, fetcher, start)).printed).toEqual(['Joycraft 2.0.0 is available. This project stays on 1.9.3 by choice.']);
    expect((await check(root, fetcher, start + day)).printed).toEqual([]);
    expect((await check(root, fetcher, start + 8 * day)).printed).toHaveLength(1);
  });

  it('[AC:sl2-04] a pinned project gets its note as one plain line, once', async () => {
    const root = project('1.9.3', { pin: true });
    const { fetcher } = registry('1.9.4');
    expect((await check(root, fetcher, start)).printed).toEqual(['Joycraft 1.9.4 is available. This project stays on 1.9.3 by choice.']);
    expect((await check(root, fetcher, start + 1000)).printed).toEqual([]);
  });
});

// spec-5: preferences, snooze and the fetch cache live in the main checkout, so a
// linked worktree of the same repo shares them.
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });

function repoWithWorktree(installed: string) {
  const main = project(installed);
  writeFileSync(join(main, '.gitignore'), '.joycraft/local/\n');
  git(main, 'init', '-q');
  git(main, 'add', '.');
  git(main, 'commit', '-qm', 'init');
  const linked = join(mkdtempSync(join(tmpdir(), 'jc-update-wt-')), 'tree');
  dirs.push(join(linked, '..'));
  git(main, 'worktree', 'add', '-q', linked);
  return { main, linked };
}

async function run(argv: string[], root: string) {
  const { main } = await load();
  return main(argv, root, { fetcher: registry('1.9.4').fetcher, now: start });
}

describe('update check across linked worktrees', () => {
  it('[AC:spec-5-1] policy off in the main checkout silences a linked worktree with no fetch', async () => {
    const { main, linked } = repoWithWorktree('1.9.3');
    await run(['policy', 'off'], main);
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(linked, fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
  });

  it('[AC:spec-5-2] a snooze and cache from the main checkout hold in a linked worktree', async () => {
    const { main, linked } = repoWithWorktree('1.9.3');
    const { fetcher, calls } = registry('1.9.4');
    expect((await check(main, fetcher, start)).printed).toHaveLength(1);
    expect((await check(linked, fetcher, start + 1000)).printed).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('[AC:spec-5-2] a snooze and cache from a linked worktree hold in the main checkout', async () => {
    const { main, linked } = repoWithWorktree('1.9.3');
    const { fetcher, calls } = registry('1.9.4');
    expect((await check(linked, fetcher, start)).printed).toHaveLength(1);
    expect((await check(main, fetcher, start + 1000)).printed).toEqual([]);
    expect(calls).toHaveLength(1);
    expect(existsSync(join(linked, '.joycraft', 'local', 'preferences.json'))).toBe(false);
  });

  it('[AC:spec-5-3] a repo with no linked worktrees keeps its settings under its own root', async () => {
    const root = project('1.9.3');
    git(root, 'init', '-q');
    const { fetcher, calls } = registry('1.9.4');
    expect((await check(root, fetcher, start)).printed).toHaveLength(1);
    expect((await check(root, fetcher, start + 1000)).printed).toEqual([]);
    expect(calls).toHaveLength(1);
    const { update } = JSON.parse(readFileSync(join(root, '.joycraft', 'local', 'preferences.json'), 'utf8'));
    expect(update.snoozed).toEqual({ version: '1.9.4', until: start + 7 * day });
    expect(existsSync(join(root, '.joycraft', 'local', 'update-check.json'))).toBe(true);
  });

  it('[AC:spec-5-3] a subfolder install with no linked worktree keeps reading its own settings', async () => {
    const top = mkdtempSync(join(tmpdir(), 'jc-update-sub-'));
    dirs.push(top);
    writeFileSync(join(top, 'README.md'), 'repo\n');
    git(top, 'init', '-q');
    git(top, 'add', '.');
    git(top, 'commit', '-qm', 'init');
    const app = join(top, 'app');
    mkdirSync(join(app, '.joycraft', 'local'), { recursive: true });
    writeFileSync(join(app, '.joycraft', 'installation.json'), JSON.stringify({ joycraft: '1.9.3' }));
    writeFileSync(join(app, '.joycraft', 'local', 'preferences.json'), JSON.stringify({ update: { policy: 'off' } }));
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(app, fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
    expect(existsSync(join(top, '.joycraft'))).toBe(false);
  });
});

describe('update check when only some trees have Joycraft', () => {
  it('[AC:spec-5-1] a linked worktree whose main checkout has no Joycraft leaves main clean', async () => {
    const main = mkdtempSync(join(tmpdir(), 'jc-update-plain-'));
    dirs.push(main);
    writeFileSync(join(main, 'README.md'), 'repo\n');
    git(main, 'init', '-q');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'init');
    const linked = join(mkdtempSync(join(tmpdir(), 'jc-update-wt-')), 'tree');
    dirs.push(join(linked, '..'));
    git(main, 'worktree', 'add', '-q', linked);
    mkdirSync(join(linked, '.joycraft'), { recursive: true });
    writeFileSync(join(linked, '.joycraft', 'installation.json'), JSON.stringify({ joycraft: '1.9.3' }));
    await run(['policy', 'off'], linked);
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(linked, fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: main, encoding: 'utf8' })).toBe('');
    expect(existsSync(join(main, '.joycraft'))).toBe(false);
  });

  it('[AC:spec-5-1] a subfolder install shares settings with the same subfolder in the main checkout', async () => {
    const top = mkdtempSync(join(tmpdir(), 'jc-update-subwt-'));
    dirs.push(top);
    mkdirSync(join(top, 'app', '.joycraft'), { recursive: true });
    writeFileSync(join(top, 'app', '.joycraft', 'installation.json'), JSON.stringify({ joycraft: '1.9.3' }));
    writeFileSync(join(top, '.gitignore'), '.joycraft/local/\n');
    git(top, 'init', '-q');
    git(top, 'add', '.');
    git(top, 'commit', '-qm', 'init');
    const linked = join(mkdtempSync(join(tmpdir(), 'jc-update-wt-')), 'tree');
    dirs.push(join(linked, '..'));
    git(top, 'worktree', 'add', '-q', linked);
    await run(['policy', 'off'], join(top, 'app'));
    expect(existsSync(join(top, '.joycraft'))).toBe(false);
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(join(linked, 'app'), fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
  });

  it('[AC:spec-5-1] a policy saved earlier in a linked worktree is still read when main has none', async () => {
    const { linked } = repoWithWorktree('1.9.3');
    mkdirSync(join(linked, '.joycraft', 'local'), { recursive: true });
    writeFileSync(join(linked, '.joycraft', 'local', 'preferences.json'), JSON.stringify({ update: { policy: 'off' } }));
    const { fetcher, calls } = registry('1.9.4');
    const { printed, result } = await check(linked, fetcher, start);
    expect([printed, result, calls]).toEqual([[], null, []]);
  });
});

// Review round 2 (b-legacy-pin): settings a linked worktree saved in its own folder keep
// holding there after any write to the shared file, until the shared file sets the same key.
describe('settings saved earlier in a linked worktree', () => {
  const pinNote = (latest: string) => `Joycraft ${latest} is available. This project stays on 1.9.3 by choice.`;

  function legacy(update: Record<string, unknown>) {
    const trees = repoWithWorktree('1.9.3');
    mkdirSync(join(trees.linked, '.joycraft', 'local'), { recursive: true });
    writeFileSync(join(trees.linked, '.joycraft', 'local', 'preferences.json'), JSON.stringify({ update }));
    return trees;
  }

  it('[AC:spec-5-1] a pin saved earlier in a linked worktree survives the snooze its own note writes', async () => {
    const { main, linked } = legacy({ pin: true });
    expect((await check(linked, registry('1.9.4').fetcher, start)).printed).toEqual([pinNote('1.9.4')]);
    expect((await check(linked, registry('1.9.4').fetcher, start + 1000)).printed).toEqual([]);
    expect((await check(linked, registry('1.9.5').fetcher, start + 8 * day)).printed).toEqual([pinNote('1.9.5')]);
    expect(JSON.parse(readFileSync(join(linked, '.joycraft', 'local', 'preferences.json'), 'utf8'))).toEqual({ update: { pin: true } });
    expect(JSON.parse(readFileSync(join(main, '.joycraft', 'local', 'preferences.json'), 'utf8')).update.pin).toBeUndefined();
  });

  it('[AC:spec-5-1] that pin survives a snooze from the main checkout and a policy change, and ends on unpin', async () => {
    const { main, linked } = legacy({ pin: true });
    expect((await check(main, registry('1.9.4').fetcher, start)).printed).toEqual([expect.stringContaining('Say "update Joycraft"')]);
    await run(['policy', 'notify'], linked);
    expect((await check(linked, registry('1.9.5').fetcher, start + 8 * day)).printed).toEqual([pinNote('1.9.5')]);
    await run(['unpin'], linked);
    expect((await check(linked, registry('1.9.6').fetcher, start + 16 * day)).printed).toEqual([expect.stringContaining('Say "update Joycraft"')]);
  });

  it('[AC:spec-5-1] policy off saved earlier in a linked worktree holds after main writes, until main sets a policy', async () => {
    const { main, linked } = legacy({ policy: 'off' });
    expect((await check(main, registry('1.9.4').fetcher, start)).printed).toHaveLength(1);
    const quiet = registry('1.9.5');
    expect((await check(linked, quiet.fetcher, start + 8 * day)).printed).toEqual([]);
    expect(quiet.calls).toEqual([]);
    await run(['policy', 'notify'], main);
    expect((await check(linked, registry('1.9.5').fetcher, start + 8 * day)).printed).toHaveLength(1);
  });

  it('[AC:spec-5-2] a snooze saved earlier in a linked worktree holds against an older shared snooze', async () => {
    const { main, linked } = legacy({ snoozed: { version: '1.9.4', until: start + 7 * day } });
    writeFileSync(join(main, '.joycraft', 'local', 'preferences.json'), JSON.stringify({ update: { snoozed: { version: '1.9.2', until: start + day } } }));
    expect((await check(linked, registry('1.9.4').fetcher, start + 1000)).printed).toEqual([]);
    expect((await check(linked, registry('1.9.4').fetcher, start + 7 * day)).printed).toHaveLength(1);
    expect((await check(linked, registry('1.9.4').fetcher, start + 7 * day + 1000)).printed).toEqual([]);
  });

  it('[AC:spec-5-2] a long snooze of an older release saved earlier in a linked worktree does not repeat the line for a newer one', async () => {
    const { linked } = legacy({ snoozed: { version: '1.9.4', until: start + 400 * day } });
    expect((await check(linked, registry('1.9.5').fetcher, start)).printed).toHaveLength(1);
    expect((await check(linked, registry('1.9.5').fetcher, start + 1000)).printed).toEqual([]);
    expect((await check(linked, registry('1.9.5').fetcher, start + 2 * day)).printed).toEqual([]);
  });
});

// rc11: a UI host (an IDE side panel) reads the update state without changing it.
function tree(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { files[`${path}/`] = ''; walk(path); } else files[path] = readFileSync(path).toString('base64');
    }
  };
  walk(root);
  return files;
}

describe('update-check status --json', () => {
  it('[AC:rc11-status-json] reports versions from the cache and leaves the file tree byte-identical', async () => {
    const root = project('1.9.3', { policy: 'notify' });
    writeFileSync(join(root, '.joycraft', 'local', 'update-check.json'), JSON.stringify({ fetchedAt: start, version: '2.0.0', summary: 'Big change.' }));
    const before = tree(root);
    const { main } = await load();
    const printed: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { printed.push(args.join(' ')); });
    const fetcher = (async () => { throw new Error('status must not read the registry'); }) as unknown as typeof fetch;
    await main(['status', '--json'], root, { fetcher, now: start + 10 * day });
    vi.restoreAllMocks();
    expect(printed).toHaveLength(1);
    expect(JSON.parse(printed[0])).toEqual({
      schemaVersion: 1, installed: '1.9.3', latest: '2.0.0', updateAvailable: true, kind: 'migration', major: true,
      summary: 'Big change.', checkedAt: new Date(start).toISOString(), policy: 'notify', pinned: false, snoozedUntil: null,
    });
    expect(tree(root)).toEqual(before);
  });

  it('[AC:rc11-status-json] with no cache and no local folder it reports nulls and creates nothing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'jc-update-'));
    dirs.push(root);
    mkdirSync(join(root, '.joycraft'));
    writeFileSync(join(root, '.joycraft', 'installation.json'), JSON.stringify({ joycraft: '1.9.3' }));
    const before = tree(root);
    const { main } = await load();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await main(['status', '--json'], root, { fetcher: registry('1.9.4').fetcher, now: start });
    vi.restoreAllMocks();
    expect(result).toMatchObject({ installed: '1.9.3', latest: null, updateAvailable: false, kind: null, major: false, checkedAt: null });
    expect(existsSync(join(root, '.joycraft', 'local'))).toBe(false);
    expect(tree(root)).toEqual(before);
  });

  it('[AC:rc11-status-json] --refresh reads the registry and saves only the cache', async () => {
    const root = project('1.9.3');
    const { fetcher, calls } = registry('1.9.4');
    const { main } = await load();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await main(['status', '--json', '--refresh'], root, { fetcher, now: start });
    vi.restoreAllMocks();
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ latest: '1.9.4', updateAvailable: true, kind: 'patch', major: false });
    expect(existsSync(join(root, '.joycraft', 'local', 'preferences.json'))).toBe(false);
  });
});

describe('a project that tests a beta', () => {
  const tags = (latest: string, beta: string) => (async () => ({ ok: true, status: 200, json: async () => ({ 'dist-tags': { latest, beta },
    versions: Object.fromEntries([latest, beta].map((version) => [version, { joycraft: { release: version, summary: `About ${version}.` } }])) }) })) as unknown as typeof fetch;
  it.each([
    ['2.0.0-beta.2', '1.14.3', '2.0.0-beta.10', '2.0.0-beta.10'],
    ['2.0.0-beta.2', '2.0.0', '2.0.0-beta.2', '2.0.0'],
    ['2.0.0-beta.2', '1.14.3', '2.0.0-beta.2', null],
    ['1.14.3', '1.14.3', '2.0.0-beta.2', null],
  ])('%s with latest %s and beta %s hears of %s', async (installed, latest, beta, told) => {
    const { check, notice, status } = await import(modulePath);
    const root = project(installed), options = { fetcher: tags(latest, beta), now: start };
    const result = await check(root, options);
    expect(result?.latest ?? null).toBe(told);
    if (told) expect(notice(result)).toBe(`Joycraft ${told} is available (this project tests ${installed}). Say "update Joycraft" to update, or "leave the Joycraft beta" to go back.`);
    expect(await status(root, options)).toMatchObject({ installed, updateAvailable: told !== null });
  });
});
