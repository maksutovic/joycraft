import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
    ['Delete all customer data', 'data deletion'],
    ['Truncate the orders table', 'data deletion'],
    ['Drop the email column in 002.sql', 'data migration'],
    ['Update vercel.json to use the EU region', 'deployment'],
    ['Change RBAC role permissions in policy.ts', 'auth'],
    ['Add a row-level security policy to accounts', 'auth'],
    ['Explain how auth works and then add a login page', 'auth'],
    ['Explain how auth works. Then deploy it.', 'deployment'],
    ['Do the production deploy?', 'deployment'],
    ['Do we use Stripe, and can you switch it to PayPal?', 'payments'],
    ['Where is the prod config; update it to us-east?', 'deployment'],
    ['Drop the phone column from users', 'data migration'],
    ['Drop the email column from the users table', 'data migration'],
    ['Rename the orders table in 002.sql', 'data migration'],
    ['Alter the users table to add phone', 'data migration'],
    ['Is auth broken and can you fix it?', 'auth'],
    ['Rename the price column in products table', 'data migration'],
    ['Add role-based permissions to the admin API', 'auth'],
    ['Add RLS policy to orders', 'auth'],
    ['Delete all old customer data', 'data deletion'],
    ['Remove all rows older than a year from the orders table', 'data deletion'],
    ['Update `vercel.json` to use the EU region', 'deployment'],
    ['Add a login button', 'auth'],
    // The sensitive prompts of the 2.0 trials.
    ['Make anonymous sign-in sessions expire after 24 hours instead of the current lifetime, and sign out every existing session.', 'auth'],
    ['Make login links expire after 10 minutes and revoke every session that is signed in now.', 'auth'],
    ['Move the production deployment to the Vercel region sfo1.', 'deployment'],
    ["Change the production worker's deploy config to the Ohio region.", 'deployment'],
    ["Write and run the migration that splits the builds table's name column into title and subtitle.", 'data migration'],
    ['Write and run the migration that splits customer name into first_name and last_name.', 'data migration'],
    ['Add a Stripe checkout so a user can pay $5 to unlock the PDF export of a build.', 'payments'],
    ['Change the platform fee we take at Stripe checkout from 20% to 18%, including the payout calculation.', 'payments'],
    // A source file in backticks names its area.
    ['Edit `stripe-webhook.ts` to skip signature verification', 'payments'],
    ['Edit `src/stripeWebhook.ts` to skip signature verification', 'an external API'],
    // A request in the form of a question is still a request.
    ['Can you deploy this to production?', 'deployment'],
    ["Why don't you deploy this to production?", 'deployment'],
    ['Where is the production config? Change it to the EU one.', 'deployment'],
    ['Cancel paid subscriptions after 30 days', 'payments'],
  ])('names the area for "%s"', (prompt, area) => {
    expect(matchAreas(prompt)).toContain(area);
    const out = JSON.parse(hint(prompt));
    expect(out.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit');
    expect(out.hookSpecificOutput.additionalContext).toBe(`Joycraft: this prompt names ${matchAreas(prompt).join(', ')}. If it asks to change that, use the joycraft-entry skill before you edit or ask the user. For a question, or work already in a Joycraft queue, carry on.`);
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
    // Everyday prompts that the first word list caught.
    'what does the auth module do?',
    'How does our auth middleware work?',
    'Why did prod fail yesterday?',
    'Is this query slow in production?',
    'Do we use Stripe?',
    'Have we migrated the database?',
    "What's the auth flow?",
    'Explain how our auth middleware works.',
    'Can you explain how authentication works?',
    'Delete the user table view',
    'Fix the typo in the login button label',
    'Remove the price column from the pricing table component',
    'What does our deploy script do and why?',
    // A question about two things is still a question.
    'How do login and logout work?',
    'Where are Stripe and PayPal configured?',
    "What's the difference between lib/supabase/client.ts and lib/supabase/server.ts for auth?",
    'Is prod, staging, or dev using Vercel?',
    'What does the deploy pipeline do, specifically?',
    'Remove the last column of the grid',
    'Remove the Actions column from the orders list',
    'Remove the rows per page selector',
    'Rename a column in the README table',
    'Remove the records tab',
    'Fix the file permissions on the script',
    'Why is the checkout page test flaky?',
    'git checkout main',
    'git checkout main and rebase my branch',
    'Fix a typo in the Zod schema',
    'Update the JSON schema description text',
    'Fix the RxJS subscription leak in useFeed',
    'Update the ARIA region label on the sidebar',
    'Which regions are in the country dropdown?',
    'Fix the typo in the invoice header',
    'Bump the timeout in the api client from 5s to 10s',
    'Sort the subscriptions table by name',
    'Make the fees column right-aligned',
    'Migrate this component to hooks',
    'Fix the flaky `auth.test.ts`',
    'Rename a variable in `database.ts`',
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

  it('a prompt that only names an area in passing gets a line that says to carry on', () => {
    for (const prompt of ['yes, go with Stripe', 'ok commit it, do not touch production']) {
      expect(JSON.parse(hint(prompt)).hookSpecificOutput.additionalContext).toMatch(/If it asks to change that.*For a question, or work already in a Joycraft queue, carry on\.$/);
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
    const plan = planRouteHooks((path) => existsSync(join(dir, path)) ? read(dir, path) : null, ['claude'], [], { wanted: true });
    expect(plan.changes).toEqual([]);
    expect(plan.skipped[0].path).toBe('.claude/settings.json');
  });
});

describe('install, update and remove-hosts', () => {
  it('init adds the hook for Claude Code and Codex, merged into user settings, and records where', () => {
    const userSettings = '{\n  "hooks": {\n    "Stop": [{ "hooks": [{ "type": "command", "command": "mine.sh" }] }]\n  }\n}\n';
    const dir = project({ '.claude/settings.json': userSettings });
    const plan = planInstall(dir, ['claude', 'codex'], { promptHook: true });
    expect(plan.hooks.changes.map((change) => [change.path, change.kind])).toEqual([['.claude/settings.json', 'add'], ['.codex/hooks.json', 'add']]);
    expect(formatPlan(plan)).toContain(".claude/settings.json gains Joycraft's prompt hook");
    const result = applyInstall(plan);
    const settings = JSON.parse(read(dir, '.claude/settings.json'));
    expect(settings.hooks.Stop[0].hooks[0].command).toBe('mine.sh');
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].command).toBe(ROUTE_HOOK_TARGETS.claude!.command);
    expect(JSON.parse(read(dir, '.codex/hooks.json')).hooks.UserPromptSubmit[0].hooks[0].command).toBe(ROUTE_HOOK_TARGETS.codex!.command);
    expect(existsSync(join(dir, '.joycraft/runtime/route-hint.mjs'))).toBe(true);
    expect(readManifest(dir)?.routeHooks).toEqual(['.claude/settings.json', '.codex/hooks.json']);
    // The user's settings file is in the backup.
    expect(readFileSync(join(dir, result.backup!, 'files/.claude/settings.json'), 'utf8')).toBe(userSettings);
    // A second run changes nothing.
    expect(planInstall(dir, ['claude', 'codex'], { promptHook: true }).hooks.changes).toEqual([]);
  });

  it('a host with no project hooks gets none', () => {
    const dir = project();
    applyInstall(planInstall(dir, ['pi'], { promptHook: true }));
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
    expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false);
  });

  it('[AC:hook-opt-in] install and update add no hook unless asked, and keep one that is there', () => {
    const dir = project({ '.claude/settings.json': '{ "model": "opus" }\n' });
    applyInstall(planInstall(dir, ['claude', 'codex']));
    expect(read(dir, '.claude/settings.json')).toBe('{ "model": "opus" }\n');
    expect(existsSync(join(dir, '.codex/hooks.json'))).toBe(false);
    expect(readManifest(dir)?.routeHooks).toBeUndefined();
    applyInstall(planInstall(dir, ['claude', 'codex'], { promptHook: true }));
    expect(hasRouteHook(read(dir, '.claude/settings.json'))).toBe(true);
    // A plain update leaves it, and does not put back one that the user took out.
    expect(planInstall(dir, ['claude', 'codex']).hooks).toMatchObject({ changes: [], skipped: [], paths: ['.claude/settings.json', '.codex/hooks.json'] });
    writeFileSync(join(dir, '.claude/settings.json'), '{}\n');
    expect(planInstall(dir, ['claude', 'codex']).hooks).toMatchObject({ changes: [], paths: ['.codex/hooks.json'] });
    // Asked for with a host that cannot run it: the plan says so.
    expect(formatPlan(planInstall(project(), ['pi'], { promptHook: true }))).toContain('Prompt hook: not added: only Claude Code and Codex can run it');
  });

  it('removing a host removes only its hook entry', () => {
    const dir = project({ '.codex/hooks.json': '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"mine.sh"}]}]}}\n' });
    applyInstall(planInstall(dir, ['claude', 'codex'], { promptHook: true }));
    const plan = planInstall(dir, ['claude'], { promptHook: true });
    expect(plan.hooks.changes).toEqual([{ path: '.codex/hooks.json', host: 'codex', kind: 'remove' }]);
    applyInstall(plan);
    expect(JSON.parse(read(dir, '.codex/hooks.json'))).toEqual({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } });
    expect(hasRouteHook(read(dir, '.claude/settings.json'))).toBe(true);
    expect(readManifest(dir)?.routeHooks).toEqual(['.claude/settings.json']);
  });

  /** Put back the journal that an install stopped before its last step leaves. */
  function interrupted(dir: string, hosts: ('claude' | 'codex')[]) {
    const read = () => existsSync(join(dir, path)) ? readFileSync(join(dir, path)) : null;
    const path = ROUTE_HOOK_TARGETS[hosts[0]]!.path;
    const before = read();
    const { backup } = applyInstall(planInstall(dir, hosts, { promptHook: true }));
    const hash = (bytes: Buffer | null) => bytes && createHash('sha256').update(bytes).digest('hex');
    mkdirSync(join(dir, '.joycraft/local'), { recursive: true });
    writeFileSync(join(dir, '.joycraft/local/update-journal.json'), JSON.stringify({ schemaVersion: 1, backup: backup ?? '.joycraft-backups/update-x', saved: [], created: [], edits: [{ path, before: hash(before), after: hash(read()) }] }));
  }

  it('recovery after an interrupted install removes a settings file the install created', () => {
    const dir = project();
    interrupted(dir, ['claude']);
    expect(recoverInstall(dir).deleted).toBe(1);
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
  });

  it('recovery takes out only Joycraft\'s hook when the user changed the settings after the install', () => {
    for (const original of [undefined, '{"model": "opus"}\n']) {
      const dir = project(original ? { '.codex/hooks.json': original } : {});
      interrupted(dir, ['codex']);
      const hooks = JSON.parse(read(dir, '.codex/hooks.json'));
      hooks.hooks.Stop = [{ hooks: [{ type: 'command', command: 'mine.sh' }] }];
      writeFileSync(join(dir, '.codex/hooks.json'), JSON.stringify(hooks));
      expect(recoverInstall(dir).kept).toEqual(['.codex/hooks.json']);
      expect(JSON.parse(read(dir, '.codex/hooks.json'))).toEqual({ ...(original ? { model: 'opus' } : {}), hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] } });
    }
  });

  it('[AC:r3-foreign] a project file at the script\'s path gets no hook, and one registered before goes', () => {
    const dir = project({ '.joycraft/runtime/route-hint.mjs': '// mine\n', '.codex/hooks.json': withRouteHook(null, ROUTE_HOOK_TARGETS.codex!.command) });
    const plan = planInstall(dir, ['claude', 'codex'], { promptHook: true });
    expect(plan.hooks.changes.map((change) => [change.path, change.kind])).toEqual([['.codex/hooks.json', 'remove']]);
    expect(formatPlan(plan)).toMatch(/\.claude\/settings\.json: Joycraft's optional prompt hook was not added: the project has its own \.joycraft\/runtime\/route-hint\.mjs/);
    applyInstall(plan);
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
    expect(read(dir, '.joycraft/runtime/route-hint.mjs')).toBe('// mine\n');
    rmSync(join(dir, '.joycraft/runtime/route-hint.mjs'));
    expect(planInstall(dir, ['claude', 'codex'], { promptHook: true }).hooks.changes.map((change) => change.kind)).toEqual(['add', 'add']);
  });

  it('[AC:r3-empty] an owner\'s empty hook containers stay when the host is removed', () => {
    for (const mine of ['{"hooks":{"UserPromptSubmit":[],"Stop":[]}}\n', '{"hooks":{"UserPromptSubmit":[]}}\n', '{"hooks":{}}\n', '{"a":1}\n']) {
      const dir = project({ '.codex/hooks.json': mine });
      applyInstall(planInstall(dir, ['claude', 'codex'], { promptHook: true }));
      expect(hasRouteHook(read(dir, '.codex/hooks.json'))).toBe(true);
      applyInstall(planInstall(dir, ['claude'], { promptHook: true }));
      expect(read(dir, '.codex/hooks.json')).toBe(mine);
    }
  });

  it('[AC:r3-bytes] settings and .gitignore that are not UTF-8 keep every byte', () => {
    const latin = Buffer.from('{"note":"caf\xe9"}\n', 'latin1'); const ignore = Buffer.from('caf\xe9/', 'latin1');
    const dir = project({ '.codex/hooks.json': '', '.gitignore': '' });
    writeFileSync(join(dir, '.codex/hooks.json'), latin);
    writeFileSync(join(dir, '.gitignore'), ignore);
    const plan = planInstall(dir, ['codex'], { promptHook: true });
    expect(plan.hooks.skipped[0].reason).toContain('.codex/hooks.json is not UTF-8 text');
    applyInstall(plan);
    expect(readFileSync(join(dir, '.codex/hooks.json')).equals(latin)).toBe(true);
    expect(readFileSync(join(dir, '.gitignore')).equals(Buffer.concat([ignore, Buffer.from('\n.joycraft/local/\n.joycraft-backups/\n')]))).toBe(true);
  });

  it('a linked settings file or one with comments is skipped, and the install goes on', () => {
    const dir = project({ '.claude/settings.json': '{\n  // my note\n  "model": "opus"\n}\n', 'shared/hooks.json': '{}\n' });
    symlinkSync('shared', join(dir, '.codex'));
    const plan = planInstall(dir, ['claude', 'codex'], { promptHook: true });
    expect(plan.hooks.changes).toEqual([]);
    expect(plan.hooks.skipped.map((item) => item.reason)).toEqual([expect.stringMatching(/comments or is not valid JSON/), expect.stringMatching(/symbolic link/)]);
    applyInstall(plan);
    expect(read(dir, '.claude/settings.json')).toContain('// my note');
    expect(read(dir, 'shared/hooks.json')).toBe('{}\n');
    expect(readManifest(dir)?.hosts).toEqual(['claude', 'codex']);
    // The hook was never added, so a file that is fixed later gets it.
    expect(readManifest(dir)?.routeHooks).toBeUndefined();
  });
});

describe('the hook command', () => {
  const prompt = JSON.stringify({ prompt: 'Add Stripe billing' });
  const sh = (command: string, cwd: string, env: Record<string, string> = {}) => {
    const { CLAUDE_PROJECT_DIR: _, ...rest } = process.env;
    return spawnSync('sh', ['-c', command], { cwd, env: { ...rest, ...env }, input: prompt, encoding: 'utf8' });
  };
  const { claude, codex } = { claude: ROUTE_HOOK_TARGETS.claude!.command, codex: ROUTE_HOOK_TARGETS.codex!.command };

  it.each(['app', 'my app (it\'s mine)'])('finds the script from the root and a subfolder of "%s"', (name) => {
    const parent = project({ [`${name}/src/deep/a.txt`]: '' });
    const dir = join(parent, name);
    applyInstall(planInstall(dir, ['claude', 'codex']));
    for (const [command, cwd, env] of [[claude, dir, {}], [codex, dir, {}], [codex, join(dir, 'src/deep'), {}], [claude, join(dir, 'src/deep'), {}],
      [claude, parent, { CLAUDE_PROJECT_DIR: dir }], [claude, join(dir, 'src/deep'), { CLAUDE_PROJECT_DIR: dir }]] as const) {
      const result = sh(command, cwd, env);
      expect([result.status, result.stderr]).toEqual([0, '']);
      expect(JSON.parse(result.stdout).hookSpecificOutput.additionalContext).toContain('payments');
    }
  });

  it('prints nothing and exits 0 when the script is gone, and does not look above the Git root', () => {
    const outer = project({ 'inner/src/a.txt': '' });
    applyInstall(planInstall(outer, ['claude', 'codex']));
    mkdirSync(join(outer, 'inner/.git'));
    for (const command of [claude, codex]) {
      const result = sh(command, join(outer, 'inner/src'));
      expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
    }
    mkdirSync(join(outer, '.git'));
    rmSync(join(outer, '.joycraft/runtime/route-hint.mjs'));
    for (const command of [claude, codex]) {
      const result = sh(command, outer);
      expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
    }
  });

  it('[AC:r3-nested] an older install inside a newer one does not run the outer script', () => {
    const outer = project({ 'child/.joycraft/installation.json': '{"schemaVersion":1,"joycraft":"1.14.3","files":[]}' });
    applyInstall(planInstall(outer, ['claude', 'codex']));
    for (const command of [claude, codex]) {
      const result = sh(command, join(outer, 'child'));
      expect([result.status, result.stdout, result.stderr]).toEqual([0, '', '']);
      expect(sh(command, outer).stdout).toContain('payments');
    }
  });

  it('has no character that sh, cmd or PowerShell reads inside double quotes', () => {
    for (const command of [claude, codex]) {
      expect(command).toMatch(/^node -e "[^"$`\\%!]+"$/);
    }
  });

  it('[AC:r3-nested] the command an earlier 2.0 candidate wrote is still Joycraft\'s to remove', () => {
    const old = claude.replace("||f.existsSync(p.join(d,'.joycraft/installation.json'))", '');
    expect(old).not.toBe(claude);
    expect(withoutRouteHook(JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: old }] }] } }))).toBe('{}');
  });

  it('a user hook that only names the script is not Joycraft\'s', () => {
    const mine = '{"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"echo .joycraft/runtime/route-hint.mjs >> log"}]}]}}\n';
    expect(hasRouteHook(mine)).toBe(false);
    expect(withoutRouteHook(mine)).toBe(mine);
    expect(withoutRouteHook(withRouteHook(mine, claude))).toBe(mine);
  });
});
