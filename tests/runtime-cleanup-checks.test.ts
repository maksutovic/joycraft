import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Spec: docs/features/2026-11-21-drift-tidy/specs/01-check-listing.md
const runtimeDir = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const cleanup = join(runtimeDir, 'cleanup.mjs');
const reference = join(__dirname, '..', 'payload', '.joycraft', 'references', 'cleanup.md');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const run = (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env) => {
  try { return { status: 0, stdout: execFileSync('node', [cleanup, ...args], { cwd, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (error) { const e = error as { status: number; stdout: string }; return { status: e.status, stdout: e.stdout }; }
};

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const tempDir = (prefix: string) => { const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix))); dirs.push(dir); return dir; };

function repo() {
  const root = tempDir('jc-cleanup-checks-');
  git(root, 'init', '-q', '-b', 'main');
  put(join(root, 'README.md'), 'x\n');
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'init');
  return root;
}

describe('cleanup lists its own checks', () => {
  it('[AC:spec-1-1] --checks prints one line per check, and the ids equal every check id the source can emit', () => {
    const out = run(tmpdir(), ['--checks']);
    expect(out.status).toBe(0);
    const lines = out.stdout.trim().split('\n');
    for (const line of lines) expect(line).toMatch(/^[a-z-]+\t(report|mechanical)( gate)?\t\S/);
    const printed = lines.map(line => line.split('\t')[0]);
    expect(new Set(printed).size).toBe(printed.length);
    const source = readFileSync(cleanup, 'utf8');
    // The findings about Joycraft's block come from wiring.mjs; its doubt is advice, which cleanup drops.
    const block = [...readFileSync(join(runtimeDir, 'wiring.mjs'), 'utf8').matchAll(/found\('([a-z-]+)'/g)].filter(match => match[1] !== 'managed-block-doubt');
    const emitted = new Set([...source.matchAll(/check: '([a-z-]+)'/g), ...block].map(match => match[1]));
    expect([...printed].sort()).toEqual([...emitted].sort());
  });

  it('[AC:spec-1-2] cleanup.md has no check table and names cleanup.mjs --checks, with fewer words', () => {
    const text = readFileSync(reference, 'utf8');
    const ids = readFileSync(cleanup, 'utf8').matchAll(/check: '([a-z-]+)'/g);
    for (const [, id] of ids) expect(text, id).not.toMatch(new RegExp(`^\\|[^\\n]*\`${id}\``, 'm'));
    expect(text).not.toMatch(/^\|\s*Check\s*\|/m);
    expect(text).toContain('cleanup.mjs --checks');
    // 1,867 words before this spec.
    expect(text.split(/\s+/).filter(Boolean).length).toBeLessThan(1867);
  });

  it('[AC:not-ours] missing-path leaves out folders this project never had, and still finds one that is gone', () => {
    const root = repo();
    put(join(root, 'old/a.ts'), 'x\n'); put(join(root, 'src/a.ts'), 'x\n'); put(join(root, 'joycraft/context/parts/a.md'), 'x\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'old');
    git(root, 'rm', '-rq', 'old', 'joycraft/context/parts');
    put(join(root, 'joycraft/context/index.md'), '# Index\n\nSee `parts/` and `pages/`.\n');
    put(join(root, 'AGENTS.md'), '# Rules\n\nThe drive `/Volumes/Photos` holds `pages/`, `photos/` and `photos/2024/`.\nCode is in `old/`, `src/gone/` and `lib/tool.ts`.\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'gone');
    const report = JSON.parse(run(root, []).stdout);
    const names = report.findings.filter((item: { check: string }) => item.check === 'missing-path').map((item: { detail: string }) => /Names (\S+?),/.exec(item.detail)?.[1]);
    expect(names).toEqual(['old/', 'src/gone/', 'lib/tool.ts', 'parts/']);
    // Half a history cannot say that a folder was never here.
    const shallow = join(tempDir('jc-shallow-'), 'clone');
    git(root, 'clone', '-q', '--depth', '1', `file://${root}`, shallow);
    expect(run(shallow, []).stdout).toContain('Names photos/2024/');
  });

  it('[AC:keep-trees] a worktree that cleanup.keepWorktrees names is not reported, by branch, folder or path', () => {
    const root = repo();
    const trees = tempDir('jc-kept-trees-');
    for (const name of ['stack', 'other', 'third']) git(root, 'worktree', 'add', '-q', '-b', `work/${name}`, join(trees, name));
    const unknown = () => JSON.parse(run(root, []).stdout).findings.filter((item: { check: string }) => item.check === 'unknown-worktree').map((item: { path: string }) => item.path.split('/').at(-1)).sort();
    expect(unknown()).toEqual(['other', 'stack', 'third']);
    put(join(root, 'joycraft.yaml'), 'cleanup:\n  keepWorktrees: [stack, work/oth*]\n');
    expect(unknown()).toEqual(['third']);
    put(join(root, 'joycraft.yaml'), `cleanup:\n  keepWorktrees:\n    - ./../${trees.split('/').at(-1)}/stack\n    - ${join(trees, 'other')}\n    - work/third\n`);
    expect(unknown()).toEqual([]);
    put(join(root, 'joycraft.yaml'), 'cleanup:\n  keepWorktrees: [stack, work/oth*]\n');
    const list = JSON.parse(execFileSync('node', [join(runtimeDir, 'worktrees.mjs'), 'prune'], { cwd: root, encoding: 'utf8' }));
    expect(JSON.stringify(list)).toContain('the project keeps it on purpose');
    put(join(root, 'joycraft.yaml'), 'cleanup:\n  keepWorktrees: stack\n');
    expect(run(root, []).status).not.toBe(0);
  });

  it('[AC:spec-1-3] missing-path filters ignored paths with one check-ignore process', () => {
    const root = repo();
    put(join(root, '.gitignore'), 'ignored/\n');
    const spans = [
      ...Array.from({ length: 100 }, (_, index) => `\`ignored/file${index}.ts\``),
      ...Array.from({ length: 100 }, (_, index) => `\`src/gone${index}.ts\``),
    ];
    put(join(root, 'docs/context/guide.md'), `# Guide\n\n${spans.map(span => `- ${span}`).join('\n')}\n`);
    put(join(root, 'AGENTS.md'), '# A\n\n[guide](docs/context/guide.md)\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'docs');
    // A git on PATH that logs each call, then runs the real git.
    const bin = tempDir('jc-fake-git-');
    const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    const log = join(bin, 'calls.log');
    writeFileSync(join(bin, 'git'), `#!/bin/sh\necho "$1" >> "${log}"\nexec "${realGit}" "$@"\n`);
    chmodSync(join(bin, 'git'), 0o755);
    const started = Date.now();
    const out = run(root, [], { ...process.env, PATH: `${bin}:${process.env.PATH}` });
    expect(Date.now() - started).toBeLessThan(10000);
    const report = JSON.parse(out.stdout);
    const missing = report.findings.filter((item: { check: string }) => item.check === 'missing-path').map((item: { detail: string }) => item.detail);
    expect(missing).toHaveLength(100);
    for (const detail of missing) expect(detail).toMatch(/Names src\/gone\d+\.ts,/);
    const calls = readFileSync(log, 'utf8').split('\n').filter(line => line === 'check-ignore');
    expect(calls).toHaveLength(1);
  });

  it('[AC:spec-1-4] impact-drift asks to update the page or add a verified: line', () => {
    const root = repo();
    put(join(root, 'joycraft.yaml'), 'cleanup:\n  impact:\n    - source: src/**\n      docs: [docs/context/guide.md]\n');
    put(join(root, 'docs/context/guide.md'), '# Guide\n');
    put(join(root, 'AGENTS.md'), '# A\n\n[guide](docs/context/guide.md)\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'docs');
    put(join(root, 'src/a.ts'), 'export const a = 1;\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'code');
    const report = JSON.parse(run(root, []).stdout);
    const drift = report.findings.find((item: { check: string }) => item.check === 'impact-drift');
    expect(drift.fix).toContain('verified:');
    expect(drift.fix).not.toMatch(/unchanged/);
  });

  // Spec: docs/features/2026-11-29-promises-page/specs/01-run-promises.md
  it('[AC:spec-1-9] --checks lists promise with its kind', () => {
    const lines = run(tmpdir(), ['--checks']).stdout.trim().split('\n');
    expect(lines.find(line => line.startsWith('promise\t'))).toMatch(/^promise\treport\t\S/);
  });
});

describe('cleanup review fixes', () => {
  it('[review-a-4] a path beyond a symlink or in a submodule does not hide the other ignored paths', () => {
    const root = repo();
    put(join(root, '.gitignore'), 'ignored/\n');
    mkdirSync(join(root, 'real'));
    execFileSync('ln', ['-s', 'real', 'link'], { cwd: root });
    const sub = join(root, 'sub');
    mkdirSync(sub);
    git(sub, 'init', '-q'); put(join(sub, 'a.txt'), 'a\n'); git(sub, 'add', '.'); git(sub, 'commit', '-q', '-m', 'sub');
    put(join(root, 'AGENTS.md'), '# A\n\n- `link/gone.md`\n- `ignored/one.md`\n- `sub/gone.md`\n- `ignored/two.md`\n- `src/gone.ts`\n');
    git(root, 'add', '.gitignore', 'link', 'AGENTS.md'); git(root, 'add', 'sub'); git(root, 'commit', '-q', '-m', 'docs');
    const report = JSON.parse(run(root, []).stdout);
    const missing = report.findings.filter((item: { check: string }) => item.check === 'missing-path').map((item: { detail: string }) => item.detail);
    expect(missing.some((detail: string) => detail.includes('ignored/'))).toBe(false);
    expect(missing.some((detail: string) => detail.includes('src/gone.ts'))).toBe(true);
    expect(missing.some((detail: string) => detail.includes('link/gone.md'))).toBe(true);
  });

  it('[review-a-8] the header says only age-out --apply moves files', () => {
    const source = readFileSync(cleanup, 'utf8');
    expect(source.slice(0, 1200)).not.toMatch(/never edits a file/);
    expect(source.slice(0, 1200)).toContain('age-out --apply');
  });

  it('[review-a-9] cleanup.md and --checks keep the entry-check and temporal wording', () => {
    const text = readFileSync(reference, 'utf8').replace(/\s+/g, ' ');
    expect(text).toContain('nothing when they are clean');
    expect(text).toContain('one line for each gate finding');
    expect(run(repo(), ['--checks']).stdout).toMatch(/^temporal\t.*YYYY-MM-DD/m);
  });
});

// Spec: docs/archive/2026-11-26-review-followups/feature/specs/04-entry-size-own-text.md
describe('entry-size counts only the project\'s own text', () => {
  const ownWords = (count: number) => Array.from({ length: count }, (_, index) => `w${index}`).join(' ');
  const reviewLoop = ['## Review loop', '', 'Recorded by Joycraft setup. The implementer, reviewer and UI checks use these tools.', '',
    '| Package | Tools |', '|---|---|', '| . | vitest |', '', '<!-- joycraft:review-loop v2 {"packages":{}} -->', ''].join('\n');
  async function entrySize(body: string) {
    const root = repo();
    put(join(root, 'AGENTS.md'), body);
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'docs');
    const report = JSON.parse(run(root, []).stdout);
    return report.findings.filter((item: { check: string }) => item.check === 'entry-size');
  }
  const block = async () => (await import(join(runtimeDir, 'wiring.mjs'))).managedBlock as string;

  it('[AC:spec-4-1] leaves out Joycraft\'s block and the review-loop section', async () => {
    const managed = await block();
    // "# A" is 2 words, so 898 + 2 = 900 own words.
    expect(await entrySize(`# A\n\n${managed}\n\n${ownWords(898)}\n\n${reviewLoop}`)).toEqual([]);
    const over = await entrySize(`# A\n\n${managed}\n\n${ownWords(1098)}\n\n${reviewLoop}`);
    expect(over).toHaveLength(1);
    expect(over[0].words).toBe(1100);
  });

  it('[AC:spec-4-2] the detail gives the own-text count and says Joycraft\'s sections are not counted', async () => {
    const [finding] = await entrySize(`# A\n\n${await block()}\n\n${ownWords(1098)}\n\n${reviewLoop}`);
    expect(finding.words).toBe(1100);
    expect(finding.detail).toContain('1100 own words');
    expect(finding.detail).toMatch(/Joycraft's block and review-loop section are not counted/);
  });

  it('[AC:spec-4-3] a file with no markers, or an unclosed managed block, is counted whole', async () => {
    const [plain] = await entrySize(`# A\n\n${ownWords(1098)}\n`);
    expect(plain.words).toBe(1100);
    const managed = await block();
    const unclosed = managed.replace('<!-- /joycraft:managed -->', '');
    // Keep the fixture exactly one word over budget as the shipped block changes.
    const padding = 1001 - 2 - unclosed.trim().split(/\s+/).length;
    const whole = `# A\n\n${unclosed}\n\n${ownWords(padding)}\n`;
    expect(whole.trim().split(/\s+/)).toHaveLength(1001);
    const [finding] = await entrySize(whole);
    expect(finding.words).toBe(whole.split(/\s+/).filter(Boolean).length);
  });

  it('[AC:spec-4-4] entry-size stays advisory, and the check list, settings.md and cleanup.md say what it counts', async () => {
    const { gateChecks } = await import(join(runtimeDir, 'entry-check.mjs'));
    expect(gateChecks).not.toContain('entry-size');
    expect(run(tmpdir(), ['--checks']).stdout).toMatch(/^entry-size\treport\t.*own text/m);
    const settings = readFileSync(join(runtimeDir, '..', 'references', 'settings.md'), 'utf8');
    expect(settings).toMatch(/cleanup\.entryWords`[^\n]*own text/);
    expect(readFileSync(reference, 'utf8').replace(/\s+/g, ' ')).toMatch(/`entry-size` counts only own text/);
  });
});

// Rules a long-time user had to write for his agents, so that these findings did no harm.
describe('findings that needed a workaround rule', () => {
  const of = (root: string, check: string) => JSON.parse(run(root, []).stdout).findings.filter((item: { check: string }) => item.check === check);

  it('[AC:hub-links] a page that a mapped hub reaches by links is mapped; one it only names is not', () => {
    const root = repo();
    put(join(root, 'AGENTS.md'), '# A\n\n[billing](docs/context/billing/index.md) [guides](handbook/index.md)\n');
    put(join(root, 'docs/context/billing/index.md'), '# Billing\n\n[tax](tax.md) and `docs/context/billing/named.md`\n');
    put(join(root, 'docs/context/billing/tax.md'), '# Tax\n\n[rates](deep/rates.md)\n');
    put(join(root, 'docs/context/billing/deep/rates.md'), '# Rates\n');
    put(join(root, 'docs/context/billing/named.md'), '# Named\n\n[island](island.md)\n');
    put(join(root, 'docs/context/billing/island.md'), '# Island\n');
    put(join(root, 'handbook/index.md'), '# H\n\n[ops](../docs/context/ops.md)\n');
    put(join(root, 'docs/context/ops.md'), '# Ops\n');
    expect(of(root, 'unmapped').map((item: { path: string }) => item.path).sort()).toEqual(['docs/context/billing/island.md', 'docs/context/billing/named.md']);
    expect(of(root, 'orphan')).toEqual([]);
  });

  it('[AC:planned-paths] missing-path skips a path a rule says not to create and paths in plan sections, and nothing else', () => {
    const root = repo();
    put(join(root, 'AGENTS.md'), ['# A', '', '[p](docs/context/p.md)', '',
      '- Do not create `docs/no-one/` or `docs/no-two/`.', '- Never create a root', '  `docs/no-three/a.md`.', "- Don't make `docs/no-four/`; use `docs/yes-one/`.",
      '- Do not create files in `docs/yes-two/`.', '- Never edit `docs/yes-three/`.', '- Do not create copies. Read `docs/yes-four/a.md`.', ''].join('\n'));
    put(join(root, 'docs/context/p.md'), ['# P', '', '`src/yes-five.ts`', '', '## Open / Proposed', '', '`src/no-five.ts`', '', '### Detail', '', '`src/no-six.ts`', '',
      '## Accepted', '', '`src/yes-six.ts`', '', '## Deferred: billing', '', '`src/no-seven.ts`', '', '## Open the app', '', '`src/yes-seven.ts`', '', '## Open-source parts', '', '`src/yes-eight.ts`', '',
      '## Open questions', '', '`src/no-eight.ts`', ''].join('\n'));
    const names = of(root, 'missing-path').map((item: { detail: string }) => /Names (\S+?),/.exec(item.detail)?.[1]).sort();
    expect(names).toEqual(['docs/yes-four/a.md', 'docs/yes-one/', 'docs/yes-three/', 'docs/yes-two/', 'src/yes-eight.ts', 'src/yes-five.ts', 'src/yes-seven.ts', 'src/yes-six.ts']);
  });

  it('[AC:plan-sections] tidy never offers to edit a line in a Proposed, Deferred or Accepted section', () => {
    const root = repo();
    put(join(root, 'src/a.ts'), 'export const getWidget = 1;\n');
    put(join(root, 'AGENTS.md'), '# A\n\n[p](docs/context/p.md)\n');
    put(join(root, 'docs/context/p.md'), '# P\n\n`getWidget`\n\n## Accepted\n\n`getWidget`\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'docs');
    git(root, 'checkout', '-q', '-b', 'work');
    put(join(root, 'src/a.ts'), 'export const other = 1;\n');
    git(root, 'commit', '-qam', 'remove');
    const gone = JSON.parse(run(root, ['tidy']).stdout).findings.filter((item: { check: string }) => item.check === 'gone-symbol');
    expect(gone.map((item: { line: number; fixable: boolean }) => [item.line, item.fixable])).toEqual([[3, true], [7, false]]);
    put(join(root, 'docs/context/p.md'), '# P\n\n`other`\n\n## Accepted\n\n');
    expect(JSON.parse(run(root, ['tidy', '--verify']).stdout).status).toBe('refused');
  });

  it('[AC:more-by-check] tidy counts the findings it leaves out for each check', () => {
    const root = repo();
    put(join(root, 'joycraft.yaml'), "checks:\n  - name: noisy\n    run: for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo \"a.md:$i: x\"; done\n  - name: quiet\n    run: 'echo \"z.md:1: x\"'\n");
    const out = JSON.parse(run(root, ['tidy']).stdout);
    expect(out.findings).toHaveLength(10);
    expect(out).toMatchObject({ more: 3, moreByCheck: { noisy: 2, quiet: 1 } });
  });
});
