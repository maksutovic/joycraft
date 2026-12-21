import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GUARD_FILES, detectGuard, withoutGuard, type GuardAnswer, type LegacyGuard } from './legacy-guard.js';
import { filesForHosts, HOST_LABELS, HOSTS, payloadRoot, readPin, sha256, type Host } from './payload.js';
import { dropCreatedRouteHook, planRouteHooks, ROUTE_HOOK_PATHS, ROUTE_HOOK_TARGETS, withoutRouteHook, withRouteHook, type HookPlan } from './route-hook.js';

export const MANIFEST_PATH = '.joycraft/installation.json';
export const JOURNAL_PATH = '.joycraft/local/update-journal.json';
export const BACKUP_ROOT = '.joycraft-backups';
const IGNORE_LINES = ['.joycraft/local/', '.joycraft-backups/'];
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
}

export function inside(root: string, path: string): string {
  const base = resolve(root);
  const full = resolve(base, path);
  if (full === base || !full.startsWith(base + sep)) throw new Error(`Path escapes the project: ${path}`);
  // A lexical prefix cannot tell whether a payload directory points back
  // into owner files. Check again on apply, including parents of new files.
  let current = base;
  for (const part of full.slice(base.length + 1).split(sep)) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break;
    if (entry.isSymbolicLink()) throw new Error(`Refusing symbolic link in install path: ${current.slice(base.length + 1)} (needed for ${path}). Replace the link with a real folder, or keep Joycraft 1.x with npx joycraft@1.14.3 update . --yes.`);
  }
  return full;
}

function readBytes(root: string, path: string): Buffer | null {
  const full = inside(root, path);
  try {
    const stat = lstatSync(full);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`Not a plain file: ${path}`);
    return readFileSync(full);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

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
  const manifest = JSON.parse(bytes.toString('utf8'));
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.files)) throw new Error(`Unsupported ${MANIFEST_PATH}; review it before updating`);
  return manifest as InstalledManifest;
}

/**
 * Record the running version in the manifest when an update changed no file.
 * The session-start update check reads this field; without it, a release that
 * changed no installed file leaves the old version there and the check keeps
 * offering an update that is already installed. `dryRun` only says whether it would write.
 */
export function recordVersion(root: string, version: string, { dryRun = false } = {}): boolean {
  const bytes = readBytes(root, MANIFEST_PATH);
  if (!bytes) return false;
  const manifest = JSON.parse(bytes.toString('utf8'));
  const files = manifest.files.filter(payloadEntry);
  if (manifest.joycraft === version && files.length === manifest.files.length) return false;
  if (dryRun) return true;
  manifest.files = files;
  writeFile(root, MANIFEST_PATH, `${JSON.stringify({ ...manifest, joycraft: version }, null, 2)}\n`);
  return true;
}

function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(join(payloadRoot(), '..', 'package.json'), 'utf8'));
  return String(pkg.version);
}

/**
 * The update rule: add what is missing, replace Joycraft files whose bytes match
 * the last install, back up an edited Joycraft file before replacing it, and
 * never replace a file Joycraft did not install (a conflict).
 */
export function planInstall(dir: string, hosts: readonly Host[]): Plan {
  const root = resolve(dir);
  if (!hosts.length) throw new Error('Choose at least one host');
  const pin = readPin();
  const installed = readManifest(root);
  const previous = new Map((installed?.files ?? []).filter(payloadEntry).map((file) => [file.path, file.sha256]));
  const wanted = filesForHosts(hosts);
  const actions: Action[] = [];
  let unchanged = 0;
  for (const file of wanted) {
    const current = readBytes(root, file.path);
    if (!current) actions.push({ kind: 'add', path: file.path });
    else if (current.equals(file.bytes)) unchanged += 1;
    else if (previous.get(file.path) === sha256(current)) actions.push({ kind: 'replace', path: file.path });
    else if (previous.has(file.path)) actions.push({ kind: 'replace-edited', path: file.path });
    else actions.push({ kind: 'conflict', path: file.path });
  }
  const keep = new Set(wanted.map((file) => file.path));
  for (const [path, hash] of previous) {
    if (keep.has(path)) continue;
    const current = readBytes(root, path);
    if (current) actions.push({ kind: 'remove', path, edited: sha256(current) !== hash });
  }
  const ignore = readBytes(root, '.gitignore')?.toString('utf8') ?? '';
  const present = new Set(ignore.split('\n').map((line) => line.trim()));
  const removedHosts = (installed?.hosts ?? []).filter((host) => (HOSTS as readonly string[]).includes(host) && !hosts.includes(host));
  const hooks = planRouteHooks((path) => readBytes(root, path)?.toString('utf8') ?? null, hosts, removedHosts, installed?.routeHooks);
  return {
    root, hosts: [...hosts],
    from: installed ? { tag: installed.tag, sourceRevision: installed.sourceRevision } : null,
    to: { tag: pin.tag, sourceRevision: pin.commit, joycraft: packageVersion() },
    actions, unchanged,
    gitignore: IGNORE_LINES.filter((line) => !present.has(line) && !present.has(`/${line}`)),
    guard: installed?.legacyGuard === 'kept' ? null : detectGuard(root),
    removedHosts, hooks,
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
  if (plan.gitignore.length) lines.push(`  .gitignore gains: ${plan.gitignore.join(' ')}`);
  if (plan.guard) lines.push(`  old 0.7 shell guard (.claude/hooks/joycraft/): you choose remove or keep`);
  for (const change of plan.hooks.changes) lines.push(change.kind === 'add'
    ? `  ${change.path} gains Joycraft's prompt hook: it names joycraft-entry when a request touches auth, payments, deployment, data or an external API`
    : `  ${change.path} loses Joycraft's prompt hook`);
  for (const item of plan.hooks.skipped) lines.push(`  ${item.path}: ${item.reason}`);
  for (const host of plan.removedHosts) lines.push(`  removes ${HOST_LABELS[host]} (${host}): --harness leaves it out, so its Joycraft files go`);
  return lines.join('\n');
}

function writeFile(root: string, path: string, bytes: Buffer | string): void {
  const full = inside(root, path);
  mkdirSync(dirname(full), { recursive: true });
  const temp = `${full}.joycraft-${process.pid}.tmp`;
  writeFileSync(temp, bytes, { flag: 'wx' });
  renameSync(temp, full);
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export interface ApplyResult { backup: string | null; written: string[]; removed: string[]; conflicts: string[] }

/**
 * Apply a plan in one recoverable step: every file the plan changes is copied to
 * the backup first and listed in a journal; the manifest is written last; the
 * journal is removed when the install is complete. `recoverInstall` undoes an
 * interrupted apply from that journal.
 */
export function applyInstall(plan: Plan, { backupName = `update-${stamp()}` } = {}): ApplyResult {
  const { root } = plan;
  if (existsSync(join(root, JOURNAL_PATH))) throw new Error('An interrupted Joycraft update is pending; run `joycraft update --recover` first');
  const byPath = new Map(filesForHosts(plan.hosts).map((file) => [file.path, file]));
  const previousManifest = readManifest(root);
  const backup = join(BACKUP_ROOT, backupName);
  const touched = plan.actions.filter((action) => action.kind !== 'conflict').map((action) => action.path);
  const removeGuard = plan.guardAnswer === 'remove' && plan.guard ? plan.guard : null;
  if (removeGuard) touched.push(...removeGuard.files, ...(removeGuard.settingsEntries ? [GUARD_SETTINGS] : []));
  for (const change of plan.hooks.changes) if (!touched.includes(change.path)) touched.push(change.path);
  const saved: string[] = [];
  for (const path of [...touched, MANIFEST_PATH, '.gitignore']) {
    const bytes = readBytes(root, path);
    if (bytes) {
      // copyFileSync keeps the file mode, so a restored script stays executable.
      mkdirSync(dirname(inside(root, join(backup, 'files', path))), { recursive: true });
      copyFileSync(inside(root, path), inside(root, join(backup, 'files', path)));
      saved.push(path);
    }
  }
  if (saved.length) writeFile(root, join(backup, '.gitignore'), '*\n');
  // A settings file the prompt hook creates is listed apart: recovery takes out only Joycraft's entry.
  const created = touched.filter((path) => !saved.includes(path));
  const hookCreated = created.filter((path) => ROUTE_HOOK_PATHS.includes(path));
  writeFile(root, JOURNAL_PATH, `${JSON.stringify({ schemaVersion: 1, backup, saved, created: created.filter((path) => !hookCreated.includes(path)), ...(hookCreated.length ? { hookCreated } : {}) }, null, 2)}\n`);
  const written: string[] = []; const removed: string[] = [];
  for (const action of plan.actions) {
    if (action.kind === 'conflict') continue;
    if (action.kind === 'remove') { rmSync(inside(root, action.path)); removed.push(action.path); continue; }
    writeFile(root, action.path, byPath.get(action.path)!.bytes);
    written.push(action.path);
  }
  if (removeGuard) {
    for (const path of removeGuard.files) { rmSync(inside(root, path)); removed.push(path); }
    if (removeGuard.settingsEntries) writeFile(root, GUARD_SETTINGS, withoutGuard(readBytes(root, GUARD_SETTINGS)!.toString('utf8')));
    for (const dir of ['.claude/hooks/joycraft', '.claude/hooks']) { try { rmdirSync(inside(root, dir)); } catch { break; } }
  }
  // The settings file is the user's: read it now and change only Joycraft's entry.
  for (const change of plan.hooks.changes) {
    const text = readBytes(root, change.path)?.toString('utf8') ?? null;
    if (change.kind === 'add') writeFile(root, change.path, withRouteHook(text, ROUTE_HOOK_TARGETS[change.host]!.command, change.path));
    else if (text !== null) writeFile(root, change.path, withoutRouteHook(text, change.path));
  }
  if (plan.gitignore.length) {
    const ignore = readBytes(root, '.gitignore')?.toString('utf8') ?? '';
    writeFile(root, '.gitignore', `${ignore}${ignore && !ignore.endsWith('\n') ? '\n' : ''}${plan.gitignore.join('\n')}\n`);
  }
  const pin = readPin();
  const files = [...byPath.values()]
    .filter((file) => !plan.actions.some((action) => action.kind === 'conflict' && action.path === file.path))
    .map((file) => ({ path: file.path, sha256: sha256(file.bytes) }));
  const manifest: InstalledManifest = {
    schemaVersion: 1, joycraft: plan.to.joycraft, tag: pin.tag, sourceRevision: pin.commit,
    harness: plan.hosts.includes('claude') ? 'claude' : plan.hosts[0], hosts: plan.hosts, files,
    ...(plan.guardAnswer === 'keep' || (!plan.guard && previousManifest?.legacyGuard === 'kept') ? { legacyGuard: 'kept' as const } : {}),
    ...(plan.hooks.paths.length ? { routeHooks: plan.hooks.paths } : {}),
  };
  writeFile(root, MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  rmSync(join(root, JOURNAL_PATH));
  return { backup: saved.length ? backup : null, written, removed, conflicts: plan.actions.filter((action) => action.kind === 'conflict').map((action) => action.path) };
}

// Restoring a backup also covers files the installer explicitly saved
// before editing them, such as the ignore list and an opted-in legacy guard.
export function restoreTarget(path: string): boolean {
  return payloadEntry({ path, sha256: '' })
    || [MANIFEST_PATH, '.gitignore', GUARD_SETTINGS, ...GUARD_FILES, ...ROUTE_HOOK_PATHS].includes(path);
}

function checkRecovery(root: string, value: unknown): asserts value is {
  schemaVersion: 1; backup: string; saved: string[]; created: string[]; hookCreated?: string[];
} {
  const journal = value as Partial<{ schemaVersion: number; backup: string; saved: string[]; created: string[]; hookCreated: string[] }>;
  const invalid = () => new Error('Invalid update journal or backup. Review the interrupted update before recovery.');
  if (journal?.schemaVersion !== 1 || typeof journal.backup !== 'string'
    || !/^\.joycraft-backups\/(?:update-[\w.-]+|migrate-[\w.-]+\/install)$/.test(journal.backup.split(sep).join('/'))
    || !Array.isArray(journal.saved) || !Array.isArray(journal.created)
    || (journal.hookCreated !== undefined && (!Array.isArray(journal.hookCreated) || journal.hookCreated.some((path) => !ROUTE_HOOK_PATHS.includes(path))))) throw invalid();
  const paths = [...journal.saved, ...journal.created, ...(journal.hookCreated ?? [])];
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
  readBytes(root, MANIFEST_PATH);
}

/** Undo an interrupted apply: restore every saved file and delete files it created. */
export function recoverInstall(dir: string): { restored: number; deleted: number } {
  const root = resolve(dir);
  const bytes = readBytes(root, JOURNAL_PATH);
  if (!bytes) return { restored: 0, deleted: 0 };
  const journal: unknown = JSON.parse(bytes.toString('utf8'));
  checkRecovery(root, journal);
  for (const path of journal.saved) {
    // The interrupted update may have removed the folder too (the 0.7 guard's .claude/hooks/joycraft/).
    mkdirSync(dirname(inside(root, path)), { recursive: true });
    copyFileSync(inside(root, join(journal.backup, 'files', path)), inside(root, path));
  }
  for (const path of journal.created) rmSync(inside(root, path), { force: true });
  for (const path of journal.hookCreated ?? []) dropCreatedRouteHook(inside(root, path), path);
  if (!journal.saved.includes(MANIFEST_PATH)) rmSync(inside(root, MANIFEST_PATH), { force: true });
  rmSync(join(root, JOURNAL_PATH));
  return { restored: journal.saved.length, deleted: journal.created.length + (journal.hookCreated?.length ?? 0) };
}

export interface DoctorResult { ok: boolean; installed: boolean; tag: string | null; missing: string[]; edited: string[] }

/** Check the install against its manifest. Edited Joycraft files are reported, not failures. */
export function doctor(dir: string): DoctorResult {
  const root = resolve(dir);
  const manifest = readManifest(root);
  if (!manifest) return { ok: false, installed: false, tag: null, missing: [], edited: [] };
  const missing: string[] = []; const edited: string[] = [];
  for (const file of manifest.files) {
    const bytes = readBytes(root, file.path);
    if (!bytes) missing.push(file.path);
    else if (sha256(bytes) !== file.sha256) edited.push(file.path);
  }
  const pending = existsSync(join(root, JOURNAL_PATH));
  return { ok: !missing.length && !pending, installed: true, tag: manifest.tag, missing, edited };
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
 * `lines` is the block's new range. `missing` lists the pages the new block names
 * that the project lacks; it is there only when there are some.
 */
export interface ManagedBlockResult { updated: boolean; backup: string | null; lines: [number, number] | null; missing?: string[] }

/** The plan's name for the backup folder: `update` names it by the time it runs. */
export const PLANNED_BACKUP = join(BACKUP_ROOT, 'update-<time>');

/**
 * Rewrite the text between Joycraft's two markers in AGENTS.md when it is not
 * the package's block. Only that range changes; every other byte stays, the
 * line ending style included. Nothing happens with no AGENTS.md, no markers, one
 * marker, a marker in a code fence or a current block; loose older lines stay
 * for the agent. The previous file goes to `backup` (a new update folder when
 * none is given). `dryRun` reports what the update will do (`updated` and the
 * backup folder, `PLANNED_BACKUP` when none is given) and writes nothing. It
 * compares the project's block with the package's block, the one `update` writes.
 */
export async function refreshManagedBlock(dir: string, { backup, dryRun = false }: { backup?: string | null; dryRun?: boolean } = {}): Promise<ManagedBlockResult> {
  const none: ManagedBlockResult = { updated: false, backup: null, lines: null };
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
  if (!Buffer.from(text).equals(bytes)) return none;
  const blockState = managedState(text);
  if (blockState.state !== 'changed' || !blockState.range) return none;
  const { open, close } = blockState.range;
  const raw = text.split('\n');
  // The BOM belongs to the file, even when the block starts on line one.
  const start = open === 0 && text.startsWith('\uFEFF') ? 1 : raw.slice(0, open).reduce((sum, line) => sum + line.length + 1, 0);
  const closeStart = raw.slice(0, close).reduce((sum, line) => sum + line.length + 1, 0);
  const end = closeStart + raw[close].replace(/\r$/, '').length;
  const eol = raw[open].endsWith('\r') ? '\r\n' : '\n';
  const block = managedBlock.split('\n');
  // The lines replaced now, not the new block's length: an older block can be longer.
  const lines: [number, number] = [open + 1, close + 1];
  // Pages the new block names that the project lacks; Joycraft's own folder may not be there before a plan.
  let missing: string[] = [];
  try { missing = (wiring.missingBlockPages?.(root, managedBlock) ?? []).map((item) => item.page); } catch { /* no page check */ }
  const extra = missing.length ? { missing } : {};
  if (dryRun) return { updated: true, backup: backup ?? PLANNED_BACKUP, lines, ...extra };
  const folder = backup ?? join(BACKUP_ROOT, `update-${stamp()}`);
  mkdirSync(inside(root, join(folder, 'files')), { recursive: true });
  copyFileSync(inside(root, 'AGENTS.md'), inside(root, join(folder, 'files', 'AGENTS.md')));
  if (!existsSync(inside(root, join(folder, '.gitignore')))) writeFile(root, join(folder, '.gitignore'), '*\n');
  writeFile(root, 'AGENTS.md', `${text.slice(0, start)}${block.join(eol)}${text.slice(end)}`);
  return { updated: true, backup: folder, lines, ...extra };
}

/** The line `update` prints for a rewritten block; none when nothing changed. */
export function formatManagedBlock(result: ManagedBlockResult | null, { planned = false } = {}): string[] {
  if (!result?.lines || !result.updated) return [];
  const indent = planned ? '  ' : '';
  const pages = (result.missing ?? []).map((page) => `${indent}The new block names ${page}, which this project does not have: map that kind of page to the project's own page, or make it with a map row.`);
  if (planned) return [`  Will update Joycraft's block in AGENTS.md (lines ${result.lines[0]}–${result.lines[1]}). The previous file goes to ${result.backup}/.`, ...pages];
  return [`Updated Joycraft's block in AGENTS.md (lines ${result.lines[0]}–${result.lines[1]}). The previous file is in ${result.backup}/.`, ...pages];
}

/** Plain-words lines for an unwired project; none when it is wired. */
export function formatWiring(wiring: WiringResult | null, indent = '', { planned = false } = {}): string[] {
  if (!wiring) return [];
  const advice = wiring.advice.map((item) => `${indent}Not mapped yet: ${item.areas?.length ? item.areas.join(', ') : item.detail}`);
  if (wiring.wired) return advice;
  return [
    planned
      ? `${indent}After this install, the project's entry files will still need wiring up:`
      : `${indent}Joycraft is installed, but this project's entry files are not wired up yet:`,
    ...wiring.findings.map((finding) => `${indent}  - ${finding.detail}`),
    ...(!planned && wiring.findings.some((finding) => finding.check === 'loose-joycraft-lines')
      ? [`${indent}Agent that ran this command: replacing those loose lines with the output of \`node .joycraft/runtime/entry-check.mjs block\` is part of the approved update. Do it now, then tell the user.`]
      : []),
    `${indent}Only update refreshes a single marked block in AGENTS.md. Your agent handles other wiring. Give your agent this sentence:`,
    `${indent}  "${WIRING_SENTENCE}"`,
  ];
}
