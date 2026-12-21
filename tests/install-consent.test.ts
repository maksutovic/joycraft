import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// 2.0 release blockers from the hunt: every path that changes an existing
// install asks first, shows what it changes, and writes nothing before the yes.
const repo = join(__dirname, '..');
// Its own build folder, so it never races another CLI test file's build.
const out = join(repo, '.test-dist-consent');
const cli = join(out, 'cli.js');
// Makes the CLI believe it runs at a terminal, so the [y/N] question can be answered.
const tty = join(out, 'tty.mjs');
const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version as string;
const dirs: string[] = [];

beforeAll(() => {
  execFileSync(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist-consent', '--no-config'], { cwd: repo, stdio: 'ignore' });
  writeFileSync(tty, 'process.stdin.isTTY = true;\nprocess.stdout.isTTY = true;\n');
}, 120000);
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', input: '' });
const answer = (dir: string, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ['--import', pathToFileURL(tty).href, cli, ...args], { cwd: dir, encoding: 'utf8', input });

const write = (dir: string, path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const read = (dir: string, path: string) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null);

/** Hash of every file in the project, backups included: "changes nothing" means no byte anywhere. */
function treeHash(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else hash.update(`${relative(root, path)}\0`).update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

const OLD_BLOCK = [
  '<!-- joycraft:managed -->',
  '- First action in each session: run `node .joycraft/runtime/update-check.mjs check`.',
  '- Work: first, before any question, page or edit, say `Path: small job` or `Path: feature`.',
  '<!-- /joycraft:managed -->',
].join('\n');
const ABOVE = '# App\n\nMy own rules above.\n\n';
const BELOW = '\n\n## Rules\n\n- Owner rule.\n';
const currentBlock = () => execFileSync(process.execPath, [join(repo, 'payload/.joycraft/runtime/entry-check.mjs'), 'block'], { encoding: 'utf8' }).replace(/\n$/, '');
const queue = JSON.stringify({ schemaVersion: 1, feature: 'search', specs: [{ id: 1, file: '01-x.md', depends_on: [], status: 'todo' }] });

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
  dirs.push(dir);
  write(dir, 'package.json', '{"name":"app","scripts":{"test":"node --test"}}\n');
  write(dir, 'AGENTS.md', `${ABOVE}${OLD_BLOCK}${BELOW}`);
  return dir;
}

const setVersion = (dir: string, joycraft: string) => {
  const path = join(dir, '.joycraft/installation.json');
  writeFileSync(path, `${JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), joycraft }, null, 2)}\n`);
};

/** A wired install that records 1.14.3, with its 1.x block in AGENTS.md and an open queue. */
function wired1x(hosts = 'codex'): string {
  const dir = project();
  expect(run(dir, 'init', '.', '--harness', hosts, '--yes').status).toBe(0);
  setVersion(dir, '1.14.3');
  // 1.x wrote no joycraft.yaml; its work folders are under docs/.
  rmSync(join(dir, 'joycraft.yaml'));
  write(dir, 'docs/features/search/specs/.joycraft-spec-queue.json', queue);
  rmSync(join(dir, '.joycraft/runtime/scope.mjs'));
  return dir;
}

describe('init on an existing install applies the update guards', () => {
  it('[AC:init-major] init --yes over a wired 1.14.3 install stops with exit 1 and status major, and changes nothing', () => {
    const dir = wired1x();
    const before = treeHash(dir);
    for (const args of [['init', '.', '--yes'], ['init', '.', '--harness', 'codex', '--yes'], ['init', '.']]) {
      const result = run(dir, ...args);
      expect(result.status, args.join(' ')).toBe(1);
      expect(result.stdout, args.join(' ')).toMatch(/major update from 1\.14\.3/);
      expect(treeHash(dir), args.join(' ')).toBe(before);
    }
    const json = run(dir, 'init', '.', '--yes', '--json');
    expect(json.status).toBe(1);
    const parsed = JSON.parse(json.stdout);
    expect(parsed).toMatchObject({ status: 'major', exitCode: 1, from: '1.14.3', to: version, openQueues: [{ feature: 'search', notDone: 1 }] });
    expect(parsed.managedBlock).toMatchObject({ updated: true });
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:init-major] init --yes --major refreshes the block with a backup, records the version and names open queues', () => {
    const dir = wired1x();
    const result = run(dir, 'init', '.', '--yes', '--major');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('1 specs in search are not done.');
    expect(read(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
    const backup = /The previous file is in (\S+)\/\./.exec(result.stdout)?.[1];
    expect(backup).toBeTruthy();
    expect(read(dir, join(backup!, 'files', 'AGENTS.md'))).toBe(`${ABOVE}${OLD_BLOCK}${BELOW}`);
    expect(JSON.parse(read(dir, '.joycraft/installation.json')!).joycraft).toBe(version);
  });

  it('[AC:init-major] init on a current install with nothing to write but the block and version updates them like update', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    setVersion(dir, `${version}-rc.0`);
    const result = JSON.parse(run(dir, 'init', '.', '--yes', '--json').stdout);
    expect(result.status).toBe('noop');
    expect(result.managedBlock).toMatchObject({ updated: true });
    expect(read(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
    expect(JSON.parse(read(dir, '.joycraft/installation.json')!).joycraft).toBe(version);
  });

  it('[AC:init-major] init --plan on a 1.x install shows the major changes, the block plan and open queues', () => {
    const dir = wired1x();
    const before = treeHash(dir);
    const text = run(dir, 'init', '.', '--plan');
    expect(text.status).toBe(0);
    expect(text.stdout).toContain('What changes:');
    expect(text.stdout).toContain("Will update Joycraft's block in AGENTS.md");
    expect(text.stdout).toContain('1 specs in search are not done.');
    const json = JSON.parse(run(dir, 'init', '.', '--plan', '--json').stdout);
    expect(json.major).toMatchObject({ from: '1.14.3', to: version });
    expect(json.openQueues).toEqual([{ feature: 'search', notDone: 1 }]);
    expect(treeHash(dir)).toBe(before);
  });
});

describe('no write before approval', () => {
  /** A current install whose only work is the block and the version record. */
  const staleNoop = () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    setVersion(dir, `${version}-rc.0`);
    return dir;
  };

  it('[AC:no-write] a no-op update without --yes and no terminal shows the block plan, exits 1 and writes nothing', () => {
    const dir = staleNoop();
    const before = treeHash(dir);
    for (const args of [['update', '.'], ['update', '.', '--json'], ['init', '.']]) {
      const result = run(dir, ...args);
      expect(result.status, args.join(' ')).toBe(1);
      expect(result.stdout, args.join(' ')).toContain("Will update Joycraft's block in AGENTS.md");
      expect(treeHash(dir), args.join(' ')).toBe(before);
    }
    expect(existsSync(join(dir, '.joycraft-backups'))).toBe(false);
  });

  it('[AC:no-write] a true no-op exits 0 without --yes and writes nothing', () => {
    const dir = project();
    write(dir, 'AGENTS.md', `${ABOVE}${currentBlock()}${BELOW}`);
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const before = treeHash(dir);
    const result = run(dir, 'update', '.');
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(/up to date/);
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:no-write] a terminal decline of a no-op update writes nothing', () => {
    const dir = staleNoop();
    const before = treeHash(dir);
    const result = answer(dir, 'n\n', 'update', '.');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Will update Joycraft's block in AGENTS.md");
    expect(result.stdout).toContain('Nothing changed.');
    expect(treeHash(dir)).toBe(before);

    const yes = answer(dir, 'y\n', 'update', '.');
    expect(yes.status, yes.stderr).toBe(0);
    expect(read(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
  });
});

describe('a major update shows what changes at every entry', () => {
  it('[AC:major-shown] a terminal update across a major shows the changes and the block plan, and a no writes nothing', () => {
    const dir = wired1x();
    const before = treeHash(dir);
    const result = answer(dir, 'n\n', 'update', '.');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/major update from 1\.14\.3/);
    expect(result.stdout).toContain('What changes:');
    expect(result.stdout).toContain('To go back: npx joycraft@1.14.3 update . --yes');
    expect(result.stdout).toContain("Will update Joycraft's block in AGENTS.md");
    expect(result.stdout).toContain('Nothing changed.');
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:major-shown] update --plan across a major shows the changes list, the block plan and the need for --major', () => {
    const dir = wired1x();
    const before = treeHash(dir);
    const text = run(dir, 'update', '.', '--plan');
    expect(text.status).toBe(0);
    expect(text.stdout).toMatch(/major update from 1\.14\.3/);
    expect(text.stdout).toContain('What changes:');
    expect(text.stdout).toContain("Will update Joycraft's block in AGENTS.md");
    const json = JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout);
    expect(json.major).toMatchObject({ from: '1.14.3', to: version, changes: expect.arrayContaining([expect.stringContaining('To go back')]) });
    // T-T1: the wave loss is named, both in the list and in the printed plan.
    const wave = json.major.changes.find((line: string) => line.includes('joycraft-wave'));
    expect(wave).toMatch(/Antigravity no longer prefers `joycraft-wave` by default/);
    expect(wave).toMatch(/installs only for Antigravity/);
    expect(text.stdout).toContain(wave);
    expect(json.managedBlock).toMatchObject({ updated: true });
    expect(treeHash(dir)).toBe(before);

    // Within a major, the plan names no major change.
    const same = project();
    expect(run(same, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    expect(run(same, 'update', '.', '--plan').stdout).not.toContain('What changes:');
    expect(JSON.parse(run(same, 'update', '.', '--plan', '--json').stdout).major).toBeUndefined();
  });

  it('[AC:pinned-consent] the major gate prints a consent command pinned to the version in its plan', () => {
    const dir = wired1x();
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`run: npx joycraft@${version} update . --yes --major`);
    expect(result.stdout).not.toContain('joycraft@latest update . --yes --major');
  });

  it('[AC:one-yes] the major stop tells an agent with the user\'s yes to run the pinned command, and one without it to ask', () => {
    const dir = wired1x();
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status).toBe(1);
    // A bare --yes still never applies a major.
    expect(treeHash(dir)).toBe(before);
    const consent = `npx joycraft@${version} update . --yes --major`;
    expect(result.stdout).toContain(`If the user already said yes or to update now (open queues included), run: ${consent}`);
    expect(result.stdout).toContain('Otherwise show the user this plan and these changes, and ask first.');
    const json = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout);
    expect(json).toMatchObject({ status: 'major', exitCode: 1, command: consent });
    expect(treeHash(dir)).toBe(before);
    // The update reference, which the entry skill and setup defer to, says the same.
    const reference = readFileSync(join(repo, 'payload/.joycraft/references/update.md'), 'utf8').replace(/\s+/g, ' ');
    expect(reference).toContain('run it if the user already said yes to this major update');
    expect(reference).toContain('else show the changes and ask');
  });
});

describe('--harness that leaves out an installed host', () => {
  it('[AC:remove-hosts] names the removed host in the plan, refuses under --yes without --remove-hosts, and names it in the summary', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'claude,codex', '--yes').status).toBe(0);
    const before = treeHash(dir);

    const plan = run(dir, 'init', '.', '--harness', 'codex', '--plan');
    expect(plan.stdout).toMatch(/removes Claude Code \(claude\)/);
    expect(JSON.parse(run(dir, 'init', '.', '--harness', 'codex', '--plan', '--json').stdout).removedHosts).toEqual(['claude']);

    for (const verb of ['init', 'update']) {
      const refused = run(dir, verb, '.', '--harness', 'codex', '--yes');
      expect(refused.status, verb).toBe(1);
      expect(refused.stdout, verb).toMatch(/Claude Code/);
      expect(refused.stdout, verb).toContain('--remove-hosts');
      expect(treeHash(dir), verb).toBe(before);
    }
    expect(JSON.parse(run(dir, 'init', '.', '--harness', 'codex', '--yes', '--json').stdout)).toMatchObject({ status: 'remove-hosts', exitCode: 1, removedHosts: ['claude'] });
    expect(treeHash(dir)).toBe(before);

    // Adding a host removes none, so it needs no flag.
    expect(run(dir, 'init', '.', '--harness', 'claude,codex,pi', '--yes').status).toBe(0);

    const removed = run(dir, 'init', '.', '--harness', 'codex,pi', '--yes', '--remove-hosts');
    expect(removed.status, removed.stderr).toBe(0);
    expect(removed.stdout).toMatch(/Removed Joycraft for Claude Code \(claude\)/);
    expect(existsSync(join(dir, '.claude/skills/joycraft-entry/SKILL.md'))).toBe(false);
    expect(JSON.parse(read(dir, '.joycraft/installation.json')!).hosts).toEqual(['codex', 'pi']);
  });

  it('[AC:remove-hosts] the CLI help documents --remove-hosts', () => {
    for (const verb of ['init', 'update']) expect(run(repo, verb, '--help').stdout).toContain('--remove-hosts');
  });
});

it('[AC:recover-dirs] recover restores a saved file whose folder the interrupted update removed', () => {
  const dir = project();
  const file = '.claude/hooks/joycraft/block-dangerous.sh';
  const backup = '.joycraft-backups/update-test';
  write(dir, '.joycraft/local/update-journal.json', JSON.stringify({ schemaVersion: 1, backup, saved: [file], created: [] }));
  write(dir, join(backup, 'files', file), '#!/bin/sh\nexit 0\n');
  const result = run(dir, 'update', '--recover');
  expect(result.status, result.stderr).toBe(0);
  expect(read(dir, file)).toBe('#!/bin/sh\nexit 0\n');
  expect(existsSync(join(dir, '.joycraft/local/update-journal.json'))).toBe(false);
});

it('[AC:rollback-1x] rollback on a 2.x install with no 0.7 migration names the way back to 1.x', () => {
  const dir = project();
  expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
  write(dir, '.joycraft-backups/update-2026-12-20T23-10-14-395Z/files/AGENTS.md', 'old\n');
  for (const args of [['rollback'], ['rollback', 'update-2026-12-20T23-10-14-395Z']]) {
    const result = run(dir, ...args);
    expect(result.status, args.join(' ')).toBe(1);
    expect(result.stderr, args.join(' ')).toContain('npx joycraft@1.14.3 update . --yes');
    expect(result.stderr, args.join(' ')).toContain('pnpm dlx joycraft@1.14.3 update . --yes');
  }
});
