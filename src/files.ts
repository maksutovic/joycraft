import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

/** The absolute path of a project path; refuses one that leaves the project or passes through a symbolic link. */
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
    if (entry.isSymbolicLink()) {
      const link = current.slice(base.length + 1);
      throw new Error(`Refusing symbolic link in install path: ${link}${link === path ? '' : ` (needed for ${path})`}. Replace the link with a real file or folder, then run the command again.`);
    }
  }
  return full;
}

/** A plain project file's bytes, or null when it does not exist. */
export function readBytes(root: string, path: string): Buffer | null {
  const full = inside(root, path);
  try {
    if (!lstatSync(full).isFile()) throw new Error(`Not a plain file: ${path}`);
    return readFileSync(full);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Write a project file in one step (temporary file, then rename). An existing file keeps its mode. */
export function writeFile(root: string, path: string, bytes: Buffer | string): void {
  const full = inside(root, path);
  mkdirSync(dirname(full), { recursive: true });
  const mode = lstatSync(full, { throwIfNoEntry: false })?.mode;
  const temp = `${full}.joycraft-${process.pid}.tmp`;
  writeFileSync(temp, bytes, { flag: 'wx', ...(mode === undefined ? {} : { mode: mode & 0o777 }) });
  // The umask can narrow the mode given at creation.
  if (mode !== undefined) chmodSync(temp, mode & 0o777);
  renameSync(temp, full);
}

/** Remove the folders above `path` that are empty now. */
export function pruneFolders(root: string, path: string): void {
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
    try { rmdirSync(inside(root, dir)); } catch { return; }
  }
}
