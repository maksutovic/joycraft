import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import installInventory from './data/install-inventory.json';
import { claimFile, inside, readText, removeTemps, writeFile, type Locked } from './files.js';
import { applyInstall, BACKUP_ROOT, CHANGED, formatPlan, INTERRUPTED, JOURNAL_PATH, MIGRATE_JOURNAL, planInstall, planStop, readManifest, recoverInstall, recoveryCopies, type ApplyResult, type Plan, type PlanStop } from './install-v1.js';
import { withoutGuard, withOldHooks, type GuardAnswer, type LegacyGuard } from './legacy-guard.js';
import { quoted } from './layout.js';
import { cliName, sha256, type Host } from './payload.js';
import { saveCopy } from './user-files.js';
import { emptyContainer, withoutHook, withoutRouteHook, type EmptyContainer } from './route-hook.js';

export { MIGRATE_JOURNAL };
export const GUIDE_URL = 'https://github.com/maksutovic/joycraft/blob/main/docs/migrating-from-0.7.md';
export const STAY_COMMAND = 'npx joycraft@0.7.17 update';

// Folders a 0.7 install wrote Joycraft-owned files into.
const ownedRoots = [/^\.(claude|agents|pi|github|omp|codex)\/skills\/joycraft-[^/]+\//, /^\.(pi|omp)\/(extensions|scripts)\/joycraft[^/]*/,
  /^\.claude\/hooks\/joycraft-version-check\.mjs$/, /^docs\/templates\//, /^docs\/\.joycraft\/(check\.mjs|manifest\.json|state\.json|telemetry\.json)$/,
  /^\.claude\/\.joycraft\/state\.json$/];
// Bookkeeping of the old installer itself: archived, never asked about.
const bookkeeping = /^(docs\/\.joycraft\/(check\.mjs|manifest\.json|state\.json|telemetry\.json)|\.claude\/\.joycraft\/state\.json)$/;
// Project knowledge and settings stay exactly where they are. The 0.7 shell
// guard stays too unless the owner answers remove (src/legacy-guard.ts).
export const KEPT = ['AGENTS.md', 'CLAUDE.md', 'docs/context/', 'docs/features/', 'docs/.joycraft/local/', '.claude/settings.json'];
const LEGACY_ONLY_SKILLS = ['add-context', 'add-fact', 'bugfix', 'collaborative-setup', 'decide', 'design', 'gather-context', 'harden', 'implement-feature',
  'implement-level5', 'interview', 'lockdown', 'new-feature', 'optimize', 'research', 'setup', 'spec-done', 'tune'];

// Every file each published 0.7.x release writes, by path (scripts/build-install-inventory.mjs).
const knownHashes = (): { files: Record<string, string[]> } => installInventory;

function walk(root: string, dir = ''): string[] {
  let names: string[];
  try { names = readdirSync(join(root, dir)); } catch { return []; }
  return names.sort().flatMap((name) => {
    const rel = dir ? `${dir}/${name}` : name;
    if (rel === '.git' || rel === 'node_modules' || rel === BACKUP_ROOT) return [];
    const stat = lstatSync(join(root, rel));
    if (stat.isSymbolicLink()) return [];
    return stat.isDirectory() ? walk(root, rel) : [rel];
  });
}

const readJson = (root: string, path: string): any => {
  try { return JSON.parse(readFileSync(join(root, path), 'utf8')); } catch { return null; }
};

export interface Legacy {
  version: string | null;
  hosts: Host[];
  signals: string[];
}

/** A 0.7 install: its state or manifest, its version-check hook, or a 0.7-only skill. */
export function detectLegacy(dir: string): Legacy | null {
  const root = resolve(dir);
  const signals: string[] = [];
  const manifest = readJson(root, 'docs/.joycraft/manifest.json');
  const state = readJson(root, 'docs/.joycraft/state.json') ?? readJson(root, '.claude/.joycraft/state.json');
  if (manifest) signals.push('docs/.joycraft/manifest.json');
  if (state) signals.push('0.7 state.json');
  if (existsSync(join(root, '.claude/hooks/joycraft-version-check.mjs'))) signals.push('.claude/hooks/joycraft-version-check.mjs');
  for (const tree of ['.claude', '.agents', '.pi', '.github', '.omp']) {
    for (const name of LEGACY_ONLY_SKILLS) if (existsSync(join(root, tree, 'skills', `joycraft-${name}`))) { signals.push(`${tree}/skills (0.7 skills)`); break; }
  }
  if (!signals.length) return null;
  const hosts = ((manifest?.harnesses ?? state?.harnesses ?? ['claude']) as string[])
    .map((name) => (name === 'github-copilot' ? 'copilot' : name === 'agy' ? 'antigravity' : name))
    .filter((name): name is Host => ['claude', 'codex', 'pi', 'omp', 'copilot', 'opencode', 'antigravity'].includes(name));
  return { version: manifest?.targetVersion ?? state?.version ?? null, hosts: hosts.length ? hosts : ['claude'], signals: [...new Set(signals)] };
}

export interface LegacyPlan {
  legacy: Legacy;
  archive: string[];
  /** Changed 0.7 files the owner keeps in place or archives. */
  customized: string[];
  /** Changed 0.7 files where this version installs its own file: always archived. */
  replaced: string[];
  kept: string[];
  install: Plan;
  settings: { versionHookRemoved: number; safeguardResolved: number } | null;
  /** The 0.7 shell guard; the owner chooses remove or keep. */
  guard: LegacyGuard | null;
}

function isKnown(path: string, bytes: Buffer, manifest: any, state: any): boolean {
  if (bookkeeping.test(path)) return true;
  const hash = sha256(bytes);
  if (knownHashes().files[path]?.includes(hash)) return true;
  if (manifest?.files?.[path]?.vendorHash === hash) return true;
  const recorded = state?.files?.[path];
  return typeof recorded === 'string' && recorded.length >= 12 && hash.startsWith(recorded);
}

function migratedSettings(text: string): { text: string; versionHookRemoved: number; safeguardResolved: number } {
  const settings = JSON.parse(text.replace(/^\uFEFF/, ''));
  let versionHookRemoved = 0; let safeguardResolved = 0;
  for (const [event, groups] of Object.entries<any>(settings.hooks ?? {})) {
    if (!Array.isArray(groups)) continue;
    settings.hooks[event] = groups.map((group) => ({
      ...group,
      hooks: (group.hooks ?? []).filter((hook: any) => {
        const drop = typeof hook?.command === 'string' && hook.command.includes('joycraft-version-check.mjs');
        if (drop) versionHookRemoved += 1;
        return !drop;
      }).map((hook: any) => {
        // A relative safeguard path exits 127 from a subdirectory or worktree.
        const match = typeof hook?.command === 'string' && /^(?:\.\/)?(\.claude\/hooks\/joycraft\/[\w.-]+)$/.exec(hook.command.trim());
        if (!match) return hook;
        safeguardResolved += 1;
        return { ...hook, command: `"$CLAUDE_PROJECT_DIR"/${match[1]}` };
      }),
    })).filter((group) => group.hooks.length);
    if (!settings.hooks[event].length) delete settings.hooks[event];
  }
  return { text: `${text.startsWith('\uFEFF') ? '\uFEFF' : ''}${JSON.stringify(settings, null, 2)}\n`, versionHookRemoved, safeguardResolved };
}

const SETTINGS = '.claude/settings.json';
/** The command gate.mjs writes for its Stop hook (its `hookCommand`; a test keeps the two equal). */
export const GATE_HOOK_COMMAND = 'node "$CLAUDE_PROJECT_DIR"/.joycraft/runtime/gate.mjs check --root "$CLAUDE_PROJECT_DIR"';

/** Settings text without the hooks Joycraft adds: the prompt hook and the gate's Stop hook. */
const withoutJoycraftHooks = (text: string, path = SETTINGS, keep?: EmptyContainer): string =>
  withoutHook(withoutRouteHook(text, path, keep), 'Stop', (hook) => hook?.type === 'command' && hook.command === GATE_HOOK_COMMAND, path);

/** True when `now` differs from the settings before the migration only by what Joycraft changed, so the old file can come back whole. */
function onlyJoycraftChanged(now: string, original: string): boolean {
  try {
    const plain = (text: string) => JSON.stringify(JSON.parse(text.replace(/^\uFEFF/, '')));
    const bare = plain(withoutJoycraftHooks(now, SETTINGS, emptyContainer(original)));
    const migrated = migratedSettings(original).text;
    return [original, migrated, withoutGuard(original), withoutGuard(migrated)].some((text) => plain(text) === bare);
  } catch { return false; }
}

/** What a migration would do. Reads only. */
export function planLegacy(dir: string, hosts?: readonly Host[], { locked = (() => null) as Locked } = {}): LegacyPlan {
  const root = resolve(dir);
  const legacy = detectLegacy(root);
  if (!legacy) throw new Error('No Joycraft 0.7 install found');
  const manifest = readJson(root, 'docs/.joycraft/manifest.json');
  const state = readJson(root, 'docs/.joycraft/state.json') ?? readJson(root, '.claude/.joycraft/state.json');
  const archive: string[] = []; const customized: string[] = [];
  for (const path of walk(root)) {
    if (!ownedRoots.some((pattern) => pattern.test(path))) continue;
    (isKnown(path, readFileSync(join(root, path)), manifest, state) ? archive : customized).push(path);
  }
  const kept = walk(root).filter((path) => KEPT.some((entry) => (entry.endsWith('/') ? path.startsWith(entry) : path === entry)));
  const settingsText = existsSync(join(root, '.claude/settings.json')) ? readFileSync(join(root, '.claude/settings.json'), 'utf8') : null;
  let settings: LegacyPlan['settings'] = null;
  if (settingsText) {
    try { const next = migratedSettings(settingsText); if (next.versionHookRemoved || next.safeguardResolved) settings = { versionHookRemoved: next.versionHookRemoved, safeguardResolved: next.safeguardResolved }; }
    catch { throw new Error('.claude/settings.json is not valid JSON; fix it before migrating'); }
    // The migration edits this file, so one it cannot edit is refused now, not after files moved.
    if (settings) readText(root, SETTINGS);
    if (settings && locked(SETTINGS)) throw new Error(`${SETTINGS} is in a read-only folder (paths.readOnly in joycraft.yaml), and it holds hooks of Joycraft 0.7. Take the folder out of paths.readOnly for the migration`);
  }
  // Plan the 1.0 install as if the 0.7 files were already archived.
  const install = planInstall(root, hosts?.length ? hosts : legacy.hosts, { locked });
  const moving = new Set(archive.concat(customized));
  install.actions = install.actions.map((action) => (action.kind === 'conflict' && moving.has(action.path) ? { kind: 'add', path: action.path } : action));
  const taken = new Set(install.actions.map((action) => action.path));
  return { legacy, archive, customized: customized.filter((path) => !taken.has(path)), replaced: customized.filter((path) => taken.has(path)), kept, install, settings, guard: install.guard };
}

/** Why this migration cannot run; null when it can. It moves the 0.7 files, so they may not be in a read-only folder either. */
export const legacyStop = (plan: LegacyPlan, guardAnswer?: GuardAnswer): PlanStop | null =>
  planStop({ ...plan.install, guardAnswer }, [...plan.archive, ...plan.replaced, ...plan.customized]);

export function formatLegacyPlan(plan: LegacyPlan, nextStep = true, dir = '.'): string {
  const target = dir === '.' ? '' : ` ${quoted(dir)}`;
  const lines = [
    `Joycraft ${plan.legacy.version ?? '0.7'} found (${plan.legacy.signals.join(', ')}). Nothing has changed.`,
    '',
    `Archive to ${BACKUP_ROOT}/ (untouched 0.7 files): ${plan.archive.length}`,
    ...(plan.replaced.length ? [`Archive there with your changes, because this version installs its own file in the same place: ${plan.replaced.length}`, ...plan.replaced.map((path) => `  ${path}`)] : []),
    `Customized 0.7 files (you choose keep or archive; never lost): ${plan.customized.length}`,
    ...plan.customized.map((path) => `  ${path}`),
    `Kept as they are: ${plan.kept.length} (AGENTS.md, CLAUDE.md, docs/context/, docs/features/, your settings)`,
    ...(plan.guard ? [`Old 0.7 shell guard (.claude/hooks/joycraft/): you choose remove (backed up) or keep${plan.guard.changed ? '; it has your changes' : ''}`] : []),
    ...(plan.settings ? [`.claude/settings.json: remove ${plan.settings.versionHookRemoved} 0.7 version-check hook(s); resolve ${plan.settings.safeguardResolved} safeguard path(s) from the project root`] : []),
    `Install Joycraft: ${formatPlan(plan.install).split('\n').slice(1).filter((line) => !line.includes('shell guard')).join(' ').trim()}`,
    `This move is one way: no command goes back to 0.7. The old files stay in ${BACKUP_ROOT}/.`,
  ];
  if (nextStep) {
    lines.push('', 'Choose one:',
      `  Migrate:   npx ${cliName()} update --migrate${target}   (add --keep-custom or --archive-custom to skip the questions)`,
      `  Stay:      ${STAY_COMMAND}${target}`,
      `  Read:      ${GUIDE_URL}`);
  }
  return lines.join('\n');
}

function move(root: string, from: string, to: string): void {
  mkdirSync(dirname(inside(root, to)), { recursive: true });
  renameSync(inside(root, from), inside(root, to));
}

function pruneEmpty(root: string, path: string, stop = new Set(['.claude', '.agents', '.pi', '.github', '.omp', '.codex', 'docs', '.joycraft'])): void {
  for (let dir = dirname(path); dir !== '.' && !stop.has(dir); dir = dirname(dir)) {
    try { rmdirSync(inside(root, dir)); } catch { return; }
  }
}

export interface MigrationResult { backup: string; archived: string[]; keptCustom: string[]; install: ApplyResult }

/** What two plans of one migration must have in common. */
const sameLegacyPlan = (a: LegacyPlan, b: LegacyPlan): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Migrate in one recoverable step. The journal is claimed first, as an empty file, so a second
 * migration at the same time stops before it writes. It lists every move before it happens;
 * `recoverLegacy` puts an interrupted migration back. Files are moved, never
 * deleted; the 1.0 manifest is written last.
 */
export function migrateLegacy(plan: LegacyPlan, { keep = [] as string[], guardAnswer = undefined as GuardAnswer | undefined, stamp = new Date().toISOString().replace(/[:.]/g, '-') } = {}): MigrationResult {
  const root = plan.install.root;
  const stop = legacyStop(plan, guardAnswer);
  if (stop) throw new Error(stop.message);
  const keptCustom = plan.customized.filter((path) => keep.includes(path));
  const moves = [...plan.archive, ...plan.replaced, ...plan.customized.filter((path) => !keptCustom.includes(path))]
    .map((path) => ({ from: path, to: join(BACKUP_ROOT, `migrate-${stamp}`, 'archive', path) }));
  const backup = join(BACKUP_ROOT, `migrate-${stamp}`);
  const settingsBackup = plan.settings ? join(backup, 'files', '.claude/settings.json') : null;
  // Check every path before the first write: a linked folder stops here, with nothing moved.
  for (const path of [MIGRATE_JOURNAL, backup, ...moves.flatMap(({ from, to }) => [from, to]),
    ...(settingsBackup || (guardAnswer === 'remove' && plan.guard?.settingsEntries) ? [SETTINGS] : [])]) inside(root, path);
  if (!claimFile(root, MIGRATE_JOURNAL)) throw new Error(`${INTERRUPTED}. This run changed nothing`);
  try {
    // The project may have changed since the plan was made; another run may even have migrated it.
    if (!detectLegacy(root) || !sameLegacyPlan(planLegacy(root, plan.install.hosts, { locked: plan.install.locked }), plan)) throw new Error(CHANGED);
    writeFile(root, join(backup, '.gitignore'), '*\n');
    writeFile(root, MIGRATE_JOURNAL, `${JSON.stringify({ schemaVersion: 1, backup, moves, settingsBackup }, null, 2)}\n`);
  } catch (error) { rmSync(join(root, MIGRATE_JOURNAL), { force: true }); pruneEmpty(root, MIGRATE_JOURNAL, new Set()); throw error; }
  try {
    if (settingsBackup) {
      const original = readFileSync(join(root, SETTINGS), 'utf8');
      mkdirSync(dirname(join(root, settingsBackup)), { recursive: true });
      copyFileSync(join(root, SETTINGS), join(root, settingsBackup));
      writeFile(root, SETTINGS, migratedSettings(original).text);
    }
    for (const { from, to } of moves) { move(root, from, to); pruneEmpty(root, from); }
    const fresh = planInstall(root, plan.install.hosts, { locked: plan.install.locked });
    fresh.guardAnswer = guardAnswer;
    const result = applyInstall(fresh, { backupName: `migrate-${stamp}/install` });
    rmSync(join(root, MIGRATE_JOURNAL));
    return { backup, archived: moves.map((item) => item.from), keptCustom, install: result };
  } catch (error) {
    const message = (error as Error).message;
    if (message.includes('--recover')) throw error;
    throw new Error(`${message === CHANGED ? 'The project changed during the migration' : message.replace(/\.$/, '')}. The migration stopped partway. To put the files back, run: npx joycraft@${plan.install.to.joycraft} update . --recover`);
  }
}

/** Only restore files that the old installer could have archived, from this exact backup. */
function checkMigrationPaths(root: string, backup: string, record: {
  moves: { from: string; to: string }[]; settingsBackup: string | null;
}): void {
  const invalid = () => new Error('Invalid migration paths. Review the migration backup before restoring files.');
  if (typeof backup !== 'string' || !/^\.joycraft-backups\/migrate-[\w.-]+$/.test(backup.split(sep).join('/'))
    || !Array.isArray(record.moves)) throw invalid();
  const seen = new Set<string>();
  for (const { from, to } of record.moves) {
    if (typeof from !== 'string' || from.includes('\\') || from.split('/').some(part => !part || part === '..' || part === '.')
      || !ownedRoots.some(pattern => pattern.test(from)) || seen.has(from)
      || to !== join(backup, 'archive', from)) throw invalid();
    seen.add(from);
    inside(root, from);
    const archived = lstatSync(inside(root, to), { throwIfNoEntry: false });
    if (archived && !archived.isFile()) throw invalid();
  }
  if (record.settingsBackup !== null) {
    if (record.settingsBackup !== join(backup, 'files', '.claude/settings.json')) throw invalid();
    inside(root, record.settingsBackup);
    inside(root, '.claude/settings.json');
  }
}

export interface LegacyRecovery {
  /** The migration was complete and only its journal was left: nothing was put back. */
  finished: boolean;
  /** User files with later changes, which stay. */
  kept: string[];
  /** Archived 0.7 files that did not come back, because another file is in their place. */
  blocked: string[];
  saved: string[]; copied: string[]; savedTo: string | null;
}

/** The paths that `--recover` would write, move or delete, from both journals. */
export function recoveryPaths(dir: string): string[] {
  const root = resolve(dir);
  const update = readJson(root, JOURNAL_PATH);
  // With the install record written, only the migration journal is left to delete.
  if (!update && readManifest(root)) return [];
  const migration = readJson(root, MIGRATE_JOURNAL);
  const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
  return [...new Set([...list(update?.saved), ...list(update?.created), ...list(update?.edits).map((edit) => edit?.path), ...list(migration?.moves).map((item) => item?.from),
    ...(migration?.settingsBackup ? [SETTINGS] : [])])].filter((path) => typeof path === 'string');
}

/** Put an interrupted migration back to the tree it started from; null when none is pending. */
export function recoverLegacy(dir: string): LegacyRecovery | null {
  const root = resolve(dir);
  const file = inside(root, MIGRATE_JOURNAL);
  if (!existsSync(file)) return null;
  if (!lstatSync(file).size) {
    // The migration stopped before its first change: only the claim is there.
    rmSync(file);
    pruneEmpty(root, MIGRATE_JOURNAL, new Set());
    return null;
  }
  const journal = JSON.parse(readFileSync(file, 'utf8'));
  if (journal?.schemaVersion !== 1) throw new Error('Invalid migration journal');
  checkMigrationPaths(root, journal.backup, journal);
  const has = (path: string) => existsSync(inside(root, path));
  const close = () => { rmSync(join(root, MIGRATE_JOURNAL)); pruneEmpty(root, MIGRATE_JOURNAL, new Set()); };
  if (!has(JOURNAL_PATH) && readManifest(root)) {
    close();
    return { finished: true, kept: [], blocked: [], saved: [], copied: [], savedTo: null };
  }
  // Every source must be there before anything changes. The install starts after the last move, so with its journal a file at the old place is not the 0.7 one.
  const moved = has(JOURNAL_PATH);
  const lost = journal.moves.filter(({ from, to }: { from: string; to: string }) => !has(to) && (moved || !has(from))).map(({ to }: { to: string }) => to);
  if (journal.settingsBackup && !has(journal.settingsBackup) && journal.moves.some(({ to }: { to: string }) => has(to))) lost.push(journal.settingsBackup);
  if (lost.length) throw new Error(`The migration backup is not complete, so nothing was changed. Missing: ${lost.join(', ')}`);
  removeTemps(root, [SETTINGS, MIGRATE_JOURNAL]);
  const undone = recoverInstall(root);
  const { kept, saved, copied } = undone;
  let { savedTo } = undone;
  const blocked: string[] = [];
  for (const { from, to } of journal.moves) {
    if (!has(to)) continue;
    if (has(from)) blocked.push(from);
    else move(root, to, from);
  }
  if (journal.settingsBackup && has(journal.settingsBackup)) {
    const settings = inside(root, SETTINGS);
    const original = readFileSync(inside(root, journal.settingsBackup), 'utf8');
    const keepCopy = () => {
      if ([...saved, ...copied].includes(SETTINGS) || [original, migratedSettings(original).text].includes(readFileSync(settings, 'utf8'))) return;
      savedTo ??= recoveryCopies(journal.backup);
      saveCopy(root, savedTo, SETTINGS);
      copied.push(SETTINGS);
    };
    if (!existsSync(settings) || onlyJoycraftChanged(readFileSync(settings, 'utf8'), original)) {
      if (existsSync(settings)) keepCopy();
      copyFileSync(inside(root, journal.settingsBackup), settings);
    } else {
      try { const now = readText(root, SETTINGS)!; const next = withOldHooks(now, original); if (next !== now) { keepCopy(); writeFile(root, SETTINGS, next); } } catch { /* not plain JSON: it stays, and the copy is named */ }
      if (!kept.includes(SETTINGS)) kept.push(SETTINGS);
    }
  }
  close();
  return { finished: false, kept, blocked, saved, copied, savedTo };
}
