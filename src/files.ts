import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { sha256 } from './payload.js';

/** The read-only folder (paths.readOnly in joycraft.yaml) that holds a project path, or null. */
export type Locked = (path: string) => string | null;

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

/** A project file's text, or null when it does not exist. Throws for bytes that are not UTF-8: writing the text back would change them. */
export function readText(root: string, path: string): string | null {
  const bytes = readBytes(root, path);
  if (!bytes) return null;
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new Error(`${path} is not UTF-8 text`);
  return text;
}

/** True when `bytes` are the ones `hash` names, also after a Git checkout turned their line ends into CRLF. */
export function matches(bytes: Buffer, hash: string | undefined): boolean {
  return sha256(bytes) === hash || (bytes.includes('\r\n') && sha256(Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')) === hash);
}

/** Make a new empty project file; false when something is there already. Of two runs, only one gets true. */
export function claimFile(root: string, path: string): boolean {
  const full = inside(root, path);
  mkdirSync(dirname(full), { recursive: true });
  try { writeFileSync(full, '', { flag: 'wx' }); return true; } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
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
  try {
    // The umask can narrow the mode given at creation.
    if (mode !== undefined) chmodSync(temp, mode & 0o777);
    renameSync(temp, full);
  } catch (error) { rmSync(temp, { force: true }); throw error; }
}

/** Delete the temporary files that a killed `writeFile` left beside these project paths. */
export function removeTemps(root: string, paths: readonly string[]): void {
  for (const path of paths) {
    const full = inside(root, path);
    const start = `${basename(full)}.joycraft-`;
    let names: string[];
    try { names = readdirSync(dirname(full)); } catch { continue; }
    for (const name of names) if (name.startsWith(start) && /^\d+\.tmp$/.test(name.slice(start.length))) rmSync(join(dirname(full), name), { force: true });
  }
}

/** Remove the folders above `path` that are empty now. */
export function pruneFolders(root: string, path: string): void {
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) {
    try { rmdirSync(inside(root, dir)); } catch { return; }
  }
}
