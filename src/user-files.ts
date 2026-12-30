import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inside, pruneFolders, readBytes, writeFile } from './files.js';
import { sha256 } from './payload.js';
import { withOldHooks } from './legacy-guard.js';
import { emptyContainer, emptySettings, hasRouteHook, ROUTE_HOOK_PATHS, withoutRouteHook } from './route-hook.js';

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

/** Copy a user's file into `folder`, which Git ignores, before recovery changes it. */
export function saveCopy(root: string, folder: string, path: string): void {
  writeFile(root, join(folder, '.gitignore'), '*\n');
  mkdirSync(dirname(inside(root, join(folder, 'files', path))), { recursive: true });
  copyFileSync(inside(root, path), inside(root, join(folder, 'files', path)));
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
  if (ROUTE_HOOK_PATHS.includes(edit.path)) {
    try {
      const text = hasRouteHook(before) ? now : withoutRouteHook(now, edit.path, emptyContainer(before));
      return before === null ? text : withOldHooks(text, before);
    } catch { return now; }
  }
  return now;
}

/** Undo one edit. True when the user changed the file after it, so the rest of the file stays as it is. `copy` runs before such a file is written. */
export function undoEdit(root: string, backup: string, edit: UserEdit, copy: () => void): boolean {
  const saved = join(backup, 'files', edit.path);
  const now = readBytes(root, edit.path);
  const hash = now && sha256(now);
  if (hash === edit.before) return false;
  if (now && hash !== edit.after) {
    // .gitignore is edited as bytes; any other file that is not UTF-8 stays as it is.
    const encoding = edit.path === '.gitignore' ? 'latin1' : 'utf8';
    const text = now.toString(encoding);
    if (!Buffer.from(text, encoding).equals(now)) return true;
    const next = takeOut(edit, text, edit.before === null ? null : readBytes(root, saved)!.toString(encoding));
    if (next !== text) {
      copy();
      if (edit.before === null && ROUTE_HOOK_PATHS.includes(edit.path) && emptySettings(next)) { rmSync(inside(root, edit.path)); pruneFolders(root, edit.path); }
      else writeFile(root, edit.path, Buffer.from(next, encoding));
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
