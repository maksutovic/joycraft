import { execFileSync, spawn, spawnSync } from 'node:child_process';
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

/** A project as the published 0.7.17 left it. */
function legacy07(): string {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
  dirs.push(dir);
  execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', dir]);
  return dir;
}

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
    expect(result.stdout).toContain('Specs not done in 1 feature: search (1).');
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
    expect(text.stdout).toContain('Specs not done in 1 feature: search (1).');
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

it('[AC:r3-evidence] the word Joycraft or a joycraft.yaml is no install; its marker is', () => {
  const folders = (files: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    write(dir, 'docs/context/team.md', '# Team\n');
    for (const [path, text] of Object.entries(files)) write(dir, path, text);
    const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    return /context: (\S+)/.exec(read(dir, 'joycraft.yaml')!)![1];
  };
  expect(folders({ 'AGENTS.md': '# App\n\nWe are evaluating Joycraft for the first time.\n' })).toBe('joycraft/context');
  expect(folders({ 'joycraft.yaml': 'paths:\n  readOnly: [docs]\n' })).toBe('joycraft/context');
  expect(folders({ 'AGENTS.md': OLD_BLOCK })).toBe('docs/context');
});

describe('recovery keeps what the user changed later', () => {
  it('[AC:r3-recover-bytes] a payload file changed after the stop is copied and named before recovery replaces it', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const wiring = '.joycraft/runtime/wiring.mjs'; const hint = '.joycraft/runtime/route-hint.mjs'; const scope = '.joycraft/runtime/scope.mjs';
    for (const path of [wiring, scope]) write(dir, path, '// old\n');
    rmSync(join(dir, hint));
    mkdirSync(join(dir, '.joycraft/local'), { recursive: true });
    chmodSync(join(dir, '.joycraft'), 0o500);
    try { expect(run(dir, 'update', '.', '--yes').status).toBe(1); } finally { chmodSync(join(dir, '.joycraft'), 0o755); }
    write(dir, wiring, '// later wiring\n');
    write(dir, hint, '// later hint\n');
    write(dir, 'AGENTS.md.joycraft-123.tmp', 'half');
    write(dir, 'AGENTS.md.joycraft-mine.tmp', 'mine');
    const result = JSON.parse(run(dir, 'update', '.', '--recover', '--json').stdout);
    expect(result.saved.sort()).toEqual([hint, wiring]);
    expect(read(dir, join(result.savedTo, wiring))).toBe('// later wiring\n');
    expect(read(dir, join(result.savedTo, hint))).toBe('// later hint\n');
    expect([read(dir, wiring), read(dir, scope), read(dir, hint)]).toEqual(['// old\n', '// old\n', null]);
    expect([read(dir, 'AGENTS.md.joycraft-123.tmp'), read(dir, 'AGENTS.md.joycraft-mine.tmp')]).toEqual([null, 'mine']);
  });

  it('[AC:r3-recover-1x] a 1.x journal: later settings and .gitignore edits are copied and named', () => {
    const dir = project();
    const backup = '.joycraft-backups/update-old';
    const saved = ['.claude/settings.json', '.gitignore'];
    write(dir, '.joycraft/local/update-journal.json', JSON.stringify({ schemaVersion: 1, backup, saved, created: [] }));
    for (const path of saved) { write(dir, join(backup, 'files', path), 'before\n'); write(dir, path, `later ${path}\n`); }
    const result = run(dir, 'update', '.', '--recover');
    expect(result.status, result.stderr).toBe(0);
    const folder = /copies are in (\S+)\/\./.exec(result.stdout)![1];
    for (const path of saved) {
      expect(result.stdout).toContain(`\n  ${path}`);
      expect([read(dir, path), read(dir, join(folder, path))]).toEqual(['before\n', `later ${path}\n`]);
    }
  });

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
    try { failed = run(dir, 'update', '.', '--prompt-hook', '--yes'); } finally { chmodSync(join(dir, '.joycraft'), 0o755); }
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
  function migrated(guard = 'keep') {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', dir]);
    const result = run(dir, 'update', '.', '--migrate', '--archive-custom', '--legacy-guard', guard, '--yes');
    expect(result.status, result.stderr).toBe(0);
    return dir;
  }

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
    const result = run(dir, 'init', '.', '--harness', 'claude,codex', '--prompt-hook', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/\.claude\/settings\.json: Joycraft's optional prompt hook was not added: .*comments/);
    expect(result.stdout).toMatch(/\.codex\/hooks\.json: .*symbolic link/);
    expect(read(dir, 'shared/hooks.json')).toBe('{}\n');
    expect(JSON.parse(run(dir, 'update', '.', '--prompt-hook', '--yes', '--json').stdout).skippedHooks).toHaveLength(2);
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

  it('[AC:yaml-error] an update stops on an error in joycraft.yaml and changes nothing', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    write(dir, 'joycraft.yaml', `${read(dir, 'joycraft.yaml')}nonsense: 1\n`);
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/joycraft\.yaml .*nonsense.*nothing was installed or updated/);
    const json = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout);
    expect(json).toMatchObject({ status: 'config', exitCode: 1, joycraftYaml: { error: expect.stringMatching(/nonsense/) } });
    expect(run(dir, 'update', '.', '--plan').stdout).toContain('Fix this first');
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:r3-config] init and a major update stop when the resulting folders are not valid; the open queue at a custom path is named', () => {
    const dir = wired1x();
    write(dir, 'joycraft.yaml', 'paths:\n  features: ./working/items\n');
    write(dir, 'working/items/pay/specs/.joycraft-spec-queue.json', queue.replace('search', 'pay'));
    const before = treeHash(dir);
    expect(JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout).openQueues).toEqual([{ feature: 'pay', notDone: 1 }, { feature: 'search', notDone: 1 }]);
    const result = run(dir, 'update', '.', '--yes', '--major');
    expect([result.status, treeHash(dir)]).toEqual([1, before]);
    expect(result.stdout).toMatch(/the docs root .* is the project root/);

    const first = project();
    write(first, 'joycraft.yaml', 'paths:\n  readOnly: [joycraft]\n');
    expect(run(first, 'init', '.', '--harness', 'codex', '--yes').status).toBe(1);
    expect(existsSync(join(first, '.joycraft'))).toBe(false);
  });

  it('[AC:r3-yaml-bytes] a joycraft.yaml that is not UTF-8 is left alone and the stop names the lines to add', () => {
    const dir = project();
    const bytes = Buffer.from('# caf\xe9\n', 'latin1');
    writeFileSync(join(dir, 'joycraft.yaml'), bytes);
    const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(/not UTF-8 text.*features: joycraft\/features/);
    expect(readFileSync(join(dir, 'joycraft.yaml')).equals(bytes)).toBe(true);
    writeFileSync(join(dir, 'joycraft.yaml'), Buffer.concat([bytes, Buffer.from('paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n')]));
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
  });

  it('[AC:r3-readonly-hosts] a read-only .codex gets no hook settings, and the result says so', () => {
    const dir = project();
    write(dir, 'joycraft.yaml', 'paths:\n  readOnly: [.codex]\n');
    const result = run(dir, 'init', '.', '--harness', 'codex', '--prompt-hook', '--yes');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false);
    expect(result.stdout.match(/prompt hook was not added: it is in a read-only folder/g)).toHaveLength(1);
  });

  it('[AC:r6-hook-there] --prompt-hook says nothing about a hook that is already in a read-only .codex', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--prompt-hook', '--yes').status).toBe(0);
    write(dir, 'joycraft.yaml', `${read(dir, 'joycraft.yaml')}  readOnly: [.codex]\n`);
    const result = run(dir, 'update', '.', '--prompt-hook', '--yes');
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(result.stdout).not.toContain('was not added');
  });

  it('[AC:r4-readonly] a file to install, replace, remove or move in a read-only folder stops the run before any write', () => {
    const first = project();
    write(first, 'joycraft.yaml', 'paths:\n  readOnly: [.claude, .agents]\n');
    const old = wired1x('claude,codex');
    write(old, 'joycraft.yaml', 'paths:\n  readOnly: [.claude/skills]\n');
    write(old, '.claude/skills/joycraft-entry/SKILL.md', 'mine\n');
    const legacy = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(legacy);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', legacy]);
    write(legacy, 'joycraft.yaml', 'paths:\n  readOnly: [docs/templates]\n');
    const done = project();
    expect(run(done, 'init', '.', '--harness', 'claude,codex', '--yes').status).toBe(0);
    write(done, 'joycraft.yaml', `${read(done, 'joycraft.yaml')}  readOnly: [.claude/agents]\n`);
    for (const [dir, folder, ...args] of [[first, '.agents, .claude', 'init', '.', '--harness', 'claude,codex', '--yes'], [old, '.claude/skills', 'update', '.', '--yes', '--major'], [old, '.claude/skills', 'update', '.', '--yes'],
      [legacy, 'docs/templates', 'update', '.', '--migrate', '--archive-custom', '--yes'], [done, '.claude/agents', 'update', '.', '--harness', 'codex', '--remove-hosts', '--yes']]) {
      const before = treeHash(dir);
      const result = run(dir, ...args);
      expect([result.status, treeHash(dir)], `${args.join(' ')}\n${result.stdout}${result.stderr}`).toEqual([1, before]);
      expect(result.stdout).toContain('Nothing changed.');
      expect(result.stdout).toContain(`Take ${folder} out of paths.readOnly`);
    }
    expect(JSON.parse(run(old, 'update', '.', '--yes', '--json').stdout)).toMatchObject({ status: 'read-only', exitCode: 1 });
    expect(JSON.parse(run(old, 'update', '.', '--plan', '--json').stdout)).toMatchObject({ stop: { status: 'read-only' } });
  });

  it('[AC:r4-readonly] a guard in a read-only folder is not removed, and a migration stops before it moves a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', dir]);
    write(dir, 'joycraft.yaml', 'paths:\n  readOnly: [.claude/hooks/joycraft]\n');
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--migrate', '--archive-custom', '--yes', '--legacy-guard', 'remove');
    expect([result.status, treeHash(dir)]).toEqual([1, before]);
    expect(result.stdout).toMatch(/read-only folder \.claude\/hooks\/joycraft.*--legacy-guard keep/);
  });

  it('[AC:r4-conflict] a project file in the place of a runtime module stops the update; doctor names an install that lacks one', () => {
    for (const name of ['main.mjs', 'council-config.mjs']) {
      const dir = wired1x();
      const path = `.joycraft/runtime/${name}`;
      const manifestPath = join(dir, '.joycraft/installation.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      writeFileSync(manifestPath, JSON.stringify({ ...manifest, files: manifest.files.filter((file: { path: string }) => file.path !== path) }));
      write(dir, path, '// project helper\n');
      const before = treeHash(dir);
      const result = run(dir, 'update', '.', '--yes', '--major');
      expect([result.status, treeHash(dir)]).toEqual([1, before]);
      expect(result.stdout).toMatch(new RegExp(`${name}, and other files are there.*Nothing changed\\. Move them out of \\.joycraft/runtime/`));
      // What rc.17 left behind: this version recorded, the module not installed.
      setVersion(dir, version);
      const checked = JSON.parse(run(dir, 'doctor', '.', '--json').stdout);
      expect(checked).toMatchObject({ ok: false, notInstalled: [path] });
      expect(run(dir, 'doctor', '.').stdout).toContain(`not installed, because the project has its own file there: ${path}`);
    }
  });

  it('[AC:r4-pending] doctor and every update name an interrupted update and its recovery command', () => {
    const dir = wired1x();
    write(dir, '.joycraft/local/update-journal.json', '');
    const before = treeHash(dir);
    for (const args of [['update', '.', '--yes'], ['update', '.', '--plan'], ['update', '.', '--yes', '--major'], ['doctor', '.']]) {
      const result = run(dir, ...args);
      expect([result.status, treeHash(dir)], args.join(' ')).toEqual([1, before]);
      expect(result.stdout + result.stderr).toMatch(/stopped partway here, or is still running.*npx joycraft@latest update \. --recover/);
    }
    // An empty journal is only the claim of a run that had changed nothing yet.
    expect(run(dir, 'update', '.', '--recover').stdout).toContain('Nothing to recover.');
    expect(existsSync(join(dir, '.joycraft/local/update-journal.json'))).toBe(false);
  });

  it('[AC:r4-stale-yes] a yes counts for the plan it saw: when the project changes before the answer, nothing is written', async () => {
    const dir = project();
    const child = spawn(process.execPath, ['--import', pathToFileURL(tty).href, cli, 'init', '.', '--harness', 'codex'], { cwd: dir });
    let text = '';
    const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
    child.stderr.on('data', (chunk) => { text += chunk; });
    await new Promise<void>((resolve) => { child.stdout.on('data', (chunk) => { text += chunk; if (text.includes('Install Joycraft? [y/N]')) resolve(); }); });
    write(dir, '.joycraft/runtime/route-hint.mjs', '// mine\n');
    const before = treeHash(dir);
    child.stdin.end('y\n');
    expect(await closed).toBe(1);
    expect(text).toContain('The project changed after this plan was made, so nothing was written.');
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:r5-stale-yes] a yes also stops on a new config error, block line or open queue, and on a migration plan that changed', async () => {
    const edits: [string, () => string, string[], string, (dir: string) => void][] = [
      ['config error', () => { const dir = project(); write(dir, 'joycraft.yaml', 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n'); return dir; },
        ['init', '.', '--harness', 'codex'], 'Install Joycraft?', (dir) => write(dir, 'joycraft.yaml', 'paths:\n  features: ../out\n')],
      ['block line', () => wired1x(), ['update', '.', '--major'], '[y/N]', (dir) => write(dir, 'AGENTS.md', read(dir, 'AGENTS.md')!.replace('<!-- /joycraft:managed -->', '- My new line.\n<!-- /joycraft:managed -->'))],
      ['open queue', () => wired1x(), ['update', '.', '--major'], '[y/N]', (dir) => write(dir, 'docs/features/pay/specs/.joycraft-spec-queue.json', queue.replace('search', 'pay'))],
      ['migration', () => legacy07(), ['update', '.', '--migrate', '--archive-custom', '--legacy-guard', 'keep'], 'Migrate the 0.7 install', (dir) => write(dir, '.gitignore', '.joycraft/local/\n')],
    ];
    for (const [name, make, args, question, change] of edits) {
      const dir = make();
      const child = spawn(process.execPath, ['--import', pathToFileURL(tty).href, cli, ...args], { cwd: dir });
      let text = '';
      const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
      child.stderr.on('data', (chunk) => { text += chunk; });
      await new Promise<void>((resolve) => { child.stdout.on('data', (chunk) => { text += chunk; if (text.includes(question)) resolve(); }); void closed.then(() => resolve()); });
      change(dir);
      const before = treeHash(dir);
      child.stdin.end('y\n');
      expect([await closed, treeHash(dir)], `${name}\n${text}`).toEqual([1, before]);
      expect(text, name).toContain('The project changed after this plan was made, so nothing was written.');
    }
  }, 60000);

  it('[AC:r5-readonly] a read-only backup folder or AGENTS.md stops the run before any question', () => {
    const first = project();
    write(first, 'joycraft.yaml', 'paths:\n  readOnly: [.joycraft-backups]\n');
    const legacy = legacy07();
    write(legacy, 'joycraft.yaml', 'paths:\n  readOnly: [.joycraft-backups]\n');
    const old = wired1x();
    write(old, 'joycraft.yaml', 'paths:\n  readOnly: [AGENTS.md]\n');
    for (const [dir, folder, ...args] of [[first, '.joycraft-backups', 'init', '.', '--harness', 'codex', '--yes'], [legacy, '.joycraft-backups', 'update', '.', '--migrate', '--archive-custom', '--yes'],
      [old, 'AGENTS.md', 'update', '.', '--yes', '--major']]) {
      const before = treeHash(dir);
      const result = run(dir, ...args);
      expect([result.status, treeHash(dir)], `${args.join(' ')}\n${result.stdout}${result.stderr}`).toEqual([1, before]);
      expect(result.stdout).toContain(`Take ${folder === 'AGENTS.md' ? folder : 'it'} out of paths.readOnly`);
      expect(result.stdout).toContain(folder);
    }
  });

  it('[AC:r5-migrate-race] of two migrations at one time, one finishes and the other changes nothing', async () => {
    for (let round = 0; round < 4; round += 1) {
      const dir = legacy07();
      const results = await Promise.all([0, 1].map(() => new Promise<{ code: number | null; text: string }>((resolve) => {
        const child = spawn(process.execPath, [cli, 'update', '.', '--migrate', '--archive-custom', '--legacy-guard', 'keep', '--yes'], { cwd: dir });
        let text = '';
        child.stdout.on('data', (chunk) => { text += chunk; });
        child.stderr.on('data', (chunk) => { text += chunk; });
        child.on('close', (code) => resolve({ code, text }));
      })));
      expect(results.filter((item) => item.text.includes('Migrated to Joycraft')), results.map((item) => item.text).join('\n')).toHaveLength(1);
      expect(results.map((item) => item.text).join('\n')).not.toMatch(/ENOENT|stopped partway\. To/);
      expect(readdirSync(join(dir, '.joycraft-backups')).filter((name) => name.startsWith('migrate-'))).toHaveLength(1);
      expect(existsSync(join(dir, '.joycraft/local/migrate-journal.json'))).toBe(false);
      expect(JSON.parse(run(dir, 'doctor', '.', '--json').stdout).ok).toBe(true);
    }
    // A claim with nothing in it: a migration that stopped before its first change.
    const dir = legacy07();
    const before = treeHash(dir);
    write(dir, '.joycraft/local/migrate-journal.json', '');
    expect(run(dir, 'update', '.', '--migrate', '--archive-custom', '--legacy-guard', 'keep', '--yes').status).toBe(1);
    expect(run(dir, 'update', '.', '--recover').status).toBe(0);
    expect(treeHash(dir)).toBe(before);
  }, 60000);

  it('[AC:r5-own-entry] with the project\'s own joycraft-entry skill no hook is added, and the plan and the result say so', () => {
    const dir = project();
    write(dir, '.agents/skills/joycraft-entry/SKILL.md', 'mine\n');
    for (const args of [['init', '.', '--harness', 'codex', '--prompt-hook', '--plan'], ['init', '.', '--harness', 'codex', '--prompt-hook', '--yes']]) {
      const result = run(dir, ...args);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/prompt hook was not added: the project has its own \.agents\/skills\/joycraft-entry\/SKILL\.md, and the hook would send your agent to it/);
      expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false);
    }
    expect(read(dir, '.agents/skills/joycraft-entry/SKILL.md')).toBe('mine\n');
  });

  it('[AC:r5-newer] an older command on a project of a newer version stops and changes nothing; doctor says so', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    for (const later of [`${Number.parseInt(version, 10)}.99.0`, '99.0.0-rc.1']) {
      setVersion(dir, later);
      const before = treeHash(dir);
      for (const args of [['update', '.', '--yes'], ['update', '.', '--yes', '--major'], ['init', '.', '--yes'], ['update', '.', '--plan']]) {
        const result = run(dir, ...args);
        expect([result.status, treeHash(dir)], args.join(' ')).toEqual([1, before]);
        expect(result.stdout).toContain(`This project runs Joycraft ${later}, and this command is the older Joycraft ${version}. Nothing changed. Run: npx joycraft@${later.includes('-') ? 'beta' : 'latest'} update .`);
      }
      expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout)).toMatchObject({ status: 'newer', exitCode: 1 });
      expect(run(dir, 'doctor', '.').stdout).toContain(`This project runs Joycraft ${later}, and this command is the older`);
    }
  });

  it('[AC:r5-target] every printed command names the folder the run was given, quoted', () => {
    const parent = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(parent);
    symlinkSync(wired1x(), join(parent, 'my app'));
    symlinkSync(legacy07(), join(parent, 'old app'));
    mkdirSync(join(parent, 'new app'));
    const major = run(parent, 'update', 'my app', '--yes').stdout;
    expect(major).toContain("npx joycraft@1.14.3 update 'my app' --yes");
    expect(major).toContain("pnpm dlx joycraft@1.14.3 update 'my app' --yes");
    const legacy = run(parent, 'update', 'old app').stdout;
    expect(legacy).toContain("npx joycraft@latest update --migrate 'old app'");
    expect(legacy).toMatch(/Stay: +\S.* 'old app'\n/);
    expect(run(parent, 'update', 'new app', '--yes').stdout).toContain("npx joycraft@latest init 'new app'");
    write(join(parent, 'my app'), '.joycraft/local/update-journal.json', '');
    expect(run(parent, 'doctor', 'my app').stdout).toContain("npx joycraft@latest update 'my app' --recover");
    for (const text of [major, legacy]) expect(text).not.toMatch(/joycraft@\S+ (?:update|init|doctor)(?: \.|$| --yes)/m);
  });

  it('[AC:r4-race] of two installs at one time, one finishes and the other writes nothing', async () => {
    for (let round = 0; round < 6; round += 1) {
      const dir = project();
      const started = ['claude', 'codex'].map((host) => new Promise<{ host: string; code: number | null; text: string }>((resolve) => {
        const child = spawn(process.execPath, [cli, 'init', '.', '--harness', host, '--yes'], { cwd: dir });
        let text = '';
        child.stderr.on('data', (chunk) => { text += chunk; });
        child.on('close', (code) => resolve({ host, code, text }));
      }));
      const results = await Promise.all(started);
      const won = results.filter((item) => item.code === 0);
      // Started far enough apart, the second one is an ordinary update of the first.
      if (won.length === 2) continue;
      expect(won).toHaveLength(1);
      const lost = results.find((item) => item.code !== 0)!;
      expect(lost.text).toMatch(/still running|changed after this plan was made/);
      expect(lost.text).not.toContain('ENOENT');
      expect(JSON.parse(read(dir, '.joycraft/installation.json')!).hosts).toEqual([won[0].host]);
      expect(existsSync(join(dir, lost.host === 'claude' ? '.claude' : '.agents'))).toBe(false);
    }
  }, 60000);

  it('[AC:r4-home] a missing or empty HOME does not stop an install', () => {
    for (const HOME of ['/does-not-exist-joycraft', '']) {
      const dir = project();
      const result = spawnSync(process.execPath, [cli, 'init', '.', '--harness', 'codex', '--yes'], { cwd: dir, encoding: 'utf8', input: '', env: { ...process.env, HOME } });
      expect(result.status, result.stderr).toBe(0);
    }
  });

  it('[AC:r4-move-target] the printed move commands work on the folder that was updated', () => {
    const parent = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(parent);
    const app = join(parent, 'apps/my web');
    for (const dir of [parent, app]) {
      write(dir, 'AGENTS.md', '# App\n');
      write(dir, 'docs/context/app.md', '# App\n');
      expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
      setVersion(dir, '1.14.3');
      rmSync(join(dir, 'joycraft.yaml'));
    }
    execFileSync('git', ['init', '-q'], { cwd: parent });
    execFileSync('git', ['add', '-A'], { cwd: parent });
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', 'commit', '-qm', 'x'], { cwd: parent });
    const result = run(parent, 'update', 'apps/my web', '--yes', '--major');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Joycraft keeps its work in docs/context.');
    const command = /On a yes, run (.+? move --yes.*?), show/.exec(result.stdout)![1];
    const moved = spawnSync(command, { cwd: parent, encoding: 'utf8', shell: true });
    expect(moved.status, moved.stderr).toBe(0);
    expect([existsSync(join(app, 'joycraft/context/app.md')), existsSync(join(parent, 'docs/context/app.md'))]).toEqual([true, true]);
    expect(result.stdout).toMatch(/Preview: .*--root 'apps\/my web'/);
    expect(result.stdout).toMatch(/move --decline --root 'apps\/my web'/);
  });

  it('[AC:r4-json-args] a wrong argument under --json is one JSON object', () => {
    const dir = project();
    for (const args of [['update', '.', '--json', '--harness'], ['update', '.', '--json', '--nope'], ['doctor', '.', '--json', '--nope']]) {
      const result = run(dir, ...args);
      expect(result.status).toBe(1);
      expect(JSON.parse(result.stdout)).toMatchObject({ status: 'error', exitCode: 1, error: expect.stringMatching(/argument missing|unknown option/) });
    }
  });

  it('[AC:r3-json] a 0.7 stop under --json is one object with status, exitCode and every settings change; init asks nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(dir);
    execFileSync('tar', ['-xzf', join(repo, 'tests/fixtures/v07/0.7.17.tar.gz'), '-C', dir]);
    for (const [status, ...args] of [['legacy', 'init', '.', '--plan'], ['legacy', 'update', '.', '--yes'], ['legacy-guard', 'update', '.', '--migrate'], ['needs-yes', 'update', '.', '--migrate', '--legacy-guard', 'keep']]) {
      const result = run(dir, ...args, '--harness', 'claude,codex', '--json');
      const json = JSON.parse(result.stdout);
      expect([result.status, json.exitCode, json.status]).toEqual([1, 1, status]);
      expect(json.hooks.changes).toEqual([]);
      expect(json.settings.versionHookRemoved).toBe(1);
      expect(json.guard.files).toHaveLength(2);
    }
    expect(run(dir, 'update', '.', '--migrate', '--prompt-hook', '--yes').stdout).toContain('--prompt-hook does not go with a migration. Migrate first, then run: npx joycraft@latest update . --prompt-hook');
    const asked = answer(project(), '', 'init', '.', '--json');
    expect(JSON.parse(asked.stdout)).toMatchObject({ status: 'needs-yes', exitCode: 1, plan: { hooks: expect.anything() } });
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

  it('[AC:major-list] the major changes name the joycraft/ folders and what to remove before going back', () => {
    const changes = JSON.parse(run(wired1x(), 'update', '.', '--plan', '--json').stdout).major.changes.join('\n');
    expect(changes).not.toMatch(/prompt hook/);
    expect(changes).toMatch(/New projects keep Joycraft's work in joycraft\//);
    expect(changes).toMatch(/take `paths\.readOnly` and any `council:` or `standing:` section out of joycraft\.yaml/);
  });
});

it('[AC:r3-back] the way back to 1.x says its scripts stop', () => {
  const changes = JSON.parse(run(wired1x(), 'update', '.', '--plan', '--json').stdout).major.changes.join('\n');
  expect(changes).toContain('because its scripts stop on them');
});

describe('doctor and the smaller messages', () => {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, stdio: 'ignore' });

  it('[AC:r3-doctor] doctor is not ok with a joycraft.yaml that is not valid, and names update for a 1.x project', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    write(dir, 'joycraft.yaml', 'nonsense: 1\n');
    const bad = run(dir, 'doctor', '--json');
    expect([bad.status, JSON.parse(bad.stdout).ok]).toEqual([1, false]);
    expect(run(dir, 'doctor').stdout).toMatch(/needs attention\n  joycraft\.yaml is not valid: .*nonsense/);
    rmSync(join(dir, 'joycraft.yaml'));
    setVersion(dir, '1.14.3');
    const old = run(dir, 'doctor');
    expect(old.status).toBe(0);
    expect(old.stdout).toMatch(/: ok\n.*runs Joycraft 1\.14\.3.*update \. --plan/);
    expect(old.stdout).not.toContain("Set up Joycraft's context map");
  });

  it('[AC:r3-hint] the recovery command names the target folder', () => {
    const dir = project();
    write(dir, 'apps/web/package.json', '{}\n');
    write(dir, 'apps/web/.joycraft/local/update-journal.json', '{}');
    expect(run(dir, 'init', 'apps/web', '--harness', 'codex', '--yes').stderr).toContain('update apps/web --recover');
  });

  it('[AC:r3-first] a first install ends with one sentence for the agent', () => {
    const lines = run(project(), 'init', '.', '--harness', 'codex', '--yes').stdout.trim().split('\n');
    expect(lines.slice(-2)).toEqual(['Your agent does this. Give it this sentence:', '  "Set up Joycraft\'s context map"']);
  });

  it('[AC:r3-home] init stops in the home folder', () => {
    const dir = project();
    const before = treeHash(dir);
    const result = spawnSync(process.execPath, [cli, 'init', '.', '--harness', 'claude', '--yes'], { cwd: dir, encoding: 'utf8', input: '', env: { ...process.env, HOME: dir, USERPROFILE: dir } });
    expect([result.status, treeHash(dir)]).toEqual([1, before]);
    expect(result.stderr).toContain('This is your home folder, not a project');
  });

  it('[AC:r3-record-lost] skills of another version with no install record are named, and a broken record names its file', () => {
    const dir = project();
    write(dir, '.agents/skills/joycraft-entry/SKILL.md', 'old skill\n');
    const result = run(dir, 'init', '.', '--harness', 'codex', '--yes');
    expect(result.stdout).toMatch(/1 Joycraft skill and agent file\(s\) from another version are here.*move them out of the project, then run update/);
    expect(read(dir, '.agents/skills/joycraft-entry/SKILL.md')).toBe('old skill\n');
    write(dir, '.joycraft/installation.json', '<<<<<<< HEAD\n');
    expect(run(dir, 'update', '.', '--yes').stderr).toMatch(/\.joycraft\/installation\.json is not valid JSON \(Git merge markers/);
  });

  it('[AC:r3-agents-bytes] an AGENTS.md that is not UTF-8 is left alone, with the reason', () => {
    const dir = wired1x();
    const bytes = Buffer.concat([Buffer.from('# caf\xe9\n', 'latin1'), Buffer.from(OLD_BLOCK)]);
    writeFileSync(join(dir, 'AGENTS.md'), bytes);
    const result = run(dir, 'update', '.', '--yes', '--major');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("AGENTS.md is not UTF-8 text, so Joycraft's block in it was left alone");
    expect(readFileSync(join(dir, 'AGENTS.md')).equals(bytes)).toBe(true);
  });

  it('[AC:r3-crlf] on a CRLF checkout doctor and update call no untouched file edited', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'claude', '--yes').status).toBe(0);
    git(dir, 'init', '-q'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'app');
    const clone = mkdtempSync(join(tmpdir(), 'joycraft-consent-'));
    dirs.push(clone);
    git(clone, 'clone', '-q', '-c', 'core.autocrlf=true', dir, 'app');
    const app = join(clone, 'app');
    expect(read(app, '.joycraft/runtime/scope.mjs')).toContain('\r\n');
    expect(JSON.parse(run(app, 'doctor', '--json').stdout).edited).toEqual([]);
    expect(JSON.parse(run(app, 'update', '.', '--plan', '--json').stdout).actions).toEqual([]);
    write(app, '.joycraft/runtime/scope.mjs', '// mine\r\n');
    expect(JSON.parse(run(app, 'doctor', '--json').stdout).edited).toEqual(['.joycraft/runtime/scope.mjs']);
  });

  it('[AC:r3-yaml-line] recovery says an edited joycraft.yaml stays, and names no copy that does not exist', () => {
    const dir = project();
    const hash = (text: string) => createHash('sha256').update(text).digest('hex');
    write(dir, 'joycraft.yaml', 'mine: 1\n');
    write(dir, '.joycraft/local/update-journal.json', JSON.stringify({ schemaVersion: 1, backup: '.joycraft-backups/update-x', saved: [], created: [], edits: [{ path: 'joycraft.yaml', before: null, after: hash('theirs') }] }));
    expect(run(dir, 'update', '.', '--recover').stdout.trim().split('\n').at(-1)).toBe('joycraft.yaml changed after the update, so it stays as it is now.');
  });
});

describe('round 6: recovery and the 0.7 plan', () => {
  const settings = '.claude/settings.json';
  /** A 0.7.17 migration that stopped at its last step, the install record. */
  function stoppedMigration(...args: string[]) {
    const dir = legacy07();
    const stop = join(out, 'stop.mjs');
    writeFileSync(stop, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module';\nconst rename = fs.renameSync; fs.renameSync = (from, to) => { if (String(to).endsWith('installation.json')) throw new Error('stopped'); return rename(from, to); }; syncBuiltinESMExports();\n`);
    const result = spawnSync(process.execPath, ['--import', pathToFileURL(stop).href, cli, 'update', '.', '--migrate', '--archive-custom', '--yes', ...args], { cwd: dir, encoding: 'utf8', input: '' });
    expect([result.status, result.stderr]).toEqual([1, expect.stringContaining('--recover')]);
    return dir;
  }
  const journals = (dir: string) => ['update', 'migrate'].map((name) => existsSync(join(dir, `.joycraft/local/${name}-journal.json`)));

  it.each([[[]], [['--legacy-guard', 'remove']]])('[AC:r6-recover-copy] recovery copies and names later settings before it rewrites them (%j)', (args) => {
    const dir = stoppedMigration(...args);
    const later = read(dir, settings)!.replace('{', '{\n  "exampleId": 112233445566778899,');
    write(dir, settings, later);
    const result = run(dir, 'update', '.', '--recover');
    expect(result.status, result.stderr).toBe(0);
    const folder = /Copied to (\S+)\/ before recovery edited it: \.claude\/settings\.json\./.exec(result.stdout)![1];
    expect(folder).toMatch(/^\.joycraft-backups\//);
    expect(read(dir, join(folder, settings))).toBe(later);
    expect(read(dir, settings)).toContain('joycraft-version-check.mjs');
  });

  it('[AC:r6-recover-missing] a missing archived file stops recovery before it changes anything, and names the file', () => {
    const dir = stoppedMigration();
    const { moves } = JSON.parse(read(dir, '.joycraft/local/migrate-journal.json')!);
    const { from, to } = moves.find((item: { from: string }) => item.from === '.claude/skills/joycraft-implement/SKILL.md');
    expect(existsSync(join(dir, from))).toBe(true);
    rmSync(join(dir, to));
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--recover');
    expect([result.status, treeHash(dir), journals(dir)]).toEqual([1, before, [true, true]]);
    expect(result.stderr).toContain(`nothing was changed. Missing: ${to}`);
  });

  it('[AC:r6-recover-readonly] recovery stops on a folder that is read-only now, and names it', () => {
    const dir = stoppedMigration();
    write(dir, 'joycraft.yaml', 'paths:\n  readOnly: [.claude]\n');
    const before = treeHash(dir);
    const result = run(dir, 'update', '.', '--recover');
    expect([result.status, treeHash(dir), journals(dir)]).toEqual([1, before, [true, true]]);
    expect(result.stdout).toContain('Nothing changed. Take .claude out of paths.readOnly, then run the command again');
    expect(JSON.parse(run(dir, 'update', '.', '--recover', '--json').stdout)).toMatchObject({ status: 'read-only', exitCode: 1 });
    rmSync(join(dir, 'joycraft.yaml'));
    expect(run(dir, 'update', '.', '--recover').stdout).toContain('the project is as it was before.');
  });

  it('[AC:r6-replaced] a changed 0.7 skill that this version replaces is listed as archived, with no choice; the plan says the move is one way', () => {
    const dir = legacy07();
    const skill = '.claude/skills/joycraft-implement/SKILL.md';
    write(dir, skill, 'my implement\n');
    const plan = run(dir, 'update', '.').stdout;
    expect(plan).toContain(`Archive there with your changes, because this version installs its own file in the same place: 1\n  ${skill}\n`);
    expect(plan).toContain('Customized 0.7 files (you choose keep or archive; never lost): 0\n');
    expect(plan.split('\n')).toContain('This move is one way: no command goes back to 0.7. The old files stay in .joycraft-backups/.');
    expect(JSON.parse(run(dir, 'update', '.', '--json').stdout)).toMatchObject({ customized: [], replaced: [skill] });
    const asked = answer(dir, 'k\nn\n', 'update', '.', '--migrate').stdout;
    expect(asked).not.toContain('keep it in place or archive it?');
    expect(asked).toContain('This move is one way:');
    const done = run(dir, 'update', '.', '--migrate', '--keep-custom', '--yes');
    expect(done.status, done.stderr).toBe(0);
    expect(done.stdout).toContain(`Archived with your changes, because this version has its own file there: ${skill}`);
    expect(read(dir, join(/archived in (\S+)\/\./.exec(done.stdout)![1], 'archive', skill))).toBe('my implement\n');
  });

  it('[AC:r6-doctor-newer] doctor --json names a newer install; init --harness --json is one JSON object', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    expect(JSON.parse(run(dir, 'doctor', '.', '--json').stdout).newer).toBeUndefined();
    const swallowed = run(dir, 'init', '.', '--harness', '--json');
    expect([swallowed.status, JSON.parse(swallowed.stdout)]).toEqual([1, { status: 'error', exitCode: 1, error: expect.stringContaining('--json') }]);
    setVersion(dir, '99.0.0');
    expect(JSON.parse(run(dir, 'doctor', '.', '--json').stdout).newer).toEqual({ installed: '99.0.0', command: version, message: expect.stringContaining('npx joycraft@latest doctor .') });
  });
});
