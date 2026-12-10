import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repo = join(__dirname, '..');
const dirs: string[] = [];

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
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
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@local', 'commit', '-q', '-m', 'chore: init'], { cwd: dir });
  return dir;
}

describe('wave-ctl.mjs', () => {
  it('init returns repoFiles and contextSlice, verify generates SHA-256 receipt and scans security/tautology, and finalize archives with git trailers', () => {
    const dir = makeProject();
    const runCtl = (args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: dir, encoding: 'utf8' });

    const initRes = runCtl(['init', '--slug', 'webhook-wave', '--mode', 'wave', '--modules', 'events,api']);
    expect(initRes.status, initRes.stderr).toBe(0);
    const initJson = JSON.parse(initRes.stdout);
    expect(initJson.ok).toBe(true);
    expect(initJson.reviewConfig).toEqual({ model: 'auto', escalateTo: 'inherit', highRiskPaths: [] });
    expect(initJson.repoFiles).toContain('package.json');
    expect(initJson.contextSlice[0].path).toBe('docs/context/project.md');
    expect(existsSync(join(dir, 'docs/features/webhook-wave/brief.md'))).toBe(true);

    // Trigger SSRF redirect hazard and tautological HMAC scan
    writeFileSync(join(dir, 'src/client.mjs'), 'export async function postHook(url) { return fetch(url, { method: "POST" }); }\n');
    writeFileSync(join(dir, 'tests/hmac.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('hmac', () => assert.equal('hmac', 'hmac'));\n");

    const verifyRes = runCtl(['verify', '--slug', 'webhook-wave']);
    expect(verifyRes.status, verifyRes.stderr).toBe(0);
    const verifyJson = JSON.parse(verifyRes.stdout);
    expect(verifyJson.ok).toBe(true);
    expect(verifyJson.receiptSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyJson.reviewTier).toEqual({
      tier: 'deep',
      agent: 'joycraft-reviewer-deep',
      model: 'inherit',
      reasons: ['security-flags:2'],
    });
    expect(verifyJson.securityFlags.map((f: { kind: string }) => f.kind)).toEqual([
      'ssrf-redirect-hazard',
      'tautological-hmac-test',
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
      agent: 'joycraft-reviewer',
      model: 'flash',
      reasons: ['standard-diff'],
    });
    expect(deltaJson.mutationProbes.skipped).toBe('delta');

    const finRes = runCtl(['finalize', '--slug', 'webhook-wave', '--verdict', 'PASS', '--summary', 'Added client', '--message', 'feat: add webhook client']);
    expect(finRes.status, finRes.stderr).toBe(0);
    const finJson = JSON.parse(finRes.stdout);
    expect(finJson.ok).toBe(true);
    expect(existsSync(join(dir, 'docs/features/webhook-wave/brief.md'))).toBe(false);
    expect(existsSync(join(dir, 'docs/archive/webhook-wave/brief.md'))).toBe(true);
    expect(readFileSync(join(dir, 'docs/context/project.md'), 'utf8')).toContain('webhook-wave');

    const commitMsg = execFileSync('git', ['log', '-1', '--pretty=%B'], { cwd: dir, encoding: 'utf8' });
    expect(commitMsg).toContain('Joycraft-Wave: webhook-wave');
    expect(commitMsg).toContain(`Joycraft-Receipt: ${deltaJson.receiptSha256}`);
  });

  it('review-tier escalates deterministically on high-risk paths, custom globs, --deep, repeated failures, and fixed review.model', () => {
    const dir = makeProject();
    const runCtl = (args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/wave-ctl.mjs', ...args], { cwd: dir, encoding: 'utf8' });

    expect(runCtl(['init', '--slug', 'tier-check', '--mode', 'direct']).status).toBe(0);
    writeFileSync(join(dir, 'src/ok.mjs'), 'export const add = (a, b) => a + b + 1;\n');

    const std = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check']).stdout);
    expect(std.tier).toBe('fast');
    expect(std.agent).toBe('joycraft-reviewer');
    expect(std.model).toBe('flash');

    const deepFlag = JSON.parse(runCtl(['review-tier', '--slug', 'tier-check', '--deep']).stdout);
    expect(deepFlag.tier).toBe('deep');
    expect(deepFlag.agent).toBe('joycraft-reviewer-deep');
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
    expect(authRes.agent).toBe('joycraft-reviewer-deep');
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
    expect(fixedPro.agent).toBe('joycraft-reviewer-deep');
    expect(fixedPro.model).toBe('pro');
    expect(fixedPro.reasons).toEqual(['config-fixed-model']);
  });
});
