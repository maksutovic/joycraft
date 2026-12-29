import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repo = join(__dirname, '..');
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 5 });
});

function makeProject() {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-wave-ctl-'));
  dirs.push(dir);
  cpSync(join(repo, 'payload/.joycraft'), join(dir, '.joycraft'), { recursive: true });
  mkdirSync(join(dir, 'docs/context'), { recursive: true });
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, 'docs/context/project.md'), '# Project Context\n\nRule: stay clean.\n');
  writeFileSync(join(dir, 'AGENTS.md'), '# Demo\n\n| Document | When |\n|---|---|\n| `docs/context/project.md` | Start |\n');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'wave-demo',
    private: true,
    type: 'module',
    scripts: { test: 'node --test tests/*.test.mjs' },
  }, null, 2));
  writeFileSync(join(dir, 'src/ok.mjs'), 'export const add = (a, b) => a + b;\n');
  writeFileSync(join(dir, 'tests/ok.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/ok.mjs';\ntest('add', () => assert.equal(add(1, 2), 3));\n");
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Wave Owner'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'owner@example.test'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'chore: init'], { cwd: dir });
  return dir;
}

const ctl = (dir: string) => (args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: dir, encoding: 'utf8' });
const head = (dir: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
const committed = (dir: string) => execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean).sort();

describe('wave-ctl.mjs', () => {
  it('[AC:2.0-hook-env] keeps the Git variables of a hook away from the wave\'s checks', () => {
    const dir = makeProject();
    writeFileSync(join(dir, 'tests/env.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('env', () => assert.equal(process.env.GIT_DIR, undefined));\n");
    expect(ctl(dir)(['init', '--slug', 'env', '--mode', 'wave', '--modules', 'a']).status).toBe(0);
    const result = spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', 'verify', '--slug', 'env', '--delta'], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_DIR: join(dir, '.git') } });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).ok).toBe(true);
  });

  it('init returns repoFiles and contextSlice, verify generates SHA-256 receipt and scans security/tautology, and finalize archives with git trailers', () => {
    const dir = makeProject();
    const runCtl = (args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: dir, encoding: 'utf8' });

    const initRes = runCtl(['init', '--slug', 'webhook-wave', '--mode', 'wave', '--modules', 'events,api']);
    expect(initRes.status, initRes.stderr).toBe(0);
    const initJson = JSON.parse(initRes.stdout);
    expect(initJson.ok).toBe(true);
    expect(initJson.reviewConfig).toEqual({ model: 'auto', escalateTo: 'inherit', highRiskPaths: [], rounds: 3 });
    expect(initJson.repoFiles).toContain('package.json');
    expect(initJson.preflight).toBe('node .joycraft/runtime/preflight.mjs');
    expect(readFileSync(join(__dirname, '../payload/.agents/skills/joycraft-wave/SKILL.md'), 'utf8')).toContain('Run its `preflight`; give the user the message.');
    expect(initJson.contextSlice[0].path).toBe('docs/context/project.md');
    expect(existsSync(join(dir, 'docs/features/webhook-wave/brief.md'))).toBe(true);

    // Normal fetch() without redirect policy no longer false-alarms; .skip in tests still escalates to deep review
    writeFileSync(join(dir, 'src/client.mjs'), 'export async function postHook(url) { return fetch(url, { method: "POST" }); }\n');
    writeFileSync(join(dir, 'tests/hmac.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest.skip('hmac', () => assert.equal('hmac', 'hmac'));\n");

    const verifyRes = runCtl(['verify', '--slug', 'webhook-wave']);
    expect(verifyRes.status, verifyRes.stderr).toBe(0);
    const verifyJson = JSON.parse(verifyRes.stdout);
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.receiptSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyJson.reviewTier).toEqual({
      tier: 'deep',
      agent: 'joycraft-wave-reviewer-deep',
      model: 'inherit',
      reasons: ['security-flags:1'],
    });
    expect(verifyJson.securityFlags.map((f: { kind: string }) => f.kind)).toEqual([
      'skipped-or-focused-test',
    ]);

    // Delta mode skips mutation probes and produces a clean fast-tier receipt after fixes
    writeFileSync(join(dir, 'src/client.mjs'), 'export async function postHook(url) { return fetch(url, { method: "POST", redirect: "error" }); }\n');
    writeFileSync(join(dir, 'tests/hmac.test.mjs'), "import { createHmac } from 'node:crypto';\nimport { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('hmac', () => assert.ok(createHmac('sha256', 'k').update('b').digest('hex')));\n");

    const deltaRes = runCtl(['verify', '--slug', 'webhook-wave', '--delta']);
    expect(deltaRes.status, deltaRes.stderr).toBe(0);
    const deltaJson = JSON.parse(deltaRes.stdout);
    expect(deltaJson.delta).toBe(true);
    expect(deltaJson.securityFlags).toEqual([]);
    expect(deltaJson.reviewTier).toEqual({
      tier: 'fast',
      agent: 'joycraft-wave-reviewer',
      model: 'flash',
      reasons: ['standard-diff'],
    });
    expect(deltaJson.mutationProbes.skipped).toBe('delta');

    const projectBefore = readFileSync(join(dir, 'docs/context/project.md'), 'utf8');
    const finRes = runCtl(['finalize', '--slug', 'webhook-wave', '--verdict', 'PASS', '--receipt', deltaJson.receiptSha256, '--summary', 'Added client', '--message', 'feat: add webhook client']);
    expect(finRes.status, finRes.stderr).toBe(0);
    const finJson = JSON.parse(finRes.stdout);
    expect(finJson.ok).toBe(true);
    expect(existsSync(join(dir, 'docs/features/webhook-wave/brief.md'))).toBe(false);
    expect(existsSync(join(dir, 'docs/archive/webhook-wave/brief.md'))).toBe(true);
    // A context page is the project's: finalize never writes a change log into it.
    expect(readFileSync(join(dir, 'docs/context/project.md'), 'utf8')).toBe(projectBefore);

    const commitMsg = execFileSync('git', ['log', '-1', '--pretty=%B'], { cwd: dir, encoding: 'utf8' });
    expect(commitMsg).toContain('Joycraft-Wave: webhook-wave');
    expect(commitMsg).toContain(`Joycraft-Receipt: ${deltaJson.receiptSha256}`);
    expect(commitMsg).toContain('Added client');
    // The commit carries the project's own Git identity, not a made-up one.
    expect(execFileSync('git', ['log', '-1', '--format=%an <%ae>|%cn <%ce>'], { cwd: dir, encoding: 'utf8' }).trim())
      .toBe('Wave Owner <owner@example.test>|Wave Owner <owner@example.test>');
  });

  it('review-tier escalates deterministically on high-risk paths, custom globs, --deep, repeated failures, and fixed review.model', () => {
    const dir = makeProject();
    const runCtl = (args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: dir, encoding: 'utf8' });

    expect(runCtl(['init', '--slug', 'tier-check', '--mode', 'direct']).status).toBe(0);
    writeFileSync(join(dir, 'src/ok.mjs'), 'export const add = (a, b) => a + b + 1;\n');

    const std = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check']).stdout);
    expect(std.tier).toBe('fast');
    expect(std.agent).toBe('joycraft-wave-reviewer');
    expect(std.model).toBe('flash');

    const deepFlag = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check', '--deep']).stdout);
    expect(deepFlag.tier).toBe('deep');
    expect(deepFlag.agent).toBe('joycraft-wave-reviewer-deep');
    expect(deepFlag.model).toBe('inherit');
    expect(deepFlag.reasons).toEqual(['explicit-deep-request']);

    // 1st fail stays fast; 2nd consecutive fail escalates
    const fail1 = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check', '--failed']).stdout);
    expect(fail1.tier).toBe('fast');
    expect(fail1.failCount).toBe(1);
    const fail2 = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check', '--failed']).stdout);
    expect(fail2.tier).toBe('deep');
    expect(fail2.model).toBe('inherit');
    expect(fail2.reasons).toContain('repeated-review-fail:2');

    // Fresh slug touching auth path auto-escalates
    expect(runCtl(['init', '--slug', 'auth-wave', '--mode', 'wave']).status).toBe(0);
    mkdirSync(join(dir, 'src/auth'), { recursive: true });
    writeFileSync(join(dir, 'src/auth/session.mjs'), 'export const ok = true;\n');
    const authRes = JSON.parse(runCtl(['review-tier', '--slug', 'auth-wave']).stdout);
    expect(authRes.tier).toBe('deep');
    expect(authRes.agent).toBe('joycraft-wave-reviewer-deep');
    expect(authRes.reasons).toContain('high-risk-path:src/auth/session.mjs');

    // Custom highRiskPaths and fixed review.model in joycraft.yaml
    writeFileSync(join(dir, 'joycraft.yaml'), 'review:\n  model: auto\n  escalateTo: pro\n  highRiskPaths:\n    - "src/ok.mjs"\n');
    const customGlob = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check']).stdout);
    expect(customGlob.tier).toBe('deep');
    expect(customGlob.model).toBe('pro');
    expect(customGlob.reasons).toContain('high-risk-path:src/ok.mjs');

    writeFileSync(join(dir, 'joycraft.yaml'), 'review:\n  model: pro\n');
    const fixedPro = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check']).stdout);
    expect(fixedPro.tier).toBe('deep');
    expect(fixedPro.agent).toBe('joycraft-wave-reviewer-deep');
    expect(fixedPro.model).toBe('pro');
    expect(fixedPro.reasons).toEqual(['config-fixed-model']);
  });
  it('init refuses a slug that names an existing feature folder, archive or queue, and changes no byte', () => {
    const dir = makeProject();
    const run = ctl(dir);
    mkdirSync(join(dir, 'docs/features/restock/specs'), { recursive: true });
    writeFileSync(join(dir, 'docs/features/restock/draft.txt'), 'only copy\n');
    mkdirSync(join(dir, 'docs/archive/shelf'), { recursive: true });
    writeFileSync(join(dir, 'docs/archive/shelf/brief.md'), 'previous notes\n');
    mkdirSync(join(dir, 'docs/features/queued/specs'), { recursive: true });
    writeFileSync(join(dir, 'docs/features/queued/specs/.joycraft-spec-queue.json'), '{"feature":"queued"}\n');
    for (const slug of ['restock', 'shelf', 'queued']) {
      const res = run(['init', '--slug', slug, '--mode', 'direct']);
      expect(res.status, slug).not.toBe(0);
      expect(res.stderr).toMatch(/already exists/);
      expect(existsSync(join(dir, `.joycraft/local/wave-${slug}.json`)), slug).toBe(false);
    }
    expect(readFileSync(join(dir, 'docs/features/restock/draft.txt'), 'utf8')).toBe('only copy\n');
    expect(existsSync(join(dir, 'docs/features/restock/brief.md'))).toBe(false);
    expect(readFileSync(join(dir, 'docs/archive/shelf/brief.md'), 'utf8')).toBe('previous notes\n');
    expect(existsSync(join(dir, 'docs/features/shelf'))).toBe(false);
    expect(readFileSync(join(dir, 'docs/features/queued/specs/.joycraft-spec-queue.json'), 'utf8')).toBe('{"feature":"queued"}\n');
  });

  it('finalize archives the whole wave folder, and refuses an archive that appeared during the wave', () => {
    const dir = makeProject();
    const run = ctl(dir);
    expect(run(['init', '--slug', 'notes', '--mode', 'direct']).status).toBe(0);
    writeFileSync(join(dir, 'docs/features/notes/plan.md'), 'wave plan\n');
    writeFileSync(join(dir, 'src/ok.mjs'), 'export const add = (a, b) => b + a;\n');
    const receipt = JSON.parse(run(['verify', '--slug', 'notes', '--delta']).stdout);
    expect(receipt.ok).toBe(true);
    mkdirSync(join(dir, 'docs/archive/notes'), { recursive: true });
    writeFileSync(join(dir, 'docs/archive/notes/brief.md'), 'someone else\n');
    const before = head(dir);
    const refused = run(['finalize', '--slug', 'notes', '--verdict', 'PASS', '--receipt', receipt.receiptSha256]);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/docs\/archive\/notes.*already exists/);
    expect(head(dir)).toBe(before);
    expect(readFileSync(join(dir, 'docs/archive/notes/brief.md'), 'utf8')).toBe('someone else\n');
    expect(readFileSync(join(dir, 'docs/features/notes/plan.md'), 'utf8')).toBe('wave plan\n');

    rmSync(join(dir, 'docs/archive/notes'), { recursive: true });
    const done = run(['finalize', '--slug', 'notes', '--verdict', 'PASS', '--receipt', receipt.receiptSha256]);
    expect(done.status, done.stderr).toBe(0);
    expect(existsSync(join(dir, 'docs/features/notes'))).toBe(false);
    expect(readFileSync(join(dir, 'docs/archive/notes/plan.md'), 'utf8')).toBe('wave plan\n');
    expect(committed(dir)).toEqual(['docs/archive/notes/brief.md', 'docs/archive/notes/plan.md', 'src/ok.mjs']);
  });

  it('finalize commits only the reviewed tree: a later edit, an unrelated file or a wrong receipt is refused', () => {
    const dir = makeProject();
    const run = ctl(dir);
    // The owner's own work in progress, there before the wave began.
    writeFileSync(join(dir, 'scratch.txt'), 'mine\n');
    writeFileSync(join(dir, 'tests/ok.test.mjs'), readFileSync(join(dir, 'tests/ok.test.mjs'), 'utf8') + '// owner note\n');
    execFileSync('git', ['add', 'tests/ok.test.mjs'], { cwd: dir });
    expect(run(['init', '--slug', 'shortage', '--mode', 'direct']).status).toBe(0);
    writeFileSync(join(dir, 'src/shortage.mjs'), 'export const shortage = () => 3;\n');
    const receipt = JSON.parse(run(['verify', '--slug', 'shortage', '--delta']).stdout);
    expect(receipt.ok).toBe(true);
    expect(receipt.changedFiles).toEqual(['docs/features/shortage/brief.md', 'src/shortage.mjs']);
    const before = head(dir);
    const finalize = (id: string | null) => run(['finalize', '--slug', 'shortage', '--verdict', 'PASS', ...(id ? ['--receipt', id] : [])]);

    expect(finalize(null).stderr).toMatch(/--receipt/);
    expect(finalize('0'.repeat(64)).stderr).toMatch(/receipt/i);

    writeFileSync(join(dir, 'src/shortage.mjs'), 'export const shortage = () => 99;\n');
    const red = finalize(receipt.receiptSha256);
    expect(red.status).not.toBe(0);
    expect(red.stderr).toMatch(/src\/shortage\.mjs/);
    expect(head(dir)).toBe(before);
    writeFileSync(join(dir, 'src/shortage.mjs'), 'export const shortage = () => 3;\n');

    writeFileSync(join(dir, 'unrelated.txt'), 'not reviewed\n');
    const extra = finalize(receipt.receiptSha256);
    expect(extra.status).not.toBe(0);
    expect(extra.stderr).toMatch(/unrelated\.txt/);
    expect(head(dir)).toBe(before);
    expect(existsSync(join(dir, 'docs/features/shortage/brief.md'))).toBe(true);
    rmSync(join(dir, 'unrelated.txt'));

    const done = finalize(receipt.receiptSha256);
    expect(done.status, done.stderr).toBe(0);
    expect(committed(dir)).toEqual(['docs/archive/shortage/brief.md', 'src/shortage.mjs']);
    // The owner's earlier work stays as it was: untracked, and staged.
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
    expect(status).toContain('?? scratch.txt');
    expect(status).toContain('M  tests/ok.test.mjs');
    expect(existsSync(join(dir, '.joycraft/local/wave-shortage.json'))).toBe(false);
  });

  it('[AC:rc16-wave-readonly] a read-only folder is never reviewed or committed, in a subfolder project too; an owner edit there stays', () => {
    const dir = makeProject();
    const app = join(dir, 'packages/app');
    cpSync(join(repo, 'payload/.joycraft'), join(app, '.joycraft'), { recursive: true });
    mkdirSync(join(app, 'Wiki'), { recursive: true });
    mkdirSync(join(app, 'src'), { recursive: true });
    writeFileSync(join(app, 'joycraft.yaml'), 'tests:\n  gate: node -e 0\npaths:\n  readOnly: [Wiki]\n');
    writeFileSync(join(app, 'Wiki/pricing.md'), 'v1\n');
    writeFileSync(join(app, 'src/a.mjs'), '1\n');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'chore: app'], { cwd: dir });
    const run = ctl(app);
    expect(run(['init', '--slug', 'stock', '--mode', 'direct']).status).toBe(0);
    writeFileSync(join(app, 'src/a.mjs'), '2\n');
    writeFileSync(join(app, 'src/new.mjs'), '3\n');
    writeFileSync(join(app, 'src/pic.bin'), Buffer.from([1, 0, 2]));
    writeFileSync(join(app, 'Wiki/pricing.md'), 'the owner is still typing\n');
    writeFileSync(join(app, 'Wiki/new.md'), 'new\n');
    const verified = run(['verify', '--slug', 'stock', '--delta']);
    expect(verified.status, verified.stderr).toBe(0);
    const receipt = JSON.parse(verified.stdout);
    expect(receipt).toMatchObject({ ok: true, testCommand: 'node -e 0', readOnly: ['Wiki/new.md', 'Wiki/pricing.md'] });
    expect(receipt.changedFiles).toEqual(['joycraft/features/stock/brief.md', 'src/a.mjs', 'src/new.mjs', 'src/pic.bin']);
    const patch = readFileSync(join(app, receipt.diffPath), 'utf8');
    expect(patch).toContain('+++ b/src/a.mjs');
    expect(patch).toContain('=== NEW FILE: src/new.mjs ===\n3');
    expect(patch).toContain('(binary file, not shown)');
    expect(patch).not.toContain('typing');
    const done = run(['finalize', '--slug', 'stock', '--verdict', 'PASS', '--receipt', receipt.receiptSha256]);
    expect(done.status, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout).readOnlyNote).toContain('Tell the user');
    expect(committed(dir)).toEqual(['joycraft/archive/stock/brief.md', 'src/a.mjs', 'src/new.mjs', 'src/pic.bin'].map(name => `packages/app/${name}`));
    expect(readFileSync(join(app, 'Wiki/pricing.md'), 'utf8')).toBe('the owner is still typing\n');
  });

  it('[AC:rc16-wave-tests] verify runs the recorded test command, and with none it stops in words instead of guessing a test runner', () => {
    const dir = makeProject();
    const run = ctl(dir);
    writeFileSync(join(dir, 'package.json'), '{"name":"x","private":true}\n');
    expect(run(['init', '--slug', 'stock', '--mode', 'direct']).status).toBe(0);
    const none = run(['verify', '--slug', 'stock', '--delta']);
    expect(none.status).not.toBe(0);
    expect(none.stderr).toContain('no test command is recorded');
    const command = () => JSON.parse(run(['verify', '--slug', 'stock', '--delta']).stdout).testCommand;
    writeFileSync(join(dir, 'joycraft.yaml'), 'tests:\n  focused: node --version {files}\n  full: node --version\n');
    expect(command()).toBe('node --version');
    writeFileSync(join(dir, 'joycraft.yaml'), 'tests:\n  full: node --version\n  gate: node -e 0\n');
    expect(command()).toBe('node -e 0');
  });

  it('refuses a slug that is not a plain lowercase name', () => {
    const dir = makeProject();
    const run = ctl(dir);
    for (const cmd of ['init', 'verify', 'review-tier', 'finalize']) {
      for (const slug of ['../escape', 'a/b', '..', 'Up']) {
        const res = run([cmd, '--slug', slug, '--verdict', 'PASS', '--receipt', '0'.repeat(64)]);
        expect(res.status, `${cmd} ${slug}`).not.toBe(0);
        expect(res.stderr).toMatch(/slug/);
      }
    }
    expect(existsSync(join(dir, 'docs/escape'))).toBe(false);
    expect(existsSync(join(dir, 'docs/features'))).toBe(false);
  });

  it('uses the folders in joycraft.yaml and reads only mapped pages', () => {
    const dir = makeProject();
    const run = ctl(dir);
    mkdirSync(join(dir, 'work/handbook'), { recursive: true });
    writeFileSync(join(dir, 'work/handbook/policy.md'), 'Mapped policy.\n');
    writeFileSync(join(dir, 'docs/context/decision-log.md'), 'superseded decision\n');
    writeFileSync(join(dir, 'joycraft.yaml'), 'paths:\n  features: work/features\n  archive: work/archive\n  context: work/handbook\n');
    writeFileSync(join(dir, 'AGENTS.md'), '# Demo\n\n| Document | When |\n|---|---|\n| `work/handbook/policy.md` | Always |\n\n**Records**\n\n| Document | When |\n|---|---|\n| `docs/context/decision-log.md` | Why |\n');
    execFileSync('git', ['add', '-A'], { cwd: dir });
    execFileSync('git', ['commit', '-q', '-m', 'chore: paths'], { cwd: dir });
    const init = JSON.parse(run(['init', '--slug', 'stock', '--mode', 'direct']).stdout);
    expect(init.briefPath).toBe('work/features/stock/brief.md');
    expect(init.contextSlice.map((page: { path: string }) => page.path)).toEqual(['work/handbook/policy.md']);
    expect(existsSync(join(dir, 'work/features/stock/brief.md'))).toBe(true);
    expect(existsSync(join(dir, 'docs/features'))).toBe(false);
    const receipt = JSON.parse(run(['verify', '--slug', 'stock', '--delta']).stdout);
    const done = run(['finalize', '--slug', 'stock', '--verdict', 'PASS', '--receipt', receipt.receiptSha256]);
    expect(done.status, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout).archivedBrief).toBe('work/archive/stock/brief.md');
    expect(existsSync(join(dir, 'work/archive/stock/brief.md'))).toBe(true);
    expect(existsSync(join(dir, 'docs/archive'))).toBe(false);
  });

  it('the mutation copy skips node_modules, .git, dist and local state with either path separator', async () => {
    const { skipInCopy } = await import(join(repo, 'payload/.joycraft/runtime/wave-ctl.mjs'));
    for (const rel of ['node_modules', 'node_modules\\x\\i.js', '.git', '.git\\HEAD', 'dist\\a.js', 'pkg\\node_modules\\y', '.joycraft\\local\\w.json', '.joycraft/local/w.json']) {
      expect(skipInCopy(rel), rel).toBe(true);
    }
    for (const rel of ['', 'src\\a.js', 'src/a.js', 'distance.js', '.joycraft\\runtime\\x.mjs']) expect(skipInCopy(rel), rel).toBe(false);
  });

  it('mutation probes handle nested parentheses and never score syntax errors as caught', () => {
    const dir = makeProject();
    const run = ctl(dir);
    expect(run(['init', '--slug', 'nested-mut', '--mode', 'direct']).status).toBe(0);

    // Weak test only covers the happy path (x >= 0), so suppressing the throw guard MUST survive, not score as caught via SyntaxError.
    writeFileSync(join(dir, 'src/guard.mjs'), [
      'const fmt = (x) => `bad(${x})`;',
      'export function checkPositive(x) {',
      '  if (x < 0) throw new Error(fmt(x));',
      '  return x;',
      '}',
    ].join('\n') + '\n');
    writeFileSync(join(dir, 'tests/guard.test.mjs'), [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { checkPositive } from '../src/guard.mjs';",
      "test('happy path only', () => assert.equal(checkPositive(5), 5));",
    ].join('\n') + '\n');

    const res1 = run(['verify', '--slug', 'nested-mut']);
    expect(res1.status, res1.stderr).toBe(0);
    const json1 = JSON.parse(res1.stdout);
    expect(json1.mutationProbes.details).toEqual([
      { id: 'suppress-throw-guard', file: 'src/guard.mjs', status: 'survived' },
    ]);
    expect(json1.mutationProbes.caught).toBe(0);
    expect(json1.mutationProbes.survived).toBe(1);

    // Same for nested Math.min(a, compute(b)) when the test never tests the clamped branch.
    rmSync(join(dir, 'src/guard.mjs'));
    rmSync(join(dir, 'tests/guard.test.mjs'));
    writeFileSync(join(dir, 'src/clamp.mjs'), [
      'const compute = (n) => n * 2;',
      'export function maybeClamp(x, active) {',
      '  if (!active) return x;',
      '  return Math.min(10, compute(x));',
      '}',
    ].join('\n') + '\n');
    writeFileSync(join(dir, 'tests/clamp.test.mjs'), [
      "import { test } from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { maybeClamp } from '../src/clamp.mjs';",
      "test('inactive only', () => assert.equal(maybeClamp(3, false), 3));",
    ].join('\n') + '\n');

    const res2 = run(['verify', '--slug', 'nested-mut']);
    expect(res2.status, res2.stderr).toBe(0);
    const json2 = JSON.parse(res2.stdout);
    expect(json2.mutationProbes.details).toEqual([
      { id: 'break-min-clamp', file: 'src/clamp.mjs', status: 'survived' },
    ]);
    expect(json2.mutationProbes.caught).toBe(0);
    expect(json2.mutationProbes.survived).toBe(1);
  });

  it('replaceBalancedCall ignores parens in strings/templates/comments and runFastMutationProbes marks unparseable mutants invalid-syntax', async () => {
    const { replaceBalancedCall, runFastMutationProbes } = await import(join(repo, 'payload/.joycraft/runtime/wave-ctl.mjs'));
    const withStrings = 'if (x) throw new Error("bad)arg", `val:${fmt(")")}` /* ) */); return 1;';
    expect(replaceBalancedCall(withStrings, /\bthrow\s+new\s+\w*Error\s*\(/, 'void 0')).toBe('if (x) void 0; return 1;');

    const unbalanced = 'throw new Error(fmt(x;';
    expect(replaceBalancedCall(unbalanced, /\bthrow\s+new\s+\w*Error\s*\(/, 'void 0')).toBe(unbalanced);

    const dir = makeProject();
    const brokenRule = [{
      id: 'intentional-syntax-break',
      match: /export const add/,
      replace: () => 'export const add = ((a, b => a + b;\n',
    }];
    const res = runFastMutationProbes(dir, ['src/ok.mjs'], 'node --test tests/*.test.mjs', brokenRule);
    expect(res.caught).toBe(0);
    expect(res.survived).toBe(0);
    expect(res.details).toEqual([{ id: 'intentional-syntax-break', file: 'src/ok.mjs', status: 'invalid-syntax' }]);
  });
});
