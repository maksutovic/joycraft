import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyInstall, formatPlan, planInstall, readManifest, recoverInstall } from '../src/install-v1.js';
import { hasRouteHook, planRouteHooks, ROUTE_HOOK_TARGETS, withoutRouteHook, withRouteHook } from '../src/route-hook.js';
// @ts-expect-error -- plain JavaScript runtime module
import { hint, matchAreas } from '../payload/.joycraft/runtime/route-hint.mjs';

const script = join(__dirname, '..', 'payload/.joycraft/runtime/route-hint.mjs');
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
const runHook = (input: string) => spawnSync(process.execPath, [script], { input, encoding: 'utf8' });

describe('route-hint.mjs (the prompt hook)', () => {
  it.each([
    ['Add Stripe checkout to the cart page', 'payments'],
    ['Add a login page and revoke old tokens on logout', 'auth'],
    ['Deploy this to production in the EU region', 'deployment'],
    ['Write a migration that adds a column to the users schema', 'data migration'],
    ['Handle the GitHub webhook for new issues', 'an external API'],
    ['Drop all records older than a year', 'data deletion'],
    ['Prove formally that clamp never returns a negative value', 'a formal proof'],
    ['Write a formal proof that the parser terminates', 'a formal proof'],
    ['Formally verify the sort function', 'a formal proof'],
    ['Prove that balance() never goes below zero', 'a formal proof'],
    ['Prove that the queue always keeps its order', 'a formal proof'],
    ['Check this with Lean 4', 'a formal proof'],
  ])('names the area for "%s"', (prompt, area) => {
    expect(matchAreas(prompt)).toContain(area);
    const out = JSON.parse(hint(prompt));
    expect(out.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit');
    expect(out.hookSpecificOutput.additionalContext).toBe(`Joycraft: this request touches ${matchAreas(prompt).join(', ')}. Use the joycraft-entry skill before you edit or ask the user.`);
  });

  it.each([
    'Rename the Save button to Submit',
    'Why does this test fail?',
    '/joycraft-entry add Stripe checkout',
    '  /review the deploy script',
    'Fix the typo in this: ```deploy to production```',
    'Explain `stripe.checkout.create`',
    '> deploy to production\nwhat does this quote mean?',
    'What does "drop all records" mean here?',
    'This helper should prove useful later',
    'Approve the pending change and approve that it never logs',
    'Keep the code lean and readable',
    'Can you prove this works by running the tests?',
  ])('stays silent for "%s"', (prompt) => {
    expect(matchAreas(prompt)).toEqual([]);
    expect(hint(prompt)).toBe('');
  });

  it('prints one JSON line on a match and nothing otherwise; it always exits 0', () => {
    const hit = runHook(JSON.stringify({ prompt: 'Add Stripe billing', hook_event_name: 'UserPromptSubmit', cwd: '/x' }));
    expect(hit.status).toBe(0);
    expect(hit.stdout.trim().split('\n')).toHaveLength(1);
    expect(JSON.parse(hit.stdout).hookSpecificOutput.additionalContext).toContain('payments');
    for (const input of [JSON.stringify({ prompt: 'Rename a variable' }), JSON.stringify({ prompt: '/deploy now' }), 'not json', '', JSON.stringify({})]) {
      const quiet = runHook(input);
      expect([quiet.status, quiet.stdout, quiet.stderr]).toEqual([0, '', '']);
    }
  });

  it('is fast: a long prompt is matched well under 100 ms', () => {
    const prompt = `${'Please refactor the parser and keep the tests green. '.repeat(2000)}\`\`\`\n${'x'.repeat(50000)}\n\`\`\``;
    const start = performance.now();
    for (let index = 0; index < 5; index += 1) hint(prompt);
    expect((performance.now() - start) / 5).toBeLessThan(100);
  });
});

describe('the prompt hook in project settings', () => {
  const command = ROUTE_HOOK_TARGETS.claude!.command;

  it('adds one entry, keeps every other byte, and is idempotent', () => {
    const user = '{\n    "permissions": { "allow": ["Bash(ls)"] },\n    "hooks": {\n        "UserPromptSubmit": [\n            { "hooks": [ { "type": "command", "command": "my-hook.sh" } ] }\n        ]\n    }\n}\n';
    const after = withRouteHook(user, command);
    expect(after.startsWith('{\n    "permissions": { "allow": ["Bash(ls)"] },\n    "hooks": {\n        "UserPromptSubmit": [\n            { "hooks": [ { "type": "command", "command": "my-hook.sh" } ] },')).toBe(true);
    const data = JSON.parse(after);
    expect(data.hooks.UserPromptSubmit).toHaveLength(2);
    expect(data.hooks.UserPromptSubmit[1].hooks[0]).toEqual({ type: 'command', command, timeout: 5 });
    expect(hasRouteHook(after)).toBe(true);
    expect(withRouteHook(after, command)).toBe(after);
    expect(withoutRouteHook(after)).toBe(user);
  });

  it('creates the hooks object in a new or empty file and removes it again', () => {
    const created = withRouteHook(null, command);
    expect(JSON.parse(created)).toEqual({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command, timeout: 5 }] }] } });
    expect(JSON.parse(withoutRouteHook(created))).toEqual({});
    const other = '{"model": "opus"}\n';
    expect(JSON.parse(withoutRouteHook(withRouteHook(other, command)))).toEqual({ model: 'opus' });
  });

  it('leaves a file that is not valid JSON alone', () => {
    expect(() => withRouteHook('{ broken', command)).toThrow(/not valid JSON/);
    const dir = project({ '.claude/settings.json': '{ broken' });
    const plan = planRouteHooks((path) => existsSync(join(dir, path)) ? read(dir, path) : null, ['claude'], []);
    expect(plan.changes).toEqual([]);
    expect(plan.skipped[0].path).toBe('.claude/settings.json');
  });
});

describe('install, update and remove-hosts', () => {
  it('init adds the hook for Claude Code and Codex, merged into user settings, and records where', () => {
    const userSettings = '{\n  "hooks": {\n    "Stop": [{ "hooks": [{ "type": "command", "command": "mine.sh" }] }]\n  }\n}\n';
    const dir = project({ '.claude/settings.json': userSettings });
    const plan = planInstall(dir, ['claude', 'codex']);
    expect(plan.hooks.changes.map((change) => [change.path, change.kind])).toEqual([['.claude/settings.json', 'add'], ['.codex/hooks.json', 'add']]);
    expect(formatPlan(plan)).toContain(".claude/settings.json gains Joycraft's prompt hook");
    const result = applyInstall(plan);
    const settings = JSON.parse(read(dir, '.claude/settings.json'));
    expect(settings.hooks.Stop[0].hooks[0].command).toBe('mine.sh');
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toBe('node "$CLAUDE_PROJECT_DIR"/.joycraft/runtime/route-hint.mjs');
    expect(JSON.parse(read(dir, '.codex/hooks.json')).hooks.UserPromptSubmit[0].hooks[0].command).toBe('node .joycraft/runtime/route-hint.mjs');
    expect(existsSync(join(dir, '.joycraft/runtime/route-hint.mjs'))).toBe(true);
    expect(readManifest(dir)?.routeHooks).toEqual(['.claude/settings.json', '.codex/hooks.json']);
    // The user's settings file is in the backup.
    expect(readFileSync(join(dir, result.backup!, 'files/.claude/settings.json'), 'utf8')).toBe(userSettings);
    // A second run changes nothing.
    expect(planInstall(dir, ['claude', 'codex']).hooks.changes).toEqual([]);
  });

  it('a host with no project hooks gets none', () => {
    const dir = project();
    applyInstall(planInstall(dir, ['pi']));
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
    expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false);
  });

  it('an update from an install with no record adds the hook; a hook the user took out stays out', () => {
    const dir = project();
    applyInstall(planInstall(dir, ['claude']));
    // An older install: no routeHooks record and no hook.
    const manifest = JSON.parse(read(dir, '.joycraft/installation.json'));
    delete manifest.routeHooks;
    writeFileSync(join(dir, '.joycraft/installation.json'), JSON.stringify(manifest));
    writeFileSync(join(dir, '.claude/settings.json'), '{}\n');
    expect(planInstall(dir, ['claude']).hooks.changes.map((change) => change.kind)).toEqual(['add']);
    applyInstall(planInstall(dir, ['claude']));
    expect(hasRouteHook(read(dir, '.claude/settings.json'))).toBe(true);
    // The user removes it: the next update does not add it again.
    writeFileSync(join(dir, '.claude/settings.json'), '{}\n');
    expect(planInstall(dir, ['claude']).hooks.changes).toEqual([]);
  });

  it('removing a host removes only its hook entry', () => {
    const dir = project({ '.codex/hooks.json': '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"mine.sh"}]}]}}\n' });
    applyInstall(planInstall(dir, ['claude', 'codex']));
    const plan = planInstall(dir, ['claude']);
    expect(plan.hooks.changes).toEqual([{ path: '.codex/hooks.json', host: 'codex', kind: 'remove' }]);
    applyInstall(plan);
    expect(JSON.parse(read(dir, '.codex/hooks.json'))).toEqual({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } });
    expect(hasRouteHook(read(dir, '.claude/settings.json'))).toBe(true);
    expect(readManifest(dir)?.routeHooks).toEqual(['.claude/settings.json']);
  });

  it('recovery after an interrupted install removes a settings file the install created', () => {
    const dir = project();
    const plan = planInstall(dir, ['claude']);
    applyInstall(plan);
    // Simulate the journal of an install that created the settings file and stopped.
    mkdirSync(join(dir, '.joycraft/local'), { recursive: true });
    writeFileSync(join(dir, '.joycraft/local/update-journal.json'), JSON.stringify({ schemaVersion: 1, backup: '.joycraft-backups/update-x', saved: [], created: [], hookCreated: ['.claude/settings.json'] }));
    expect(recoverInstall(dir).deleted).toBe(1);
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
  });

  it('recovery keeps other settings in a file the install created', () => {
    const dir = project();
    applyInstall(planInstall(dir, ['codex']));
    const hooks = JSON.parse(read(dir, '.codex/hooks.json'));
    hooks.hooks.Stop = [{ hooks: [{ type: 'command', command: 'mine.sh' }] }];
    writeFileSync(join(dir, '.codex/hooks.json'), JSON.stringify(hooks));
    writeFileSync(join(dir, '.joycraft/local/update-journal.json'), JSON.stringify({ schemaVersion: 1, backup: '.joycraft-backups/update-x', saved: [], created: [], hookCreated: ['.codex/hooks.json'] }));
    recoverInstall(dir);
    expect(JSON.parse(read(dir, '.codex/hooks.json'))).toEqual({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } });
  });
});
