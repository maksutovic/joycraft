import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inside, pruneFolders, readBytes, writeFile } from './files.js';
import { sha256 } from './payload.js';
import { emptySettings, hasRouteHook, ROUTE_HOOK_PATHS, withoutRouteHook } from './route-hook.js';

// Files that belong to the user and that an install edits: settings, .gitignore,
// AGENTS.md (the block) and joycraft.yaml. The update journal records each edit, so
// recovery can put the old file back, or take out only Joycraft's part when the
// user changed the file after the install.
export const IGNORE_LINES = ['.joycraft/local/', '.joycraft-backups/'];
export const USER_FILES = [...ROUTE_HOOK_PATHS, '.gitignore', 'AGENTS.md', 'joycraft.yaml'];

export interface UserEdit {
  path: string;
  /** Hash of the file before the edit (its copy is in the backup); null when it did not exist. */
  before: string | null;
  /** Hash of the file after the edit. */
  after: string;
  /** AGENTS.md: the block before and after. */
  block?: { before: string; after: string };
}

/** `.gitignore` without the lines Joycraft added (`before` lacked them). */
export function withoutIgnoreLines(now: string, before: string): string {
  const had = new Set(before.split('\n').map((line) => line.trim()));
  const added = IGNORE_LINES.filter((line) => !had.has(line));
  return now.split('\n').filter((line) => !added.includes(line.trim())).join('\n');
}

/** The changed file with only Joycraft's part taken out. */
function takeOut(edit: UserEdit, now: string, before: string | null): string {
  if (edit.path === '.gitignore') return withoutIgnoreLines(now, before ?? '');
  if (edit.path === 'AGENTS.md' && edit.block) {
    const parts = now.split(edit.block.after);
    return parts.length === 2 ? parts.join(edit.block.before) : now;
  }
  if (ROUTE_HOOK_PATHS.includes(edit.path) && !hasRouteHook(before)) {
    try { return withoutRouteHook(now, edit.path); } catch { return now; }
  }
  return now;
}

/** Undo one edit. True when the user changed the file after it, so the rest of the file stays as it is. */
export function undoEdit(root: string, backup: string, edit: UserEdit): boolean {
  const saved = join(backup, 'files', edit.path);
  const now = readBytes(root, edit.path);
  const hash = now && sha256(now);
  if (hash === edit.before) return false;
  if (now && hash !== edit.after) {
    const text = now.toString('utf8');
    const next = takeOut(edit, text, edit.before === null ? null : readBytes(root, saved)!.toString('utf8'));
    if (next !== text) {
      if (edit.before === null && ROUTE_HOOK_PATHS.includes(edit.path) && emptySettings(next)) { rmSync(inside(root, edit.path)); pruneFolders(root, edit.path); }
      else writeFile(root, edit.path, next);
    }
    return true;
  }
  if (edit.before === null) {
    if (now) { rmSync(inside(root, edit.path)); pruneFolders(root, edit.path); }
    return false;
  }
  mkdirSync(dirname(inside(root, edit.path)), { recursive: true });
  // copyFileSync keeps the file mode.
  copyFileSync(inside(root, saved), inside(root, edit.path));
  return false;
}
