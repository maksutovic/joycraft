import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

// 2.0 release blockers in the small-job close: what it counts, what it tests and what it commits.
const repo = join(__dirname, '..');
const runtime = join(repo, 'payload/.joycraft/runtime');
const home = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-int-home-')));
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'none') };
for (const name of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL', 'JOYCRAFT_EVIDENCE']) delete env[name];
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const runClose = (root: string, ...args: string[]) => spawnSync(process.execPath, [join(runtime, 'close.mjs'), ...args, '--root', root], { cwd: root, env, encoding: 'utf8' });
const pass = "import test from 'node:test';\ntest('ok', () => {});\n";

const dirs: string[] = [home];
afterEach(() => { for (const dir of dirs.splice(1)) rmSync(dir, { recursive: true, force: true }); });
afterAll(() => rmSync(home, { recursive: true, force: true }));

function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-close-int-')));
  dirs.push(root);
  put(join(root, 'AGENTS.md'), '# Demo\n\nPurpose: count stock.\n');
  put(join(root, 'tests/ok.test.mjs'), pass);
  put(join(root, 'looks/shot.png'), 'png\n');
  put(join(root, 'joycraft.yaml'), 'tests:\n  focused: node --test {files}\n');
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 't');
  git(root, 'config', 'user.email', 't@example.com');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}
const brief = (body: string, look = '- Look: OK') => `# Trim labels\n\nTrim labels.\n\n${body}\n\n${look}\n`;
const head = (root: string) => git(root, 'rev-list', '--count', 'HEAD');

describe('close.mjs and setup output (2.0 B4)', () => {
  it('[AC:2.0-not-established] the recorded Review loop of a library and a fenced example never stop the first close', () => {
    const root = project();
    put(join(root, 'package.json'), JSON.stringify({ name: 'tally', scripts: { test: 'node --test' } }));
    put(join(root, 'AGENTS.md'), '# Demo\n\n```md\nStack: not established\n```\n');
    const record = spawnSync(process.execPath, [join(runtime, 'review-tools.mjs'), 'record', '--root', root], { cwd: root, env, encoding: 'utf8' });
    expect(record.status, record.stderr).toBe(0);
    // An older setup wrote "not established" in the recorded row: it is Joycraft's section, so close skips it too.
    put(join(root, 'AGENTS.md'), readFileSync(join(root, 'AGENTS.md'), 'utf8').replace('n/a (no app to start)', 'not established'));
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'setup');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
    const result = runClose(root, 'trim', '-m', 'fix: trim labels');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('1 of 1 lines checked.');
  });
});

describe('close.mjs counts only evidenced lines (2.0 S3, S4)', () => {
  it('[AC:2.0-grouped-goals] the shipped two-goal example brief parses as three lines, each with its test file', async () => {
    const { doneWhenLines } = await import(join(runtime, 'close.mjs'));
    const template = readFileSync(join(repo, 'payload/.joycraft/templates/recorded-job.md'), 'utf8');
    const example = template.slice(template.indexOf('# Normalize blank labels'));
    expect(doneWhenLines(example).map((line: { tests: string[] }) => line.tests)).toEqual([['tests/label.test.ts'], ['tests/label.test.ts'], ['tests/order.test.ts']]);
  });

  it('[AC:2.0-grouped-goals] goal subheadings under Done when keep their lines, and a missing file in the second goal stops the close', () => {
    const root = project();
    const body = (file: string) => `## Done when\n\n### Trim labels\n\n- Padded labels are trimmed. test: tests/ok.test.mjs\n- Blank labels keep the default. test: tests/ok.test.mjs\n\n### Keep order\n\n- Rows keep their order. test: ${file}\n\n## Assumptions\n\n- Assumed: nothing.`;
    put(join(root, 'docs/features/trim/brief.md'), brief(body('tests/does-not-exist.test.js')));
    const refused = runClose(root, 'trim', '-m', 'fix: trim labels');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('Line 3 names the test file tests/does-not-exist.test.js, which does not exist.');
    expect(head(root)).toBe('1');
    put(join(root, 'docs/features/trim/brief.md'), brief(body('tests/ok.test.mjs')));
    const result = runClose(root, 'trim', '-m', 'fix: trim labels');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('3 of 3 lines checked.');
  });

  it('[AC:2.0-evidence] a seen: render that does not exist and a failed look both stop the close', () => {
    const root = project();
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- The total shows. seen: .joycraft/local/looks/nosuch.png', '- Look: FAIL: total says 2, headline says 3'));
    const refused = runClose(root, 'trim', '-m', 'fix: x');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('Line 1 names the render .joycraft/local/looks/nosuch.png, which does not exist.');
    expect(refused.stderr).toContain('The look failed');
    expect(head(root)).toBe('1');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- The total shows. seen: looks/shot.png'));
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('1 of 1 lines checked.');
  });

  it('[AC:2.0-evidence] a test line whose tests never ran is not counted as checked', () => {
    const root = project();
    rmSync(join(root, 'joycraft.yaml'));
    git(root, 'commit', '-q', '-am', 'no command');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs\n- The label shows. seen: looks/shot.png'));
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('1 of 2 lines checked (test not run: 1).');
    expect(result.stdout).toContain('Tests not run: no test command is recorded.');
  });

  it('[AC:2.0-evidence-env] the focused run sets JOYCRAFT_EVIDENCE=1 and the machine-local env map', () => {
    const root = project();
    put(join(root, '.joycraft/local/.gitignore'), '*\n');
    put(join(root, '.joycraft/local/evidence-env.json'), JSON.stringify({ JC_PROBE: 'local' }));
    put(join(root, 'tests/env.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert';\ntest('env', () => { assert.equal(process.env.JOYCRAFT_EVIDENCE, '1'); assert.equal(process.env.JC_PROBE, 'local'); });\n");
    git(root, 'add', 'tests/env.test.mjs');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- It runs. test: tests/env.test.mjs'));
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Tests: 1 file passed.');
  });
});

describe('close.mjs tests what it commits (2.0 S1)', () => {
  it('[AC:2.0-tested-commit] an unstaged change to a tracked file stops the close before anything moves; staged, it closes', () => {
    const root = project();
    put(join(root, 'tally.js'), 'export const t = 1;\n');
    git(root, 'add', 'tally.js');
    git(root, 'commit', '-q', '-m', 'tally');
    put(join(root, 'tally.js'), 'export const t = 2;\n');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
    const refused = runClose(root, 'trim', '-m', 'fix: x');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('tally.js');
    expect(refused.stderr).toContain('not staged');
    expect(existsSync(join(root, 'docs/features/trim/brief.md'))).toBe(true);
    expect(head(root)).toBe('2');
    git(root, 'add', 'tally.js');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(git(root, 'show', 'HEAD:tally.js')).toBe('export const t = 2;');
  });

  it('[AC:2.0-tested-commit] a named test file that is not staged stops the close', () => {
    const root = project();
    put(join(root, 'tests/new.test.mjs'), pass);
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/new.test.mjs'));
    const refused = runClose(root, 'trim', '-m', 'fix: x');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('tests/new.test.mjs');
    git(root, 'add', 'tests/new.test.mjs');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(git(root, 'ls-tree', '-r', '--name-only', 'HEAD')).toContain('tests/new.test.mjs');
  });
});

describe("close.mjs leaves the owner's work alone (2.0 rc16)", () => {
  const readOnly = 'tests:\n  focused: node --test {files}\npaths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [Wiki]\n';
  const line = '## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs';

  it('[AC:rc16-owner-text] unsaved owner text in a read-only folder survives a close, and no message prints a command that destroys it', () => {
    const root = project();
    const page = "Wiki/owner's page.md";
    put(join(root, 'joycraft.yaml'), readOnly);
    put(join(root, page), 'v1\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'wiki');
    put(join(root, 'docs/features/trim/brief.md'), brief(line));
    put(join(root, page), 'the owner is still typing\n');
    put(join(root, 'Wiki/new.md'), 'a new page\n');
    git(root, 'add', page);
    const staged = runClose(root, 'trim', '-m', 'fix: x', '--accept');
    expect(staged.status).toBe(2);
    expect(staged.stderr).toContain(String.raw`git restore --staged -- 'Wiki/owner'\''s page.md'`);
    expect(staged.stderr).toContain("A change you did not make is the owner's");
    expect(staged.stderr).not.toMatch(/--worktree|delete a new file/);
    git(root, 'restore', '--staged', '--', page);
    // A new link to a page there is not an edit of the page.
    symlinkSync(page, join(root, 'guide.md'));
    git(root, 'add', 'guide.md');
    const result = runClose(root, 'trim', '-m', 'fix: x', '--accept');
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(root, page), 'utf8')).toBe('the owner is still typing\n');
    expect(existsSync(join(root, 'Wiki/new.md'))).toBe(true);
    expect(git(root, 'show', '--name-only', '--format=', 'HEAD')).not.toContain('Wiki');
  });

  it('[AC:rc16-owner-work] unstaged work of the user stops once with no stage, stash or undo step, and --accept closes with a note', () => {
    const root = project();
    put(join(root, 'notes.txt'), 'v1\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'notes');
    put(join(root, 'notes.txt'), 'v2\n');
    put(join(root, 'docs/features/trim/brief.md'), brief(line));
    const refused = runClose(root, 'trim', '-m', 'fix: x');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain("the user's work: do not stage, stash or undo it");
    const result = runClose(root, 'trim', '-m', 'fix: x', '--accept');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Note: the checks ran with changes that are not in this commit: notes.txt.');
    expect(readFileSync(join(root, 'notes.txt'), 'utf8')).toBe('v2\n');
    expect(git(root, 'show', 'HEAD:notes.txt')).toBe('v1');
  });

  it('[AC:rc16-subfolder] a project in a subfolder refuses a staged read-only move and ignores a sibling package', () => {
    const top = project();
    const root = join(top, 'packages/app');
    put(join(root, 'joycraft.yaml'), readOnly);
    put(join(root, 'tests/ok.test.mjs'), pass);
    put(join(root, 'AGENTS.md'), '# App\n');
    put(join(root, 'Wiki/pricing.md'), 'v1\n');
    put(join(root, 'docs/features/trim/brief.md'), brief('draft'));
    put(join(top, 'packages/other/a.txt'), 'v1\n');
    git(top, 'add', '.'); git(top, 'commit', '-q', '-m', 'app');
    put(join(root, 'docs/features/trim/brief.md'), brief(line));
    put(join(top, 'packages/other/a.txt'), 'v2\n');
    git(root, 'mv', 'Wiki/pricing.md', 'pricing.md');
    const refused = runClose(root, 'trim', '-m', 'fix: x', '--accept');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/Wiki\/pricing\.md is in Wiki\/, a read-only folder/);
    git(root, 'mv', 'pricing.md', 'Wiki/pricing.md');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(join(top, 'packages/other/a.txt'), 'utf8')).toBe('v2\n');
  });

  it('[AC:rc16-seen-prose] a seen: line that names no render and no test is not counted as checked', () => {
    const root = project();
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- One. seen: checked by eye\n- Two. seen: ok\n- Three. seen: looks/shot.png'));
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('1 of 3 lines checked (not checked: 1, 2)');
  });

  it('[AC:r3-close-marks] a seen: line counts only with a render, and test: a, b runs both files', () => {
    const root = project();
    put(join(root, 'notes/out.txt'), 'text\n');
    put(join(root, 'tests/red.test.mjs'), "import test from 'node:test';\ntest('red', () => { throw new Error('second file ran'); });\n");
    git(root, 'add', '.');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- One. seen: notes/out.txt\n- Two. seen: `looks/shot.png`, looks/none.png\n- Three. test: tests/ok.test.mjs, `tests/red.test.mjs`, looks/shot.png shows it'));
    const refused = runClose(root, 'trim', '-m', 'fix: x');
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain('names the render looks/none.png, which does not exist');
    expect(refused.stderr).toContain('second file ran');
    put(join(root, 'looks/none.png'), 'png\n');
    put(join(root, 'tests/red.test.mjs'), pass);
    git(root, 'add', '.');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('2 of 3 lines checked (not checked: 1)');
    expect(result.stdout).toContain('Tests: 2 files passed.');
  });

  it('[AC:r4-test-list] test: a and b, and a second test file with another extension, both run', () => {
    for (const marks of ['tests/ok.test.mjs and tests/red.test.mjs', 'tests/ok.test.mjs, and tests/red.test.mjs', 'tests/ok.test.mjs, tests/red.test.js', 'tests/ok.test.mjs and it prints src/none.txt']) {
      const root = project();
      for (const name of ['tests/red.test.mjs', 'tests/red.test.js']) put(join(root, name), "throw new Error('second file ran');\n");
      git(root, 'add', '.');
      put(join(root, 'docs/features/trim/brief.md'), brief(`## Done when\n\n- One. test: ${marks}`));
      const result = runClose(root, 'trim', '-m', 'fix: x');
      if (marks.includes('prints')) expect(result.status, result.stderr).toBe(0);
      else expect(result.stderr, marks).toMatch(/The tests failed .*node --test tests\/ok\.test\.mjs tests\/red\.test\.m?js/);
    }
  });

  it('[AC:r3-close-names] close names each staged file it commits and each new file it leaves out', () => {
    const root = project();
    put(join(root, 'docs/features/trim/brief.md'), brief(line));
    put(join(root, 'src/owner.ts'), 'owner\n');
    git(root, 'add', 'src/owner.ts');
    put(join(root, 'src/forgotten.ts'), 'x\n');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('the commit holds every staged file: src/owner.ts.');
    expect(result.stdout).toContain('1 file is not staged and not in this commit. New: src/forgotten.ts.');
  });

  it('[AC:rc16-ds-store] an ignored .DS_Store in the brief folder does not stop the close', () => {
    const root = project();
    put(join(root, '.gitignore'), '.DS_Store\n.joycraft/local/\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'ignore');
    put(join(root, 'docs/features/trim/brief.md'), brief(line));
    put(join(root, 'docs/features/trim/.DS_Store'), 'x');
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
  });
});

describe('close.mjs never commits an archive Git ignores (2.0 B3)', () => {
  for (const [name, pattern] of [['the archive folder', 'docs/archive/'], ['a log pattern', '*.log']]) {
    it(`[AC:2.0-ignored-archive] ${name} in .gitignore refuses before any move, and the job closes after the fix`, () => {
      const root = project();
      put(join(root, '.gitignore'), `${pattern}\n`);
      git(root, 'add', '.gitignore');
      git(root, 'commit', '-q', '-m', 'ignore');
      put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
      put(join(root, 'docs/features/trim/run.log'), 'receipt\n');
      git(root, 'add', '-f', 'docs/features/trim');
      const refused = runClose(root, 'trim', '-m', 'fix: x', '--accept');
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain('Git ignores');
      expect(refused.stderr).toContain(`docs/archive/trim/${pattern === '*.log' ? 'run.log' : 'brief.md'}`);
      expect(existsSync(join(root, 'docs/features/trim/brief.md'))).toBe(true);
      expect(existsSync(join(root, 'docs/archive/trim'))).toBe(false);
      expect(head(root)).toBe('2');
      put(join(root, '.gitignore'), '');
      git(root, 'add', '.gitignore');
      const result = runClose(root, 'trim', '-m', 'fix: x');
      expect(result.status, result.stderr).toBe(0);
      const tree = git(root, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n');
      expect(tree).toEqual(expect.arrayContaining(['docs/archive/trim/brief.md', 'docs/archive/trim/run.log']));
      expect(git(root, 'status', '--porcelain')).toBe('');
    });
  }

  it('[AC:2.0-ignored-archive] a failed commit puts the brief and the staging back, and the close runs again', () => {
    const root = project();
    put(join(root, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n');
    execFileSync('chmod', ['+x', join(root, '.git/hooks/pre-commit')]);
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
    put(join(root, 'src/trim.js'), 'export {};\n');
    git(root, 'add', 'src/trim.js', 'docs/features/trim/brief.md');
    const staged = git(root, 'diff', '--cached', '--name-only');
    const failed = runClose(root, 'trim', '-m', 'fix: x');
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain('the brief is back in docs/features/trim/');
    expect(existsSync(join(root, 'docs/features/trim/brief.md'))).toBe(true);
    expect(existsSync(join(root, 'docs/archive/trim'))).toBe(false);
    expect(git(root, 'diff', '--cached', '--name-only')).toBe(staged);
    rmSync(join(root, '.git/hooks/pre-commit'));
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(git(root, 'ls-tree', '-r', '--name-only', 'HEAD')).toContain('docs/archive/trim/brief.md');
  });

  it('[AC:r5-foreign-commit] a failed commit keeps what another session committed while the hook ran', () => {
    const root = project();
    const hook = join(root, '.git/hooks/pre-commit');
    // The hook stands in for a second session in this checkout: once, it commits a file of its own, then refuses this commit.
    put(hook, '#!/bin/sh\n[ -e .git/once ] && exit 0\ntouch .git/once\necho "export const b = 1;" > src/b.js\ngit add src/b.js\ngit commit -q --no-verify -m "feat: b" -- src/b.js\nexit 1\n');
    execFileSync('chmod', ['+x', hook]);
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
    put(join(root, 'src/trim.js'), 'export {};\n');
    git(root, 'add', 'src/trim.js', 'docs/features/trim/brief.md');
    const failed = runClose(root, 'trim', '-m', 'fix: x');
    expect(failed.status).toBe(1);
    expect(git(root, 'log', '-1', '--format=%s')).toBe('feat: b');
    expect(git(root, 'diff', '--cached', '--name-only').split('\n').sort()).toEqual(['docs/features/trim/brief.md', 'src/trim.js']);
    const result = runClose(root, 'trim', '-m', 'fix: x');
    expect(result.status, result.stderr).toBe(0);
    expect(git(root, 'ls-tree', '-r', '--name-only', 'HEAD').split('\n')).toEqual(expect.arrayContaining(['src/b.js', 'src/trim.js', 'docs/archive/trim/brief.md']));
    expect(git(root, 'status', '--porcelain')).toBe('');
  });

  it('[AC:r5-archive-names] uncommittedArchive names a changed file in full', async () => {
    const root = project();
    put(join(root, 'docs/archive/x/a.md'), 'old\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'archive');
    put(join(root, 'docs/archive/x/a.md'), 'new\n');
    const { uncommittedArchive } = await import(join(runtime, 'close.mjs'));
    expect(uncommittedArchive(root, 'docs/archive/x')).toEqual(['docs/archive/x/a.md']);
  });

  it('[AC:r5-foreign-commit] in a subfolder project a failed commit puts the brief\'s own staging back, partly staged text too', () => {
    const top = project();
    const root = join(top, 'apps/web');
    put(join(root, 'joycraft.yaml'), 'tests:\n  focused: node --test {files}\n');
    put(join(root, 'tests/ok.test.mjs'), pass);
    put(join(root, 'docs/features/trim/brief.md'), 'first draft\n');
    git(top, 'add', '.');
    put(join(root, 'docs/features/trim/brief.md'), brief('## Done when\n\n- Labels are trimmed. test: tests/ok.test.mjs'));
    put(join(top, '.git/hooks/pre-commit'), '#!/bin/sh\nexit 1\n');
    execFileSync('chmod', ['+x', join(top, '.git/hooks/pre-commit')]);
    const before = git(top, 'ls-files', '-s');
    const failed = runClose(root, 'trim', '-m', 'fix: x');
    expect(failed.stderr).toContain('its staging is as it was');
    expect(git(top, 'ls-files', '-s')).toBe(before);
  });
});
