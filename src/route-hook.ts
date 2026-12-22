import type { Host } from './payload.js';

/**
 * Joycraft's prompt hook (UserPromptSubmit). It runs `.joycraft/runtime/route-hint.mjs`,
 * which adds one line that names the joycraft-entry skill when a prompt names a risky
 * area. The settings file is the user's: install adds one entry and remove cuts only
 * that entry. Every other byte keeps its value.
 */
export const ROUTE_HOOK_SCRIPT = '.joycraft/runtime/route-hint.mjs';
export const ROUTE_HOOK_EVENT = 'UserPromptSubmit';

/**
 * The hook's command line. It walks up from the project folder to the script, so it works
 * from a subfolder, and stops at the Git root and at the first Joycraft install, so an older
 * install inside a newer one never runs the outer script. With no script (an older Joycraft,
 * a clone without .joycraft/) it prints nothing and exits 0. One double-quoted `node -e` with no
 * `$`, backtick, `\`, `%` or inner double quote reads the same in sh, cmd and PowerShell.
 */
const command = (start: string) => `node -e "const f=require('fs'),p=require('path');for(let d=${start};;d=p.dirname(d)){const s=p.join(d,'${ROUTE_HOOK_SCRIPT}');if(f.existsSync(s)||f.existsSync(p.join(d,'.joycraft/installation.json'))){import(require('url').pathToFileURL(s).href).then(m=>m.main()).catch(()=>{});break}if(f.existsSync(p.join(d,'.git'))||p.dirname(d)===d)break}"`;

/** Where each host reads project hooks, and the command Joycraft adds there. */
export const ROUTE_HOOK_TARGETS: Partial<Record<Host, { path: string; command: string }>> = {
  claude: { path: '.claude/settings.json', command: command('process.env.CLAUDE_PROJECT_DIR||process.cwd()') },
  // Codex reads project hooks from .codex/hooks.json in the Claude Code format, and runs
  // one only after the user trusts the project and the hook (/hooks in Codex).
  codex: { path: '.codex/hooks.json', command: command('process.cwd()') },
};
export const ROUTE_HOOK_PATHS = Object.values(ROUTE_HOOK_TARGETS).map((target) => target!.path);

const skipReason = (error: Error, path: string) => (/symbolic link/.test(error.message) ? `${path} is a symbolic link or lies behind one` : error.message);

/** An empty container the user's settings held before Joycraft's hook: the event's list, or the hooks object. */
export type EmptyContainer = 'list' | 'object';
export interface HookChange { path: string; host: Host; kind: 'add' | 'remove'; keep?: EmptyContainer }
export interface HookPlan { changes: HookChange[]; skipped: { path: string; reason: string }[]; paths: string[]; empty?: Record<string, EmptyContainer> }

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
// 2.0.0-rc.16 and earlier wrote the command without the stop at the first install.
const OURS = Object.values(ROUTE_HOOK_TARGETS).flatMap(({ command: line }: { command: string }) => [line, line.replace("||f.existsSync(p.join(d,'.joycraft/installation.json'))", '')]);
/** Joycraft's own entry has exactly its command; a user hook that only names the script is the user's. */
const isOurs = (hook: any): boolean => isObject(hook) && OURS.includes(hook.command);
const stripBom = (text: string) => text.replace(/^\uFEFF/, '');

function parse(text: string, path: string): Record<string, any> {
  let data: unknown;
  try { data = JSON.parse(stripBom(text)); } catch { throw new Error(`${path} has comments or is not valid JSON`); }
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

/** The empty container Joycraft's hook would go into; removing the hook leaves it there. */
export function emptyContainer(text: string | null): EmptyContainer | undefined {
  let hooks: any;
  try { hooks = JSON.parse(stripBom(text ?? '')).hooks; } catch { return undefined; }
  if (!isObject(hooks)) return undefined;
  if (hooks[ROUTE_HOOK_EVENT]?.length === 0) return 'list';
  return Object.keys(hooks).length ? undefined : 'object';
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

/** The settings text without the hooks of `event` that `match` selects; a list or object it leaves empty goes too, except `keep`. */
export function withoutHook(text: string, event: string, match: (hook: any) => boolean, path = 'settings', keep?: EmptyContainer): string {
  parse(text, path);
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  let body = text.slice(bom.length);
  for (;;) {
    const tree = locate(body);
    const hooks = member(tree, 'hooks');
    const list = hooks && member(hooks.value, event);
    if (!hooks || !list || list.value.type !== 'array') break;
    const read = (node: Node) => JSON.parse(body.slice(node.start, node.end));
    const groups = list.value.entries;
    const groupIndex = groups.findIndex((group) => { const value = read(group.value); return Array.isArray(value?.hooks) && value.hooks.some(match); });
    if (groupIndex === -1) break;
    const inner = member(groups[groupIndex].value, 'hooks')!.value;
    const found = inner.entries.findIndex((entry) => match(read(entry.value)));
    if (inner.entries.length > 1) body = cut(body, inner, found);
    else if (groups.length > 1 || keep === 'list') body = cut(body, list.value, groupIndex);
    else if (hooks.value.entries.length > 1 || keep === 'object') body = cut(body, hooks.value, hooks.value.entries.indexOf(list));
    else body = cut(body, tree, tree.entries.indexOf(hooks));
  }
  return bom + body;
}

/** The settings text without Joycraft's prompt hook. */
export const withoutRouteHook = (text: string, path = 'settings', keep?: EmptyContainer): string => withoutHook(text, ROUTE_HOOK_EVENT, isOurs, path, keep);

/** True for a settings text that holds no setting. */
export function emptySettings(text: string): boolean {
  try { const data = JSON.parse(stripBom(text)); return isObject(data) && !Object.keys(data).length; } catch { return false; }
}

/**
 * What install or update does to the prompt hook. It is off by default: each chosen host
 * that reads project hooks gains it only when the run asks for it (`wanted`), and one that
 * has it keeps it. A host the run removes loses it. A linked file, one that is not plain JSON and one in a
 * read-only folder (`readOnly`) are left as they are. `foreign` names a file of the project in the place of the
 * script, or of the skill the hook names: Joycraft registers no hook then.
 */
export function planRouteHooks(read: (path: string) => string | null, hosts: readonly Host[], removedHosts: readonly Host[],
  { wanted = false, foreign = (() => null) as (host: Host) => string | null, readOnly = [] as readonly string[], previousEmpty = {} as Record<string, EmptyContainer> } = {}): HookPlan {
  const changes: HookChange[] = []; const skipped: HookPlan['skipped'] = []; const paths: string[] = [];
  const empty: Record<string, EmptyContainer> = {};
  const locked = 'it is in a read-only folder (paths.readOnly in joycraft.yaml)';
  for (const host of hosts) {
    const target = ROUTE_HOOK_TARGETS[host];
    if (!target) continue;
    // `read` refuses a linked path. The hook is optional, so it is skipped and the install goes on.
    let text: string | null = null;
    try {
      if (!wanted) { try { text = read(target.path); } catch { continue; } if (!hasRouteHook(text)) continue; }
      const own = foreign(host);
      text = read(target.path);
      if (readOnly.includes(target.path) && (own || !hasRouteHook(text))) throw new Error(locked);
      if (text !== null) parse(text, target.path);
      if (own) {
        if (hasRouteHook(text)) changes.push({ path: target.path, host, kind: 'remove', keep: previousEmpty[target.path] });
        throw new Error(`the project has its own ${own}, and ${own === ROUTE_HOOK_SCRIPT ? 'Joycraft does not register a script it did not install' : 'the hook would send your agent to it'}. To get the hook, move that file and run update with --prompt-hook`);
      }
    } catch (error) {
      skipped.push({ path: target.path, reason: `Joycraft's optional prompt hook was not added: ${skipReason(error as Error, target.path)}. Everything else works without it` });
      continue;
    }
    paths.push(target.path);
    if (hasRouteHook(text)) {
      if (previousEmpty[target.path]) empty[target.path] = previousEmpty[target.path];
      continue;
    }
    changes.push({ path: target.path, host, kind: 'add' });
    const container = emptyContainer(text);
    if (container) empty[target.path] = container;
  }
  if (wanted && !hosts.some((host) => ROUTE_HOOK_TARGETS[host])) skipped.push({ path: 'Prompt hook', reason: 'not added: only Claude Code and Codex can run it' });
  for (const host of removedHosts) {
    const target = ROUTE_HOOK_TARGETS[host];
    if (!target) continue;
    try {
      if (!hasRouteHook(read(target.path))) continue;
      if (readOnly.includes(target.path)) throw new Error(locked);
      changes.push({ path: target.path, host, kind: 'remove', keep: previousEmpty[target.path] });
    } catch (error) {
      skipped.push({ path: target.path, reason: `not changed: ${skipReason(error as Error, target.path)}. If it holds Joycraft's prompt hook, delete that entry` });
    }
  }
  return { changes, skipped, paths, ...(Object.keys(empty).length ? { empty } : {}) };
}
