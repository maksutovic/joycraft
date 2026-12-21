import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { BACKUP_ROOT, MANIFEST_PATH, inside, payloadEntry, readManifest, restoreTarget } from './install-v1.js';
import { MIGRATION_RECORD, checkMigrationPaths } from './legacy-07.js';
import { sha256 } from './payload.js';
import { dropCreatedRouteHook, ROUTE_HOOK_PATHS } from './route-hook.js';

interface Record07 { moves: { from: string; to: string }[]; settingsBackup: string | null; installBackup: string | null }

export interface RollbackPlan {
  root: string;
  backup: string;
  restore: string[];
  remove: string[];
  edited: string[];
  blocked: string[];
  /** Joycraft's gate Stop hook is in .claude/settings.json, rollback removes a runtime file it needs, and no settings backup will replace the file. */
  gateHook: boolean;
}

const SETTINGS = '.claude/settings.json';
/** The way back from 2.x: the last 1.x release updates the install back to itself. */
export const BACK_TO_1X = 'npx joycraft@1.14.3 update . --yes (in a project whose package.json sets devEngines.packageManager, use pnpm dlx joycraft@1.14.3 update . --yes)';
const RUNTIME = '.joycraft/runtime/';
const GATE = `${RUNTIME}gate.mjs`;
/** The command gate.mjs writes for its Stop hook (its `hookCommand`; a test keeps the two equal). */
export const GATE_HOOK_COMMAND = 'node "$CLAUDE_PROJECT_DIR"/.joycraft/runtime/gate.mjs check --root "$CLAUDE_PROJECT_DIR"';

/** Whether the settings file holds the gate Stop hook, by the rule gate.mjs uses to decide `hook --off` has work to do. */
function gateHookIn(root: string): boolean {
  const file = join(root, SETTINGS);
  if (!existsSync(file)) return false;
  let data: any;
  try { data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return false; }
  const stop = data?.hooks?.Stop;
  return Array.isArray(stop) && stop.some((group: any) => Array.isArray(group?.hooks)
    && group.hooks.some((hook: any) => hook?.type === 'command' && hook.command === GATE_HOOK_COMMAND));
}

function filesUnder(root: string, dir: string): string[] {
  const full = inside(root, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).flatMap((name) => {
    const path = join(dir, name);
    return statSync(inside(root, path)).isDirectory() ? filesUnder(root, path) : [path];
  });
}

function migrationRecord(root: string, backup: string): Record07 {
  const file = inside(root, join(backup, MIGRATION_RECORD));
  const record = JSON.parse(readFileSync(file, 'utf8')) as Record07;
  checkMigrationPaths(root, backup, record);
  if (record.installBackup) {
    if (record.installBackup !== join(backup, 'install')) throw new Error('Unexpected installation backup');
    const files = join(record.installBackup, 'files');
    for (const path of filesUnder(root, files)) {
      const target = relative(files, path).split(sep).join('/');
      if (!restoreTarget(target)) throw new Error(`Unexpected restoration path: ${target}`);
      inside(root, target);
    }
  }
  return record;
}

/** Migration backups, newest last. */
export function listMigrations(dir: string): string[] {
  const root = resolve(dir);
  const base = join(root, BACKUP_ROOT);
  if (!existsSync(base)) return [];
  return readdirSync(base).filter((name) => name.startsWith('migrate-') && existsSync(join(base, name, MIGRATION_RECORD))).sort();
}

/** What a rollback would do. Reads only. */
export function planRollback(dir: string, stamp?: string, { force = false } = {}): RollbackPlan {
  const root = resolve(dir);
  const all = listMigrations(root);
  const name = stamp ? all.find((item) => item === stamp || item === `migrate-${stamp}`) : all.at(-1);
  if (!name) {
    const missing = stamp ? `No migration backup ${stamp} in ${BACKUP_ROOT}/` : `No migration backup in ${BACKUP_ROOT}/`;
    // An update backup is not a migration: rollback undoes only the move from 0.7.
    const back = Number.parseInt(readManifest(root)?.joycraft ?? '', 10) >= 2
      ? `. rollback undoes only the move from 0.7. To go back to Joycraft 1.x, run: ${BACK_TO_1X}.` : '';
    throw new Error(`${missing}${back}`);
  }
  const backup = join(BACKUP_ROOT, name);
  const record = migrationRecord(root, backup);
  const restore: string[] = []; const blocked: string[] = []; const remove: string[] = []; const edited: string[] = [];
  const manifest = readManifest(root);
  for (const file of manifest?.files.filter(payloadEntry) ?? []) {
    const full = inside(root, file.path);
    if (!existsSync(full)) continue;
    if (sha256(readFileSync(full)) === file.sha256 || force) remove.push(file.path);
    else edited.push(file.path);
  }
  if (manifest) remove.push(MANIFEST_PATH);
  const removing = new Set(remove);
  for (const { from } of record.moves) {
    if (existsSync(inside(root, from)) && !removing.has(from)) blocked.push(from);
    else restore.push(from);
  }
  // gate.mjs imports only files in its own folder, so removing any of them breaks the hook (a test keeps this true).
  const gateHook = !record.settingsBackup && remove.some((path) => path.startsWith(RUNTIME)) && gateHookIn(root);
  return { root, backup, restore, remove, edited, blocked, gateHook };
}

export function formatRollback(plan: RollbackPlan): string {
  return [
    `Roll back to before ${plan.backup}:`,
    `  restore ${plan.restore.length} 0.7 file(s) · remove ${plan.remove.length} installed Joycraft file(s)`,
    ...(plan.gateHook ? [`  remove Joycraft's gate Stop hook from ${SETTINGS}; rollback removes runtime files it needs`] : []),
    ...plan.edited.map((path) => `  kept, edited after the migration (use --force to remove): ${path}`),
    ...plan.blocked.map((path) => `  not restored, a file is already there: ${path}`),
    `  The backup stays in ${plan.backup}.`,
  ].join('\n');
}

function prune(root: string, path: string): void {
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
    try { rmdirSync(inside(root, dir)); } catch { return; }
  }
}

/** Restore the migration backup and remove the 1.0 install. The backup is never deleted. */
export function applyRollback(plan: RollbackPlan): void {
  const { root } = plan;
  const record = migrationRecord(root, plan.backup);
  // Before the runtime goes, its own `hook --off` takes the gate Stop hook out of the user's settings,
  // so no hook is left to run a missing file. With a settings backup, the restore below replaces the file.
  if (plan.gateHook && existsSync(join(root, GATE))) {
    const off = spawnSync(process.execPath, [join(root, GATE), 'hook', '--off', '--root', root], { cwd: root, encoding: 'utf8' });
    if (off.status !== 0) throw new Error(`Could not remove Joycraft's gate Stop hook from ${SETTINGS}; nothing was rolled back. ${off.stderr.trim()}`);
  }
  for (const path of plan.remove) { rmSync(inside(root, path), { force: true }); prune(root, path); }
  // Files the 1.0 install replaced (for example .gitignore) come back from its own backup.
  if (record.installBackup) {
    const files = join(record.installBackup, 'files');
    for (const path of filesUnder(root, files)) {
      const target = relative(files, path);
      mkdirSync(dirname(inside(root, target)), { recursive: true });
      copyFileSync(inside(root, path), inside(root, target));
    }
  }
  if (record.settingsBackup) copyFileSync(inside(root, record.settingsBackup), join(root, '.claude/settings.json'));
  // The install added Joycraft's prompt hook, and the runtime it runs is gone now. A file the
  // install changed came back from its backup above; a file it created loses Joycraft's entry.
  for (const path of ROUTE_HOOK_PATHS) dropCreatedRouteHook(inside(root, path), path);
  const restoring = new Set(plan.restore);
  for (const { from, to } of record.moves) {
    if (!restoring.has(from) || !existsSync(inside(root, to))) continue;
    mkdirSync(dirname(inside(root, from)), { recursive: true });
    // Copy back rather than move, so the backup stays complete; the copy keeps the file mode.
    copyFileSync(inside(root, to), inside(root, from));
  }
  // The install's empty local-state folder goes too, when nothing else lives there.
  for (const dir of ['.joycraft/local', '.joycraft']) { try { rmdirSync(join(root, dir)); } catch { /* not empty */ } }
}
