import { existsSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Host } from './payload.js';

/**
 * Joycraft's prompt hook (UserPromptSubmit). It runs `.joycraft/runtime/route-hint.mjs`,
 * which adds one line that names the joycraft-entry skill when a prompt names a risky
 * area. The settings file is the user's: install adds one entry and remove cuts only
 * that entry. Every other byte keeps its value.
 */
export const ROUTE_HOOK_SCRIPT = '.joycraft/runtime/route-hint.mjs';
export const ROUTE_HOOK_EVENT = 'UserPromptSubmit';

/** Where each host reads project hooks, and the command Joycraft adds there. */
export const ROUTE_HOOK_TARGETS: Partial<Record<Host, { path: string; command: string }>> = {
  claude: { path: '.claude/settings.json', command: `node "$CLAUDE_PROJECT_DIR"/${ROUTE_HOOK_SCRIPT}` },
  // Codex reads project hooks from .codex/hooks.json in the Claude Code format, and runs
  // one only after the user trusts the project and the hook (/hooks in Codex).
  codex: { path: '.codex/hooks.json', command: `node ${ROUTE_HOOK_SCRIPT}` },
};
export const ROUTE_HOOK_PATHS = Object.values(ROUTE_HOOK_TARGETS).map((target) => target!.path);

export interface HookChange { path: string; host: Host; kind: 'add' | 'remove' }
export interface HookPlan { changes: HookChange[]; skipped: { path: string; reason: string }[]; paths: string[] }

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOurs = (hook: any): boolean => isObject(hook) && typeof hook.command === 'string' && hook.command.includes(ROUTE_HOOK_SCRIPT);
const stripBom = (text: string) => text.replace(/^\uFEFF/, '');

function parse(text: string, path: string): Record<string, any> {
  let data: unknown;
  try { data = JSON.parse(stripBom(text)); } catch { throw new Error(`${path} is not valid JSON`); }
  if (!isObject(data)) throw new Error(`${path} is not a JSON object`);
  if (data.hooks !== undefined && !isObject(data.hooks)) throw new Error(`"hooks" in ${path} is not an object`);
  if (data.hooks?.[ROUTE_HOOK_EVENT] !== undefined && !Array.isArray(data.hooks[ROUTE_HOOK_EVENT])) throw new Error(`"hooks.${ROUTE_HOOK_EVENT}" in ${path} is not a list`);
  return data;
}

/** True when the settings text holds Joycraft's prompt hook. Invalid JSON holds none. */
export function hasRouteHook(text: string | null): boolean {
  if (!text) return false;
  let data: any;
  try { data = JSON.parse(stripBom(text)); } catch { return false; }
  const groups = data?.hooks?.[ROUTE_HOOK_EVENT];
  return Array.isArray(groups) && groups.some((group: any) => Array.isArray(group?.hooks) && group.hooks.some(isOurs));
}

// Offsets of every value in valid JSON text, so one entry can be added or cut in place.
interface Node { type: 'object' | 'array' | 'string' | 'literal'; start: number; end: number; entries: { key?: string; start: number; end: number; value: Node }[] }

function locate(text: string): Node {
  let index = 0;
  const space = () => { while (index < text.length && /\s/.test(text[index])) index += 1; };
  const string = () => {
    const start = index;
    for (index += 1; text[index] !== '"'; index += text[index] === '\\' ? 2 : 1);
    index += 1;
    return JSON.parse(text.slice(start, index)) as string;
  };
  const value = (): Node => {
    space();
    const start = index;
    const open = text[index];
    if (open === '{' || open === '[') {
      const entries: Node['entries'] = [];
      index += 1;
      space();
      while (text[index] !== (open === '{' ? '}' : ']')) {
        space();
        const entryStart = index;
        let key: string | undefined;
        if (open === '{') { key = string(); space(); index += 1; }
        const item = value();
        entries.push({ key, start: entryStart, end: item.end, value: item });
        space();
        if (text[index] === ',') index += 1;
        space();
      }
      index += 1;
      return { type: open === '{' ? 'object' : 'array', start, end: index, entries };
    }
    if (open === '"') { string(); return { type: 'string', start, end: index, entries: [] }; }
    while (index < text.length && !/[\s,\]}]/.test(text[index])) index += 1;
    return { type: 'literal', start, end: index, entries: [] };
  };
  return value();
}

const member = (node: Node, key: string) => [...node.entries].reverse().find((entry) => entry.key === key);

function insert(text: string, container: Node, value: unknown, key?: string): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const unit = /\n([ \t]+)\S/.exec(text)?.[1] ?? '  ';
  const lineStart = text.lastIndexOf('\n', container.start) + 1;
  const outer = /^[ \t]*/.exec(text.slice(lineStart))![0];
  const inner = outer + unit;
  const entry = `${key === undefined ? '' : `${JSON.stringify(key)}: `}${JSON.stringify(value, null, unit).split('\n').join(eol + inner)}`;
  const last = container.entries.at(-1);
  if (last) return `${text.slice(0, last.end)},${eol}${inner}${entry}${text.slice(last.end)}`;
  const at = container.start + 1;
  const closing = text.slice(at, container.end - 1).includes('\n') ? '' : eol + outer;
  return text.slice(0, at) + eol + inner + entry + closing + text.slice(at);
}

function cut(text: string, container: Node, index: number): string {
  const { entries } = container;
  if (index > 0) return text.slice(0, entries[index - 1].end) + text.slice(entries[index].end);
  if (entries.length > 1) return text.slice(0, entries[0].start) + text.slice(entries[1].start);
  return text.slice(0, container.start + 1) + text.slice(container.end - 1);
}

/** The settings text with Joycraft's prompt hook added at the end of the event's list. */
export function withRouteHook(text: string | null, command: string, path = 'settings'): string {
  if (text !== null) parse(text, path);
  if (hasRouteHook(text)) return text!;
  const source = text ?? '{}\n';
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = source.slice(bom.length);
  const group = { hooks: [{ type: 'command', command, timeout: 5 }] };
  const tree = locate(body);
  const hooks = member(tree, 'hooks');
  let after: string;
  if (!hooks) after = insert(body, tree, { [ROUTE_HOOK_EVENT]: [group] }, 'hooks');
  else {
    const event = member(hooks.value, ROUTE_HOOK_EVENT);
    after = event ? insert(body, event.value, group) : insert(body, hooks.value, [group], ROUTE_HOOK_EVENT);
  }
  return bom + after;
}

/** The settings text without Joycraft's prompt hook; a list or object it leaves empty goes too. */
export function withoutRouteHook(text: string, path = 'settings'): string {
  parse(text, path);
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  let body = text.slice(bom.length);
  for (;;) {
    const tree = locate(body);
    const hooks = member(tree, 'hooks');
    const event = hooks && member(hooks.value, ROUTE_HOOK_EVENT);
    if (!hooks || !event || event.value.type !== 'array') break;
    const read = (node: Node) => JSON.parse(body.slice(node.start, node.end));
    const groups = event.value.entries;
    const groupIndex = groups.findIndex((group) => { const value = read(group.value); return Array.isArray(value?.hooks) && value.hooks.some(isOurs); });
    if (groupIndex === -1) break;
    const list = member(groups[groupIndex].value, 'hooks')!.value;
    const ours = list.entries.findIndex((entry) => isOurs(read(entry.value)));
    if (list.entries.length > 1) body = cut(body, list, ours);
    else if (groups.length > 1) body = cut(body, event.value, groupIndex);
    else if (hooks.value.entries.length > 1) body = cut(body, hooks.value, hooks.value.entries.indexOf(event));
    else body = cut(body, tree, tree.entries.indexOf(hooks));
  }
  return bom + body;
}

/**
 * What install or update does to the prompt hook. Each chosen host that reads
 * project hooks gains it, unless the user took it out after Joycraft added it
 * (`previous` lists where Joycraft added it; an older install lists nothing).
 * A host the run removes loses it. A file that is not valid JSON is left as it is.
 */
export function planRouteHooks(read: (path: string) => string | null, hosts: readonly Host[], removedHosts: readonly Host[], previous?: readonly string[]): HookPlan {
  const changes: HookChange[] = []; const skipped: HookPlan['skipped'] = []; const paths: string[] = [];
  for (const host of hosts) {
    const target = ROUTE_HOOK_TARGETS[host];
    if (!target) continue;
    const text = read(target.path);
    try { if (text !== null) parse(text, target.path); } catch (error) {
      skipped.push({ path: target.path, reason: `${(error as Error).message}, so the prompt hook was not added` });
      continue;
    }
    paths.push(target.path);
    if (hasRouteHook(text) || previous?.includes(target.path)) continue;
    changes.push({ path: target.path, host, kind: 'add' });
  }
  for (const host of removedHosts) {
    const target = ROUTE_HOOK_TARGETS[host];
    if (target && hasRouteHook(read(target.path))) changes.push({ path: target.path, host, kind: 'remove' });
  }
  return { changes, skipped, paths };
}

/**
 * Take Joycraft's prompt hook out of a settings file that Joycraft created. The file
 * goes when nothing else is left in it, and so does its folder when that is empty.
 * Any other setting keeps the file. Used by recovery and rollback.
 */
export function dropCreatedRouteHook(full: string, path: string): void {
  if (!existsSync(full)) return;
  const text = readFileSync(full, 'utf8');
  if (!hasRouteHook(text)) return;
  let after: string;
  try { after = withoutRouteHook(text, path); } catch { return; }
  let empty = false;
  try { const data = JSON.parse(stripBom(after)); empty = isObject(data) && !Object.keys(data).length; } catch { return; }
  if (empty) {
    rmSync(full);
    try { rmdirSync(dirname(full)); } catch { /* not empty */ }
  } else writeFileSync(full, after);
}
