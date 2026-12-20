import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Spec: docs/features/2026-11-21-test-release/specs/14-tier-text.md
const root = join(__dirname, '..');
const raw = (...parts: string[]) => readFileSync(join(root, 'payload', ...parts), 'utf8');
const read = (...parts: string[]) => raw(...parts).replace(/\s+/g, ' ');
const template = read('.joycraft', 'templates', 'spec.md');
const decompose = read('.agents', 'skills', 'joycraft-decompose', 'SKILL.md');
const verify = read('.agents', 'skills', 'joycraft-verify', 'SKILL.md');
const implementer = read('.claude', 'agents', 'joycraft-implementer.md');
const testingReview = read('.joycraft', 'references', 'testing-review.md');
const setup = read('.joycraft', 'references', 'setup.md');
const settings = read('.joycraft', 'references', 'settings.md');
const config = join(root, 'payload', '.joycraft', 'runtime', 'config.mjs');

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A Git project whose joycraft.yaml holds the tests section setup writes for a slow gate. */
function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-spec-tier-')));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'joycraft.yaml'), 'tests:\n  focused: "pnpm test {files}"\n  gate: "pnpm verify"\n  full: "pnpm test:all"\n  gateRuns: wave\n');
  git('add', '-A'); git('commit', '-q', '-m', 'init');
  return dir;
}

const sentence = "Each `Check:` names the spec's own test file or filter, never the project gate or full suite.";

describe('spec tier text', () => {
  it('[AC:spec-14-1] the spec template and decompose ask each Check: for the spec\'s own test file, never the gate', () => {
    expect(template).toContain(sentence);
    expect(decompose).toContain(sentence);
    expect(decompose).toMatch(/fixture paths as verification inputs, updated as implementation reveals more\. Each `Check:`/);
    expect(template).not.toContain('the command or test');
  });

  it('[AC:spec-14-2] [AC:spec-28-5] [AC:sl3-07-reproduced] verify takes runtime evidence from the startup output\'s commands.focused; the implementer never runs the gate one time', () => {
    expect(verify).toMatch(/Take runtime evidence once from the spec's own tests \(the startup output's `commands\.focused`\), never the project gate/);
    expect(verify).not.toMatch(/Take evidence with the package's recorded tool/);
    expect(implementer).not.toContain('project gate one time');
    expect(implementer).toContain("Run only the spec's focused tests, never the project gate.");
  });

  it('[AC:spec-14-3] testing-review recommends test selection from declared test files', () => {
    expect(testingReview).not.toContain('Do not recommend test selection');
    expect(testingReview).toContain("Recommend test selection from each spec's declared test files");
  });

  it('[AC:spec-14-4] setup records tests.focused, tests.gate, tests.full and gateRuns; settings documents tests:, and config reads it', () => {
    for (const text of ['`tests.focused` (with `{files}`)', '`tests.gate`', '`tests.full`', 'Commands table', 'Time the gate once: over about 60 s, record `gateRuns: wave`, else `gateRuns: spec`']) {
      expect(setup).toContain(text);
    }
    expect(settings).toContain('`tests:`');
    const tests = JSON.parse(execFileSync(process.execPath, [config, '--root', fixture()], { encoding: 'utf8' })).tests;
    expect(tests).toEqual({ focused: 'pnpm test {files}', gate: 'pnpm verify', full: 'pnpm test:all', gateRuns: 'wave' });
  });
});

it('[AC:independent-outcomes] the template and decomposition ask for distinct outcomes and proof of actual use', () => {
  for (const source of [template, decompose]) {
    expect(source).toContain('independently');
    expect(source).toContain('ordinary positive');
    expect(source).toContain('connected');
    expect(source).toContain('intermediate');
    expect(source).toContain('minExecutions');
    expect(source).toContain('fallback');
  }
});

it('[AC:targeted] gives the stronger check a limited scope and a focused handoff', () => {
  expect(template).toContain('formal proof only when the stronger guarantee matters');
  expect(template).toContain('connect the model to production code');
  expect(decompose).toContain('`check` (runnable test files)');
  const testing = read('.agents', 'skills', 'joycraft-testing', 'SKILL.md');
  expect(testing).toContain('persist after confirmation');
  expect(testing).toContain('vary one field at a time');
  const session = read('.agents', 'skills', 'joycraft-session-end', 'SKILL.md');
  expect(session).toContain('For `recheck`, rerun affected checks');
  expect(session.indexOf('For `recheck`')).toBeLessThan(session.indexOf('close.mjs --feature'));
  expect(read('.agents', 'skills', 'joycraft-cleanup', 'SKILL.md')).toContain('leave ambiguous markers untouched');
});
