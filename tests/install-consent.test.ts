import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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

describe('a first install beside the project\'s own docs folders', () => {
  it('[AC:fresh-docs] uses joycraft/, makes no move offer and leaves docs/ alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    write(dir, 'docs/features/login.md', '# Login\n');
    write(dir, 'docs/archive/2024.md', '# Old\n');
    write(dir, 'docs/context/team.md', '# Team\n');
    const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(read(dir, 'joycraft.yaml')).toMatch(/features: joycraft\/features/);
    expect(result.stdout).not.toContain('Do you want me to move them?');
    expect(read(dir, 'docs/features/login.md')).toBe('# Login\n');
  });

  it('[AC:fresh-docs] Joycraft text or a spec queue there means 1.x wrote them: they stay in use and the offer names them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    write(dir, 'docs/archive/search/specs/.joycraft-spec-queue.json', queue);
    write(dir, 'AGENTS.md', '# App\n');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, stdio: 'ignore' });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'app');
    const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
    expect(read(dir, 'joycraft.yaml')).toMatch(/features: docs\/features/);
    expect(result.stdout).toMatch(/Joycraft keeps its work in docs\/archive\. It can keep these folders in joycraft\/ instead.*Do you want me to move them\?/);
  });
});

describe('recovery and rollback keep what the user changed later', () => {
  /** An update whose last step fails: a write-protected .joycraft/ stops the manifest write. */
  function interrupted(change?: (dir: string) => void) {
    const dir = project();
    write(dir, '.claude/settings.json', '{\n  "model": "opus"\n}\n');
    chmodSync(join(dir, '.claude/settings.json'), 0o600);
    expect(run(dir, 'init', '.', '--harness', 'claude', '--yes').status).toBe(0);
    // Back to an older install: no prompt hook, no joycraft.yaml, the old block.
    write(dir, '.claude/settings.json', '{\n  "model": "opus"\n}\n');
    write(dir, 'AGENTS.md', `${ABOVE}${OLD_BLOCK}${BELOW}`);
    rmSync(join(dir, 'joycraft.yaml'));
    const path = join(dir, '.joycraft/installation.json');
    const { routeHooks: _, joycraftYaml: __, ...manifest } = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify(manifest));
    mkdirSync(join(dir, '.joycraft/local'), { recursive: true });
    chmodSync(join(dir, '.joycraft'), 0o500);
    let failed;
    try { failed = run(dir, 'update', '.', '--yes'); } finally { chmodSync(join(dir, '.joycraft'), 0o755); }
    expect(failed.status).toBe(1);
    expect(failed.stderr).toMatch(/stopped partway.*update \. --recover/);
    expect(read(dir, 'joycraft.yaml')).not.toBe(null);
    expect(read(dir, 'AGENTS.md')).toContain(currentBlock());
    change?.(dir);
    const recovered = run(dir, 'update', '.', '--recover');
    expect(recovered.status, recovered.stderr).toBe(0);
    return { dir, recovered };
  }

  it('[AC:recover-all] --recover puts back AGENTS.md, the settings with their mode, and removes a new joycraft.yaml', () => {
    const { dir } = interrupted();
    expect(read(dir, 'AGENTS.md')).toBe(`${ABOVE}${OLD_BLOCK}${BELOW}`);
    expect(read(dir, '.claude/settings.json')).toBe('{\n  "model": "opus"\n}\n');
    expect(statSync(join(dir, '.claude/settings.json')).mode & 0o777).toBe(0o600);
    expect(read(dir, 'joycraft.yaml')).toBe(null);
  });

  it('[AC:recover-all] a file changed after the update keeps the change; only Joycraft\'s part goes', () => {
    const { dir, recovered } = interrupted((root) => {
      write(root, 'AGENTS.md', `${read(root, 'AGENTS.md')}\n- A later rule.\n`);
      const settings = JSON.parse(read(root, '.claude/settings.json')!);
      settings.hooks.Stop = [{ hooks: [{ type: 'command', command: 'mine.sh' }] }];
      write(root, '.claude/settings.json', JSON.stringify(settings, null, 2));
    });
    expect(read(dir, 'AGENTS.md')).toBe(`${ABOVE}${OLD_BLOCK}${BELOW}\n- A later rule.\n`);
    expect(JSON.parse(read(dir, '.claude/settings.json')!)).toEqual({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } });
    expect(recovered.stdout).toMatch(/AGENTS\.md changed after the update, so it keeps your later changes/);
  });

  /** A real 0.7.17 project, migrated by this CLI. */
  function migrated() {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', dir]);
    const result = run(dir, 'update', '.', '--migrate', '--archive-custom', '--legacy-guard', 'keep', '--yes');
    expect(result.status, result.stderr).toBe(0);
    return dir;
  }

  it('[AC:rollback-later] rollback keeps a hook the user added later and an edited joycraft.yaml, and says so', () => {
    const dir = migrated();
    const settings = JSON.parse(read(dir, '.claude/settings.json')!);
    settings.hooks.PostToolUse = [{ hooks: [{ type: 'command', command: 'mine.sh' }] }];
    write(dir, '.claude/settings.json', JSON.stringify(settings, null, 2));
    write(dir, 'joycraft.yaml', `${read(dir, 'joycraft.yaml')}# mine\n`);
    const result = run(dir, 'rollback', '--yes');
    expect(result.status, result.stderr).toBe(0);
    const after = read(dir, '.claude/settings.json')!;
    expect(JSON.parse(after).hooks.PostToolUse[0].hooks[0].command).toBe('mine.sh');
    expect(after).not.toContain('route-hint.mjs');
    expect(read(dir, 'joycraft.yaml')).toContain('# mine');
    expect(result.stdout).toMatch(/\.claude\/settings\.json has your later changes, so it stays/);
  });

  it('[AC:rollback-later] rollback removes a joycraft.yaml that Joycraft wrote and nobody edited', () => {
    const dir = migrated();
    expect(run(dir, 'update', '.', '--yes').status).toBe(0);
    expect(read(dir, 'joycraft.yaml')).not.toBe(null);
    expect(run(dir, 'rollback', '--yes').status).toBe(0);
    expect(read(dir, 'joycraft.yaml')).toBe(null);
  });

  it('[AC:rollback-links] a linked folder stops rollback before anything is removed', () => {
    const dir = migrated();
    write(dir, 'elsewhere/x.txt', '');
    const record = readdirSync(join(dir, '.joycraft-backups')).find((name) => name.startsWith('migrate-'))!;
    const moved = JSON.parse(read(dir, `.joycraft-backups/${record}/migration.json`)!).moves.map((move: { from: string }) => move.from);
    // The folder of the last file to restore becomes a link.
    const last = moved.map((path: string) => dirname(path)).findLast((path: string) => path !== '.' && !existsSync(join(dir, path)));
    mkdirSync(dirname(join(dir, last)), { recursive: true });
    symlinkSync(join(dir, 'elsewhere'), join(dir, last));
    const before = readFileSync(join(dir, '.joycraft/installation.json'));
    const result = run(dir, 'rollback', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/symbolic link/);
    expect(readFileSync(join(dir, '.joycraft/installation.json'))).toEqual(before);
    expect(readdirSync(join(dir, 'elsewhere'))).toEqual(['x.txt']);
  });
});

describe('the plan and the result say what an update touches', () => {
  it('[AC:owner-lines] owner lines inside the markers are named in the plan, the result and --json; lines of the installed block are not', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const wiring = join(dir, '.joycraft/runtime/wiring.mjs');
    // The installed version's block, as its own wiring.mjs holds it.
    writeFileSync(wiring, `${readFileSync(wiring, 'utf8')}\nconst old = ['Old Joycraft\\'s rule.'];\n`);
    write(dir, 'AGENTS.md', `<!-- joycraft:managed -->\n- Old Joycraft's rule.\n- Never deploy on Friday.\n<!-- /joycraft:managed -->\n`);
    const plan = run(dir, 'update', '.', '--plan').stdout;
    expect(plan).toMatch(/removes 1 line\(s\).*\n\s+- Never deploy on Friday\.\n.*stay in \.joycraft-backups\/update-<time>\/files\/AGENTS\.md/);
    expect(JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout).managedBlock.ownerLines).toEqual(['- Never deploy on Friday.']);
    const result = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).managedBlock;
    expect(result.ownerLines).toEqual(['- Never deploy on Friday.']);
    expect(read(dir, join(result.backup, 'files/AGENTS.md'))).toContain('Never deploy on Friday');
  });

  it('[AC:skipped-hook] a linked or commented settings file does not stop init --yes, and the result says the hook was skipped', () => {
    const dir = project();
    write(dir, '.claude/settings.json', '{\n  // note\n}\n');
    write(dir, 'shared/hooks.json', '{}\n');
    symlinkSync('shared', join(dir, '.codex'));
    const result = run(dir, 'init', '.', '--harness', 'claude,codex', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/\.claude\/settings\.json: Joycraft's optional prompt hook was not added: .*comments/);
    expect(result.stdout).toMatch(/\.codex\/hooks\.json: .*symbolic link/);
    expect(read(dir, 'shared/hooks.json')).toBe('{}\n');
    expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).skippedHooks).toHaveLength(2);
  });

  it('[AC:yaml-refused] a dangling, unreadable or write-protected joycraft.yaml stops init before any write', () => {
    for (const make of [
      (dir: string) => symlinkSync('missing.yaml', join(dir, 'joycraft.yaml')),
      (dir: string) => mkdirSync(join(dir, 'joycraft.yaml')),
      (dir: string) => { write(dir, 'joycraft.yaml', '# my settings\n'); chmodSync(join(dir, 'joycraft.yaml'), 0o444); },
    ]) {
      const dir = project();
      make(dir);
      const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/joycraft\.yaml .*Nothing changed/);
      expect(existsSync(join(dir, '.joycraft'))).toBe(false);
      expect(existsSync(join(dir, '.agents'))).toBe(false);
      expect(lstatSync(join(dir, 'joycraft.yaml'))).toBeTruthy();
    }
  });

  it('[AC:yaml-error] an update names an error in joycraft.yaml', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    write(dir, 'joycraft.yaml', `${read(dir, 'joycraft.yaml')}nonsense: 1\n`);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/joycraft\.yaml .*nonsense/);
    expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).joycraftYaml.error).toMatch(/nonsense/);
  });

  it('[AC:json-errors] every failure under --json is one JSON object on stdout', () => {
    const dir = project();
    const missing = run(dir, 'update', '.', '--json');
    expect([missing.status, JSON.parse(missing.stdout).status]).toEqual([1, 'not-installed']);
    symlinkSync('missing.yaml', join(dir, 'joycraft.yaml'));
    const refused = run(dir, 'init', '.', '--harness', 'codex', '--yes', '--json');
    expect(refused.status).toBe(1);
    expect(JSON.parse(refused.stdout)).toMatchObject({ status: 'error', exitCode: 1, error: expect.stringContaining('joycraft.yaml') });
    rmSync(join(dir, 'joycraft.yaml'));
    const unasked = run(dir, 'init', '.', '--harness', 'codex', '--json');
    expect([unasked.status, JSON.parse(unasked.stdout).status]).toEqual([1, 'needs-yes']);
  });
});

describe('smaller update fixes', () => {
  it('[AC:consent-dir] the consent command keeps the folder it was given, quoted', () => {
    const dir = wired1x();
    const parent = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(parent);
    symlinkSync(dir, join(parent, 'my app'));
    expect(run(parent, 'update', 'my app', '--yes').stdout).toContain(`npx joycraft@${version} update 'my app' --yes --major`);
  });

  it('[AC:hosts-only] a changed host list is recorded even when no file changes', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex,pi', '--yes').status).toBe(0);
    const path = join(dir, '.joycraft/installation.json');
    // The same files, recorded for one host only.
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), hosts: ['codex'] }));
    write(dir, 'AGENTS.md', `${ABOVE}${currentBlock()}${BELOW}`);
    const result = run(dir, 'update', '.', '--harness', 'codex,pi', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(path, 'utf8')).hosts).toEqual(['codex', 'pi']);
  });

  it('[AC:kept-07] old 0.7 skills kept beside a 1.x install do not bypass the major stop', () => {
    const dir = wired1x('claude');
    const old = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(old);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', old]);
    const skills = join(old, '.claude/skills');
    for (const name of readdirSync(skills)) {
      if (existsSync(join(dir, '.claude/skills', name))) continue;
      write(dir, `.claude/skills/${name}/SKILL.md`, readFileSync(join(skills, name, 'SKILL.md'), 'utf8'));
    }
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--migrate', '--archive-custom', '--yes', '--json');
    expect([result.status, JSON.parse(result.stdout).status]).toEqual([1, 'major']);
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:major-list] the major changes name the prompt hook, the joycraft/ folders and what to remove before going back', () => {
    const changes = JSON.parse(run(wired1x(), 'update', '.', '--plan', '--json').stdout).major.changes.join('\n');
    expect(changes).toMatch(/prompt hook in \.claude\/settings\.json and \.codex\/hooks\.json/);
    expect(changes).toMatch(/New projects keep Joycraft's work in joycraft\//);
    expect(changes).toMatch(/take `paths\.readOnly` and any `council:` section out of joycraft\.yaml/);
  });
});
