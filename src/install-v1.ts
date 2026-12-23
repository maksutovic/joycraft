import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claimFile, inside, matches, pruneFolders, readBytes, readText, removeTemps, writeFile, type Locked } from './files.js';
import { GUARD_FILES, detectGuard, guardLocked, withoutGuard, type GuardAnswer, type LegacyGuard } from './legacy-guard.js';
import { cliName, filesForHosts, HOST_LABELS, HOSTS, isBeta, packageVersion, payloadRoot, readPin, sha256, type Host } from './payload.js';
import { planRouteHooks, ROUTE_HOOK_PATHS, ROUTE_HOOK_SCRIPT, ROUTE_HOOK_TARGETS, withoutRouteHook, withRouteHook, type EmptyContainer, type HookPlan } from './route-hook.js';
import { quoted, runtimeCommand } from './layout.js';
import { IGNORE_LINES, saveCopy, undoEdit, USER_FILES, type UserEdit } from './user-files.js';

export { inside };

export const MANIFEST_PATH = '.joycraft/installation.json';
export const JOURNAL_PATH = '.joycraft/local/update-journal.json';
export const MIGRATE_JOURNAL = '.joycraft/local/migrate-journal.json';
export const BACKUP_ROOT = '.joycraft-backups';
const GUARD_SETTINGS = '.claude/settings.json';

export interface InstalledManifest {
  schemaVersion: 1;
  joycraft: string;
  tag: string;
  sourceRevision: string;
  harness: Host;
  hosts: Host[];
  files: { path: string; sha256: string }[];
  /** The owner chose to keep the 0.7 shell guard; update does not ask again. */
  legacyGuard?: 'kept';
  /** Settings files where Joycraft added its prompt hook. A hook the user took out stays out. */
  routeHooks?: string[];
  /** Empty hook containers that were in those files before; removing the hook leaves them. */
  emptyHooks?: Record<string, EmptyContainer>;
  /** Only while a beta is installed: the stable version before it (null for none), and each beta with its date. */
  beta?: BetaRecord;
}

export interface BetaRecord { from: string | null; since: string; versions: { version: string; at: string }[] }

/** The beta record of an install that goes from `previous` to `version`; none for a stable version. */
export function betaRecord(previous: InstalledManifest | null, version: string, now = new Date()): BetaRecord | undefined {
  if (!isBeta(version)) return undefined;
  const at = now.toISOString();
  const before = previous && isBeta(previous.joycraft) ? previous.beta : undefined;
  const versions = before?.versions ?? [];
  return {
    from: before ? before.from : previous && !isBeta(previous.joycraft) ? previous.joycraft : null,
    since: before?.since ?? at,
    versions: versions.at(-1)?.version === version ? versions : [...versions, { version, at }],
  };
}

export type Action =
  | { kind: 'add'; path: string }
  | { kind: 'replace'; path: string }
  | { kind: 'replace-edited'; path: string }
  | { kind: 'conflict'; path: string }
  | { kind: 'remove'; path: string; edited: boolean };

export interface Plan {
  root: string;
  hosts: Host[];
  from: { tag: string; sourceRevision: string } | null;
  to: { tag: string; sourceRevision: string; joycraft: string };
  actions: Action[];
  unchanged: number;
  gitignore: string[];
  /** The 0.7 shell guard, unless the owner already chose to keep it. */
  guard: LegacyGuard | null;
  /** The owner's answer for this run; without one the guard is left as it is. */
  guardAnswer?: GuardAnswer;
  /** Recorded hosts the chosen hosts leave out: their Joycraft files go. */
  removedHosts: Host[];
  /** Joycraft's prompt hook in each host's project settings: added, removed or left as it is. */
  hooks: HookPlan;
  /** The run asked for the optional prompt hook. */
  promptHook: boolean;
  /** Names the read-only folder (paths.readOnly) that holds a path. The install writes nothing there. */
  locked: Locked;
}

const RUNTIME = '.joycraft/runtime/';
/** Every Joycraft command loads files of its runtime folder; only the prompt hook's script is optional. */
const required = (path: string): boolean => path.startsWith(RUNTIME) && path !== ROUTE_HOOK_SCRIPT;
const some = (paths: readonly string[]): string => `${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ` and ${paths.length - 5} more` : ''}`;

export interface PlanStop { status: 'read-only' | 'conflict' | 'legacy-guard'; message: string }

/** The stop for a run that would change a file in a read-only folder; null when it changes none. */
export function heldStop(locked: Locked, paths: readonly string[]): PlanStop | null {
  const held = paths.filter((path) => locked(path));
  if (!held.length) return null;
  const folders = [...new Set(held.map((path) => locked(path)))].join(', ');
  return { status: 'read-only', message: `This run must change ${held.length} file(s) in read-only folders (paths.readOnly in joycraft.yaml: ${folders}): ${some(held)}. Nothing changed. Take ${folders} out of paths.readOnly, then run the command again` };
}

/** Why this plan cannot be applied whole; null when it can. Nothing is written then. `moves` are more paths the run changes. */
export function planStop(plan: Plan, moves: readonly string[] = []): PlanStop | null {
  if (plan.locked(BACKUP_ROOT)) return { status: 'read-only', message: `paths.readOnly in joycraft.yaml names ${plan.locked(BACKUP_ROOT)}, but every install and update saves its backups there. Nothing changed. Take it out of paths.readOnly, then run the command again` };
  const held = heldStop(plan.locked, [...moves, ...(plan.gitignore.length ? ['.gitignore'] : []), ...plan.actions.filter((action) => action.kind !== 'conflict').map((action) => action.path)]);
  if (held) return held;
  const foreign = plan.actions.filter((action) => action.kind === 'conflict' && required(action.path)).map((action) => action.path);
  if (foreign.length) return { status: 'conflict', message: `Joycraft needs its own file(s) at ${some(foreign)}, and other files are there that it did not install. Nothing changed. Move them out of ${RUNTIME}, then run the command again` };
  const guard = plan.guardAnswer === 'remove' && plan.guard ? guardLocked(plan.guard, plan.locked) : null;
  return guard ? { status: 'legacy-guard', message: `${guard}. Nothing changed` } : null;
}

/** True when an update or a migration is running, or stopped partway. */
export const interrupted = (dir: string): boolean => [JOURNAL_PATH, MIGRATE_JOURNAL].some((path) => existsSync(join(resolve(dir), path)));
export const INTERRUPTED = 'A Joycraft update or migration stopped partway here, or is still running. If none is running, put the files back with: npx ' + cliName() + ' update . --recover';
/** A message whose commands name the folder the run was given, in place of `.`. */
export const forTarget = (message: string, dir: string): string => message.replace(/(joycraft@\S+ (?:update|doctor)) \.(?=\s|$)/g, (_, command) => `${command} ${quoted(dir)}`);

/** What two plans of one run must have in common; a difference means the project changed between them. */
const planKey = (plan: Plan): string => JSON.stringify([plan.hosts, plan.from, plan.actions, plan.gitignore, plan.guard, plan.removedHosts, plan.hooks]);
export const samePlan = (a: Plan, b: Plan): boolean => planKey(a) === planKey(b);
export const CHANGED = 'The project changed after this plan was made, so nothing was written. Run the command again to see the new plan';

// A stale inventory is evidence of an old install, not authority over an arbitrary
// project file. Only consider paths the payload writer can own, even for removals.
export function payloadEntry(file: InstalledManifest['files'][number]): boolean {
  const name = file?.path;
  if (typeof name !== 'string' || /[\\:\0]/.test(name)
    || name.split('/').some(part => !part || part === '.' || part === '..')) return false;
  return /^\.joycraft\/(?:runtime|references|assets|contracts|templates)\/.+$/.test(name)
    || /^\.(?:agents|claude)\/(?:skills\/joycraft-[\w-]+\/.+|agents\/joycraft-[\w-]+\.md)$/.test(name);
}

export function readManifest(root: string): InstalledManifest | null {
  const bytes = readBytes(root, MANIFEST_PATH);
  if (!bytes) return null;
  let manifest: any;
  try { manifest = JSON.parse(bytes.toString('utf8')); } catch { throw new Error(`${MANIFEST_PATH} is not valid JSON (Git merge markers, perhaps). Restore it from Git or fix it, then run the command again`); }
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error(`Unsupported ${MANIFEST_PATH}; review it before updating`);
  return manifest as InstalledManifest;
}

/**
 * What the manifest records differently when an update changes no file: an older
 * version (the session-start update check reads it and would keep offering an
 * update that is installed), other hosts, or paths Joycraft does not own.
 */
export function staleRecord(root: string, version: string, hosts: readonly Host[]): string | null {
  const manifest = readManifest(root);
  if (!manifest) return null;
  if (manifest.joycraft !== version || !manifest.files.every(payloadEntry)) return version;
  return JSON.stringify([...(manifest.hosts ?? [])].sort()) === JSON.stringify([...hosts].sort()) ? null : `${version} for ${hosts.join(', ')}`;
}

/**
 * The update rule: add what is missing, replace Joycraft files whose bytes match
 * the last install, back up an edited Joycraft file before replacing it, and
 * never replace a file Joycraft did not install (a conflict).
 */
export function planInstall(dir: string, hosts: readonly Host[], { locked = (() => null) as Locked, promptHook = false } = {}): Plan {
  const root = resolve(dir);
  if (!hosts.length) throw new Error('Choose at least one host');
  // The journal and the backups are written first, so a linked folder there is refused in the plan.
  for (const path of [JOURNAL_PATH, join(BACKUP_ROOT, 'update')]) inside(root, path);
  const pin = readPin();
  const installed = readManifest(root);
  const previous = new Map((installed?.files ?? []).filter(payloadEntry).map((file) => [file.path, file.sha256]));
  const wanted = filesForHosts(hosts);
  const actions: Action[] = [];
  let unchanged = 0;
  for (const file of wanted) {
    const current = readBytes(root, file.path);
    if (!current) actions.push({ kind: 'add', path: file.path });
    else if (matches(current, sha256(file.bytes))) unchanged += 1;
    else if (matches(current, previous.get(file.path))) actions.push({ kind: 'replace', path: file.path });
    else if (previous.has(file.path)) actions.push({ kind: 'replace-edited', path: file.path });
    else actions.push({ kind: 'conflict', path: file.path });
  }
  const keep = new Set(wanted.map((file) => file.path));
  for (const [path, hash] of previous) {
    if (keep.has(path)) continue;
    const current = readBytes(root, path);
    if (current) actions.push({ kind: 'remove', path, edited: !matches(current, hash) });
  }
  const ignore = readBytes(root, '.gitignore')?.toString('utf8') ?? '';
  const present = new Set(ignore.split('\n').map((line) => line.trim()));
  const removedHosts = (installed?.hosts ?? []).filter((host) => (HOSTS as readonly string[]).includes(host) && !hosts.includes(host));
  const hooks = planRouteHooks((path) => readText(root, path), hosts, removedHosts, {
    wanted: promptHook,
    foreign: (host) => [ROUTE_HOOK_SCRIPT, `${host === 'claude' ? '.claude' : '.agents'}/skills/joycraft-entry/SKILL.md`]
      .find((path) => actions.some((action) => action.kind === 'conflict' && action.path === path)) ?? null, readOnly: ROUTE_HOOK_PATHS.filter((path) => locked(path)), previousEmpty: installed?.emptyHooks,
  });
  return {
    root, hosts: [...hosts],
    from: installed ? { tag: installed.tag, sourceRevision: installed.sourceRevision } : null,
    to: { tag: pin.tag, sourceRevision: pin.commit, joycraft: packageVersion() },
    actions, unchanged,
    gitignore: IGNORE_LINES.filter((line) => !present.has(line) && !present.has(`/${line}`)),
    guard: installed?.legacyGuard === 'kept' ? null : detectGuard(root),
    removedHosts, hooks, promptHook, locked,
  };
}

export function formatPlan(plan: Plan): string {
  const count = (kind: Action['kind']) => plan.actions.filter((action) => action.kind === kind).length;
  const lines = [
    `Joycraft ${plan.to.joycraft} (${plan.to.tag}) for ${plan.hosts.join(', ')}${plan.from ? `, from ${plan.from.tag}` : ''}`,
    `  add ${count('add')} · replace ${count('replace')} · replace edited ${count('replace-edited')} (backed up) · remove ${count('remove')} · unchanged ${plan.unchanged}`,
  ];
  for (const action of plan.actions.filter((item) => item.kind === 'replace-edited' || item.kind === 'conflict' || (item.kind === 'remove' && item.edited))) {
    lines.push(`  ${action.kind === 'conflict' ? 'CONFLICT (not Joycraft\'s, kept)' : action.kind === 'remove' ? 'remove edited (backed up)' : 'edited, backed up then replaced'}: ${action.path}`);
  }
  lines.push(...oldFileLines(plan).map((line) => `  ${line}`));
  if (plan.gitignore.length) lines.push(`  .gitignore gains: ${plan.gitignore.join(' ')}`);
  if (plan.guard) lines.push(`  old 0.7 shell guard (.claude/hooks/joycraft/): you choose remove or keep`);
  for (const change of plan.hooks.changes) lines.push(change.kind === 'add'
    ? `  ${change.path} gains Joycraft's prompt hook: it names joycraft-entry when a request touches auth, payments, deployment, data or an external API`
    : `  ${change.path} loses Joycraft's prompt hook`);
  for (const item of plan.hooks.skipped) lines.push(`  ${item.path}: ${item.reason}`);
  for (const host of plan.removedHosts) lines.push(`  removes ${HOST_LABELS[host]} (${host}): --harness leaves it out, so its Joycraft files go`);
  return lines.join('\n');
}

/** With no install record, Joycraft files of an earlier version count as the project's own and stay. */
export function oldFileLines(plan: Plan): string[] {
  const old = plan.from ? [] : plan.actions.filter((action) => action.kind === 'conflict' && payloadEntry({ path: action.path, sha256: '' }) && /\/joycraft-/.test(action.path));
  if (!old.length) return [];
  return [`${old.length} Joycraft skill and agent file(s) from another version are here, but ${MANIFEST_PATH} is not, so they stay as they are and this version's do not replace them. To replace them, move them out of the project, then run update.`];
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export interface ApplyResult { backup: string | null; written: string[]; removed: string[]; conflicts: string[] }

/** A user file the update writes with the install: Joycraft's block in AGENTS.md, or joycraft.yaml. */
export interface UserWrite { path: 'AGENTS.md' | 'joycraft.yaml'; text: string; block?: UserEdit['block'];
  /** The file the new text was made from; null when there was none. */
  from: string | null }

/** The new text of every user file the plan changes. Reads the files now: they belong to the user. */
function userWrites(plan: Plan, files: readonly UserWrite[]): (UserWrite | { path: string; text: string | Buffer; block?: undefined; from: string | Buffer | null })[] {
  const { root } = plan;
  const settings = new Map<string, string | null>(); const from = new Map<string, string | null>();
  const current = (path: string) => {
    if (settings.has(path)) return settings.get(path)!;
    from.set(path, readText(root, path));
    return from.get(path)!;
  };
  if (plan.guardAnswer === 'remove' && plan.guard?.settingsEntries) settings.set(GUARD_SETTINGS, withoutGuard(current(GUARD_SETTINGS)!));
  for (const change of plan.hooks.changes) {
    const text = current(change.path);
    if (change.kind === 'add') settings.set(change.path, withRouteHook(text, ROUTE_HOOK_TARGETS[change.host]!.command, change.path));
    else if (text !== null) settings.set(change.path, withoutRouteHook(text, change.path, change.keep));
  }
  const out: ReturnType<typeof userWrites> = [...settings].map(([path, text]) => ({ path, text: text!, from: from.get(path)! }));
  if (plan.gitignore.length) {
    // Appended as bytes, so a file in another encoding keeps every one of its own.
    const before = readBytes(root, '.gitignore');
    const ignore = before ?? Buffer.alloc(0);
    out.push({ path: '.gitignore', from: before, text: Buffer.concat([ignore, Buffer.from(`${ignore.length && ignore.at(-1) !== 10 ? '\n' : ''}${plan.gitignore.join('\n')}\n`)]) });
  }
  return [...out, ...files];
}

/** True when the user saved this file after the run read it. The new text was made from the old one, so writing it would lose that save. */
const savedSince = (root: string, { path, from }: { path: string; from: string | Buffer | null }): boolean => {
  const now = readBytes(root, path);
  return now === null || from === null ? now !== from : !now.equals(Buffer.from(from as string));
};

/**
 * Apply a plan in one recoverable step: every file the plan changes is copied to
 * the backup first and listed in a journal; the manifest is written last; the
 * journal is removed when the install is complete. `recoverInstall` undoes an
 * interrupted apply from that journal. The journal is claimed first, as an empty file, so of two
 * runs at one time the second stops before it writes anything.
 */
export function applyInstall(plan: Plan, { backupName = `update-${stamp()}`, files = [] as readonly UserWrite[] } = {}): ApplyResult {
  const { root } = plan;
  const stop = planStop(plan);
  if (stop) throw new Error(stop.message);
  if (!claimFile(root, JOURNAL_PATH)) throw new Error(`${INTERRUPTED}. This run changed nothing`);
  let start: ReturnType<typeof openJournal>;
  try {
    // Another run may have finished since the plan was made.
    if (!samePlan(planInstall(root, plan.hosts, { locked: plan.locked, promptHook: plan.promptHook }), plan)) throw new Error(CHANGED);
    start = openJournal(plan, backupName, files);
  } catch (error) { rmSync(join(root, JOURNAL_PATH), { force: true }); pruneFolders(root, JOURNAL_PATH); throw error; }
  const { backup, saved, writes, byPath, removeGuard, previousManifest } = start;
  try {
    const result = { backup: saved.length ? backup : null, ...writePlan(plan, writes, byPath, removeGuard, previousManifest) };
    rmSync(join(root, JOURNAL_PATH));
    return result;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !existsSync(join(root, JOURNAL_PATH))) {
      throw new Error(`Another Joycraft run changed this project at the same time and has finished. Check the result with: npx ${cliName()} doctor .`);
    }
    throw new Error(`${(error as Error).message.replace(/\.$/, '')}. Joycraft stopped partway. To put the files back, run: npx joycraft@${plan.to.joycraft} update . --recover`);
  }
}

/** Copy every file the plan changes to the backup, then write the journal: from there on, recovery can undo the run. */
function openJournal(plan: Plan, backupName: string, files: readonly UserWrite[]) {
  const { root } = plan;
  const byPath = new Map(filesForHosts(plan.hosts).map((file) => [file.path, file]));
  const previousManifest = readManifest(root);
  const backup = join(BACKUP_ROOT, backupName);
  const touched = plan.actions.filter((action) => action.kind !== 'conflict').map((action) => action.path);
  const removeGuard = plan.guardAnswer === 'remove' && plan.guard ? plan.guard : null;
  if (removeGuard) touched.push(...removeGuard.files);
  // Read every file first: a linked or unreadable one stops the run before any write.
  const writes = userWrites(plan, files);
  const held = writes.find((item) => plan.locked(item.path));
  if (held) throw new Error(`${held.path} is read-only (paths.readOnly in joycraft.yaml), and this run must change it. Nothing changed. Take ${plan.locked(held.path)} out of paths.readOnly, then run the command again`);
  const before = new Map<string, string | Buffer | null>([...[...touched, MANIFEST_PATH].map((path) => [path, readBytes(root, path)] as const), ...writes.map(({ path, from }) => [path, from] as const)]);
  const saved = [...before].filter(([, bytes]) => bytes !== null).map(([path]) => path);
  for (const path of saved) {
    // copyFileSync keeps the file mode, so a restored script stays executable.
    mkdirSync(dirname(inside(root, join(backup, 'files', path))), { recursive: true });
    copyFileSync(inside(root, path), inside(root, join(backup, 'files', path)));
  }
  if (saved.length) writeFile(root, join(backup, '.gitignore'), '*\n');
  // After the copies, so each copy has the bytes the plan read.
  if (writes.some((item) => savedSince(root, item))) throw new Error(CHANGED);
  const edits: UserEdit[] = writes.map(({ path, text, block, from }) => ({ path, before: from === null ? null : sha256(from), after: sha256(text), ...(block ? { block } : {}) }));
  const user = new Set(edits.map((edit) => edit.path));
  // What the install writes, so recovery can tell a later change from its own bytes.
  const wrote = Object.fromEntries(plan.actions.filter((action) => byPath.has(action.path) && action.kind !== 'conflict').map((action) => [action.path, sha256(byPath.get(action.path)!.bytes)]));
  writeFile(root, JOURNAL_PATH, `${JSON.stringify({ schemaVersion: 1, backup, saved: saved.filter((path) => !user.has(path)), created: touched.filter((path) => before.get(path) === null), edits, wrote }, null, 2)}\n`);
  return { backup, saved, writes, byPath, removeGuard, previousManifest };
}

function writePlan(plan: Plan, writes: ReturnType<typeof userWrites>, byPath: Map<string, ReturnType<typeof filesForHosts>[number]>, removeGuard: LegacyGuard | null, previousManifest: InstalledManifest | null): Omit<ApplyResult, 'backup'> {
  const { root } = plan;
  const written: string[] = []; const removed: string[] = [];
  for (const action of plan.actions) {
    if (action.kind === 'conflict') continue;
    if (action.kind === 'remove') { rmSync(inside(root, action.path)); pruneFolders(root, action.path); removed.push(action.path); continue; }
    writeFile(root, action.path, byPath.get(action.path)!.bytes);
    written.push(action.path);
  }
  if (removeGuard) {
    for (const path of removeGuard.files) { rmSync(inside(root, path)); removed.push(path); }
    for (const dir of ['.claude/hooks/joycraft', '.claude/hooks']) { try { rmdirSync(inside(root, dir)); } catch { break; } }
  }
  for (const item of writes) {
    if (savedSince(root, item)) throw new Error(`${item.path} was saved while Joycraft was working, so Joycraft did not write it: your version is still there`);
    writeFile(root, item.path, item.text);
  }
  const pin = readPin();
  const files = [...byPath.values()]
    .filter((file) => !plan.actions.some((action) => action.kind === 'conflict' && action.path === file.path))
    .map((file) => ({ path: file.path, sha256: sha256(file.bytes) }));
  const beta = betaRecord(previousManifest, plan.to.joycraft);
  const manifest: InstalledManifest = {
    schemaVersion: 1, joycraft: plan.to.joycraft, tag: pin.tag, sourceRevision: pin.commit,
    harness: plan.hosts.includes('claude') ? 'claude' : plan.hosts[0], hosts: plan.hosts, files,
    ...(plan.guardAnswer === 'keep' || (!plan.guard && previousManifest?.legacyGuard === 'kept') ? { legacyGuard: 'kept' as const } : {}),
    ...(plan.hooks.paths.length ? { routeHooks: plan.hooks.paths } : {}),
    ...(plan.hooks.empty ? { emptyHooks: plan.hooks.empty } : {}),
    ...(beta ? { beta } : {}),
  };
  writeFile(root, MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  return { written, removed, conflicts: plan.actions.filter((action) => action.kind === 'conflict').map((action) => action.path) };
}

// Restoring a backup also covers files the installer explicitly saved
// before editing them, such as the ignore list and an opted-in legacy guard.
function restoreTarget(path: string): boolean {
  return payloadEntry({ path, sha256: '' })
    || [MANIFEST_PATH, '.gitignore', GUARD_SETTINGS, ...GUARD_FILES, ...ROUTE_HOOK_PATHS].includes(path);
}

interface Journal { schemaVersion: 1; backup: string; saved: string[]; created: string[]; edits?: UserEdit[]; /** Hash of what the install writes at each payload path; 1.x journals have none. */ wrote?: Record<string, string> }

function checkRecovery(root: string, value: unknown): asserts value is Journal {
  const journal = value as Partial<Journal>;
  const invalid = () => new Error('Invalid update journal or backup. Review the interrupted update before recovery.');
  const hash = (item: unknown) => typeof item === 'string' && /^[0-9a-f]{64}$/.test(item);
  if (journal?.schemaVersion !== 1 || typeof journal.backup !== 'string'
    || !/^\.joycraft-backups\/(?:update-[\w.-]+|migrate-[\w.-]+\/install)$/.test(journal.backup.split(sep).join('/'))
    || !Array.isArray(journal.saved) || !Array.isArray(journal.created)
    // 1.x journals have no edits.
    || (journal.edits !== undefined && (!Array.isArray(journal.edits)
      || !journal.edits.every((edit) => USER_FILES.includes(edit?.path) && hash(edit.after) && (edit.before === null || hash(edit.before)))))) throw invalid();
  const edits = journal.edits ?? [];
  const paths = [...journal.saved, ...journal.created, ...edits.map((edit) => edit.path)];
  if (new Set(paths).size !== paths.length) throw invalid();
  // Evaluate every destination, including the last removal, before writing anything.
  for (const path of journal.saved) {
    if (!restoreTarget(path) || !readBytes(root, join(journal.backup, 'files', path))) throw invalid();
    readBytes(root, path);
  }
  for (const path of journal.created) {
    if (!payloadEntry({ path, sha256: '' })) throw invalid();
    readBytes(root, path);
  }
  for (const edit of edits) {
    readBytes(root, edit.path);
    if (edit.before === null) continue;
    const copy = readBytes(root, join(journal.backup, 'files', edit.path));
    if (!copy || sha256(copy) !== edit.before) throw invalid();
  }
  readBytes(root, MANIFEST_PATH);
}

export interface RecoverResult { restored: number; deleted: number; /** User files changed after the update: only Joycraft's part was taken out. */ kept: string[]; backup: string | null;
  /** Files whose bytes were neither the old ones nor known to be the update's: copied to `savedTo` before the old ones came back. */
  saved: string[];
  /** User files that recovery edited after a later change: `savedTo` has them as they were before that edit. */
  copied: string[]; savedTo: string | null }

/** Where recovery copies files before it changes them. */
export const recoveryCopies = (backup: string): string => join(backup, `before-recovery-${stamp()}`);

/** Undo an interrupted apply: restore every saved file, delete files it created and undo each edit of a user file. */
export function recoverInstall(dir: string): RecoverResult {
  const root = resolve(dir);
  const bytes = readBytes(root, JOURNAL_PATH);
  if (!bytes) return { restored: 0, deleted: 0, kept: [], backup: null, saved: [], copied: [], savedTo: null };
  if (!bytes.length) {
    // The run stopped before its first change: only the claim is there.
    rmSync(join(root, JOURNAL_PATH));
    pruneFolders(root, JOURNAL_PATH);
    return { restored: 0, deleted: 0, kept: [], backup: null, saved: [], copied: [], savedTo: null };
  }
  const journal: unknown = JSON.parse(bytes.toString('utf8'));
  checkRecovery(root, journal);
  const edits = journal.edits ?? [];
  removeTemps(root, [...journal.saved, ...journal.created, ...edits.map((edit) => edit.path), MANIFEST_PATH, JOURNAL_PATH]);
  // The user may have changed a file since the update stopped: no byte goes without a copy.
  const saved = [...journal.saved, ...journal.created].filter((path) => {
    const now = path === MANIFEST_PATH ? null : readBytes(root, path);
    if (!now || journal.wrote?.[path] === sha256(now)) return false;
    return !journal.saved.includes(path) || !now.equals(readBytes(root, join(journal.backup, 'files', path))!);
  }).sort((a, b) => Number(payloadEntry({ path: a, sha256: '' })) - Number(payloadEntry({ path: b, sha256: '' })));
  const folder = recoveryCopies(journal.backup);
  for (const path of saved) saveCopy(root, folder, path);
  for (const path of journal.saved) {
    // The interrupted update may have removed the folder too (the 0.7 guard's .claude/hooks/joycraft/).
    mkdirSync(dirname(inside(root, path)), { recursive: true });
    copyFileSync(inside(root, join(journal.backup, 'files', path)), inside(root, path));
  }
  for (const path of journal.created) rmSync(inside(root, path), { force: true });
  const copied: string[] = [];
  const kept = edits.filter((edit) => undoEdit(root, journal.backup, edit, () => { saveCopy(root, folder, edit.path); copied.push(edit.path); })).map((edit) => edit.path);
  if (!journal.saved.includes(MANIFEST_PATH)) rmSync(inside(root, MANIFEST_PATH), { force: true });
  rmSync(join(root, JOURNAL_PATH));
  const restored = edits.filter((edit) => edit.before !== null).length;
  return { restored: journal.saved.length + restored, deleted: journal.created.length + edits.length - restored, kept, backup: journal.backup, saved, copied, savedTo: saved.length || copied.length ? folder : null };
}

export interface DoctorResult { ok: boolean; installed: boolean; tag: string | null; missing: string[]; edited: string[];
  /** Files this version installs for these hosts that the install left out, because the project's own file was there. */
  notInstalled: string[];
  /** An update or migration stopped partway, or is running now. */
  interrupted: boolean }

/** Check the install against its manifest, and the manifest against the files its hosts need. Edited Joycraft files are reported, not failures. */
export function doctor(dir: string): DoctorResult {
  const root = resolve(dir);
  const manifest = readManifest(root);
  const pending = interrupted(root);
  if (!manifest) return { ok: false, installed: false, tag: null, missing: [], edited: [], notInstalled: [], interrupted: pending };
  const missing: string[] = []; const edited: string[] = [];
  for (const file of manifest.files) {
    const bytes = readBytes(root, file.path);
    if (!bytes) missing.push(file.path);
    else if (!matches(bytes, file.sha256)) edited.push(file.path);
  }
  // Another version installs other files, so only this version's own list is compared.
  const listed = new Set(manifest.files.map((file) => file.path));
  const notInstalled = manifest.joycraft !== packageVersion() ? [] : filesForHosts(recordedHosts(root) ?? [])
    .filter((file) => !listed.has(file.path) && !matches(readBytes(root, file.path) ?? Buffer.alloc(0), sha256(file.bytes))).map((file) => file.path);
  return { ok: !missing.length && !pending && !notInstalled.some(required), installed: true, tag: manifest.tag, missing, edited, notInstalled, interrupted: pending };
}

export function recordedHosts(dir: string): Host[] | null {
  const manifest = readManifest(resolve(dir));
  const hosts = manifest?.hosts?.filter((host): host is Host => (HOSTS as readonly string[]).includes(host));
  return hosts?.length ? hosts : null;
}

/** What the payload's `.joycraft/runtime/wiring.mjs` reports. */
export interface WiringFinding { check: string; path: string; detail: string; fix: string }
export interface WiringAdvice { check: string; path: string; detail: string; areas?: string[] }
export interface WiringResult { wired: boolean; findings: WiringFinding[]; advice: WiringAdvice[] }

/** The sentence a person gives the agent to wire the project up. */
export const WIRING_SENTENCE = "Set up Joycraft's context map";
const WIRING_MODULE = '.joycraft/runtime/wiring.mjs';

/**
 * Check whether the project's entry files (AGENTS.md, CLAUDE.md) carry Joycraft.
 * Report only: the check reads files and never writes AGENTS.md or CLAUDE.md.
 * It always runs the package's own payload copy, never code from the project.
 * `hosts` lets `--plan` check CLAUDE.md before anything records the hosts.
 * Returns null when the check cannot run, so it never blocks an install.
 */
export async function checkWiring(dir: string, { hosts }: { hosts?: readonly Host[] } = {}): Promise<WiringResult | null> {
  const root = resolve(dir);
  const path = join(payloadRoot(), WIRING_MODULE);
  if (!existsSync(path)) return null;
  try {
    const module = await import(pathToFileURL(path).href) as { checkWiring?: (root: string, options?: { hosts?: readonly string[] }) => { findings: WiringFinding[]; advice?: WiringAdvice[] } };
    if (typeof module.checkWiring !== 'function') return null;
    const result = module.checkWiring(root, hosts ? { hosts } : {});
    if (!result || !Array.isArray(result.findings)) return null;
    return { wired: result.findings.length === 0, findings: result.findings, advice: Array.isArray(result.advice) ? result.advice : [] };
  } catch { return null; }
}

/**
 * What `update` did (or, for a plan, will do) to Joycraft's block in AGENTS.md;
 * `lines` is the block's range before the update. `missing` lists the pages the new
 * block names that the project lacks. `ownerLines` lists the lines between the markers
 * that the installed version's block does not have and the update removes. Both are there only when not empty.
 */
export interface ManagedBlockResult { updated: boolean; backup: string | null; lines: [number, number] | null; missing?: string[]; ownerLines?: string[]; /** Why an old block was left alone. */ note?: string }

/** The plan's name for the backup folder: `update` names it by the time it runs. */
export const PLANNED_BACKUP = join(BACKUP_ROOT, 'update-<time>');

/**
 * Lines of the old block that are neither in the new block nor in the block of the
 * installed version. The project's own wiring.mjs holds that block as string literals;
 * it is read as text and never run. Without it, every line that goes is named.
 */
function ownerLinesOf(root: string, old: readonly string[], block: readonly string[]): string[] {
  let source = '';
  try { source = (readBytes(root, WIRING_MODULE)?.toString('utf8') ?? '').replace(/\\(['"`\\])/g, '$1'); } catch { /* name every line */ }
  const kept = new Set(block.map((line) => line.trim()));
  const written = (text: string) => ['\'', '"', '`'].some((quote) => source.includes(`${quote}${text}${quote}`) || source.includes(`- ${text}${quote}`));
  return old.map((line) => line.trim()).filter((line) => line && !kept.has(line) && !written(line.replace(/^- /, '')));
}

/**
 * The rewrite of the text between Joycraft's two markers in AGENTS.md when it is not
 * the package's block; `write` is null when there is nothing to do. Reads only: the
 * install writes the file with its other changes. Only that range changes; every other
 * byte stays, the line ending style included. Nothing happens with no AGENTS.md, no
 * markers, one marker, a marker in a code fence or a current block; loose older lines
 * stay for the agent.
 */
export async function planManagedBlock(dir: string): Promise<{ result: ManagedBlockResult; write: UserWrite | null }> {
  const none = { result: { updated: false, backup: null, lines: null }, write: null };
  const root = resolve(dir);
  let bytes: Buffer | null;
  try { bytes = readBytes(root, 'AGENTS.md'); } catch { return none; }
  const path = join(payloadRoot(), WIRING_MODULE);
  if (!bytes || !existsSync(path)) return none;
  let wiring: {
    managedState?: (text: string) => { state: string; range?: { open: number; close: number } };
    managedBlock?: string;
    missingBlockPages?: (root: string, text?: string) => { page: string }[];
  };
  try { wiring = await import(pathToFileURL(path).href); } catch { return none; }
  const { managedState, managedBlock } = wiring;
  if (!managedState || !managedBlock) return none;
  const text = bytes.toString('utf8');
  const blockState = managedState(text);
  if (blockState.state !== 'changed' || !blockState.range) return none;
  if (!Buffer.from(text).equals(bytes)) {
    return { ...none, result: { ...none.result, note: "AGENTS.md is not UTF-8 text, so Joycraft's block in it was left alone. Save the file as UTF-8, then run update again." } };
  }
  const { open, close } = blockState.range;
  const raw = text.split('\n');
  // The BOM belongs to the file, even when the block starts on line one.
  const start = open === 0 && text.startsWith('\uFEFF') ? 1 : raw.slice(0, open).reduce((sum, line) => sum + line.length + 1, 0);
  const closeStart = raw.slice(0, close).reduce((sum, line) => sum + line.length + 1, 0);
  const end = closeStart + raw[close].replace(/\r$/, '').length;
  const block = managedBlock.split('\n');
  const after = block.join(raw[open].endsWith('\r') ? '\r\n' : '\n');
  // Pages the new block names that the project lacks; Joycraft's own folder may not be there before a plan.
  let missing: string[] = [];
  try { missing = (wiring.missingBlockPages?.(root, managedBlock) ?? []).map((item) => item.page); } catch { /* no page check */ }
  const ownerLines = ownerLinesOf(root, raw.slice(open + 1, close), block);
  return {
    // The lines replaced now, not the new block's length: an older block can be longer.
    result: { updated: true, backup: PLANNED_BACKUP, lines: [open + 1, close + 1], ...(missing.length ? { missing } : {}), ...(ownerLines.length ? { ownerLines } : {}) },
    write: { path: 'AGENTS.md', from: text, text: `${text.slice(0, start)}${after}${text.slice(end)}`, block: { before: text.slice(start, end), after } },
  };
}

/** The line `update` prints for a rewritten block; none when nothing changed. */
export function formatManagedBlock(result: ManagedBlockResult | null, { planned = false } = {}): string[] {
  const indent = planned ? '  ' : '';
  if (result?.note) return [`${indent}${result.note}`];
  if (!result?.lines || !result.updated) return [];
  const pages = (result.missing ?? []).map((page) => `${indent}The new block names ${page}, which this project does not have: map that kind of page to the project's own page, or make it with a map row.`);
  const owner = result.ownerLines?.length ? [
    `${indent}${planned ? 'This removes' : 'This removed'} ${result.ownerLines.length} line(s) between Joycraft's markers that are not in the installed version's block:`,
    ...result.ownerLines.map((line) => `${indent}  ${line}`),
    `${indent}They stay in ${join(result.backup!, 'files', 'AGENTS.md')}. To keep a rule, put it in AGENTS.md outside the markers.`,
  ] : [];
  if (planned) return [`  Will update Joycraft's block in AGENTS.md (lines ${result.lines[0]}–${result.lines[1]}). The previous file goes to ${result.backup}/.`, ...owner, ...pages];
  return [`Updated Joycraft's block in AGENTS.md (lines ${result.lines[0]}–${result.lines[1]}). The previous file is in ${result.backup}/.`, ...owner, ...pages];
}

/** Plain-words lines for an unwired project; none when it is wired. */
export function formatWiring(wiring: WiringResult | null, indent = '', { planned = false, dir = '.' } = {}): string[] {
  if (!wiring) return [];
  const advice = wiring.advice.map((item) => `${indent}${item.areas?.length ? `Not mapped yet: ${item.areas.join(', ')}` : item.detail}`);
  if (wiring.wired) return advice;
  return [
    planned
      ? `${indent}After this install, the project's entry files will still need wiring up:`
      : `${indent}Joycraft is installed, but this project's entry files are not wired up yet:`,
    ...wiring.findings.map((finding) => `${indent}  - ${finding.detail}`),
    ...(!planned && wiring.findings.some((finding) => finding.check === 'loose-joycraft-lines')
      ? [`${indent}Agent that ran this command: replacing those loose lines with the output of \`${runtimeCommand(dir, 'entry-check.mjs')} block\` is part of the approved update. Do it now, then tell the user.`]
      : []),
    `${indent}Your agent does this. Give it this sentence:`,
    `${indent}  "${WIRING_SENTENCE}"`,
  ];
}
