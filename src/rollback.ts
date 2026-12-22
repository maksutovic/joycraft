import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { inside, matches, pruneFolders, readBytes, readText, writeFile } from './files.js';
import { BACKUP_ROOT, MANIFEST_PATH, payloadEntry, readManifest, restoreTarget } from './install-v1.js';
import { checkMigrationPaths, GATE_HOOK_COMMAND, MIGRATION_RECORD, onlyJoycraftChanged, withoutJoycraftHooks } from './legacy-07.js';
import { GUARD_FILES, GUARD_LIST, GUARD_SCRIPT, withOldHooks } from './legacy-guard.js';
import { sha256 } from './payload.js';
import { emptyContainer, emptySettings, hasRouteHook, ROUTE_HOOK_PATHS } from './route-hook.js';
import { IGNORE_LINES, withoutIgnoreLines } from './user-files.js';

export { GATE_HOOK_COMMAND };
interface Record07 { moves: { from: string; to: string }[]; settingsBackup: string | null; installBackup: string | null; /** Files copied to the install backup, and files the migration made. Older records do not say. */ saved?: string[]; created?: string[] }

export interface RollbackPlan {
  root: string;
  backup: string;
  restore: string[];
  remove: string[];
  edited: string[];
  blocked: string[];
  /** Joycraft's gate Stop hook goes from .claude/settings.json, and the migration kept no copy of that file. */
  gateHook: boolean;
  /** User files: the old copy comes back (`from`), Joycraft's part goes (`text`), or the file goes (neither). */
  files: { path: string; from?: string; text?: string | Buffer }[];
  /** The 0.7 shell guard, when a later update removed it: its files come from that update's backup. */
  guard: { from: string; to: string }[];
  /** Project files that the restored hooks run; all must be there at the end. */
  hookFiles: string[];
  /** What rollback leaves for the user to know: a file with their later changes. */
  notes: string[];
}

const SETTINGS = '.claude/settings.json';
const OLD_SCRIPTS = [GUARD_SCRIPT, '.claude/hooks/joycraft-version-check.mjs'];
const GATE_STATE = '.joycraft/local/gate-hook.json';
/** The way back from 2.x: the last 1.x release updates the install back to itself. */
export const BACK_TO_1X = 'npx joycraft@1.14.3 update . --yes (in a project whose package.json sets devEngines.packageManager, use pnpm dlx joycraft@1.14.3 update . --yes). First take `paths.readOnly` and any `council:` section out of joycraft.yaml, because its scripts stop on them. Finish and archive each open feature with a `deferred` entry in its follow-ups.json, because they stop on that too. Move a 0.7 skill you kept with --keep-custom out of the project, because the update stops on it. An entry that names route-hint.mjs can stay in .claude/settings.json and .codex/hooks.json: it does nothing there, and you can delete it';
/** Whether the settings text holds the gate Stop hook. */
function gateHookIn(text: string): boolean {
  let data: any;
  try { data = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return false; }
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

/** Backup of the newest later update that removed the 0.7 shell guard (`--legacy-guard remove`), or null. */
function guardBackup(root: string, migration: string): string | null {
  const stamp = migration.slice('migrate-'.length);
  const name = readdirSync(join(root, BACKUP_ROOT)).filter((item) => item.startsWith('update-') && item.slice('update-'.length) > stamp).sort().reverse()
    .find((item) => GUARD_FILES.some((path) => existsSync(inside(root, join(BACKUP_ROOT, item, 'files', path)))));
  return name ? join(BACKUP_ROOT, name, 'files') : null;
}

/** Project files that the hooks in a settings text run. */
function hookFiles(text: string | null): string[] {
  let hooks: any;
  try { hooks = JSON.parse((text ?? '').replace(/^\uFEFF/, '')).hooks; } catch { return []; }
  const commands = Object.values<any>(hooks ?? {}).flatMap((groups) => (Array.isArray(groups) ? groups : []))
    .flatMap((group: any) => (Array.isArray(group?.hooks) ? group.hooks : [])).map((hook: any) => hook?.command).filter((line: unknown): line is string => typeof line === 'string');
  const file = /(?:^|[\s"'=;&|(]|\$\{?CLAUDE_PROJECT_DIR\}?"?\/)(?:\.\/)?(\.?[\w-][\w.-]*(?:\/[\w.-]+)+\.(?:sh|mjs|cjs|js|ts|py|rb))(?=$|[\s"';&|)])/g;
  return [...new Set(commands.flatMap((line) => [...line.matchAll(file)].map((match) => match[1])))];
}

/**
 * What rollback does to each user file. The old copy comes back only when nothing but
 * Joycraft changed the file since; else the file stays and only Joycraft's part goes.
 */
function userFiles(root: string, record: Record07, later: string | null, joycraftYaml?: string): Pick<RollbackPlan, 'files' | 'notes' | 'gateHook'> {
  const files: RollbackPlan['files'] = []; const notes: string[] = [];
  let gateHook = false;
  const copy = (path: string) => {
    const from = record.installBackup ? join(record.installBackup, 'files', path) : null;
    return from && existsSync(inside(root, from)) ? from : null;
  };
  const read = (path: string) => readText(root, path);
  const keep = (path: string, from: string | null, more = '') => notes.push(`${path} has your later changes, so it stays${from ? `; the copy from before is ${from}` : ''}${more}`);
  for (const path of ROUTE_HOOK_PATHS) {
    const from = (path === SETTINGS ? record.settingsBackup : null) ?? copy(path);
    let now: string | null;
    // A linked settings file was never Joycraft's to write.
    try { now = read(path); } catch (error) {
      if (from) inside(root, path);
      notes.push(`${/symbolic link/.test((error as Error).message) ? `${path} is a symbolic link or lies behind one` : (error as Error).message}, so it stays as it is`);
      continue;
    }
    if (now === null) { if (from) files.push({ path, from }); continue; }
    if (from && onlyJoycraftChanged(now, read(from)!)) {
      gateHook ||= path === SETTINGS && !record.settingsBackup && gateHookIn(now);
      files.push({ path, from });
      continue;
    }
    let text = now; let more = '';
    try { text = withoutJoycraftHooks(now, path, from ? emptyContainer(read(from)) : undefined); } catch { /* not plain JSON: Joycraft added nothing */ }
    if (from && path === SETTINGS) {
      try {
        const old = withOldHooks(text, read(from)!);
        if (old !== text) more = '. The hooks of Joycraft 0.7 go back into it';
        text = old;
      } catch { more = '. Joycraft cannot put its 0.7 hooks back, because the file is not plain JSON: copy them from there'; }
    }
    if (!from && path === SETTINGS && later && existsSync(inside(root, join(later, path)))) {
      // The migration did not touch this file; the later removal of the guard did.
      try { text = withOldHooks(text, read(join(later, path))!); } catch { /* not plain JSON: the check below names what is missing */ }
    }
    if (text !== now) {
      gateHook ||= path === SETTINGS && gateHookIn(now);
      files.push(!from && hasRouteHook(now) && emptySettings(text) ? { path } : { path, text });
    }
    if (from) keep(path, from, more);
  }
  // As bytes: the file may be in another encoding.
  const readIgnore = (path: string) => readBytes(root, path)?.toString('latin1') ?? null;
  const ignore = copy('.gitignore');
  let nowIgnore: string | null = null;
  try { nowIgnore = readIgnore('.gitignore'); } catch (error) { if (ignore) throw error; }
  // The migration made the file: with only Joycraft's lines in it, it goes.
  if (!ignore && nowIgnore === `${IGNORE_LINES.join('\n')}\n`) {
    if (record.created?.includes('.gitignore')) files.push({ path: '.gitignore' });
    else if (!record.saved) notes.push('.gitignore has only Joycraft\'s two lines. The backup does not say whether it was there before, so it stays; you can delete it');
  }
  if (ignore && nowIgnore !== readIgnore(ignore)) {
    const old = readIgnore(ignore)!;
    const text = nowIgnore === null ? null : withoutIgnoreLines(nowIgnore, old);
    if (text === null || text === old || text === `${old}\n`) files.push({ path: '.gitignore', from: ignore });
    else files.push({ path: '.gitignore', text: Buffer.from(text, 'latin1') });
  }
  const yaml = joycraftYaml && readBytes(root, 'joycraft.yaml');
  if (yaml) {
    if (sha256(yaml) === joycraftYaml) files.push({ path: 'joycraft.yaml' });
    else keep('joycraft.yaml', null);
  }
  return { files, notes, gateHook };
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
  // Every source must be there before rollback removes anything.
  const has = (path: string) => existsSync(inside(root, path));
  const lost = [...record.moves.map(({ to }) => to), record.settingsBackup, record.installBackup,
    ...(record.installBackup ? (record.saved ?? []).map((path) => join(record.installBackup!, 'files', path)) : [])].filter((path): path is string => path !== null && !has(path));
  if (lost.length) throw new Error(`The backup ${backup} is not complete, so nothing was changed. Missing: ${lost.join(', ')}`);
  const restore: string[] = []; const blocked: string[] = []; const remove: string[] = []; const edited: string[] = [];
  const manifest = readManifest(root);
  for (const file of manifest?.files.filter(payloadEntry) ?? []) {
    const full = inside(root, file.path);
    if (!existsSync(full)) continue;
    if (matches(readFileSync(full), file.sha256) || force) remove.push(file.path);
    else edited.push(file.path);
  }
  if (manifest) remove.push(MANIFEST_PATH);
  const removing = new Set(remove);
  for (const { from } of record.moves) {
    if (existsSync(inside(root, from)) && !removing.has(from)) blocked.push(from);
    else restore.push(from);
  }
  const later = guardBackup(root, name);
  const { files, notes, gateHook } = userFiles(root, record, later, manifest?.joycraftYaml);
  const kept = (path: string) => record.installBackup !== null && has(join(record.installBackup, 'files', path));
  const guard = later ? GUARD_FILES.filter((path) => !has(path) && !kept(path) && has(join(later, path))).map((path) => ({ from: join(later, path), to: path })) : [];
  const willBe = (path: string) => (has(path) && !removing.has(path)) || restore.includes(path) || kept(path) || guard.some(({ to }) => to === path);
  const run: string[] = []; const gone: string[] = [];
  for (const { path, from, text } of files.filter((file) => ROUTE_HOOK_PATHS.includes(file.path))) {
    const before = hookFiles(has(path) ? readText(root, path) : null);
    for (const script of hookFiles(from ? readText(root, from) : typeof text === 'string' ? text : null)) {
      if (willBe(script)) run.push(script);
      // Only Joycraft's own two scripts can be missing because of Joycraft.
      else if (OLD_SCRIPTS.includes(script) && !before.includes(script)) gone.push(script);
      else notes.push(`A hook in ${path} runs ${script}, which is not in the project`);
    }
  }
  // The script allows every command without its list, and the two were always installed together.
  if (run.includes(GUARD_SCRIPT) && !has(GUARD_SCRIPT) && !willBe(GUARD_LIST) && !record.saved) gone.push(GUARD_LIST);
  if (gone.length) throw new Error(`Nothing was changed. The old settings run ${gone.join(' and ')}, but no backup in ${BACKUP_ROOT}/ has ${gone.length > 1 ? 'them' : 'it'}. Put the file(s) back in the project, then run rollback again`);
  return { root, backup, restore, remove, edited, blocked, gateHook, files, guard, hookFiles: run, notes };
}

export function formatRollback(plan: RollbackPlan): string {
  return [
    `Roll back to before ${plan.backup}:`,
    `  restore ${plan.restore.length} 0.7 file(s) · remove ${plan.remove.length} installed Joycraft file(s)`,
    ...(plan.gateHook ? [`  remove Joycraft's gate Stop hook from ${SETTINGS}; rollback removes runtime files it needs`] : []),
    ...plan.files.filter((file) => file.path === 'joycraft.yaml').map(({ path }) => `  remove ${path}: Joycraft wrote it and nobody changed it`),
    ...plan.notes.map((note) => `  ${note}`),
    ...plan.edited.map((path) => `  kept, edited after the migration (use --force to remove): ${path}`),
    ...plan.blocked.map((path) => `  not restored, a file is already there: ${path}`),
    `  The backup stays in ${plan.backup}.`,
  ].join('\n');
}

/** Restore the migration backup and remove the 1.0 install. The backup is never deleted. */
export function applyRollback(plan: RollbackPlan): void {
  const { root } = plan;
  const record = migrationRecord(root, plan.backup);
  const saved = record.installBackup ? join(record.installBackup, 'files') : null;
  const targets = (saved ? filesUnder(root, saved) : []).map((path) => ({ from: path, to: relative(saved!, path) }))
    .filter(({ to }) => ![...ROUTE_HOOK_PATHS, '.gitignore'].includes(to.split(sep).join('/')));
  // Check every path before the first change, so a linked one stops here with nothing removed.
  for (const path of [...plan.remove, ...plan.restore, ...record.moves.map(({ to }) => to), ...[...targets, ...plan.guard].map(({ to }) => to), ...plan.files.map((file) => file.path), GATE_STATE]) inside(root, path);
  for (const path of plan.remove) { rmSync(inside(root, path), { force: true }); pruneFolders(root, path); }
  const put = (from: string, to: string) => { mkdirSync(dirname(inside(root, to)), { recursive: true }); copyFileSync(inside(root, from), inside(root, to)); };
  // Files the install replaced or removed (the 0.7 guard) come back; a file the user kept or changed since stays.
  for (const { from, to } of [...targets, ...plan.guard]) if (!existsSync(inside(root, to))) put(from, to);
  for (const { path, from, text } of plan.files) {
    if (from) put(from, path);
    else if (text !== undefined) writeFile(root, path, text);
    else { rmSync(inside(root, path)); pruneFolders(root, path); }
  }
  rmSync(inside(root, GATE_STATE), { force: true });
  const restoring = new Set(plan.restore);
  for (const { from, to } of record.moves) {
    if (!restoring.has(from) || !existsSync(inside(root, to))) continue;
    mkdirSync(dirname(inside(root, from)), { recursive: true });
    // Copy back rather than move, so the backup stays complete; the copy keeps the file mode.
    copyFileSync(inside(root, to), inside(root, from));
  }
  // The install's empty local-state folder goes too, when nothing else lives there.
  for (const dir of ['.joycraft/local', '.joycraft']) { try { rmdirSync(join(root, dir)); } catch { /* not empty */ } }
  const missing = plan.hookFiles.filter((path) => !existsSync(inside(root, path)));
  if (missing.length) throw new Error(`The 0.7 files are back, but a hook in the settings runs a file that is missing: ${missing.join(', ')}. The backup is ${plan.backup}/`);
}
