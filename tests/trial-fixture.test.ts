import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setupFixture } from '../scripts/trial/fixture.mjs';

// Spec 02 (2026-11-29-governance-and-canon): one command sets up a throwaway
// fixture project on the branch build. The pack and both installs are stubbed:
// the branch CLI is this checkout's build, and the "published" install is that
// same build, so no network is used.
const repo = join(__dirname, '..');
const cli = join(repo, '.test-dist-fixture/cli.js');
const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version;
const dirs: string[] = [];

beforeAll(() => {
  execFileSync(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist-fixture', '--no-config'], { cwd: repo, stdio: 'ignore' });
}, 120000);
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

const base = () => { const dir = mkdtempSync(join(tmpdir(), 'joycraft-fixture-test-')); dirs.push(dir); return dir; };
const branchCli = (args: string[], cwd: string) => {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', input: '' });
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
};
const stubs = (lines: string[]) => ({
  repo,
  build: false,
  pack: async (folder: string) => join(folder, `joycraft-${version}.tgz`),
  branchCli,
  // A stand-in 1.x release: an older version, no joycraft.yaml (1.x writes none) and one stale file.
  publishedInstall: async (cwd: string) => {
    branchCli(['init', '.', '--harness', 'claude', '--yes'], cwd);
    const manifest = join(cwd, '.joycraft/installation.json');
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), joycraft: '1.14.3' }, null, 2));
    rmSync(join(cwd, 'joycraft.yaml'));
    writeFileSync(join(cwd, '.joycraft/references/update.md'), 'released text\n');
  },
  log: (line: string) => lines.push(line),
});
const installedVersion = (dir: string) => JSON.parse(readFileSync(join(dir, '.joycraft/installation.json'), 'utf8')).joycraft;
const commits = (dir: string) => execFileSync('git', ['log', '--oneline'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').length;

describe('fixture project for the branch build', () => {
  it('[AC:fixture-projects] makes fresh/ and upgrade/ Git projects with the branch version installed', async () => {
    const lines: string[] = [];
    const where = base();
    const result = await setupFixture({ ...stubs(lines), base: where });
    expect(result.folder).toBe(join(where, `joycraft-fixture-${version}`));
    for (const name of ['fresh', 'upgrade']) {
      const dir = join(result.folder, name);
      for (const file of ['package.json', 'src/sum.js', 'test/sum.test.js']) expect(existsSync(join(dir, file)), `${name}/${file}`).toBe(true);
      expect(installedVersion(dir)).toBe(version);
    }
    // upgrade/: the app, a docs/context page, then the published install, each committed; the branch update then changes it.
    const upgrade = join(result.folder, 'upgrade');
    expect(commits(upgrade)).toBe(3);
    // [AC:layout-fixture] fresh/ records joycraft/ folders; upgrade/ keeps its docs/ knowledge in place.
    expect(readFileSync(join(result.folder, 'fresh', 'joycraft.yaml'), 'utf8')).toContain('  context: joycraft/context\n');
    expect(readFileSync(join(upgrade, 'joycraft.yaml'), 'utf8')).toContain('  context: docs/context\n');
    expect(existsSync(join(upgrade, 'docs/context/app.md'))).toBe(true);
    expect(execFileSync('git', ['show', 'HEAD:.joycraft/installation.json'], { cwd: upgrade, encoding: 'utf8' })).toContain('"joycraft": "1.14.3"');
    expect(readFileSync(join(upgrade, '.joycraft/references/update.md'), 'utf8')).not.toBe('released text\n');
  }, 60000);

  it('[AC:r4-fixture] with a 2.x release published, upgrade/ keeps the joycraft/ folders that release recorded', async () => {
    const lines: string[] = [];
    const publishedInstall = async (cwd: string) => { branchCli(['init', '.', '--harness', 'claude', '--yes'], cwd); writeFileSync(join(cwd, '.joycraft/references/update.md'), 'released text\n'); };
    const { folder } = await setupFixture({ ...stubs(lines), publishedInstall, base: base() });
    expect(readFileSync(join(folder, 'upgrade/joycraft.yaml'), 'utf8')).toContain('  context: joycraft/context\n');
  }, 60000);

  it('[AC:published-step-stub] a failed published install stops with one line naming the command; fresh/ stays usable', async () => {
    const lines: string[] = [];
    const where = base();
    const failing = { ...stubs(lines), base: where, publishedInstall: async () => { throw new Error('registry unreachable'); } };
    const folder = join(where, `joycraft-fixture-${version}`);
    await expect(setupFixture(failing)).rejects.toThrow(`The published install failed: npx joycraft@latest init . --yes --harness claude (registry unreachable). Delete ${folder} before the next run.`);
    expect(installedVersion(join(where, `joycraft-fixture-${version}`, 'fresh'))).toBe(version);
  }, 60000);

  it('[AC:checklist] prints the fixture path and a checklist of at most 8 lines', async () => {
    const lines: string[] = [];
    const where = base();
    await setupFixture({ ...stubs(lines), base: where });
    const at = lines.indexOf(`Fixture ready: ${join(where, `joycraft-fixture-${version}`)}`);
    expect(at).toBeGreaterThanOrEqual(0);
    const checklist = lines.slice(at + 1);
    expect(checklist.length).toBeGreaterThan(0);
    expect(checklist.length).toBeLessThanOrEqual(8);
    expect(checklist.join('\n')).toMatch(/fresh\/[\s\S]*small job[\s\S]*upgrade\/[\s\S]*feature[\s\S]*release notes[\s\S]*[Dd]elete/);
  }, 60000);

  it('[AC:fixture-projects] a second run with the same version stops and names the existing folder', async () => {
    const where = base();
    await setupFixture({ ...stubs([]), base: where });
    await expect(setupFixture({ ...stubs([]), base: where })).rejects.toThrow(`A fixture for ${version} already exists: ${join(where, `joycraft-fixture-${version}`)}`);
  }, 60000);

  it('[review-2] --base with no folder stops with one line', () => {
    const result = spawnSync(process.execPath, [join(repo, 'scripts/trial/fixture.mjs'), '--base'], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe('--base needs a folder: node scripts/trial/fixture.mjs --base <dir>');
  });

  it('[AC:release-guide] the release guide and AGENTS.md name the fixture step', () => {
    const guide = readFileSync(join(repo, 'docs/guides/releasing.md'), 'utf8');
    expect(guide).toMatch(/^## Before a release PR: run the fixture$/m);
    expect(guide).toContain('node scripts/trial/fixture.mjs');
    expect(readFileSync(join(repo, 'AGENTS.md'), 'utf8')).toContain('| Fixture run | `node scripts/trial/fixture.mjs` | Before a release PR');
  });
});
