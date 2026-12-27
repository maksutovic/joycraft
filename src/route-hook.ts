/**
 * The prompt hook of the 2.0 candidates (UserPromptSubmit), which Joycraft no longer has: trials
 * showed no gain from it. An update takes its entry out of the settings file. That file is the
 * user's: only the entry goes, and every other byte keeps its value.
 */
export const ROUTE_HOOK_SCRIPT = '.joycraft/runtime/route-hint.mjs';
export const ROUTE_HOOK_EVENT = 'UserPromptSubmit';

/** The command line the candidates wrote. With no script it prints nothing and exits 0, so an entry left behind does no harm. */
const command = (start: string) => `node -e "const f=require('fs'),p=require('path');for(let d=${start};;d=p.dirname(d)){const s=p.join(d,'${ROUTE_HOOK_SCRIPT}');if(f.existsSync(s)||f.existsSync(p.join(d,'.joycraft/installation.json'))){import(require('url').pathToFileURL(s).href).then(m=>m.main()).catch(()=>{});break}if(f.existsSync(p.join(d,'.git'))||p.dirname(d)===d)break}"`;

/** The settings files the hook went into, each with its command. */
export const ROUTE_HOOK_COMMANDS: Record<string, string> = {
  '.claude/settings.json': command('process.env.CLAUDE_PROJECT_DIR||process.cwd()'),
  '.codex/hooks.json': command('process.cwd()'),
};
export const ROUTE_HOOK_PATHS = Object.keys(ROUTE_HOOK_COMMANDS);

/** An empty container the user's settings held before Joycraft's hook: the event's list, or the hooks object. */
export type EmptyContainer = 'list' | 'object';
export interface HookPlan { changes: { path: string; keep?: EmptyContainer }[]; skipped: { path: string; reason: string }[] }

const isObject = (value: unknown): value is Record<string, any> => typeof value === 'object' && value !== null && !Array.isArray(value);
// 2.0.0-rc.16 and earlier wrote the command without the stop at the first install.
const OURS = Object.values(ROUTE_HOOK_COMMANDS).flatMap((line) => [line, line.replace("||f.existsSync(p.join(d,'.joycraft/installation.json'))", '')]);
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

function cut(text: string, container: Node, index: number): string {
  const { entries } = container;
  if (index > 0) return text.slice(0, entries[index - 1].end) + text.slice(entries[index].end);
  if (entries.length > 1) return text.slice(0, entries[0].start) + text.slice(entries[1].start);
  return text.slice(0, container.start + 1) + text.slice(container.end - 1);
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
 * Each settings file that still holds the prompt hook: install and update take it out. One with
 * comments and one in a read-only folder (`readOnly`) stay as they are, and the run names them.
 * The candidates never wrote to a linked file or one that is not UTF-8, so those are not looked at.
 */
export function planRouteHooks(read: (path: string) => string | null, readOnly: readonly string[] = [], previousEmpty: Record<string, EmptyContainer> = {}): HookPlan {
  const plan: HookPlan = { changes: [], skipped: [] };
  for (const path of ROUTE_HOOK_PATHS) {
    let text: string | null;
    try { text = read(path); } catch { continue; }
    if (!text?.includes(ROUTE_HOOK_SCRIPT)) continue;
    try {
      parse(text, path);
      if (!hasRouteHook(text)) continue;
      if (readOnly.includes(path)) throw new Error('it is in a read-only folder (paths.readOnly in joycraft.yaml)');
      plan.changes.push({ path, ...(previousEmpty[path] ? { keep: previousEmpty[path] } : {}) });
    } catch (error) {
      plan.skipped.push({ path, reason: `not changed: ${(error as Error).message}. If it holds Joycraft's old prompt hook, delete that entry: it does nothing now` });
    }
  }
  return plan;
}
