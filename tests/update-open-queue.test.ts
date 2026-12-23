import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { openQueues, openQueueLines } from '../src/open-queues.js';

// Spec 03 (2026-11-29-governance-and-canon): update names unfinished queues,
// so the rest of a queue does not silently follow new rules.
const repo = join(__dirname, '..');
const cli = join(repo, '.test-dist-open-queue/cli.js');
const dirs: string[] = [];

beforeAll(() => {
  execFileSync(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist-open-queue', '--no-config'], { cwd: repo, stdio: 'ignore' });
}, 120000);
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', input: '' });
const project = () => { const dir = mkdtempSync(join(tmpdir(), 'joycraft-open-queue-')); dirs.push(dir); return dir; };
const write = (dir: string, path: string, text: string) => { mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), text); };
const queue = (feature: string, statuses: string[]) => JSON.stringify({
  schemaVersion: 1, feature, specs: statuses.map((status, index) => ({ id: index + 1, file: `0${index + 1}-x.md`, depends_on: [], status })),
});
const installed = () => {
  const dir = project();
  write(dir, 'AGENTS.md', '# App\n');
  expect(run(dir, 'init', '.', '--harness', 'claude', '--yes').status).toBe(0);
  // A 1.x install: no joycraft.yaml, work folders under docs/.
  rmSync(join(dir, 'joycraft.yaml'));
  return dir;
};
/** An older install: one Joycraft-owned file edited, so update has work to do. */
const stale = (dir: string) => write(dir, '.joycraft/references/update.md', 'old text\n');

describe('update names unfinished feature queues', () => {
  it('[AC:open-queue-detect] counts specs not done per feature, skips done and broken queues, and reads paths.features and docs/features', async () => {
    const dir = project();
    write(dir, 'docs/features/search/specs/.joycraft-spec-queue.json', queue('search', ['done', 'in-review', 'todo']));
    write(dir, 'docs/features/finished/specs/.joycraft-spec-queue.json', queue('finished', ['done', 'done']));
    write(dir, 'docs/features/broken/specs/.joycraft-spec-queue.json', '{ not json');
    expect(await openQueues(dir)).toEqual([{ feature: 'search', notDone: 2 }]);

    const moved = project();
    write(moved, 'joycraft.yaml', 'paths:\n  features: work/features\n  archive: work/archive\n  context: work/context\n');
    write(moved, 'work/features/login/specs/.joycraft-spec-queue.json', queue('login', ['todo']));
    write(moved, 'docs/features/old-branch/specs/.joycraft-spec-queue.json', queue('old-branch', ['todo']));
    // A branch from before the folders changed can bring its queue back to docs/features; status.mjs lists it too.
    expect(await openQueues(moved)).toEqual([{ feature: 'login', notDone: 1 }, { feature: 'old-branch', notDone: 1 }]);
    const file = project();
    write(file, 'docs/features', 'a file, not a folder\n');
    expect(await openQueues(file)).toEqual([]);
    expect(await openQueues(project())).toEqual([]);
  });

  it('[AC:plan-line-json] update --plan prints one line per open feature and --json lists openQueues', () => {
    const dir = installed();
    stale(dir);
    write(dir, 'docs/features/search/specs/.joycraft-spec-queue.json', queue('search', ['done', 'todo']));
    const version = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).version;
    const line = `Specs not done in 1 feature: search (1). If you update now, they follow Joycraft ${version} rules. You can update after the queue. If the user already said to update now, do not ask again.`;
    expect(openQueueLines([{ feature: 'search', notDone: 1 }], version)).toEqual([line]);

    const text = run(dir, 'update', '.', '--plan');
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(line);
    const json = JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout);
    expect(json.openQueues).toEqual([{ feature: 'search', notDone: 1 }]);

    const clean = installed();
    stale(clean);
    const before = run(clean, 'update', '.', '--plan').stdout;
    expect(before).not.toContain('are not done');
    expect(JSON.parse(run(clean, 'update', '.', '--plan', '--json').stdout).openQueues).toEqual([]);
  });

  it('[AC:interactive-and-yes] --yes prints the line and updates; no terminal and no --yes changes nothing; init never prints it', () => {
    const dir = installed();
    stale(dir);
    write(dir, 'docs/features/search/specs/.joycraft-spec-queue.json', queue('search', ['todo']));
    const refused = run(dir, 'update', '.');
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('Specs not done in 1 feature: search (1).');
    expect(readFileSync(join(dir, '.joycraft/references/update.md'), 'utf8')).toBe('old text\n');

    const applied = run(dir, 'update', '.', '--yes');
    expect(applied.status).toBe(0);
    expect(applied.stdout).toContain('Specs not done in 1 feature: search (1).');
    expect(readFileSync(join(dir, '.joycraft/references/update.md'), 'utf8')).not.toBe('old text\n');

    // review-3 f1: --json output stays one JSON object, with the facts in openQueues.
    const json = installed();
    stale(json);
    write(json, 'docs/features/search/specs/.joycraft-spec-queue.json', queue('search', ['todo']));
    const applied_json = run(json, 'update', '.', '--yes', '--json');
    expect(applied_json.status).toBe(0);
    const parsed = JSON.parse(applied_json.stdout);
    expect(parsed.status).toBe('applied');
    expect(parsed.openQueues).toEqual([{ feature: 'search', notDone: 1 }]);

    const fresh = project();
    write(fresh, 'AGENTS.md', '# App\n');
    write(fresh, 'docs/features/search/specs/.joycraft-spec-queue.json', queue('search', ['todo']));
    const init = run(fresh, 'init', '.', '--harness', 'claude', '--yes');
    expect(init.status).toBe(0);
    expect(init.stdout).not.toContain('are not done');

    // The terminal question (a TTY cannot be faked here): its text lives in the CLI.
    expect(readFileSync(join(repo, 'src/cli.ts'), 'utf8')).toContain('Update now? (No waits until the queue ends)');
  });

  it('[AC:update-reference] update.md asks once about open queues, and automatic updates wait for the queue', () => {
    const reference = readFileSync(join(repo, 'payload/.joycraft/references/update.md'), 'utf8');
    expect(reference).toContain('`openQueues`');
    expect(reference).toMatch(/`openQueues`[\s\S]{0,200}ask once/);
    expect(reference).toMatch(/`apply`[^.]*wait until the queue ends/);
    const changelog = readFileSync(join(repo, 'CHANGELOG.md'), 'utf8');
    const start = changelog.indexOf('\n## 1.14.0 — ');
    expect(start).toBeGreaterThan(-1);
    const entry = changelog.slice(start, changelog.indexOf('\n## ', start + 4));
    expect(entry).toContain('openQueues');
  });
});

it('many features with open specs give one line, not one line each', async () => {
  const { openQueueLines } = await import('../src/open-queues');
  const lines = openQueueLines(Array.from({ length: 16 }, (_, i) => ({ feature: `f${i + 1}`, notDone: i + 1 })), '2.0.0');
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('Specs not done in 16 features: f1 (1), f2 (2), f3 (3), f4 (4), f5 (5) and 11 more.');
  expect(openQueueLines([], '2.0.0')).toEqual([]);
});
