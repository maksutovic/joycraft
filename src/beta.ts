import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inside, pruneFolders, readText, writeFile } from './files.js';
import { BACKUP_ROOT, doctor, interrupted, INTERRUPTED, readManifest, type InstalledManifest } from './install-v1.js';
import { CONFIG_FILE } from './layout.js';
import { featuresFolder, openQueues } from './open-queues.js';
import { isBeta, payloadRoot } from './payload.js';
import { emptySettings, hasRouteHook, ROUTE_HOOK_PATHS, withoutRouteHook } from './route-hook.js';

// A beta is a prerelease such as 2.0.0-beta.1 on npm's `beta` tag. Installing one is the
// normal init or update. This file keeps the list of beta projects on this machine, reads
// their problem notes, and takes a project back to the version before the beta. Nothing
// here sends anything: the list and the notes stay on this machine.

const TAGS_URL = 'https://registry.npmjs.org/-/package/joycraft/dist-tags';
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;

/** True when Joycraft version `a` is newer than `b`. A release is newer than its own prereleases. */
export function newer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((version) => { const [core, pre] = version.split(/-(.*)/); return { core: core.split('.').map(Number), pre }; });
  for (let i = 0; i < 3; i += 1) if (x.core[i] !== y.core[i]) return x.core[i] > y.core[i];
  if (!x.pre || !y.pre) return !x.pre && Boolean(y.pre);
  return x.pre.localeCompare(y.pre, 'en', { numeric: true }) > 0;
}

// The machine's list.

interface Entry { path: string; from: string | null; since: string; /** The version that ended the beta here, and when. */ ended?: { version: string; at: string } }

const listFile = (): string => join(homedir(), '.joycraft', 'beta-projects.json');

function readList(): Entry[] {
  let text: string;
  try { text = readFileSync(listFile(), 'utf8'); } catch { return []; }
  try {
    const { projects } = JSON.parse(text);
    // A folder that is gone took its notes with it, so nothing about it is worth a line.
    return Array.isArray(projects) ? projects.filter((item) => typeof item?.path === 'string' && typeof item.since === 'string' && existsSync(item.path)) : [];
  } catch { return []; }
}

/** After an install or update: put a beta project on the machine's list, or note there that its beta ended. The install never fails on this. */
export function trackBeta(dir: string, now = new Date()): void {
  try {
    const path = realpathSync(resolve(dir));
    const manifest = readManifest(path);
    if (!manifest) return;
    const list = readList();
    const old = list.find((item) => item.path === path);
    let next: Entry;
    if (manifest.beta) next = { path, from: manifest.beta.from, since: manifest.beta.since };
    else if (old && !old.ended) next = { ...old, ended: { version: manifest.joycraft, at: now.toISOString() } };
    else return;
    if (JSON.stringify(old) === JSON.stringify(next)) return;
    const file = listFile();
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}`;
    writeFileSync(temp, `${JSON.stringify({ schemaVersion: 1, projects: [...list.filter((item) => item.path !== path), next] }, null, 2)}\n`);
    renameSync(temp, file);
  } catch { /* a home folder that cannot be written: `beta status` in the project still works */ }
}

// Status and report.

export interface Note { at: string; version: string; text: string; branch?: string }
export interface BetaProject {
  path: string;
  /** The version there now; null when Joycraft is not installed there any more. */
  installed: string | null;
  from: string | null;
  since: string;
  versions: { version: string; at: string }[];
  ended: { version: string; at: string | null } | null;
  notes: Note[];
  /** Joycraft files that differ from the installed ones or are missing: someone had to change them. */
  edited: string[];
  missing: string[];
}

/** The notes of a project. A repository and its linked worktrees share one file: only the first of them shows it. */
async function notesOf(root: string, seen: Set<string>): Promise<Note[]> {
  const runtime = await import(pathToFileURL(join(payloadRoot(), '.joycraft', 'runtime', 'beta.mjs')).href) as { readNotes(root: string): Note[]; folder(root: string): string };
  try {
    const home = runtime.folder(root);
    if (seen.has(home)) return [];
    seen.add(home);
    return runtime.readNotes(root);
  } catch { return []; }
}

async function look(entry: Entry, seen: Set<string>): Promise<BetaProject> {
  let manifest: InstalledManifest | null = null;
  let health = { edited: [] as string[], missing: [] as string[] };
  try { manifest = readManifest(entry.path); if (manifest) health = doctor(entry.path); } catch { /* listed as gone */ }
  return {
    path: entry.path, installed: manifest?.joycraft ?? null, from: manifest?.beta?.from ?? entry.from, since: manifest?.beta?.since ?? entry.since,
    versions: manifest?.beta?.versions ?? [],
    // Another command can install a stable version without a word to the list: then the date is not known.
    ended: !manifest || manifest.beta ? null : entry.ended?.version === manifest.joycraft ? entry.ended : { version: manifest.joycraft, at: null },
    notes: await notesOf(entry.path, seen), edited: health.edited, missing: health.missing,
  };
}

/** Every beta project on this machine, and the one in `dir` when it is not on the list (a clone from another machine). */
export async function betaProjects(dir: string): Promise<BetaProject[]> {
  const list = readList();
  const here = existsSync(resolve(dir)) ? realpathSync(resolve(dir)) : null;
  if (here && !list.some((item) => item.path === here)) {
    let record;
    try { record = readManifest(here)?.beta; } catch { /* `doctor` reports it */ }
    if (record) list.push({ path: here, from: record.from, since: record.since });
  }
  const seen = new Set<string>(), out: BetaProject[] = [];
  for (const entry of list.sort((a, b) => a.path.localeCompare(b.path))) out.push(await look(entry, seen));
  return out;
}

/** npm's version tags; null without an answer in three seconds. */
export async function npmTags(fetcher: typeof fetch = fetch): Promise<Record<string, string> | null> {
  try {
    const response = await fetcher(TAGS_URL, { signal: AbortSignal.timeout(3000), headers: { accept: 'application/json' } });
    const tags = await response.json() as Record<string, string>;
    return response.ok && typeof tags?.latest === 'string' ? tags : null;
  } catch { return null; }
}

const NONE = 'no Joycraft 1.x or later';
const day = (at: string) => at.slice(0, 10);
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The newest version a beta project can take, or null when it has it. */
export function newestFor(installed: string, tags: Record<string, string> | null): string | null {
  const better = [tags?.beta, tags?.latest].filter((version): version is string => typeof version === 'string' && VERSION.test(version) && newer(version, installed));
  return better.sort((a, b) => (newer(a, b) ? -1 : 1))[0] ?? null;
}

export function formatStatus(projects: BetaProject[], tags: Record<string, string> | null): string {
  if (!projects.length) return 'No project on this machine uses a Joycraft beta.';
  const lines = projects.map((item) => {
    const notes = item.notes.length ? count(item.notes.length, 'problem note') : 'no problem notes';
    if (!item.installed) return `  ${item.path}\n    Joycraft is no longer installed there; ${notes}`;
    if (item.ended) return `  ${item.path}\n    beta ended${item.ended.at ? ` ${day(item.ended.at)}` : ''}, now ${item.installed}; ${notes}`;
    const update = newestFor(item.installed, tags);
    return `  ${item.path}\n    ${item.installed} since ${day(item.versions.at(-1)?.at ?? item.since)}, before the beta: ${item.from ?? NONE}; ${notes}${item.edited.length ? `; ${count(item.edited.length, 'Joycraft file')} edited` : ''}${item.missing.length ? `; ${count(item.missing.length, 'Joycraft file')} missing` : ''}${update ? `; ${update} is available` : ''}`;
  });
  return ['Joycraft betas on this machine:', ...lines, ...(tags ? [] : ['npm did not answer, so newer versions are not shown.'])].join('\n');
}

/** Every problem note, as Markdown for the person who fixes Joycraft. */
export function formatReport(projects: BetaProject[]): string {
  const out = ['# Joycraft beta report', '', 'Made on this machine from local notes; nothing was sent. Read it before you share it: notes can name your project.'];
  if (!projects.length) out.push('', 'No project on this machine uses a Joycraft beta.');
  for (const item of projects) {
    out.push('', `## ${basename(item.path)}`, '', `- Version: ${item.installed ?? 'not installed any more'}${item.ended ? ` (beta ended${item.ended.at ? ` ${day(item.ended.at)}` : ''})` : ''}`, `- Before the beta: ${item.from ?? NONE}`);
    if (item.versions.length) out.push(`- Betas used: ${item.versions.map(({ version, at }) => `${version} from ${day(at)}`).join(', ')}`);
    if (item.edited.length) out.push(`- Joycraft files edited here: ${item.edited.join(', ')}`);
    if (item.missing.length) out.push(`- Joycraft files missing here: ${item.missing.join(', ')}`);
    out.push('', ...(item.notes.length ? item.notes.map((note) => `- ${day(note.at)}, ${note.version}: ${note.text.replace(/\n/g, '\n  ')}`) : ['No problem notes.']));
  }
  return out.join('\n');
}

// Going back.

/** What Joycraft 1.x stops on in joycraft.yaml, because 2.0 added it. */
const NEW_SECTIONS = ['council', 'standing'];
const major = (version: string) => Number.parseInt(version, 10);

/**
 * joycraft.yaml without the settings that 1.x does not know. Whole lines go; every other
 * line keeps its bytes. Throws when the lines cannot be taken out safely.
 */
export function withoutNewSettings(text: string, parse: (text: string) => Record<string, any>): { text: string; removed: string[] } {
  const wanted = parse(text);
  const removed: string[] = [];
  for (const name of NEW_SECTIONS) if (name in wanted) { delete wanted[name]; removed.push(`${name}:`); }
  if (wanted.paths && typeof wanted.paths === 'object' && 'readOnly' in wanted.paths) {
    delete wanted.paths.readOnly;
    if (!Object.keys(wanted.paths).length) wanted.paths = null;
    removed.push('paths.readOnly');
  }
  if (!removed.length) return { text, removed };
  // Each line keeps its own line end.
  const lines = text.split(/(?<=\n)/);
  const blank = (line: string) => /^\s*(?:#.*)?$/.test(line);
  const depth = (line: string) => line.length - line.trimStart().length;
  const cut = (at: number) => {
    // The value: deeper lines, and list items at the key's own depth. Blank and comment lines after it stay.
    let end = at + 1, last = at;
    for (; end < lines.length; end += 1) {
      if (blank(lines[end])) continue;
      if (depth(lines[end]) > depth(lines[at]) || (depth(lines[end]) === depth(lines[at]) && /^\s*-(\s|$)/.test(lines[end]))) last = end; else break;
    }
    lines.splice(at, last - at + 1);
  };
  for (const name of NEW_SECTIONS) { const at = lines.findIndex((line) => line.replace(/^\uFEFF/, '').startsWith(`${name}:`)); if (at !== -1) cut(at); }
  const paths = lines.findIndex((line) => line.replace(/^\uFEFF/, '').startsWith('paths:'));
  if (removed.includes('paths.readOnly') && paths !== -1) {
    for (let at = paths + 1; at < lines.length && (blank(lines[at]) || depth(lines[at]) > 0); at += 1) if (/^\s+readOnly:/.test(lines[at])) { cut(at); break; }
  }
  const next = lines.join('');
  let same = false;
  try { same = JSON.stringify(parse(next)) === JSON.stringify(wanted); } catch { /* the text is not right */ }
  if (!same) throw new Error(`${CONFIG_FILE}: take ${removed.join(' and ')} out by hand, because the older version stops on them. Then run the command again. Nothing changed`);
  return { text: next, removed };
}

export interface LeavePlan {
  root: string; current: string; to: string;
  /** User files this command edits before the older version is installed. */
  edits: { path: string; /** Null deletes the file: only Joycraft's hook was in it. */ text: string | null }[];
  /** Settings taken out of joycraft.yaml. */
  removed: string[];
  hooks: string[];
  open: { feature: string; notDone: number }[];
  /** Open features with a follow-up kept for later, a record that 1.x cannot read. */
  deferred: string[];
  /** The project had no 1.x before the beta, so `to` is npm's stable version. */
  fresh: boolean;
  /** The older version is installed already: only the settings it stops on are left to take out. */
  finish: boolean;
}

/** Open features whose follow-ups.json has a `deferred` entry. */
async function deferredIn(root: string): Promise<string[]> {
  const home = join(root, await featuresFolder(root));
  try {
    return readdirSync(home).filter((name) => {
      try { return JSON.parse(readFileSync(join(home, name, 'follow-ups.json'), 'utf8')).entries.some((entry: { outcome?: unknown }) => entry?.outcome === 'deferred'); } catch { return false; }
    }).sort();
  } catch { return []; }
}

export async function planLeave(dir: string, asked?: string, fetcher?: typeof fetch): Promise<LeavePlan> {
  const root = resolve(dir);
  if (interrupted(root)) throw new Error(`${INTERRUPTED}. This run changed nothing`);
  const manifest = readManifest(root);
  if (!manifest) throw new Error('Joycraft is not installed here. Nothing changed');
  // A stopped `leave`, or an older version installed over the beta by hand, leaves the 2.0 settings behind.
  if (!manifest.beta && !asked && major(manifest.joycraft) === 1) {
    const plan = await planEdits({ root, current: manifest.joycraft, to: manifest.joycraft, edits: [], removed: [], hooks: [], open: [], deferred: [], fresh: false, finish: true }, manifest);
    if (plan.edits.length) return plan;
  }
  if (!manifest.beta && !asked) throw new Error(`This project runs Joycraft ${manifest.joycraft}, which is not a beta. Nothing changed`);
  const to = asked ?? manifest.beta!.from ?? (await npmTags(fetcher))?.latest;
  if (!to) throw new Error('This project had no Joycraft before the beta, and npm did not answer with the stable version. Try again, or name one with --to. Nothing changed');
  if (!VERSION.test(to)) throw new Error(`--to needs a version such as 1.14.3 or 2.0.0-beta.1, not ${to}. Nothing changed`);
  if (major(to) < 1) throw new Error('Joycraft 0.7 is not a version to go back to. Nothing changed');
  if (!newer(manifest.joycraft, to)) throw new Error(`This project runs Joycraft ${manifest.joycraft}, and ${to} is not older. To go forward, run: npx joycraft@${to} update . Nothing changed`);
  const plan: LeavePlan = { root, current: manifest.joycraft, to, edits: [], removed: [], hooks: [], open: await openQueues(root), deferred: major(to) < 2 ? await deferredIn(root) : [], fresh: !asked && !manifest.beta?.from, finish: false };
  return major(to) >= 2 ? plan : planEdits(plan, manifest);
}

/** Add to the plan what 1.x stops on: settings in joycraft.yaml and the prompt hook. */
async function planEdits(plan: LeavePlan, manifest: InstalledManifest): Promise<LeavePlan> {
  const { root } = plan;
  const text = readText(root, CONFIG_FILE);
  if (text !== null) {
    const { parseYaml } = await import(pathToFileURL(join(payloadRoot(), '.joycraft', 'runtime', 'config.mjs')).href) as { parseYaml(text: string): Record<string, any> };
    const next = withoutNewSettings(text, parseYaml);
    if (next.removed.length) { plan.edits.push({ path: CONFIG_FILE, text: next.text }); plan.removed = next.removed; }
  }
  for (const path of ROUTE_HOOK_PATHS) {
    const settings = readText(root, path);
    if (settings !== null && hasRouteHook(settings)) { const next = withoutRouteHook(settings, path, manifest.emptyHooks?.[path]); plan.edits.push({ path, text: emptySettings(next) ? null : next }); plan.hooks.push(path); }
  }
  return plan;
}

export function formatLeave(plan: LeavePlan): string {
  const removes = [
    ...(plan.removed.length ? [`  ${CONFIG_FILE} loses ${plan.removed.join(' and ')}, because ${plan.to} stops on them (the file is backed up).${plan.removed.includes('paths.readOnly') ? ` ${plan.to} does not protect those read-only folders.` : ''}`] : []),
    ...plan.edits.filter(({ path }) => plan.hooks.includes(path)).map(({ path, text }) => (text === null ? `  ${path} goes: it holds only Joycraft's prompt hook (backed up).` : `  ${path} loses Joycraft's prompt hook (backed up).`)),
  ];
  if (plan.finish) return [`Joycraft ${plan.to} is installed. What the beta left behind goes:`, ...removes].join('\n');
  return [
    `Go back from Joycraft ${plan.current} to ${plan.to}:`,
    ...(plan.fresh ? [`  This project had ${NONE} before the beta. This installs the stable version ${plan.to}; it does not remove Joycraft.`] : []),
    `  Joycraft's own files and its block in AGENTS.md become the ones of ${plan.to}. Edited Joycraft files are backed up first.`,
    ...removes,
    ...plan.open.map(({ feature, notDone }) => `  Open work: ${feature} has ${count(notDone, 'spec')} not done. It is best to finish it first: ${plan.to} can stop on records that ${plan.current} wrote.`),
    ...plan.deferred.map((feature) => `  Open work: ${feature} has a follow-up kept for later in its follow-ups.json, and ${plan.to} cannot read that record. Finish and close the feature first.`),
    '  Your code, briefs, archive, context pages and problem notes stay.',
  ].join('\n');
}

export interface Run { status: number | null; output: string }
export type RunOld = (version: string, args: string[]) => Run;

/** Run a published version. The working folder is not the project, because a package.json there can make npm refuse npx. */
const npx: RunOld = (version, args) => {
  const windows = process.platform === 'win32';
  const all = ['--yes', `joycraft@${version}`, ...args];
  // `npx --package=...` hands its own package to every npx it starts.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'npm_config_package'));
  const result = spawnSync('npx', windows ? all.map((arg) => `"${arg}"`) : all, { cwd: tmpdir(), env, encoding: 'utf8', input: '', shell: windows, maxBuffer: 64 * 1024 * 1024 });
  return { status: result.error ? 1 : result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}${result.error ? result.error.message : ''}`.trim() };
};

export interface LeaveResult { from: string; to: string; backup: string | null; removed: string[]; hooks: string[]; /** What the older version says about joycraft.yaml, when it cannot read it. */ config: string | null; output: string }

/**
 * Go back: install the older version, then take out the settings it stops on. In this order a
 * run that is cut short loses no setting, and running `leave` again finishes it.
 */
export async function leaveBeta(plan: LeavePlan, { run = npx, now = new Date() }: { run?: RunOld; now?: Date } = {}): Promise<LeaveResult> {
  const { root, to } = plan;
  let output = '';
  if (!plan.finish) {
    // Get the older version first: without it, nothing changes.
    const found = run(to, ['--version']);
    if (found.status !== 0 || !found.output.split(/\s+/).includes(to)) throw new Error(`npx could not get joycraft@${to}. Nothing changed.\n${found.output}`);
    const result = run(to, ['update', root, '--yes', ...(major(to) >= 2 ? ['--back'] : [])]);
    if (interrupted(root)) run(to, ['update', root, '--recover']);
    const version = readManifest(root)?.joycraft;
    if (result.status !== 0 || version !== to) {
      throw new Error(`Joycraft ${to} was not installed. ${version === plan.current ? `This project is still on ${plan.current}, and your settings are as they were.` : 'Check the project with git status.'}\n${result.output}`);
    }
    output = result.output;
    // 1.x removes files, not the folders they were in.
    for (const home of ['.claude', '.agents']) pruneFolders(root, `${home}/skills/joycraft-beta/SKILL.md`);
  }
  const backup = plan.edits.length ? join(BACKUP_ROOT, `leave-${now.toISOString().replace(/[:.]/g, '-')}`) : null;
  if (backup) writeFile(root, join(backup, '.gitignore'), '*\n');
  for (const { path, text } of plan.edits) {
    const copy = join(backup!, 'files', path);
    mkdirSync(dirname(inside(root, copy)), { recursive: true });
    copyFileSync(inside(root, path), inside(root, copy));
    if (text === null) { rmSync(inside(root, path)); pruneFolders(root, path); } else writeFile(root, path, text);
  }
  trackBeta(root, now);
  return { from: plan.current, to, backup, removed: plan.removed, hooks: plan.hooks, config: await readsConfig(root), output };
}

/** The error the version that is installed now gives for joycraft.yaml, or null. */
async function readsConfig(root: string): Promise<string | null> {
  try {
    const config = await import(pathToFileURL(inside(root, '.joycraft/runtime/config.mjs')).href) as { readConfig(root: string): unknown };
    config.readConfig(root);
    return null;
  } catch (error) { return (error as Error).message; }
}
