import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import installInventory from './data/install-inventory.json';
import type { Locked } from './files.js';
import { sha256 } from './payload.js';

// The shell guard 0.7 `harden` wrote for Claude Code. 1.x does not maintain it.
export const GUARD_SCRIPT = '.claude/hooks/joycraft/block-dangerous.sh';
export const GUARD_LIST = '.claude/hooks/joycraft/deny-patterns.txt';
export const GUARD_FILES = [GUARD_SCRIPT, GUARD_LIST];
const SETTINGS = '.claude/settings.json';

export type GuardAnswer = 'remove' | 'keep';

export interface LegacyGuard {
  /** Guard files present in the project. */
  files: string[];
  /** Hook commands in .claude/settings.json that run the guard script. */
  settingsEntries: number;
  /** The script or list differs from every published 0.7 copy. */
  changed: boolean;
  /** .claude/settings.json is there but cannot be read as JSON, so it may still run the script. */
  unreadable?: boolean;
}

const known = (installInventory as { files: Record<string, string[]> }).files;

const plainFile = (path: string): boolean => {
  try { return lstatSync(path).isFile(); } catch { return false; }
};

const parse = (text: string): any => JSON.parse(text.replace(/^\uFEFF/, ''));

/** Whether a hook runs a script, also when the command writes the path with backslashes (Windows). */
const runs = (hook: any, script: string): boolean => typeof hook?.command === 'string'
  // The whole path: `block-dangerous.sh.local` is another script.
  && new RegExp(`(?<![\\w.-])${script.replaceAll('.', '\\.')}(?![\\w.~-])`).test(hook.command.replace(/\\+/g, '/').replace(/\/(?:\.\/)+/g, '/'));
const runsGuard = (hook: any): boolean => runs(hook, GUARD_SCRIPT);

/** Hook commands that run the guard, in any event. Invalid JSON counts none. */
export function guardEntries(settingsText: string | null): number {
  if (!settingsText) return 0;
  let settings: any;
  try { settings = parse(settingsText); } catch { return 0; }
  let count = 0;
  for (const groups of Object.values<any>(settings?.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) for (const hook of group?.hooks ?? []) if (runsGuard(hook)) count += 1;
  }
  return count;
}

/** The settings text without the guard's hook commands; empty groups and events go too. A byte order mark stays. */
export function withoutGuard(settingsText: string): string {
  const settings = parse(settingsText);
  for (const [event, groups] of Object.entries<any>(settings.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    settings.hooks[event] = groups
      .map((group) => (Array.isArray(group?.hooks) ? { ...group, hooks: group.hooks.filter((hook: any) => !runsGuard(hook)) } : group))
      .filter((group) => !Array.isArray(group?.hooks) || group.hooks.length);
    if (!settings.hooks[event].length) delete settings.hooks[event];
  }
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
  return `${settingsText.startsWith('\uFEFF') ? '\uFEFF' : ''}${JSON.stringify(settings, null, 2)}\n`;
}

/** The two hooks a 0.7 install registered: the shell guard and the version check. */
const OLD_HOOKS = [GUARD_SCRIPT, 'joycraft-version-check.mjs'];

/**
 * `now` with the 0.7 hooks that `before` registers and `now` lacks. Everything else in
 * `now` stays. Throws when `now` is not plain JSON.
 */
export function withOldHooks(now: string, before: string): string {
  const bom = now.startsWith('\uFEFF') ? '\uFEFF' : '';
  const settings = parse(now);
  const had = (groups: any, matcher: unknown, script: string) => Array.isArray(groups) && groups.some((group: any) => group?.matcher === matcher
    && Array.isArray(group?.hooks) && group.hooks.some((hook: any) => runs(hook, script)));
  const missing: [string, any][] = [];
  for (const [event, groups] of Object.entries<any>(parse(before).hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      const hooks = (Array.isArray(group?.hooks) ? group.hooks : []).filter((hook: any) => OLD_HOOKS.some((script) => runs(hook, script) && !had(settings.hooks?.[event], group.matcher, script)));
      if (hooks.length) missing.push([event, { ...group, hooks }]);
    }
  }
  if (!missing.length) return now;
  settings.hooks ??= {};
  for (const [event, group] of missing) (settings.hooks[event] ??= []).push(group);
  return `${bom}${JSON.stringify(settings, null, 2)}\n`;
}

/** The 0.7 guard: its script, its list, or a settings entry that runs it. */
export function detectGuard(dir: string): LegacyGuard | null {
  const root = resolve(dir);
  const files = GUARD_FILES.filter((path) => plainFile(join(root, path)));
  const settingsPath = join(root, SETTINGS);
  const text = existsSync(settingsPath) ? readFileSync(settingsPath, 'utf8') : null;
  const settingsEntries = guardEntries(text);
  let unreadable = false;
  if (text?.trim()) try { parse(text); } catch { unreadable = true; }
  if (!files.length && !settingsEntries) return null;
  const changed = files.some((path) => !(known[path] ?? []).includes(sha256(readFileSync(join(root, path)))));
  return { files, settingsEntries, changed, ...(unreadable ? { unreadable } : {}) };
}

export function guardQuestion(guard: LegacyGuard): string {
  return [
    'Joycraft 0.7 installed a shell guard here (.claude/hooks/joycraft/). This version of Joycraft does not maintain it.',
    'It matches command text. It stops some accidents but is not a security boundary, and it blocks vendor',
    'installers that pipe a script to a shell (curl ... | bash).',
    ...(guard.changed ? ['It has your changes; the backup keeps them.'] : []),
    'Remove it (the backup keeps a copy) or keep it as your own file?',
  ].join('\n');
}

/** Why the guard cannot be removed; null when it can. */
export function guardLocked(guard: LegacyGuard, locked: Locked): string | null {
  if (guard.unreadable) return `${SETTINGS} is not valid JSON, so Joycraft cannot tell whether it still runs the old shell guard. Fix the file, or run again with --legacy-guard keep`;
  const held = [...guard.files, ...(guard.settingsEntries ? [SETTINGS] : [])].find(locked);
  return held ? `${held} is in the read-only folder ${locked(held)} (paths.readOnly in joycraft.yaml), so Joycraft cannot remove the old shell guard. Run again with --legacy-guard keep` : null;
}

export const GUARD_FLAG_HINT = 'Answer with --legacy-guard remove or --legacy-guard keep.';
