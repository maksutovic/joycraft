import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// A finding the move itself would cause, for in-process calls only.
const extra = vi.hoisted(() => ({ when: () => false }));
vi.mock('../payload/.joycraft/runtime/wiring.mjs', async original => {
  const actual = await original<{ checkWiring: (...args: unknown[]) => { findings: object[] } }>();
  return { ...actual, checkWiring: (...args: unknown[]) => { const result = actual.checkWiring(...args); return extra.when() ? { ...result, findings: [...result.findings, { check: 'no-claude-import' }] } : result; } };
});

// rc11 owner decisions: folder-layout = move-default (new installs keep Joycraft's
// working files in joycraft/, existing projects keep docs/ until the user moves
// them) and wiki-root = in-2-0 (paths.readOnly: folders Joycraft reads and maps
// but never writes).
const repo = join(__dirname, '..');
const runtime = join(repo, 'payload', '.joycraft', 'runtime');
const cli = join(repo, '.test-dist-layout/cli.js');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-layout-home-')));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'none'),
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' };
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');
// Child processes run asynchronously, so the test worker never blocks for long under load.
type Run = { status: number | null; stdout: string; stderr: string };
const spawnAsync = (args: string[], cwd: string) => new Promise<Run>((resolve) => {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  child.on('close', (status) => resolve({ status, stdout, stderr }));
});
const node = (root: string, script: string, ...args: string[]) => spawnAsync([join(runtime, script), ...args], root);
const jc = (root: string, ...args: string[]) => spawnAsync([cli, ...args], root);

const dirs: string[] = [home];
afterEach(() => { for (const dir of dirs.splice(1)) rmSync(dir, { recursive: true, force: true }); });
afterAll(() => rmSync(home, { recursive: true, force: true }));
// Built without blocking the worker, so vitest's own messages keep flowing under load.
beforeAll(async () => {
  await promisify(execFile)(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist-layout', '--no-config'], { cwd: repo });
}, 120000);

function project({ withGit = true } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-layout-')));
  dirs.push(root);
  if (withGit) git(root, 'init', '-q', '-b', 'main');
  return root;
}
const save = (root: string, message: string) => { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', message); };
const wiki = 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n  readOnly: [Wiki]\n';

describe('paths.readOnly in joycraft.yaml', () => {
  it('[AC:readonly-config] parses a block or flow list, rejects an overlap with a work folder, and --writable exits 2 inside it', async () => {
    const { readConfig, readOnlyRoot } = await import(join(runtime, 'config.mjs'));
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  readOnly:\n    - Wiki/\n    - handbook\n');
    const config = readConfig(root);
    expect(config.paths.readOnly).toEqual(['Wiki', 'handbook']);
    expect(readOnlyRoot(config.paths, 'Wiki/a/b.md', root)).toBe('Wiki');
    expect(readOnlyRoot(config.paths, 'Wikipedia.md', root)).toBeNull();
    put(root, 'joycraft.yaml', wiki);
    expect(readConfig(root).paths.readOnly).toEqual(['Wiki']);
    put(root, 'joycraft.yaml', 'paths:\n  readOnly: [joycraft]\n');
    expect(() => readConfig(root)).toThrow(/overlaps the work folder/);
    put(root, 'joycraft.yaml', wiki);
    const refused = (await node(root, 'config.mjs', '--writable', 'Wiki/guide.md'));
    expect(refused.status).toBe(2);
    expect(refused.stdout).toMatch(/read-only folder \(paths\.readOnly/);
    expect((await node(root, 'config.mjs', '--writable', 'joycraft/context/a.md')).status).toBe(0);
  });

  it('[AC:readonly-real] with the project root, a link or another letter case into the folder also counts', async () => {
    const { readOnlyRoot } = await import(join(runtime, 'config.mjs'));
    const root = project();
    put(root, 'joycraft.yaml', wiki);
    put(root, 'Wiki/guide.md', '# Guide\n');
    put(root, 'src/a.ts', '');
    symlinkSync('Wiki/guide.md', join(root, 'AGENTS.md'));
    symlinkSync('Wiki', join(root, 'notes'));
    symlinkSync('Wiki/new.md', join(root, 'later.md'));
    const paths = { readOnly: ['Wiki', 'missing'] };
    expect(() => readOnlyRoot(paths, 'AGENTS.md')).toThrow(/needs the project folder/);
    // A read-only folder that does not exist yet still counts, in any letter case.
    expect(readOnlyRoot(paths, 'Missing/new.md', root)).toBe('missing');
    for (const file of ['AGENTS.md', 'notes/deep/new.md', 'later.md', 'Wiki/x.md']) expect(readOnlyRoot(paths, file, root), file).toBe('Wiki');
    for (const file of ['src/a.ts', 'src/new/b.ts', 'Wikipedia.md', 'joycraft.yaml']) expect(readOnlyRoot(paths, file, root), file).toBeNull();
    if (existsSync(join(root, 'wiki'))) expect(readOnlyRoot(paths, 'wiki/new.md', root)).toBe('Wiki');
    expect((await node(root, 'config.mjs', '--writable', 'AGENTS.md')).status).toBe(2);
  });

  it('[AC:layout-defaults] a new project defaults to joycraft/; a project with the 1.x docs/ folders keeps them', async () => {
    const { readConfig } = await import(join(runtime, 'config.mjs'));
    const fresh = project();
    expect(readConfig(fresh).paths).toMatchObject({ features: 'joycraft/features', archive: 'joycraft/archive', context: 'joycraft/context' });
    const old = project();
    put(old, 'docs/context/a.md', '# A\n');
    expect(readConfig(old).paths).toMatchObject({ features: 'docs/features', archive: 'docs/archive', context: 'docs/context' });
    put(old, 'joycraft.yaml', 'paths:\n  features: docs/features\n');
    expect(readConfig(old).paths.archive).toBe('docs/archive');
  });
});

describe('default folders with 1.x docs/ present', () => {
  const load = () => import(join(runtime, 'config.mjs'));
  it('[AC:layout-context-docs] `context: docs` is a 1.x value, so the other two stay under docs/', async () => {
    const { readConfig } = await load();
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  context: docs\n');
    put(root, 'docs/guide.md', '# Guide\n');
    expect(readConfig(root).paths).toMatchObject({ features: 'docs/features', archive: 'docs/archive', context: 'docs' });
  });

  it('[AC:layout-both] with both folder families an open 1.x queue or a 1.x install keeps docs/', async () => {
    const { readConfig } = await load();
    const root = project();
    put(root, 'joycraft/context/a.md', '# A\n');
    put(root, 'docs/features/billing/notes.md', '# N\n');
    expect(readConfig(root).paths.features).toBe('joycraft/features');
    put(root, '.joycraft/installation.json', '{"joycraft":"1.14.3","files":[]}\n');
    expect(readConfig(root).paths.features).toBe('docs/features');
    put(root, '.joycraft/installation.json', '{"joycraft":"2.0.0","files":[]}\n');
    expect(readConfig(root).paths.features).toBe('joycraft/features');
    put(root, 'docs/features/billing/specs/.joycraft-spec-queue.json', '{}\n');
    expect(readConfig(root).paths.features).toBe('docs/features');
    // A path the owner wrote decides before any folder.
    put(root, 'joycraft.yaml', 'paths:\n  context: joycraft/context\n');
    expect(readConfig(root).paths.features).toBe('joycraft/features');
  });

  it('[AC:layout-bom] a byte order mark in joycraft.yaml stays and its paths can be edited', async () => {
    const { withPaths, parseYaml, legacyPaths, defaults } = await load();
    const text = '\uFEFFpaths:\r\n  context: docs/context\r\n';
    const next = withPaths(text, legacyPaths);
    expect(next.startsWith('\uFEFFpaths:')).toBe(true);
    expect(parseYaml(withPaths(next, defaults.paths)).paths).toEqual({ features: 'joycraft/features', archive: 'joycraft/archive', context: 'joycraft/context' });
  });
});

describe('a valid 1.x joycraft.yaml keeps working', () => {
  const load = () => import(join(runtime, 'config.mjs'));
  it('[AC:layout-normalized] `./docs/work` chooses docs/ for the other folders', async () => {
    const { readConfig } = await load();
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  features: ./docs/work\n');
    expect(readConfig(root).paths).toMatchObject({ features: 'docs/work', archive: 'docs/archive', context: 'docs/context' });
  });

  it('[AC:layout-installed-1x] an installed 1.x project keeps docs/ before it has any work folder', async () => {
    const { readConfig } = await load();
    const root = project();
    put(root, '.joycraft/installation.json', '{"joycraft":"1.14.3","files":[]}\n');
    expect(readConfig(root).paths).toMatchObject({ features: 'docs/features', archive: 'docs/archive', context: 'docs/context' });
  });

  it('[AC:layout-paths-comment] a comment on the paths line stays a comment', async () => {
    const { withPaths, parseYaml, legacyPaths } = await load();
    for (const line of ['paths: # project settings', 'paths: null # project settings', 'paths:   ']) {
      const next = withPaths(`${line}\n`, legacyPaths);
      expect(parseYaml(next).paths).toEqual({ ...legacyPaths });
      if (line.includes('#')) expect(next).toContain('paths: # project settings\n');
    }
  });
});

describe('writers refuse read-only folders', () => {
  /** A branch removes getWidget; a mapped wiki page still names it. */
  function drift() {
    const root = project();
    put(root, 'src/widget.ts', 'export function getWidget() {\n  return 1;\n}\nexport const keep = 2;\n');
    put(root, 'Wiki/guide.md', '# Guide\n\nCall `getWidget()` to load one.\n');
    put(root, 'AGENTS.md', '# A\n\n## Context Map\n\n| Document | Read it when |\n|---|---|\n| [guide](Wiki/guide.md) | Loading widgets |\n');
    put(root, 'joycraft.yaml', wiki);
    save(root, 'init');
    git(root, 'checkout', '-q', '-b', 'feature');
    put(root, 'src/widget.ts', 'export const keep = 2;\n');
    save(root, 'remove getWidget');
    return root;
  }

  it('[AC:readonly-tidy] tidy reports the stale wiki line as the owner\'s, and --verify refuses an edit to it', async () => {
    const root = drift();
    const report = (await node(root, 'cleanup.mjs', 'tidy'));
    const finding = JSON.parse(report.stdout).findings.find((item: { path: string }) => item.path === 'Wiki/guide.md');
    expect(finding).toMatchObject({ check: 'gone-symbol', readOnly: true, fixable: false });
    expect(finding.fix).toMatch(/report the stale or wrong text to the owner/);
    put(root, 'Wiki/guide.md', '# Guide\n\nRead `keep` for the value.\n');
    const verify = (await node(root, 'cleanup.mjs', 'tidy', '--verify'));
    expect(verify.status).toBe(2);
    expect(JSON.parse(verify.stdout).refused).toEqual([expect.objectContaining({ path: 'Wiki/guide.md', reason: expect.stringMatching(/read-only/) })]);
  });

  it('[AC:readonly-age-out] age-out never moves a page in a read-only folder under the docs root', async () => {
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [docs/wiki]\n');
    put(root, 'docs/context/a.md', '# A\n');
    put(root, 'docs/wiki/old.md', '# Old\n');
    put(root, 'docs/notes/old.md', '# Old note\n');
    save(root, 'init');
    const result = (await node(root, 'cleanup.mjs', 'age-out', '--days', '1', '--apply'));
    expect(result.status, result.stderr).toBe(0);
    const out = JSON.parse(result.stdout);
    // Nothing is a day old yet; the read-only page is not even a candidate.
    expect(out.docs.map((doc: { path: string }) => doc.path)).not.toContain('docs/wiki/old.md');
    const later = await spawnAsync(['-e', `import(${JSON.stringify(join(runtime, 'cleanup.mjs'))}).then(m => console.log(JSON.stringify(m.ageOut({ root: ${JSON.stringify(root)}, days: 1, now: Date.now() + 5 * 86400000 }))))`], root);
    const paths = JSON.parse(later.stdout).docs.map((doc: { path: string }) => doc.path);
    expect(paths).toContain('docs/notes/old.md');
    expect(paths).not.toContain('docs/wiki/old.md');
  });

  it('[AC:readonly-context] the context helper marks wiki results read-only and refuses --out into the wiki', async () => {
    const root = project();
    put(root, 'joycraft.yaml', wiki);
    put(root, 'Wiki/billing.md', '# Billing\n\nInvoices run monthly.\n');
    save(root, 'init');
    const found = (await node(root, 'context/cli.mjs', '--query', 'billing invoices'));
    expect(found.status, found.stderr).toBe(0);
    expect(JSON.parse(found.stdout).references.find((item: { path: string }) => item.path === 'Wiki/billing.md')).toMatchObject({ readOnly: true });
    if (existsSync(join(root, 'wiki'))) {
      const other = (await node(root, 'context/cli.mjs', '--query', 'billing', '--out', 'wiki/rank.json'));
      expect(other.status).not.toBe(0);
      expect(other.stderr).toContain('read-only folder');
    }
    const out = (await node(root, 'context/cli.mjs', '--query', 'billing', '--out', 'Wiki/rank.json'));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/read-only folder/);
    expect(existsSync(join(root, 'Wiki/rank.json'))).toBe(false);
  });

  it('[AC:readonly-close] a small-job close refuses a change in the wiki and commits nothing', async () => {
    const root = project();
    put(root, 'joycraft.yaml', wiki);
    put(root, 'AGENTS.md', '# Demo\n');
    put(root, 'Wiki/guide.md', '# Guide\n');
    save(root, 'init');
    put(root, 'joycraft/features/title/brief.md', '# Title\n\nAdd a title.\n\n## Done when\n\n1. The title shows. not checked: demo\n\n- Look: not needed: no output\n');
    put(root, 'Wiki/guide.md', '# Guide, edited by an agent\n');
    git(root, 'add', 'Wiki/guide.md');
    const result = (await node(root, 'close.mjs', 'title', '-m', 'feat: title', '--root', root));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Wiki\/guide\.md is in Wiki\/, a read-only folder/);
    expect(git(root, 'rev-list', '--count', 'HEAD')).toBe('1');
    expect(existsSync(join(root, 'joycraft/features/title/brief.md'))).toBe(true);
  });

  it('[AC:readonly-map] Context Map rows into a read-only folder pass the wiring and entry checks', async () => {
    const { checkWiring, managedBlock } = await import(join(runtime, 'wiring.mjs'));
    const { entryReport } = await import(join(runtime, 'entry-check.mjs'));
    const root = project();
    put(root, 'joycraft.yaml', wiki);
    put(root, 'Wiki/guide.md', '# Guide\n');
    put(root, 'AGENTS.md', `# Demo\n\n${managedBlock}\n\n## Rules\n\n- Wiki/ is read-only: read and map it, never edit it; report a stale page to the owner.\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| Changing how guides work | [guide](Wiki/guide.md) |\n`);
    save(root, 'init');
    expect(checkWiring(root).findings).toEqual([]);
    expect(entryReport({ root }).gate).toBe(0);
  });
});

describe('install and update write the folders; the move is opt-in', () => {
  it('[AC:layout-fresh] init writes joycraft.yaml with the three joycraft/ paths', async () => {
    const root = project();
    put(root, 'AGENTS.md', '# App\n');
    const result = (await jc(root, 'init', '.', '--harness', 'claude', '--yes'));
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const yaml = read(root, 'joycraft.yaml');
    for (const key of ['features', 'archive', 'context']) expect(yaml).toMatch(new RegExp(`^  ${key}: joycraft/${key}$`, 'm'));
    expect(result.stdout).toContain("Wrote joycraft.yaml: Joycraft's folders are joycraft/features, joycraft/archive, joycraft/context.");
    expect(result.stdout).not.toContain('Optional move');
  });

  it('[AC:layout-upgrade] update of a docs/ project writes its docs/ paths, keeps the file\'s settings, moves nothing and offers the move', async () => {
    const root = project();
    put(root, 'AGENTS.md', '# App\n');
    expect((await jc(root, 'init', '.', '--harness', 'claude', '--yes')).status).toBe(0);
    // A 1.x project: its knowledge in docs/, a joycraft.yaml with no paths.
    put(root, 'joycraft.yaml', 'tests:\n  gate: pnpm test\n');
    put(root, 'docs/context/a.md', '# A\n');
    put(root, 'docs/features/x/brief.md', '# X\n');
    const plan = (await jc(root, 'update', '.', '--plan'));
    expect(plan.stdout).toContain('joycraft.yaml gains paths (backed up); it records the folders this project uses now: docs/features, docs/archive, docs/context. Nothing moves.');
    expect(plan.stdout).toContain('git mv docs/context joycraft/context');
    expect(plan.stdout).toContain('git mv docs/features joycraft/features');
    expect(plan.stdout).not.toContain('git mv docs/archive');
    expect(read(root, 'joycraft.yaml')).toBe('tests:\n  gate: pnpm test\n');
    const result = (await jc(root, 'update', '.', '--yes'));
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(read(root, 'joycraft.yaml')).toBe('tests:\n  gate: pnpm test\n\npaths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n');
    expect(existsSync(join(root, 'docs/context/a.md'))).toBe(true);
    expect(existsSync(join(root, 'joycraft'))).toBe(false);
    // Codex read the instruction on a plan as plan detail: only the applied update carries the question, as its last lines.
    expect(plan.stdout).not.toContain('Agent that ran this command: the update is done');
    expect(result.stdout.match(/Do you want me to move them\?/g)).toHaveLength(1);
    expect(result.stdout.trim().split('\n').slice(-3)[0]).toContain('End your final message to the user with it, word for word:');
    // A second update has nothing to write and still offers the move until the user answers.
    const again = (await jc(root, 'update', '.', '--plan'));
    expect(again.stdout).not.toContain('joycraft.yaml gains');
    expect(again.stdout).toContain('Optional move');
  });

  it('[AC:layout-move] the opt-in move: plan, --yes moves and rewrites the map rows, --decline stops the offer', async () => {
    const root = project();
    put(root, 'AGENTS.md', '# App\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| Changing billing | [billing](docs/context/billing.md) |\n| Old notes | `docs/contextual.md` |\n');
    put(root, 'joycraft.yaml', 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [docs/wiki]\n');
    put(root, 'docs/context/billing.md', '# Billing\n\nSee [traps](traps.md) and `docs/features/old/brief.md`.\n');
    put(root, 'docs/context/traps.md', '# Traps\n');
    put(root, 'docs/archive/old/brief.md', 'Brief at docs/features/old/brief.md\n');
    put(root, 'docs/wiki/home.md', 'See docs/context/billing.md\n');
    put(root, 'docs/contextual.md', '# Mine\n');
    put(root, 'tests/docs.test.ts', "read('docs/context/billing.md');\n");
    put(root, 'src/other.ts', "read('docs/contextual.md');\n");
    save(root, 'init');
    const plan = (await node(root, 'layout.mjs', 'move'));
    // Every other file that names a moved folder is shown before the yes, and the move leaves it alone.
    expect(plan.stdout).toContain('Not changed: 2 other file(s) also name the old folders.');
    expect(plan.stdout).toContain('    docs/wiki/home.md (read-only: the owner edits it)\n    tests/docs.test.ts\n');
    expect(plan.stdout).not.toContain('src/other.ts');
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.stdout).toContain('git mv docs/context joycraft/context');
    expect(plan.stdout).toContain('git mv docs/archive joycraft/archive');
    expect(plan.stdout).toContain('docs/features does not exist; only its path changes');
    expect(plan.stdout).toContain('rewrite AGENTS.md: 1 line(s)');
    expect(existsSync(join(root, 'joycraft'))).toBe(false);
    const moved = (await node(root, 'layout.mjs', 'move', '--yes'));
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'joycraft/context/billing.md')).toContain('`joycraft/features/old/brief.md`');
    expect(read(root, 'AGENTS.md')).toContain('[billing](joycraft/context/billing.md)');
    expect(read(root, 'AGENTS.md')).toContain('`docs/contextual.md`');
    expect(read(root, 'joycraft.yaml')).toContain('  context: joycraft/context\n');
    expect(read(root, 'joycraft.yaml')).toContain('readOnly: [docs/wiki]');
    // History and the read-only folder are left as they are.
    expect(read(root, 'joycraft/archive/old/brief.md')).toBe('Brief at docs/features/old/brief.md\n');
    expect(read(root, 'docs/wiki/home.md')).toBe('See docs/context/billing.md\n');
    expect(read(root, 'tests/docs.test.ts')).toBe("read('docs/context/billing.md');\n");
    expect(moved.stdout).toContain('    tests/docs.test.ts');
    expect(git(root, 'status', '--porcelain')).toMatch(/R {2}docs\/context\/traps\.md -> joycraft\/context\/traps\.md/);

    const other = project();
    put(other, 'AGENTS.md', '# App\n');
    expect((await jc(other, 'init', '.', '--harness', 'claude', '--yes')).status).toBe(0);
    rmSync(join(other, 'joycraft.yaml'));
    put(other, 'docs/context/a.md', '# A\n');
    expect((await jc(other, 'update', '.', '--plan')).stdout).toContain('Optional move');
    expect((await node(other, 'layout.mjs', 'move', '--decline')).status).toBe(0);
    expect((await jc(other, 'update', '.', '--plan')).stdout).not.toContain('Optional move');
  });

  it('[AC:layout-move-links] the move finds `../` paths and keeps relative links working in both directions', async () => {
    const root = project();
    put(root, 'AGENTS.md', '# App\n\n[a](./docs/context/a.md)\n');
    put(root, 'joycraft.yaml', 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n');
    put(root, 'docs/context/a.md', '# A\n\n[guide](../guides/g.md#top) [b](b.md) [root](../../README.md) [brief](../features/x/brief.md) [gone](../nope.md) [web](https://x.dev/docs/a.md)\n');
    put(root, 'docs/context/b.md', '# B\n');
    put(root, 'docs/features/x/brief.md', '# X\n\n[guide](../../guides/g.md)\n');
    put(root, 'docs/guides/g.md', '# G\n\n[a](../context/a.md)\n');
    put(root, 'README.md', '# R\n\n[guide](docs/guides/g.md)\n');
    put(root, 'tests/a.test.ts', "read(new URL('../docs/context/a.md', import.meta.url));\n");
    put(root, 'src/vendor.ts', "read('vendor/docs/context/a.md');\n");
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toContain('[a](joycraft/context/a.md)');
    expect(read(root, 'joycraft/context/a.md')).toContain('[guide](../../docs/guides/g.md#top) [b](b.md) [root](../../README.md) [brief](../features/x/brief.md) [gone](../nope.md) [web](https://x.dev/docs/a.md)');
    expect(moved.stdout).toContain('Not changed: 3 other file(s)');
    expect(moved.stdout).toContain('    docs/guides/g.md\n    tests/a.test.ts\n    joycraft/features/x/brief.md\n');
  });

  it('[AC:layout-move-long] a long list of other files is shown as folders with counts', async () => {
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n');
    put(root, 'docs/context/a.md', '# A\n');
    for (let index = 0; index < 45; index += 1) put(root, `docs/notes/old/${index}.md`, 'See docs/context/a.md\n');
    for (let index = 0; index < 6; index += 1) put(root, `docs/features/x/${index}.md`, 'See docs/context/a.md\n');
    put(root, 'README.md', 'See docs/context/a.md\n');
    save(root, 'init');
    const plan = await node(root, 'layout.mjs', 'move');
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.stdout).toContain('Not changed: 52 other file(s)');
    expect(plan.stdout).toContain('    README.md\n    docs/notes/ (45 file(s))\n    joycraft/features/ (6 file(s) of feature records)\n');
  });

  it('[AC:layout-move-queue] the move refuses while a feature has a spec queue', async () => {
    const root = project();
    put(root, 'docs/features/x/specs/.joycraft-spec-queue.json', '{}\n');
    put(root, 'docs/context/a.md', '# A\n');
    const result = (await node(root, 'layout.mjs', 'move', '--yes'));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/spec queue/);
    expect(existsSync(join(root, 'docs/context/a.md'))).toBe(true);
    // Update does not ask about a move that would refuse.
    put(root, 'AGENTS.md', '# App\n');
    expect((await jc(root, 'init', '.', '--harness', 'claude', '--yes')).status).toBe(0);
    const update = await jc(root, 'update', '.', '--yes');
    expect(update.status, update.stdout + update.stderr).toBe(0);
    expect(update.stdout).not.toContain('Optional move');
    expect(update.stdout).not.toContain('Do you want me to move them?');
  });
});

describe('the move is all or nothing', () => {
  const yaml = 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n';
  /** A docs/ project whose map row, page and joycraft.yaml all need an edit. */
  function docs(extra: Record<string, string> = {}) {
    const root = project();
    const files = { 'AGENTS.md': '# App\n\n[a](docs/context/a.md)\n', 'joycraft.yaml': yaml, 'docs/context/a.md': '# A\n\nSee `docs/archive/x/brief.md`.\n', 'docs/archive/x/brief.md': '# X\n', ...extra };
    for (const [file, body] of Object.entries(files)) put(root, file, body);
    return root;
  }
  const refuses = async (root: string, why: RegExp) => {
    save(root, 'init');
    const plan = await node(root, 'layout.mjs', 'move');
    expect(plan.status).toBe(1);
    expect(plan.stdout).toMatch(why);
    const result = await node(root, 'layout.mjs', 'move', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(why);
    expect(git(root, 'status', '--porcelain')).toBe('');
  };

  it('[AC:layout-refuse] refuses before any write: a file named joycraft, linked folders, a nested repository, non-UTF-8 text, an invalid result', async () => {
    await refuses(docs({ joycraft: 'mine\n' }), /joycraft is a file, not a folder/);

    const linked = docs();
    renameSync(join(linked, 'docs'), join(linked, 'handbook'));
    symlinkSync('handbook', join(linked, 'docs'));
    await refuses(linked, /docs is a symbolic link/);

    const latin = docs();
    writeFileSync(join(latin, 'docs/context/a.md'), Buffer.concat([Buffer.from('docs/context/a.md caf'), Buffer.from([0xe9, 0x0a])]));
    await refuses(latin, /docs\/context\/a\.md is not UTF-8/);

    await refuses(docs({ 'joycraft.yaml': `${yaml}  readOnly: [joycraft/context/drafts]\n` }), /joycraft\.yaml would not be valid after the move: .*overlaps the work folder/);

    const inner = docs({ 'docs/context/see.md': '# S\n', 'src/a.md': '# A\n' });
    symlinkSync('../../joycraft-notes.md', join(inner, 'docs/context/fine.md'));
    symlinkSync('../features', join(inner, 'docs/context/gone'));
    symlinkSync('../guide.md', join(inner, 'docs/context/guide.md'));
    put(inner, 'docs/guide.md', '# G\n');
    await refuses(inner, /would break this symbolic link: docs\/context\/guide\.md/);

    const nested = docs();
    save(nested, 'init');
    git(join(nested, 'docs'), 'init', '-q');
    expect((await node(nested, 'layout.mjs', 'move', '--yes')).stderr).toMatch(/docs is its own Git repository/);
  });

  it('[AC:layout-refuse-readonly] refuses when a link or another letter case leads into a read-only folder', async () => {
    const readOnly = `${yaml}  readOnly: [Wiki]\n`;
    const entry = docs({ 'joycraft.yaml': readOnly, 'Wiki/rules.md': 'See docs/context/a.md\n' });
    rmSync(join(entry, 'AGENTS.md'));
    symlinkSync('Wiki/rules.md', join(entry, 'AGENTS.md'));
    await refuses(entry, /AGENTS\.md is in the read-only folder Wiki/);
    expect(read(entry, 'Wiki/rules.md')).toBe('See docs/context/a.md\n');

    const target = docs({ 'joycraft.yaml': readOnly, 'Wiki/a.md': '# W\n' });
    symlinkSync('Wiki', join(target, 'joycraft'));
    await refuses(target, /joycraft\/context is in a read-only folder/);

    const cased = docs({ 'joycraft.yaml': `${yaml}  readOnly: [Docs/Context/keep]\n`, 'docs/context/keep/k.md': '# K\n' });
    if (existsSync(join(cased, 'DOCS'))) {
      const result = await node(cased, 'layout.mjs', 'move', '--yes');
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/paths\.readOnly Docs\/Context\/keep overlaps the work folder docs\/context/);
      expect(existsSync(join(cased, 'docs/context/keep/k.md'))).toBe(true);
    }
    // The target is a read-only folder that does not exist yet, in another letter case.
    await refuses(docs({ 'joycraft.yaml': `${yaml}  readOnly: [Joycraft/Context]\n` }), /joycraft\/context is in a read-only folder/);
  });

  it('[AC:layout-entry-link] refuses, before the offer, an entry file or another link that points into a moved folder', async () => {
    const root = docs();
    rmSync(join(root, 'AGENTS.md'));
    symlinkSync('docs/context/a.md', join(root, 'AGENTS.md'));
    symlinkSync('docs/context', join(root, 'handbook'));
    await refuses(root, /would break these symbolic links: AGENTS\.md, handbook/);
    // Without Git the entry files are still checked.
    const plain = project({ withGit: false });
    put(plain, 'docs/context/a.md', '# A\n');
    symlinkSync('docs/context/a.md', join(plain, 'AGENTS.md'));
    expect((await node(plain, 'layout.mjs', 'move')).stdout).toMatch(/would break this symbolic link: AGENTS\.md/);
  });

  it('[AC:layout-rooted-links] rewrites links and paths from the project root, and lists backslash paths without a rewrite', async () => {
    const map = '# App\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| A | [A](/docs/context/a.md#top) |\n| A | `/docs/context/a.md` |\n| Site | [web](https://x.dev/docs/context/a.md) |\n';
    const root = docs({ 'AGENTS.md': map, 'build.cmd': 'type docs\\context\\a.md\r\n', 'src/a.js': 'read("docs\\\\context\\\\a.md");\n', 'src/b.js': 'read("docs\\contexts");\n', 'docs/context/win.md': 'Run `type docs\\context\\a.md`.\n' });
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toBe(map.replace('[A](/docs/', '[A](/joycraft/').replace('`/docs/', '`/joycraft/'));
    expect(moved.stdout).toContain('Not changed: 3 other file(s)');
    expect(moved.stdout).toContain('    build.cmd\n    joycraft/context/win.md\n    src/a.js\n');
    expect(read(root, 'build.cmd')).toBe('type docs\\context\\a.md\r\n');
    expect(read(root, 'joycraft/context/win.md')).toContain('docs\\context\\a.md');
  });

  it('[AC:layout-case-links] on a disk that ignores letter case, a link in another case is rewritten too', async () => {
    const root = docs({ 'AGENTS.md': '# App\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| A | [A](Docs/Context/a.md) |\n| A | `DOCS/context/a.md` |\n' });
    if (!existsSync(join(root, 'DOCS'))) return;
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toContain('[A](joycraft/context/a.md) |\n| A | `joycraft/context/a.md` |');
  });

  it('[AC:layout-git-mv] a git mv that fails on a tracked folder stops the move and undoes it', async () => {
    const root = docs();
    save(root, 'init');
    put(root, '.git/index.lock', '');
    const result = await node(root, 'layout.mjs', 'move', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/failed and was undone.*git mv docs\/\w+ joycraft\/\w+ failed: .*index\.lock/s);
    rmSync(join(root, '.git/index.lock'));
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(root, 'joycraft'))).toBe(false);
  });

  it('[AC:layout-map-links] undoes the move when a Context Map link that worked leads nowhere after it', async () => {
    // `docs/x/../context/a.md` is a working target that no rewrite finds.
    const root = docs({ 'docs/x/k.md': '# K\n', 'AGENTS.md': '# App\n\n## Context Map\n\n| Read when | Document |\n|---|---|\n| A | `docs/x/../context/a.md` |\n' });
    save(root, 'init');
    const result = await node(root, 'layout.mjs', 'move', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/was undone.*Context Map links in AGENTS\.md would lead nowhere after the move: docs\/context\/a\.md/s);
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('[AC:layout-decline-link] --decline never writes through a linked preferences file', async () => {
    const root = docs({ 'mine.json': '{}\n' });
    mkdirSync(join(root, '.joycraft'));
    symlinkSync('../mine.json', join(root, '.joycraft/preferences.json'));
    expect((await node(root, 'layout.mjs', 'move', '--decline')).stderr).toMatch(/preferences\.json is a symbolic link/);
    expect(read(root, 'mine.json')).toBe('{}\n');
  });

  it('[AC:layout-linked-claude] a CLAUDE.md linked to AGENTS.md is edited once, through AGENTS.md', async () => {
    const root = docs();
    symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'CLAUDE.md')).toContain('[a](joycraft/context/a.md)');
  });

  it.skipIf(process.getuid?.() === 0)('[AC:layout-undo] a failure on the way undoes every step', async () => {
    const root = docs({ 'docs/context/untracked.md': '# U\n' });
    git(root, 'add', 'AGENTS.md', 'joycraft.yaml', 'docs/context/a.md', 'docs/archive');
    git(root, 'commit', '-q', '-m', 'init');
    chmodSync(join(root, 'joycraft.yaml'), 0o444);
    const before = git(root, 'status', '--porcelain');
    const result = await node(root, 'layout.mjs', 'move', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/failed and was undone; the files and folders are as they were/);
    expect(git(root, 'status', '--porcelain')).toBe(before);
    expect(read(root, 'docs/context/untracked.md')).toBe('# U\n');
    expect(existsSync(join(root, 'joycraft'))).toBe(false);
    chmodSync(join(root, 'joycraft.yaml'), 0o644);
    expect((await node(root, 'layout.mjs', 'move', '--yes')).status).toBe(0);
  });

  it('[AC:layout-half] a half-finished state is reported, never "Nothing to move"', async () => {
    const root = docs({ 'joycraft.yaml': yaml.replaceAll('docs/', 'joycraft/') });
    const plan = await node(root, 'layout.mjs', 'move');
    expect(plan.status).toBe(1);
    expect(plan.stdout).toContain('joycraft.yaml says joycraft/context, which does not exist, but docs/context does.');
    expect(plan.stdout).not.toContain('Nothing to move');
    const other = docs();
    git(other, 'init', '-q');
    mkdirSync(join(other, 'joycraft'));
    save(other, 'init');
    git(other, 'mv', 'docs/context', 'joycraft/context');
    expect((await node(other, 'layout.mjs', 'move')).stdout).toMatch(/joycraft\/context exists and docs\/context does not: an earlier move may have stopped halfway\. Check git status, move joycraft\/context back to docs\/context with git mv /);
    // Both messages, followed as printed, end in a finished move.
    git(other, 'mv', 'joycraft/context', 'docs/context');
    const again = await node(other, 'layout.mjs', 'move', '--yes');
    expect(again.status, again.stderr).toBe(0);
    save(root, 'init');
    mkdirSync(join(root, 'joycraft'), { recursive: true });
    const steps = [...plan.stdout.matchAll(/move (docs\/\w+) to (joycraft\/\w+) with git mv/g)];
    expect(steps.length).toBeGreaterThan(0);
    for (const [, from, to] of steps) git(root, 'mv', from, to);
    expect((await node(root, 'layout.mjs', 'move')).stdout).toContain('Nothing to move');
  });

  it('[AC:layout-branch] a feature open on another branch stops the move; merged after a move, the gate still sees it and the advice ends clean', async () => {
    const root = docs({ 'docs/guide.md': '# Guide\n' });
    save(root, 'init');
    git(root, 'checkout', '-q', '-b', 'feat');
    const queue = 'docs/features/y/specs/.joycraft-spec-queue.json';
    const decision = JSON.stringify({ schemaVersion: 1, kind: 'legacy', queuePath: queue, statement: 'Accept it.', statedAt: '2026-11-21T00:00:00Z', specs: [1], reason: 'Before the gates.' });
    const write = (more: object) => put(root, queue, JSON.stringify({ schemaVersion: 1, feature: 'y', specs: [{ id: 1, file: '01-a.md', status: 'done', mode: 'batch', depends_on: [], verification: { inputs: [] }, ...more }] }, null, 2));
    put(root, 'docs/features/y/brief.md', '# Brief\n');
    put(root, 'docs/features/y/specs/01-a.md', '---\nid: 1\nstatus: done\n---\n# A\n');
    put(root, 'docs/features/y/specs/legacy.json', decision);
    write({ status: 'in-review' });
    save(root, 'feat: y');
    git(root, 'checkout', '-q', 'main');
    put(root, 'src/main.js', '1\n');
    await refuses(root, /These branches have an open spec queue in docs\/features: feat\. Archive each feature on its branch and merge it first/);
    // The offer of an update does not look at branches, so it costs no time.
    const { planMove } = await import(join(runtime, 'layout.mjs'));
    expect(planMove(root).problems).toEqual([]);
    // A remote branch counts too. A queue with every spec done does not block, though nobody archived it.
    git(root, 'update-ref', 'refs/remotes/origin/old', 'feat');
    git(root, 'checkout', '-q', 'feat');
    write({});
    save(root, 'done');
    git(root, 'checkout', '-q', 'main');
    expect((await node(root, 'layout.mjs', 'move')).stdout).toMatch(/open spec queue in docs\/features: origin\/old\./);
    git(root, 'update-ref', '-d', 'refs/remotes/origin/old');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    save(root, 'move');
    git(root, 'merge', '-q', '--no-edit', 'feat');
    const gate = await node(root, 'gate.mjs', 'check');
    expect(gate.status).toBe(2);
    expect(gate.stderr).toContain('docs/features/y/specs/01-a.md) is done with no accepted report');
    // The next step explains the way out, also when joycraft/features exists.
    expect(JSON.parse((await node(root, 'status.mjs')).stdout).features[0].next).toBe('node .joycraft/runtime/layout.mjs move');
    put(root, 'joycraft/features/new/brief.md', '# New\n');
    expect((await node(root, 'layout.mjs', 'move')).stdout).toContain('It holds a feature with a spec queue: y.');
    rmSync(join(root, 'joycraft/features'), { recursive: true });
    const close = ['--feature', 'y', '--session', 's1', '--context'];
    const lost = await node(root, 'close.mjs', ...close, 'joycraft/context/a.md');
    expect(lost.stderr).toContain('docs/features/y was brought back by a branch from before the folder move');
    const plan = await node(root, 'layout.mjs', 'move');
    expect(plan.stdout).toContain('It holds a feature with a spec queue: y.');
    expect(plan.stdout).not.toContain('git mv');
    // As printed: archive on that branch, then merge again.
    git(root, 'checkout', '-q', 'feat');
    write({ ownerAcceptance: { path: 'docs/features/y/specs/legacy.json', sha256: createHash('sha256').update(decision).digest('hex'), legacy: true } });
    save(root, 'accept');
    const closed = await node(root, 'close.mjs', ...close, 'docs/context/a.md');
    expect(closed.status, closed.stderr).toBe(0);
    git(root, 'checkout', '-q', 'main');
    git(root, 'merge', '-q', '--no-edit', 'feat');
    expect(existsSync(join(root, queue))).toBe(false);
    expect((await node(root, 'gate.mjs', 'check')).status).toBe(0);
    expect((await node(root, 'layout.mjs', 'move')).stdout).toContain('Nothing to move');
  });

  /** Runs the move with a changed environment; never rejects. */
  const moveWith = async (root: string, more: Record<string, string>, ...args: string[]) => {
    const run = await promisify(execFile)(process.execPath, [join(runtime, 'layout.mjs'), 'move', ...args], { cwd: root, env: { ...env, ...more } }).catch(error => error);
    return { status: (run.code ?? 0) as number, stdout: run.stdout as string, stderr: run.stderr as string };
  };
  const openQueue = '{"specs":[{"status":"todo"}]}\n';
  const queueAt = (name: string, home = 'docs/features') => `${home}/${name}/specs/.joycraft-spec-queue.json`;

  it('[AC:r5-old-git] with a Git that takes no option on stdin (before 2.42) an open branch still stops the move, and a failing Git stops it with a reason', async () => {
    const root = docs();
    save(root, 'init');
    git(root, 'checkout', '-q', '-b', 'feat');
    put(root, queueAt('y'), openQueue);
    save(root, 'y');
    git(root, 'checkout', '-q', 'main');
    const bin = realpathSync(mkdtempSync(join(tmpdir(), 'jc-old-git-')));
    dirs.push(bin);
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const wrap = (refused: string) => { put(bin, 'git', `#!/bin/sh\nif [ "$1" = rev-list ]; then\n  input=$(cat)\n  if printf '%s\\n' "$input" | grep -q '${refused}'; then echo "fatal: options not supported in --stdin mode" >&2; exit 128; fi\n  printf '%s\\n' "$input" | exec "${real}" "$@"\nfi\nexec "${real}" "$@"\n`); chmodSync(join(bin, 'git'), 0o755); };
    const PATH = `${bin}:${process.env.PATH}`;
    wrap('^--[a-z]');
    const old = await moveWith(root, { PATH }, '--yes');
    expect(old.status).toBe(1);
    expect(old.stderr).toContain('These branches have an open spec queue in docs/features: feat.');
    wrap('.');
    const broken = await moveWith(root, { PATH }, '--yes');
    expect(broken.status).toBe(1);
    expect(broken.stderr).toContain('Git could not list the work on other branches. Run git status to see why. Nothing moved.');
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('[AC:r5-branch-bytes] a queue with bytes that are not UTF-8, or in another letter case on a disk that ignores case, hides no open branch', async () => {
    const root = docs({ '.joycraft/preferences.json': '{}\n' });
    save(root, 'init');
    for (const [branch, folder, body] of [['a-bytes', 'docs/features', Buffer.from([0x80, 0x81, 0xff, 0xfe, 0x0a, 0x80])], ['b-open', 'docs/features', openQueue], ['c-case', 'Docs/features', openQueue.replace('todo', 'in-review')]] as const) {
      git(root, 'checkout', '-q', '-b', branch, 'main');
      // Straight into the index: the disk cannot hold both letter cases.
      put(root, 'blob.tmp', '');
      writeFileSync(join(root, 'blob.tmp'), body);
      const id = git(root, 'hash-object', '-w', 'blob.tmp');
      rmSync(join(root, 'blob.tmp'));
      git(root, 'update-index', '--add', '--cacheinfo', `100644,${id},${queueAt(branch, folder)}`);
      git(root, 'commit', '-q', '-m', branch);
      git(root, 'update-index', '--force-remove', queueAt(branch, folder));
      git(root, 'reset', '-q');
      git(root, 'symbolic-ref', 'HEAD', 'refs/heads/main');
      git(root, 'reset', '-q');
    }
    const result = await node(root, 'layout.mjs', 'move');
    expect(result.stdout).toContain('b-open');
    expect(result.stdout.includes('c-case')).toBe(existsSync(join(root, 'DOCS')));
  });

  it('[AC:r5-branch-ancestor] a branch that still holds a queue HEAD has archived does not stop the move: its merge brings nothing back', async () => {
    const root = docs({ [queueAt('y')]: openQueue });
    save(root, 'init');
    git(root, 'checkout', '-q', '-b', 'side');
    put(root, 'src/a.js', '1\n');
    save(root, 'side');
    git(root, 'checkout', '-q', 'main');
    mkdirSync(join(root, 'docs/archive/y'), { recursive: true });
    git(root, 'mv', 'docs/features/y', 'docs/archive/y/feature');
    save(root, 'archive y');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    save(root, 'move');
    git(root, 'merge', '-q', '--no-edit', 'side');
    expect(existsSync(join(root, 'src/a.js'))).toBe(true);
    expect(existsSync(join(root, queueAt('y')))).toBe(false);
  });

  it('[AC:r5-custom-legacy-queue] with custom folders, status never sends a docs/features queue to the move, and the move refuses while it is there', async () => {
    const root = docs({ 'joycraft.yaml': yaml.replace('docs/features', 'docs/current'), 'docs/current/n/brief.md': '# N\n', 'docs/features/old/specs/01-a.md': '---\nid: 1\nstatus: todo\n---\n# A\n',
      [queueAt('old')]: JSON.stringify({ schemaVersion: 1, feature: 'old', specs: [{ id: 1, file: '01-a.md', status: 'todo', mode: 'batch', depends_on: [], verification: { inputs: [] } }] }) });
    const status = JSON.parse((await node(root, 'status.mjs')).stdout);
    expect(status.features[0].queuePath).toBe(queueAt('old'));
    expect(status.features[0].next).not.toContain('layout.mjs');
    await refuses(root, /docs\/features holds a feature with a spec queue, but joycraft\.yaml says docs\/current: old\./);
  });

  it('[AC:r6-fullname] grep.fullName does not hide other files when the project is a folder of the repository', async () => {
    const root = project();
    for (const [file, body] of Object.entries({ 'AGENTS.md': '# App\n', 'joycraft.yaml': yaml, 'docs/context/a.md': '# A\n', 'src/a.js': "read('docs/context/a.md');\n" })) put(root, `app/${file}`, body);
    save(root, 'init');
    const plan = await moveWith(join(root, 'app'), { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'grep.fullName', GIT_CONFIG_VALUE_0: 'true' });
    expect(plan.stdout).toContain('    src/a.js');
  });

  it('[AC:r6-sparse] a queue that a sparse checkout leaves off the disk stops the move, with the command that brings it back', async () => {
    const root = docs({ [queueAt('y')]: openQueue });
    save(root, 'init');
    git(root, 'sparse-checkout', 'set', '--cone', 'docs/context');
    expect(existsSync(join(root, 'docs/features'))).toBe(false);
    const stopped = await node(root, 'layout.mjs', 'move', '--yes');
    expect([stopped.status, git(root, 'status', '--porcelain')]).toEqual([1, '']);
    expect(stopped.stderr).toContain('sparse checkout, and files in docs/features, docs/archive are not on the disk. Bring them back first: git sparse-checkout add docs/features docs/archive');
    git(root, 'sparse-checkout', 'add', 'docs/features', 'docs/archive');
    expect((await node(root, 'layout.mjs', 'move')).stdout).toContain('These features have a spec queue');
  });

  it('[AC:r6-branch-homes] an open docs/features queue on another branch stops the move of a custom folder too', async () => {
    const root = docs();
    save(root, 'init');
    git(root, 'checkout', '-q', '-b', 'feat');
    put(root, queueAt('y'), openQueue);
    save(root, 'y');
    git(root, 'checkout', '-q', 'main');
    put(root, 'joycraft.yaml', yaml.replace('docs/features', 'docs/new'));
    put(root, 'docs/new/n/brief.md', '# N\n');
    await refuses(root, /These branches have an open spec queue in docs\/new or docs\/features: feat\./);
  });

  it('[AC:r6-branch-refs] a Git that cannot list the branches stops the move; a repository with no commit has none', async () => {
    const root = docs();
    save(root, 'init');
    const bin = realpathSync(mkdtempSync(join(tmpdir(), 'jc-refs-git-')));
    dirs.push(bin);
    const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    put(bin, 'git', `#!/bin/sh\n[ "$1" = for-each-ref ] && exit 128\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const failed = await moveWith(root, { PATH: `${bin}:${process.env.PATH}` }, '--yes');
    expect([failed.status, failed.stderr]).toEqual([1, expect.stringContaining('Git could not list the work on other branches.')]);
    expect(existsSync(join(root, 'docs/context/a.md'))).toBe(true);
    expect((await node(docs(), 'layout.mjs', 'move')).status).toBe(0);
  });

  it('[AC:r5-other-files] the list of other files survives personal Git settings, and names each /docs/ line in prose that stays', async () => {
    const root = docs({ 'AGENTS.md': '# App\n\n[a](docs/context/a.md)\n\nSpecs live in `/docs/features/<slug>/specs`.\n', 'src/a.js': "read('docs/context/a.md');\n" });
    save(root, 'init');
    for (const [key, value] of [['submodule.recurse', 'true'], ['color.ui', 'always'], ['color.grep', 'always']]) {
      const plan = await moveWith(root, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: key, GIT_CONFIG_VALUE_0: value });
      expect(plan.stdout, key).toContain('    src/a.js');
      expect(plan.stdout).toContain('1 line(s) name an old folder with a leading /, which can be a website address. Show the user: AGENTS.md:5');
    }
  });

  it('[AC:r4-branch-cost] the branch check starts the same few Git processes for 2 branches and for 40', async () => {
    const root = docs({ 'docs/features/z/specs/.joycraft-spec-queue.json': '{"specs":[{"status":"todo"}]}\n' });
    git(root, 'init', '-q', '-b', 'main');
    save(root, 'init');
    const old = git(root, 'rev-parse', 'HEAD');
    rmSync(join(root, 'docs/features'), { recursive: true });
    git(root, 'checkout', '-q', '--orphan', 'fresh'); save(root, 'fresh');
    const trace = async () => {
      const file = join(root, '.git/trace.txt');
      rmSync(file, { force: true });
      const run = await promisify(execFile)(process.execPath, [join(runtime, 'layout.mjs'), 'move'], { cwd: root, env: { ...env, GIT_TRACE: file } }).catch(error => error);
      return { stdout: run.stdout as string, count: read(root, '.git/trace.txt').split('\n').filter(line => line.includes('trace: built-in: git')).length };
    };
    const two = await trace();
    expect(two.stdout).toMatch(/open spec queue in docs\/features: main\./);
    for (let at = 0; at < 40; at += 1) git(root, 'branch', `b${at}`, old);
    const many = await trace();
    expect(many.stdout).toContain('b39');
    expect(many.count).toBe(two.count);
  });

  it('[AC:r4-staged-target] refuses a target that Git holds only in its index, unresolved entries too, and changes nothing', async () => {
    const root = docs();
    save(root, 'init');
    put(root, 'joycraft/context/team.md', 'Owner staged draft\n');
    git(root, 'add', '-A');
    rmSync(join(root, 'joycraft'), { recursive: true });
    const index = git(root, 'ls-files', '-s');
    const result = await node(root, 'layout.mjs', 'move', '--yes');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Git already tracks files where joycraft\/context would go, but they are not on the disk: joycraft\/context\/team\.md/);
    expect(git(root, 'ls-files', '-s')).toBe(index);
    expect(git(root, 'show', ':joycraft/context/team.md')).toBe('Owner staged draft');
    expect(existsSync(join(root, 'docs/context/a.md'))).toBe(true);
    // An unresolved merge entry, and a staged file named joycraft.
    const blob = git(root, 'rev-parse', ':joycraft/context/team.md');
    git(root, 'rm', '-q', '--cached', 'joycraft/context/team.md');
    for (const entry of [`100644 ${blob} 2\tjoycraft/context/team.md`, `100644 ${blob} 0\tjoycraft`]) {
      execFileSync('git', ['update-index', '--index-info'], { cwd: root, env, input: `${entry}\n` });
      expect((await node(root, 'layout.mjs', 'move', '--yes')).stderr).toMatch(/Git already tracks files where/);
      execFileSync('git', ['rm', '-q', '--cached', '-f', entry.split('\t')[1]], { cwd: root, env, stdio: 'ignore' });
    }
  });

  it('[AC:r4-link-chain] a link that reaches a moved folder through another link is refused; a chain that still works is not', async () => {
    const root = docs({ 'docs/context/claude.md': '@AGENTS.md\n', 'shared/x.md': '# X\n' });
    symlinkSync('docs', join(root, 'manual'));
    symlinkSync('manual/context/claude.md', join(root, 'CLAUDE.md'));
    symlinkSync('shared', join(root, 'one'));
    symlinkSync('one/x.md', join(root, 'two.md'));
    await refuses(root, /would break this symbolic link: CLAUDE\.md/);
  });

  it('[AC:r4-move-wiring] a move after which the wiring check finds more is undone', async () => {
    const root = docs();
    save(root, 'init');
    const { applyMove } = await import(join(runtime, 'layout.mjs'));
    extra.when = () => existsSync(join(root, 'joycraft/context'));
    try { expect(() => applyMove(root)).toThrow(/failed and was undone.*would no longer lead agents to the rules \(no-claude-import\)/); }
    finally { extra.when = () => false; }
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(root, 'joycraft'))).toBe(false);
  });

  it('[AC:r4-docs-case] moves folders that Git tracks as Docs/, and undoes to that name', async () => {
    const root = docs();
    renameSync(join(root, 'docs'), join(root, 'tmp')); renameSync(join(root, 'tmp'), join(root, 'Docs'));
    if (!existsSync(join(root, 'docs'))) return;
    save(root, 'init');
    expect(git(root, 'ls-files')).toContain('Docs/context/a.md');
    chmodSync(join(root, 'joycraft.yaml'), 0o444);
    expect((await node(root, 'layout.mjs', 'move', '--yes')).status).toBe(1);
    expect(git(root, 'status', '--porcelain')).toBe('');
    chmodSync(join(root, 'joycraft.yaml'), 0o644);
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(git(root, 'ls-files')).toContain('joycraft/context/a.md');
  });

  it('[AC:r4-move-text] keeps a website address in prose, fixes links with a query or parentheses, and names files the new place hides', async () => {
    const root = docs({ 'AGENTS.md': '# App\n\nThe site serves /docs/features and [a](/docs/context/a.md).\n\n## Context Map\n\n| When | Page |\n|---|---|\n| A | `/docs/context/a.md` |\n',
      'docs/api.md': '# API\n', 'docs/Ref_(English).md': '# R\n', 'docs/context/a.md': '# A\n\n[q](../api.md?plain=1) [p](../Ref_(English).md)\n', '.gitignore': 'joycraft/\n' });
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
    put(root, 'docs/context/new.md', '# New\n');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toContain('The site serves /docs/features and [a](/joycraft/context/a.md).');
    expect(read(root, 'AGENTS.md')).toContain('| A | `/joycraft/context/a.md` |');
    expect(read(root, 'joycraft/context/a.md')).toContain('[q](../../docs/api.md?plain=1) [p](../../docs/Ref_(English).md)');
    expect(moved.stdout).toMatch(/Git would ignore 1 file\(s\) at the new place.*: joycraft\/context\/new\.md$/m);
  });

  it('[AC:r4-decline] --decline says so only after it is recorded', async () => {
    const root = docs({ '.joycraft/preferences.json': '{' });
    const result = await node(root, 'layout.mjs', 'move', '--decline');
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
  });

  it('[AC:layout-lists] the preview lists HTML pages with a relative link the move breaks, and files Git ignores only at the old place', async () => {
    const root = docs({ 'docs/guide.html': '<img src="context/look.png"><a href="https://x.dev/context/">w</a>\n', 'docs/plain.html': '<a href="guide.html">g</a>\n',
      'docs/context/page.html': '<a href="../guide.html">g</a>\n', 'docs/context/look.png': 'png\n',
      '.gitignore': 'docs/context/secret.txt\n*.log\n', 'docs/context/.gitignore': 'local.txt\n' });
    save(root, 'init');
    for (const file of ['secret.txt', 'run.log', 'local.txt']) put(root, `docs/context/${file}`, 'x\n');
    const plan = await node(root, 'layout.mjs', 'move');
    expect(plan.status, plan.stderr).toBe(0);
    expect(plan.stdout).toMatch(/^ {4}docs\/guide\.html$/m);
    expect(plan.stdout).toMatch(/^ {4}joycraft\/context\/page\.html$/m);
    expect(plan.stdout).not.toContain('plain.html');
    expect(plan.stdout).toMatch(/Git ignores 1 file\(s\) now, but not at the new place\. .*: joycraft\/context\/secret\.txt$/m);
    expect((await node(root, 'layout.mjs', 'move', '--yes')).status).toBe(0);
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).toContain('?? joycraft/context/secret.txt');
    expect(git(root, 'status', '--porcelain', '--untracked-files=all')).not.toMatch(/run\.log|local\.txt/);
  });

  it('[AC:layout-prefix] files that only share the prefix keep their paths, and links to them from moved pages still work', async () => {
    const root = docs({
      'AGENTS.md': '# App\n\n[a](docs/context/a.md) [c](docs/context.md) `docs/features.md` in docs/context.\n',
      'docs/context/a.md': '# A\n\n[c](../context.md) [f](<../my features.md>) [g][g] [d](../my%20features.md#x)\n\n[g]: ../context.md\n',
      'docs/context.md': '# C\n', 'docs/features.md': '# F\n', 'docs/my features.md': '# M\n',
    });
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toContain('[a](joycraft/context/a.md) [c](docs/context.md) `docs/features.md` in joycraft/context.');
    expect(read(root, 'joycraft/context/a.md')).toBe('# A\n\n[c](../../docs/context.md) [f](<../../docs/my features.md>) [g][g] [d](../../docs/my%20features.md#x)\n\n[g]: ../../docs/context.md\n');
  });

  it('[AC:layout-docs-home] with `context: docs` the word docs stays, and archived and feature records keep their text', async () => {
    const root = project();
    put(root, 'joycraft.yaml', 'paths:\n  context: docs\n');
    put(root, 'AGENTS.md', '# App\n\nRead the docs. [g](docs/guide.md) [f](docs/features.md)\n');
    put(root, 'docs/guide.md', '# G\n\nSee `docs/features/x/brief.md`.\n');
    put(root, 'docs/features.md', '# F\n');
    put(root, 'docs/features/x/brief.md', 'At docs/guide.md\n');
    put(root, 'docs/archive/y/brief.md', 'At docs/guide.md\n');
    save(root, 'init');
    const moved = await node(root, 'layout.mjs', 'move', '--yes');
    expect(moved.status, moved.stderr).toBe(0);
    expect(read(root, 'AGENTS.md')).toBe('# App\n\nRead the docs. [g](joycraft/context/guide.md) [f](joycraft/context/features.md)\n');
    expect(read(root, 'joycraft/context/guide.md')).toContain('`joycraft/features/x/brief.md`');
    expect(read(root, 'joycraft/features/x/brief.md')).toBe('At docs/guide.md\n');
    expect(read(root, 'joycraft/archive/y/brief.md')).toBe('At docs/guide.md\n');
  });
});
