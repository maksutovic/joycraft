import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyInstall, formatPlan, planInstall, readManifest } from '../src/install-v1.js';
import { hasRouteHook, ROUTE_HOOK_COMMANDS, withoutRouteHook } from '../src/route-hook.js';

// The 2.0 candidates had a prompt hook. Joycraft no longer has it: an update takes it out.
const CLAUDE = '.claude/settings.json';
const CODEX = '.codex/hooks.json';
const SCRIPT = '.joycraft/runtime/route-hint.mjs';
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function project(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-route-'));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}
const read = (dir: string, path: string) => readFileSync(join(dir, path), 'utf8');
const entry = (path: string) => ({ hooks: [{ type: 'command', command: ROUTE_HOOK_COMMANDS[path], timeout: 5 }] });
const only = (path: string) => `${JSON.stringify({ hooks: { UserPromptSubmit: [entry(path)] } }, null, 2)}\n`;

/** A project on a candidate with the hook: its script is in the install record. */
function candidate(files: Record<string, string>, record: object = {}) {
  const dir = project(files);
  mkdirSync(join(dir, dirname(SCRIPT)), { recursive: true });
  writeFileSync(join(dir, SCRIPT), 'export const main = () => {};\n');
  const sha256 = '0'.repeat(64);
  writeFileSync(join(dir, '.joycraft/installation.json'), JSON.stringify({ schemaVersion: 1, joycraft: '2.0.0-beta.5', tag: 'v2', sourceRevision: 'x', harness: 'claude', hosts: ['claude', 'codex'], files: [{ path: SCRIPT, sha256 }], routeHooks: [CLAUDE, CODEX], ...record }));
  return dir;
}

describe('an update takes the prompt hook out', () => {
  it('removes the entry from both files, keeps every other byte, backs them up and removes the script', () => {
    const mine = '{ "hooks": [ { "type": "command", "command": "my-hook.sh" } ] }';
    const before = `{\n    "permissions": { "allow": ["Bash(ls)"] },\n    "hooks": {\n        "UserPromptSubmit": [\n            ${mine},\n            ${JSON.stringify(entry(CLAUDE))}\n        ]\n    }\n}\n`;
    const dir = candidate({ [CLAUDE]: before, [CODEX]: only(CODEX) });
    const plan = planInstall(dir, ['claude', 'codex']);
    expect(plan.hooks).toEqual({ changes: [{ path: CLAUDE }, { path: CODEX }], skipped: [] });
    expect(formatPlan(plan)).toContain(`${CLAUDE} loses Joycraft's prompt hook, which this version does not have (backed up)`);
    const { backup } = applyInstall(plan);
    expect(read(dir, CLAUDE)).toBe(`{\n    "permissions": { "allow": ["Bash(ls)"] },\n    "hooks": {\n        "UserPromptSubmit": [\n            ${mine}\n        ]\n    }\n}\n`);
    expect(JSON.parse(read(dir, CODEX))).toEqual({});
    expect(read(dir, join(backup!, 'files', CLAUDE))).toBe(before);
    expect(existsSync(join(dir, SCRIPT))).toBe(false);
    expect(readManifest(dir)).not.toHaveProperty('routeHooks');
    expect(planInstall(dir, ['claude', 'codex']).hooks).toEqual({ changes: [], skipped: [] });
  });

  it('takes it out of a file of a host that the project no longer has', () => {
    const dir = candidate({ [CODEX]: only(CODEX) });
    applyInstall(planInstall(dir, ['claude']));
    expect(hasRouteHook(read(dir, CODEX))).toBe(false);
  });

  it('an owner\'s empty hook containers stay', () => {
    for (const [mine, keep] of [['{"hooks":{"UserPromptSubmit":[]}}\n', 'list'], ['{"hooks":{}}\n', 'object']]) {
      const text = mine.replace(keep === 'list' ? '[]' : '{}', keep === 'list' ? `[${JSON.stringify(entry(CODEX))}]` : `{"UserPromptSubmit":[${JSON.stringify(entry(CODEX))}]}`);
      const dir = candidate({ [CODEX]: text }, { emptyHooks: { [CODEX]: keep } });
      applyInstall(planInstall(dir, ['claude', 'codex']));
      expect(read(dir, CODEX)).toBe(mine);
      expect(readManifest(dir)).not.toHaveProperty('emptyHooks');
    }
  });

  it('a file with comments stays, and the plan names the entry to delete', () => {
    const text = `// my note\n${only(CLAUDE)}`;
    const dir = candidate({ [CLAUDE]: text });
    const plan = planInstall(dir, ['claude', 'codex']);
    expect(plan.hooks.changes).toEqual([]);
    expect(formatPlan(plan)).toMatch(/\.claude\/settings\.json: not changed: \.claude\/settings\.json has comments or is not valid JSON\. If it holds Joycraft's old prompt hook, delete that entry/);
    applyInstall(plan);
    expect(read(dir, CLAUDE)).toBe(text);
  });

  it('a file in a read-only folder stays, and the plan says why', () => {
    const dir = candidate({ [CODEX]: only(CODEX) });
    const plan = planInstall(dir, ['claude', 'codex'], { locked: (path) => (path.startsWith('.codex') ? '.codex' : null) });
    expect(plan.hooks.changes).toEqual([]);
    expect(plan.hooks.skipped).toEqual([{ path: CODEX, reason: expect.stringMatching(/read-only folder/) }]);
  });

  it('says nothing about a linked file, which no candidate wrote to, or settings that never held it: commented, not UTF-8 or a user\'s own hook', () => {
    const own = `{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"echo ${SCRIPT} >> log"}]}]}}\n`;
    const dir = project({ [CLAUDE]: own, 'shared/hooks.json': only(CODEX) });
    symlinkSync('shared', join(dir, '.codex'));
    expect(planInstall(dir, ['claude', 'codex']).hooks).toEqual({ changes: [], skipped: [] });
    writeFileSync(join(dir, CLAUDE), '{\n  // note\n}\n');
    expect(planInstall(dir, ['claude', 'codex']).hooks).toEqual({ changes: [], skipped: [] });
    writeFileSync(join(dir, CLAUDE), Buffer.from('{"note":"caf\xe9"}\n', 'latin1'));
    expect(planInstall(dir, ['claude', 'codex']).hooks).toEqual({ changes: [], skipped: [] });
  });

  it('a new install writes no settings file', () => {
    const dir = project({ [CLAUDE]: '{ "model": "opus" }\n' });
    applyInstall(planInstall(dir, ['claude', 'codex']));
    expect(read(dir, CLAUDE)).toBe('{ "model": "opus" }\n');
    expect(existsSync(join(dir, CODEX))).toBe(false);
    expect(existsSync(join(dir, SCRIPT))).toBe(false);
  });
});

describe('the old entry', () => {
  it('left behind, it prints nothing and exits 0', () => {
    const dir = project();
    applyInstall(planInstall(dir, ['claude', 'codex']));
    for (const command of Object.values(ROUTE_HOOK_COMMANDS)) {
      const result = spawnSync('sh', ['-c', command], { cwd: dir, env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, input: JSON.stringify({ prompt: 'Add Stripe billing' }), encoding: 'utf8' });
      expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
    }
  });

  it('the command an earlier 2.0 candidate wrote goes too', () => {
    const now = ROUTE_HOOK_COMMANDS[CLAUDE];
    const old = now.replace("||f.existsSync(p.join(d,'.joycraft/installation.json'))", '');
    expect(old).not.toBe(now);
    expect(withoutRouteHook(JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: old }] }] } }))).toBe('{}');
  });
});
