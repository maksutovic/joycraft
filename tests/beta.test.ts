import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'tsup';
import { formatLeave, newer, newestFor, planLeave, withoutNewSettings } from '../src/beta.js';
import { betaRecord, type InstalledManifest } from '../src/install-v1.js';
import { filesForHosts } from '../src/payload.js';
import { tempDir } from './helpers/temp-dir.js';

// A beta is a prerelease of this package: these tests run real copies of the package
// with a beta or an older version in package.json. No test reads npm.
const repo = join(__dirname, '..');
const { parseYaml } = await import(pathToFileURL(join(repo, 'payload/.joycraft/runtime/config.mjs')).href);

let packages = '';
beforeAll(async () => {
  packages = mkdtempSync(join(tmpdir(), 'joycraft-beta-packages-'));
  await build({ entry: { cli: join(repo, 'src/cli.ts') }, format: ['esm'], outDir: join(packages, 'dist'), noExternal: [/.*/], silent: true, config: false, banner: { js: "import { createRequire as __r } from 'node:module'; const require = __r(import.meta.url);" } });
  for (const version of ['2.0.0-beta.1', '2.0.0-beta.2', '2.0.0', '1.99.0']) {
    const dir = join(packages, version);
    cpSync(join(packages, 'dist'), join(dir, 'dist'), { recursive: true });
    cpSync(join(repo, 'payload'), join(dir, 'payload'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'joycraft', version, type: 'module' }));
  }
}, 60_000);
afterAll(() => rmSync(packages, { recursive: true, force: true }));

function setup() {
  const base = realpathSync(tempDir('joycraft-beta-'));
  const home = join(base, 'home'), app = join(base, 'app'), bin = join(base, 'bin');
  for (const dir of [home, app, bin]) mkdirSync(dir);
  writeFileSync(join(app, 'package.json'), '{"name":"app"}\n');
  // npx as this command calls it, with the packages above in place of npm.
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\nshift\nversion="\${1#joycraft@}"; shift\n[ -d "${packages}/$version" ] || { echo "E404 $version" >&2; exit 1; }\n[ "$1" = update ] && [ -n "$FAIL_UPDATE" ] && { echo "the old version stopped" >&2; exit 1; }\n# The real 1.x has no check for a newer install; this 1.99.0 is 2.0 code, so it gets the flag.\n[ "$1 $version" = "update 1.99.0" ] && set -- "$@" --back\nexec "${process.execPath}" "${packages}/$version/dist/cli.js" "$@"\n`, { mode: 0o755 });
  const env = { ...process.env, HOME: home, USERPROFILE: home, PATH: `${bin}:${process.env.PATH}` };
  const run = (version: string, args: string[], more = {}) => spawnSync(process.execPath, [join(packages, version, 'dist/cli.js'), ...args], { cwd: existsSync(app) ? app : home, encoding: 'utf8', input: '', env: { ...env, ...more } });
  const ok = (version: string, ...args: string[]) => { const result = run(version, args); expect(result.status, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`).toBe(0); return result.stdout; };
  const manifest = () => JSON.parse(readFileSync(join(app, '.joycraft/installation.json'), 'utf8')) as InstalledManifest;
  const list = () => JSON.parse(readFileSync(join(home, '.joycraft/beta-projects.json'), 'utf8')).projects;
  return { home, app, run, ok, manifest, list };
}

/** Every file of the project with its bytes, without backups and local state. */
function tree(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string) => { for (const name of readdirSync(dir)) {
    const path = join(dir, name), rel = relative(root, path);
    if (/^(\.joycraft-backups|\.joycraft\/local)(\/|$)/.test(rel)) continue;
    if (statSync(path).isDirectory()) walk(path); else out[rel] = readFileSync(path, 'utf8');
  } };
  walk(root);
  return out;
}

describe.skipIf(process.platform === 'win32')('a beta from install to going back', () => {
  it('a stable install takes no beta skill; a beta adds it, records where it came from, and keeps the record over a newer beta', () => {
    const { app, ok, manifest, list } = setup();
    ok('1.99.0', 'init', '.', '--harness', 'claude,codex', '--yes');
    expect(existsSync(join(app, '.claude/skills/joycraft-beta/SKILL.md'))).toBe(false);
    expect(manifest().beta).toBeUndefined();
    expect(existsSync(join(app, '../home/.joycraft'))).toBe(false);

    const said = ok('2.0.0-beta.1', 'update', '.', '--yes', '--major');
    expect(said).toContain('This is a beta.');
    for (const path of ['.claude/skills/joycraft-beta/SKILL.md', '.agents/skills/joycraft-beta/SKILL.md', '.joycraft/runtime/beta.mjs']) expect(existsSync(join(app, path)), path).toBe(true);
    ok('2.0.0-beta.2', 'update', '.', '--yes');
    expect(manifest().beta).toMatchObject({ from: '1.99.0', versions: [{ version: '2.0.0-beta.1' }, { version: '2.0.0-beta.2' }] });
    expect(list()).toMatchObject([{ path: app, from: '1.99.0' }]);
    ok('2.0.0-beta.2', 'doctor', '.');
  });

  it('no file of a beta install sends an agent to npm latest, which is the older version', () => {
    const { app, ok } = setup();
    ok('2.0.0-beta.1', 'init', '.', '--harness', 'claude,codex', '--yes');
    expect(Object.entries(tree(app)).filter(([, text]) => text.includes('joycraft@latest')).map(([path]) => path)).toEqual([]);
  });

  it('the stable release ends the beta: the skill, the script and the record go, and the notes stay', () => {
    const { app, ok, manifest, list } = setup();
    ok('2.0.0-beta.2', 'init', '.', '--harness', 'claude', '--yes');
    execFileSync(process.execPath, ['.joycraft/runtime/beta.mjs', 'note', 'It stopped. Expected: it goes on.'], { cwd: app });
    ok('2.0.0', 'update', '.', '--yes');
    expect(manifest().beta).toBeUndefined();
    expect(existsSync(join(app, '.claude/skills/joycraft-beta'))).toBe(false);
    expect(existsSync(join(app, '.joycraft/runtime/beta.mjs'))).toBe(false);
    expect(list()).toMatchObject([{ path: app, ended: { version: '2.0.0' } }]);
    expect(ok('2.0.0', 'beta', 'report')).toContain('It stopped. Expected: it goes on.');
  });

  it('leave --plan writes nothing; leave puts the stable install back byte for byte', () => {
    const { app, ok, run, manifest } = setup();
    mkdirSync(join(app, '.claude'));
    writeFileSync(join(app, '.claude/settings.json'), '{\n  "model": "opus"\n}\n');
    ok('1.99.0', 'init', '.', '--harness', 'claude,codex', '--yes');
    writeFileSync(join(app, 'joycraft.yaml'), 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n');
    const stable = tree(app);
    ok('2.0.0-beta.1', 'update', '.', '--yes', '--major', '--prompt-hook');
    expect(readFileSync(join(app, '.claude/settings.json'), 'utf8')).toContain('route-hint.mjs');
    writeFileSync(join(app, 'joycraft.yaml'), `${readFileSync(join(app, 'joycraft.yaml'), 'utf8')}  readOnly: [Wiki]\nstanding:\n  stage: building\n`);
    const beta = tree(app);
    const plan = ok('2.0.0-beta.1', 'beta', 'leave', '.', '--plan');
    expect(plan).toContain('standing: and paths.readOnly');
    expect(plan).toContain('does not protect those read-only folders');
    expect(tree(app)).toEqual(beta);

    // Without --yes and without a person at the terminal nothing happens.
    expect(run('2.0.0-beta.1', ['beta', 'leave', '.']).status).not.toBe(0);
    expect(tree(app)).toEqual(beta);

    ok('2.0.0-beta.1', 'beta', 'leave', '.', '--yes');
    expect(manifest().joycraft).toBe('1.99.0');
    const back = tree(app);
    // The real 1.x writes no hook records; this 1.99.0 is 2.0 code and saw the hook.
    const { emptyHooks: _, routeHooks: __, ...record } = manifest() as InstalledManifest & { emptyHooks?: unknown; routeHooks?: unknown };
    back['.joycraft/installation.json'] = `${JSON.stringify(record, null, 2)}\n`;
    for (const path of new Set([...Object.keys(stable), ...Object.keys(back)])) expect(back[path], path).toBe(stable[path]);
    expect(existsSync(join(app, '.claude/skills/joycraft-beta'))).toBe(false);
    // The settings that were taken out are in the backup.
    const backup = readdirSync(join(app, '.joycraft-backups')).find((name) => name.startsWith('leave-'))!;
    expect(readFileSync(join(app, '.joycraft-backups', backup, 'files/joycraft.yaml'), 'utf8')).toContain('readOnly: [Wiki]');
  });

  it('when the older version stops, every file is as it was and the project is still on the beta', () => {
    const { app, ok, run, manifest } = setup();
    ok('1.99.0', 'init', '.', '--harness', 'claude,codex', '--yes');
    ok('2.0.0-beta.1', 'update', '.', '--yes', '--major', '--prompt-hook');
    writeFileSync(join(app, 'joycraft.yaml'), `${readFileSync(join(app, 'joycraft.yaml'), 'utf8')}standing:\n  stage: building\n`);
    const before = tree(app);
    const failed = run('2.0.0-beta.1', ['beta', 'leave', '.', '--yes'], { FAIL_UPDATE: '1' });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('still on 2.0.0-beta.1, and your settings are as they were');
    expect(failed.stderr).toContain('the old version stopped');
    expect(tree(app)).toEqual(before);
    const missing = run('2.0.0-beta.1', ['beta', 'leave', '.', '--to', '1.5.0', '--yes']);
    expect(missing.stderr).toContain('npx could not get joycraft@1.5.0. Nothing changed');
    expect(manifest().joycraft).toBe('2.0.0-beta.1');
    expect(tree(app)).toEqual(before);
  });

  it('an older version that was put over the beta by hand: leave takes the settings of 2.0 out, and the list says that the beta ended', () => {
    const { app, ok, run, manifest } = setup();
    ok('2.0.0-beta.1', 'init', '.', '--harness', 'claude', '--yes');
    const stable = readFileSync(join(app, 'joycraft.yaml'), 'utf8');
    writeFileSync(join(app, 'joycraft.yaml'), `${stable}standing:\n  stage: building\n`);
    ok('1.99.0', 'update', '.', '--yes', '--back');
    expect(ok('2.0.0-beta.1', 'beta', 'status', '.')).toMatch(/beta ended.*, now 1\.99\.0/);
    expect(ok('2.0.0-beta.1', 'beta', 'leave', '.', '--plan')).toContain('What the beta left behind goes');
    ok('2.0.0-beta.1', 'beta', 'leave', '.', '--yes');
    expect(readFileSync(join(app, 'joycraft.yaml'), 'utf8')).toBe(stable);
    expect(manifest().joycraft).toBe('1.99.0');
    expect(run('2.0.0-beta.1', ['beta', 'leave', '.', '--yes']).stderr).toContain('is not a beta');
  });

  it('a project that had no Joycraft hears that the stable version is installed; a follow-up kept for later is named', async () => {
    const { app, ok, home, list } = setup();
    ok('2.0.0-beta.1', 'init', '.', '--harness', 'claude', '--yes');
    const feature = join(app, parseYaml(readFileSync(join(app, 'joycraft.yaml'), 'utf8')).paths.features, 'shop');
    mkdirSync(feature, { recursive: true });
    writeFileSync(join(feature, 'follow-ups.json'), '{"entries":[{"outcome":"deferred"}]}');
    const npm = (async () => new Response(JSON.stringify({ latest: '1.14.3', beta: '2.0.0-beta.1' }))) as typeof fetch;
    const plan = await planLeave(app, undefined, npm);
    expect(plan).toMatchObject({ to: '1.14.3', fresh: true, deferred: ['shop'] });
    expect(formatLeave(plan)).toContain('it does not remove Joycraft');
    // A folder that is gone leaves the list.
    rmSync(app, { recursive: true });
    expect(list()).toHaveLength(1);
    const other = join(home, '../other'); mkdirSync(other);
    ok('2.0.0-beta.1', 'init', other, '--harness', 'claude', '--yes');
    expect(list().map((item: { path: string }) => item.path)).toEqual([other]);
  });

  it('goes back to an earlier beta, and an older command alone does not', () => {
    const { ok, run, manifest } = setup();
    ok('2.0.0-beta.1', 'init', '.', '--harness', 'claude', '--yes');
    ok('2.0.0-beta.2', 'update', '.', '--yes');
    const refused = run('2.0.0-beta.1', ['update', '.', '--yes']);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('npx joycraft@beta beta leave .');
    ok('2.0.0-beta.2', 'beta', 'leave', '.', '--to', '2.0.0-beta.1', '--yes');
    expect(manifest().joycraft).toBe('2.0.0-beta.1');
  });

  it('status names the version, where it came from, notes and edited files; a clone that is not on the list shows too', () => {
    const { app, home, ok } = setup();
    ok('2.0.0-beta.1', 'init', '.', '--harness', 'claude', '--yes');
    execFileSync(process.execPath, ['.joycraft/runtime/beta.mjs', 'note', 'API_KEY=abc123secret broke it'], { cwd: app });
    writeFileSync(join(app, '.claude/skills/joycraft-entry/SKILL.md'), 'mine\n');
    rmSync(join(home, '.joycraft'), { recursive: true });
    const { projects } = JSON.parse(ok('2.0.0-beta.1', 'beta', 'status', '.', '--json'));
    expect(projects).toMatchObject([{ path: app, installed: '2.0.0-beta.1', from: null, edited: ['.claude/skills/joycraft-entry/SKILL.md'], notes: [{ version: '2.0.0-beta.1' }] }]);
    expect(projects[0].notes[0].text).not.toContain('abc123secret');
  });
});

describe('beta rules', () => {
  it('orders versions: a release is newer than its betas, and beta.10 is newer than beta.9', () => {
    expect([newer('2.0.0', '2.0.0-beta.9'), newer('2.0.0-beta.10', '2.0.0-beta.9'), newer('2.0.0-beta.1', '1.14.3'), newer('2.0.0-beta.1', '2.0.0')]).toEqual([true, true, true, false]);
    expect(newestFor('2.0.0-beta.1', { latest: '1.14.3', beta: '2.0.0-beta.3' })).toBe('2.0.0-beta.3');
    expect(newestFor('2.0.0-beta.3', { latest: '2.0.1', beta: '2.0.0-beta.3' })).toBe('2.0.1');
    expect(newestFor('2.0.0-beta.3', { latest: '1.14.3', beta: '2.0.0-beta.3' })).toBeNull();
  });

  it('a stable version has no beta record, and the same beta twice is one entry', () => {
    expect(betaRecord(null, '2.0.0')).toBeUndefined();
    const first = betaRecord({ joycraft: '1.14.3' } as InstalledManifest, '2.0.0-beta.1')!;
    expect(betaRecord({ joycraft: '2.0.0-beta.1', beta: first } as InstalledManifest, '2.0.0-beta.1')).toEqual(first);
  });

  it.each([
    ['a block with comments around it', 'paths:\n  features: a\n  readOnly:\n    - Wiki\n    - Notes\n  context: c\n# keep\ncouncil:\n  members: 3\n\n  stages: [plan]\n# keep too\ntests:\n  gate: npm test\n', 'paths:\n  features: a\n  context: c\n# keep\n# keep too\ntests:\n  gate: npm test\n'],
    ['list items at the key\'s own depth, and Windows line ends', 'paths:\r\n  readOnly:\r\n  - Wiki\r\n  features: a\r\nstanding:\r\n  stage: building', 'paths:\r\n  features: a'],
    ['paths with nothing but readOnly, and mixed line ends', 'paths:\r\n  readOnly: [Wiki]\ntests:\n  gate: npm test\r\n', 'paths:\r\ntests:\n  gate: npm test\r\n'],
    ['nothing to take out', 'tests:\n  gate: npm test # council: no\n', 'tests:\n  gate: npm test # council: no\n'],
  ])('takes the 2.0 settings out of joycraft.yaml and no other line: %s', (_, before, after) => {
    expect(withoutNewSettings(before, parseYaml).text.trimEnd()).toBe(after.trimEnd());
  });

  it('refuses to go back in a project without a beta, to 0.7, and to a version that is not older', async () => {
    const root = tempDir('joycraft-beta-plan-');
    mkdirSync(join(root, '.joycraft'), { recursive: true });
    const put = (more: object) => writeFileSync(join(root, '.joycraft/installation.json'), JSON.stringify({ schemaVersion: 1, files: [], ...more }));
    put({ joycraft: '2.0.0' });
    await expect(planLeave(root)).rejects.toThrow('is not a beta');
    put({ joycraft: '2.0.0-beta.2', beta: { from: '1.14.3', since: '2026-12-23T00:00:00.000Z', versions: [] } });
    await expect(planLeave(root, '0.7.17')).rejects.toThrow('0.7 is not a version to go back to');
    await expect(planLeave(root, '2.0.0')).rejects.toThrow('is not older');
    await expect(planLeave(root, '; rm -rf .')).rejects.toThrow('--to needs a version');
    expect(await planLeave(root)).toMatchObject({ current: '2.0.0-beta.2', to: '1.14.3', edits: [] });
  });

  it('the beta skill ships only in a beta', () => {
    const paths = (beta: boolean) => filesForHosts(['claude', 'codex'], undefined, undefined, beta).map((file) => file.path).filter((path) => /beta/.test(path));
    expect(paths(false)).toEqual([]);
    expect(paths(true)).toEqual(['.agents/skills/joycraft-beta/SKILL.md', '.claude/skills/joycraft-beta/SKILL.md', '.joycraft/runtime/beta.mjs']);
  });
});
