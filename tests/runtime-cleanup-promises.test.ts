import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { tidyReport } from '../payload/.joycraft/runtime/cleanup.mjs';

// Spec: docs/features/2026-11-29-promises-page/specs/01-run-promises.md
const cleanup = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'cleanup.mjs');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const node = (root: string, args: string[]) => {
  try { return { status: 0, stdout: execFileSync('node', [cleanup, ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; }
  catch (error) { const e = error as { status: number; stdout: string }; return { status: e.status, stdout: e.stdout }; }
};
const tidy = (root: string) => JSON.parse(node(root, ['tidy']).stdout);

type Item = { check: string; path: string; line?: number; detail: string; fixable?: boolean; reason?: string; promise?: string };
const promises = (list: Item[]) => list.filter(item => item.check === 'promise');

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const PAGE = 'docs/context/promises.md';
/** A page whose table starts on line 5: header, separator, then the rows. */
const page = (rows: string[]) => `# Promises\n\nWhat this product keeps.\n\n| Promise | Check | Why |\n|---|---|---|\n${rows.join('\n')}\n`;
const rowLine = (index: number) => 7 + index;

function project(rows?: string[]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-promises-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  mkdirSync(join(root, '.joycraft'));
  put(root, 'README.md', '# x\n');
  if (rows) put(root, PAGE, page(rows));
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'init');
  return root;
}

describe('tidy runs the promises page', () => {
  it('[AC:spec-1-1] passing promises add nothing', () => {
    const root = project(['| It runs | `true` | Always |', '| It still runs | `exit 0` | Always |']);
    const out = tidy(root);
    expect(promises(out.findings)).toEqual([]);
    expect(promises(out.skipped)).toEqual([]);
  });

  it('[AC:spec-1-2] broken promise points at its row', () => {
    const root = project(['| It runs | `true` | Always |', '| Search stays fast | `exit 3` | Users wait |']);
    const found = promises(tidy(root).findings);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ check: 'promise', path: PAGE, line: rowLine(1), detail: 'Promise broke: Search stays fast (exit 3 exit 3)', fixable: false });
  });

  it('[AC:spec-1-2] a fenced format example above the table is not run', () => {
    const root = project();
    const fenced = ['# Promises', '', 'Format:', '', '```markdown', '| Promise | Check | Why |', '|---|---|---|', '| Example | `touch example-ran.txt; exit 9` | Shows the format |', '```', '',
      '| Promise | Check | Why |', '|---|---|---|', '| Real one holds | `exit 4` | It matters |', ''].join('\n');
    put(root, PAGE, fenced);
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'page');
    const found = promises(tidy(root).findings);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: PAGE, line: 13, detail: 'Promise broke: Real one holds (exit 4 exit 4)' });
    expect(existsSync(join(root, 'example-ran.txt'))).toBe(false);
  });

  it('[AC:spec-1-3] missing tool is skipped, and so is a command past its timeout', () => {
    const root = project(['| Lint is clean | `definitely-not-a-tool-xyz --check` | Style |']);
    const out = tidy(root);
    expect(promises(out.findings)).toEqual([]);
    const skipped = promises(out.skipped);
    expect(skipped).toHaveLength(1);
    expect(JSON.stringify(skipped[0])).toContain('Lint is clean');

    const slow = project(['| It answers | `sleep 5` | Users wait |']);
    const started = Date.now();
    const report = tidyReport({ root: slow, promiseTimeout: 1 });
    expect(Date.now() - started).toBeLessThan(4500);
    expect(promises(report.findings)).toEqual([]);
    expect(promises(report.skipped)).toHaveLength(1);
    expect(JSON.stringify(promises(report.skipped)[0])).toContain('It answers');
    expect(promises(report.skipped)[0].reason).toMatch(/timed out after 1s/);
  }, 20000);

  it('[AC:spec-1-4] a promise runs from the project root', () => {
    const root = project(['| The flag is set | `grep -q yes data/flag.txt` | Root-relative |']);
    put(root, 'data/flag.txt', 'no\n');
    mkdirSync(join(root, 'sub'));
    // Run from a subfolder: the command still sees data/flag.txt at the root.
    const fromSub = (() => { try { return execFileSync('node', [cleanup, 'tidy'], { cwd: join(root, 'sub'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { return (error as { stdout: string }).stdout; } })();
    expect(promises(JSON.parse(fromSub).findings)).toHaveLength(1);
    put(root, 'data/flag.txt', 'yes\n');
    expect(promises(tidy(root).findings)).toEqual([]);
  });

  it('[AC:spec-1-5] no page, no change', () => {
    const root = project();
    const before = node(root, ['tidy']).stdout;
    // A page outside paths.context is not the promises page.
    put(root, 'docs/promises.md', page(['| Never | `exit 1` | x |']));
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'elsewhere');
    git(root, 'rm', '-q', 'docs/promises.md'); git(root, 'commit', '-q', '-m', 'gone');
    const withHistory = node(root, ['tidy']).stdout;
    expect(withHistory).not.toContain('promise');
    expect(before).not.toContain('promise');
    expect(Object.keys(JSON.parse(before))).toEqual(['base', 'head', 'approximate', 'findings', 'more', 'moreByCheck', 'standing', 'skipped']);
    // The same project with the page does change: the check reads only that page.
    put(root, PAGE, page(['| Never | `exit 1` | x |']));
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'page');
    expect(node(root, ['tidy']).stdout).toContain('Promise broke: Never');
  });

  it('[AC:spec-1-6] start advice and the plain report run no promise command', () => {
    const root = project(['| It marks | `touch marker.txt` | Proof of a run |']);
    tidyReport({ root, quick: true });
    expect(existsSync(join(root, 'marker.txt'))).toBe(false);
    node(root, []);
    expect(existsSync(join(root, 'marker.txt'))).toBe(false);
    // tidy itself does run it.
    node(root, ['tidy']);
    expect(existsSync(join(root, 'marker.txt'))).toBe(true);
  });

  it('[AC:spec-1-7] a row with no backticked command is one finding at its row', () => {
    const root = project(['| It runs | `true` | Always |', '| Docs stay short | keep them short | Readers |']);
    const found = promises(tidy(root).findings);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ check: 'promise', path: PAGE, line: rowLine(1), fixable: false });
    expect(found[0].detail).toContain('Promise has no command');
    expect(found[0].detail).toContain('Docs stay short');
  });
});
