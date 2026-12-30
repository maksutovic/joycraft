import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { constants, existsSync, lstatSync, mkdirSync, mkdtempSync, promises as fs, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureLocal, mainTree } from './coordinator.mjs';
import { requireValue } from './identity.mjs';
import { sizeOf } from './worktrees.mjs';

// A reviewer breaks the code in a copy, never in the project. `take` always makes a new one, in
// <os temp>/joycraft-<user>/r-<random>/<project>, and `release` removes it. The packages come along as a
// clone, so nothing is installed. One record per copy in the main checkout's .joycraft/local/copies/ lets
// every linked worktree find it, whatever its TMPDIR. The end of a queue or a small job runs `clean <slug>`
// (archive.mjs, close.mjs): it removes every copy of the slug, also one in use, so run it only at the end.
const usage = 'Usage: scratch.mjs take <slug> | release <path> | clean <slug> (at the end of its work) | clean --stale (older than a day) | list';
const kind = 'joycraft-scratch';
const ownerFile = '.joycraft-copy.json';
const day = 24 * 60 * 60 * 1000;
// Packages that work in another folder. A Python environment names its own folder, so it is not cloned.
const cloned = new Set(['node_modules', 'vendor']);

// A Git hook sets these for the project; in a copy they would point Git back at it.
const gitEnv = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined, GIT_OBJECT_DIRECTORY: undefined, GIT_PREFIX: undefined };
const git = (cwd, args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const lstat = file => lstatSync(file, { throwIfNoEntry: false });
const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`);
const copiesOf = count => (count === 1 ? 'copy' : 'copies');

/** A feature's slug, without the date its folder can have. */
function slugOf(value) {
  const slug = String(value).replace(/^\d{4}-\d{2}-\d{2}-/, '');
  requireValue(/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug), `Not a slug: ${value}`);
  return slug;
}

/** The records of the project's copies, or those of one slug. */
function records(main, slug) {
  const dir = path.join(main, '.joycraft/local/copies');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isFile()).flatMap(entry => {
    try {
      const record = JSON.parse(readFileSync(path.join(dir, entry.name), 'utf8'));
      return path.isAbsolute(record.folder) && (!slug || record.slug === slug) ? [{ ...record, file: path.join(dir, entry.name) }] : [];
    } catch { return []; }
  });
}

const isOld = record => !(Date.now() - Date.parse(record.takenAt) < day);

/** Whether the record's folder is a real folder that `take` made for this project. */
function isOurs(main, { folder }) {
  try {
    const file = path.join(folder, ownerFile);
    if (realpathSync(folder) !== folder || !lstat(file)?.isFile()) return false;
    const owner = JSON.parse(readFileSync(file, 'utf8'));
    return owner.kind === kind && owner.project === main && owner.folder === folder;
  } catch { return false; }
}

/** Remove a copy and its record. The owner file goes last, so a stopped removal can be done again. */
function remove(record) {
  for (const name of readdirSync(record.folder)) if (name !== ownerFile) rmSync(path.join(record.folder, name), { recursive: true, force: true, maxRetries: 3 });
  rmSync(record.folder, { recursive: true, force: true });
  rmSync(record.file, { force: true });
}

/** Copy one file or link as it is. */
async function copyOne(from, to) {
  const stat = lstat(from);
  if (stat?.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to);
  else if (stat?.isFile()) await fs.copyFile(from, to, constants.COPYFILE_FICLONE);
}

/** Copy a package folder to a place that does not exist yet. */
async function copyTree(from, to) {
  // Node's own clone flag writes a full copy on macOS (measured with Node 24); the system's cp clones.
  if (process.platform === 'darwin') { execFileSync('/bin/cp', ['-Rc', from, to], { stdio: ['ignore', 'ignore', 'pipe'] }); return; }
  await fs.mkdir(to);
  await Promise.all((await fs.readdir(from, { withFileTypes: true })).map(entry => (entry.isDirectory() ? copyTree : copyOne)(path.join(from, entry.name), path.join(to, entry.name))));
}

/** Fill the copy with the project's current state: tracked and new files, never ignored ones, and the packages. Returns the submodules it leaves out. */
async function fill(top, tree) {
  const list = (...args) => [...new Set(git(top, ['ls-files', '-z', ...args, '--exclude-standard']).split('\0').filter(Boolean))];
  // Git still lists the files of a tracked folder that is now a link: the link is the current state.
  const real = new Map([['.', true]]);
  const isReal = folder => {
    if (!real.has(folder)) real.set(folder, isReal(path.posix.dirname(folder)) && lstat(path.join(top, folder))?.isDirectory() === true);
    return real.get(folder);
  };
  const all = list('--cached', '--others').filter(name => isReal(path.posix.dirname(name)));
  const packages = new Set([...list('--others', '--ignored', '--directory'), ...all.filter(name => lstat(path.join(top, name))?.isSymbolicLink())].map(name => name.replace(/\/$/, ''))
    .filter(name => cloned.has(path.posix.basename(name)) && statSync(path.join(top, name), { throwIfNoEntry: false })?.isDirectory()));
  const files = all.filter(name => !packages.has(name));

  for (const folder of new Set([...files, ...packages].map(name => path.dirname(name)))) mkdirSync(path.join(tree, folder), { recursive: true });
  await Promise.all(files.map(name => copyOne(path.join(top, name), path.join(tree, name))));
  for (const name of packages) await copyTree(realpathSync(path.join(top, name)), path.join(tree, name));

  // A Git folder of its own that reads the project's objects: a reviewer can check out the base or
  // restore a file here, and nothing it does reaches the project's index, branches or remote.
  git(tree, ['init', '-q', '--template=', '.']);
  mkdirSync(path.join(tree, '.git/objects/info'), { recursive: true });
  writeFileSync(path.join(tree, '.git/objects/info/alternates'), `${git(top, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']).trim()}\n`);
  let head = null;
  try { head = git(top, ['rev-parse', '-q', '--verify', 'HEAD']).trim(); } catch { /* no commit yet */ }
  if (head) git(tree, ['reset', '-q', head]);
  return git(top, ['ls-files', '-s', '-z']).split('\0').filter(line => line.startsWith('160000 ')).map(line => line.slice(line.indexOf('\t') + 1));
}

/** Make a new copy. Returns its path and what the reviewer must know about it. */
export async function take({ root = process.cwd(), slug: value }) {
  const slug = slugOf(value), project = realpathSync(root);
  let top;
  try { top = realpathSync(git(project, ['rev-parse', '--show-toplevel']).trim()); } catch {
    throw new Error('This project has no Git, so nothing says which files are private, and no copy was made. Run git init and list the private files in .gitignore, then take again.');
  }
  const main = mainTree(project);
  // The user is in the name: on a shared host two people cannot write in one folder.
  const home = path.join(realpathSync(tmpdir()), `joycraft-${process.getuid?.() ?? 'user'}`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  ensureLocal(main);
  const folder = realpathSync(mkdtempSync(path.join(home, 'r-')));
  const record = { folder, slug, takenAt: new Date().toISOString(), file: path.join(main, '.joycraft/local/copies', `${path.basename(folder)}.json`) };
  const save = bytes => writeFileSync(record.file, `${JSON.stringify({ folder, slug, takenAt: record.takenAt, bytes })}\n`);
  try {
    // Recorded before it is filled, so `clean` finds what a stopped take leaves.
    writeFileSync(path.join(folder, ownerFile), `${JSON.stringify({ kind, project: main, folder })}\n`);
    mkdirSync(path.dirname(record.file), { recursive: true });
    save(0);
    const tree = path.join(folder, path.basename(main));
    mkdirSync(tree);
    const submodules = await fill(top, tree);
    save(sizeOf(tree));
    return { path: path.join(tree, path.relative(top, project)), notes: [
      ...(submodules.length ? [`Not in the copy: the Git submodules ${submodules.join(', ')}.`] : []),
      ...(existsSync(path.join(top, 'pnpm-lock.yaml')) ? ['pnpm 11 and later install again before a run in a copy. Run its tests without that: pnpm_config_verify_deps_before_run=false pnpm test'] : []),
    ] };
  } catch (error) {
    try { remove(record); } catch { /* the record, when it was written, still names it */ }
    throw error;
  }
}

/** Remove one copy: the path is the one `take` gave, or a path in it. */
export function release({ root = process.cwd(), target }) {
  const main = mainTree(root), full = path.resolve(target);
  const inside = existsSync(full) ? realpathSync(full) : full;
  const record = records(main).find(({ folder }) => [full, inside].some(file => file.startsWith(folder + path.sep)));
  requireValue(record && isOurs(main, record), `Not a review copy of this project: ${target}. Run release in the project, not in the copy.`);
  remove(record);
}

/** Remove the copies of one slug, or with `stale` those older than a day. Returns the count, their size and a line for each exception. */
export function clean({ root = process.cwd(), slug, stale = false }) {
  const main = mainTree(root);
  const result = { removed: 0, bytes: 0, notes: [] }, failed = [];
  for (const record of records(main, stale ? null : slugOf(slug)).filter(item => !stale || isOld(item))) {
    try {
      if (isOurs(main, record)) { remove(record); result.removed += 1; result.bytes += record.bytes || 0; continue; }
      // Gone already, or no longer ours: forget it, so it is named once.
      if (lstat(record.folder)) result.notes.push(`Left alone: ${record.folder} is not a folder that Joycraft made for this project.`);
      rmSync(record.file, { force: true });
    } catch (error) { failed.push({ folder: record.folder, why: error.message.split('\n')[0] }); }
  }
  if (failed.length) result.notes.push(`Not removed: ${failed.map(item => item.folder).join(', ')}: ${failed[0].why}`);
  return result;
}

const removedLine = ({ removed, bytes }) => `Removed ${removed} review ${copiesOf(removed)}, ${size(bytes)}.`;

/** The end of a queue or a small job. It never fails the close; each line is a note. */
export function endOfWork(root, slug) {
  try {
    const result = clean({ root, slug });
    return [...(result.removed ? [removedLine(result)] : []), ...result.notes].map(line => `Note: ${line}`);
  } catch (error) { return [`Note: review copies were not removed: ${error.message.split('\n')[0]}`]; }
}

/** What a stopped queue left behind: a key that names those copies, and one line. Null when there is nothing. */
export function leftovers(root) {
  const main = mainTree(root), old = records(main).filter(record => isOld(record) && isOurs(main, record));
  if (!old.length) return null;
  return { key: old.map(record => record.folder).sort().join('\n'),
    line: `${old.length} old review ${copiesOf(old.length)}, ${size(old.reduce((sum, record) => sum + (record.bytes || 0), 0))}: node .joycraft/runtime/scratch.mjs clean --stale` };
}

export async function main([command, value, ...rest] = process.argv.slice(2)) {
  requireValue(!rest.length && (command === 'list' ? value === undefined : ['take', 'release', 'clean'].includes(command) && value), usage);
  let lines;
  if (command === 'take') {
    const copy = await take({ slug: value });
    // Only the path is on stdout, so a shell can read it.
    if (copy.notes.length) process.stderr.write(`${copy.notes.join('\n')}\n`);
    lines = [copy.path];
  } else if (command === 'release') { release({ target: value }); lines = [`Removed ${value}`]; }
  else if (command === 'list') lines = records(mainTree(process.cwd())).map(record => `${record.folder}  ${record.slug}  ${size(record.bytes || 0)}  taken ${record.takenAt}`);
  else {
    const result = clean({ slug: value, stale: value === '--stale' });
    lines = [removedLine(result), ...result.notes];
  }
  process.stdout.write(`${lines.join('\n') || 'No review copies of this project.'}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Scratch stopped: ${String(error.stderr || error.message).trim()}\n`); process.exitCode = 1; });
}
