import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error untyped runtime module
import { auditAutoMemory, auditDiffText, computeWorktreeHash, RECEIPT_REL, runFinishCheck } from '../payload/.joycraft/runtime/finish.mjs';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function makeDir(prefix: string) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

function put(root: string, rel: string, content: string) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content, 'utf8');
}

function git(root: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8' }).trim();
}

describe('runtime/finish.mjs', () => {
  it('detects skipped tests, deleted/weakened assertions, >= 2x timeout inflation, and empty catch blocks', () => {
    const skipDiff = [
      'diff --git a/tests/app.test.ts b/tests/app.test.ts',
      '@@ -1,3 +1,3 @@',
      '-it("calculates total", () => {',
      '+it.skip("calculates total", () => {',
    ].join('\n');
    expect(auditDiffText(skipDiff).map((h: { kind: string }) => h.kind)).toContain('SKIPPED_TEST');

    const deleteDiff = [
      'diff --git a/tests/app.test.ts b/tests/app.test.ts',
      '@@ -1,3 +1,1 @@',
      '-expect(total).toBe(0);',
      '-expect(tax).toBe(0);',
    ].join('\n');
    expect(auditDiffText(deleteDiff).map((h: { kind: string }) => h.kind)).toContain('WEAKENED_OR_DELETED_TEST');

    const fakeGreenDiff = [
      'diff --git a/tests/app.test.ts b/tests/app.test.ts',
      '@@ -1,2 +1,2 @@',
      '-expect(total).toBe(0);',
      '+expect(total).toBe(120);',
    ].join('\n');
    expect(auditDiffText(fakeGreenDiff).map((h: { kind: string }) => h.kind)).toContain('WEAKENED_OR_DELETED_TEST');

    const timeoutDiff = [
      'diff --git a/e2e/flow.spec.ts b/e2e/flow.spec.ts',
      '@@ -1,2 +1,2 @@',
      '-page.waitForURL("/done", { timeout: 5000 });',
      '+page.waitForURL("/done", { timeout: 20000 });',
    ].join('\n');
    expect(auditDiffText(timeoutDiff).map((h: { kind: string }) => h.kind)).toContain('INFLATED_TIMEOUT');

    const emptyCatchDiff = [
      'diff --git a/src/api.ts b/src/api.ts',
      '@@ -1,2 +1,3 @@',
      ' try { call(); }',
      '+catch {}',
    ].join('\n');
    expect(auditDiffText(emptyCatchDiff).map((h: { kind: string }) => h.kind)).toContain('EMPTY_CATCH');
  });

  it('produces zero hazards on clean refactors and intentional commented catch blocks', () => {
    const cleanDiff = [
      'diff --git a/src/math.ts b/src/math.ts',
      '@@ -1,2 +1,2 @@',
      '-export const sum = (a: number, b: number) => a + b;',
      '+export const sum = (x: number, y: number) => x + y;',
      'diff --git a/src/opt.ts b/src/opt.ts',
      '@@ -1,1 +1,2 @@',
      ' try { readOpt(); }',
      '+catch { /* ignore optional file */ }',
    ].join('\n');
    expect(auditDiffText(cleanDiff)).toEqual([]);
  });

  it('writes fresh execution-bound receipts, detects post-check staleness, and scopes --ack per hazard', () => {
    const root = makeDir('jc-finish-');
    put(root, 'src/a.js', 'export const x = 1;\n');
    put(root, 'tests/a.test.js', 'expect(x).toBe(1);\n');
    put(root, 'tests/b.test.js', 'expect(y).toBe(2);\n');
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'init');

    const r1 = runFinishCheck({ root, cmd: `${JSON.stringify(process.execPath)} -e "process.exit(0)"` });
    expect(existsSync(join(root, RECEIPT_REL))).toBe(true);
    expect(r1.fresh).toBe(true);
    expect(r1.passed).toBe(true);
    expect(r1.unackedHazardCount).toBe(0);

    const hBefore = computeWorktreeHash(root).treeSha256;
    put(root, 'tests/a.test.js', 'expect(x).toBe(99);\n');
    put(root, 'tests/b.test.js', 'it.skip("b", () => {});\n');
    expect(computeWorktreeHash(root).treeSha256).not.toBe(hBefore);

    const rStale = runFinishCheck({ root });
    expect(rStale.fresh).toBe(false);
    expect(rStale.passed).toBe(false);
    expect(rStale.hazards.length).toBeGreaterThanOrEqual(2);
    const firstId = rStale.hazards[0].id;

    const rAckOne = runFinishCheck({ root, acks: { [firstId]: 'intentional owner update' } });
    expect(rAckOne.hazards.find((h: { id: string }) => h.id === firstId)?.acked).toBe(true);
    expect(rAckOne.unackedHazardCount).toBe(rStale.hazards.length - 1);
  });

  it('audits repo and parent-directory auto-memory strictly read-only with privacy flags', () => {
    const parent = makeDir('jc-mem-parent-');
    const repo = join(parent, 'app');
    mkdirSync(repo, { recursive: true });
    const fakeClaude = makeDir('jc-mem-claude-');

    const repoSlug = repo.replace(/[^A-Za-z0-9]/g, '-');
    const parentSlug = parent.replace(/[^A-Za-z0-9]/g, '-');
    const parentNotePath = join(fakeClaude, parentSlug, 'memory', 'note.md');
    put(fakeClaude, `${repoSlug}/memory/local.md`, 'Short note.\n');
    put(fakeClaude, `${parentSlug}/memory/note.md`, 'Path /Users/demo/secret contact dev@example.com billing note\n');
    const before = readFileSync(parentNotePath, 'utf8');

    const report = auditAutoMemory({ root: repo, claudeProjectsDir: fakeClaude });
    expect(report.readOnly).toBe(true);
    expect(report.filesModified).toBe(0);
    expect(report.totalFiles).toBe(2);
    expect(report.scannedScopes.map((s: { scope: string }) => s.scope)).toEqual(['repo', 'parent-1']);
    const flags = report.privacyFlags.map((f: { flag: string }) => f.flag);
    expect(flags).toContain('LOCAL_ABS_PATH');
    expect(flags).toContain('EMAIL_OR_PII');
    expect(flags).toContain('PERSONAL_OR_BILLING');
    expect(readFileSync(parentNotePath, 'utf8')).toBe(before);
  });
});
