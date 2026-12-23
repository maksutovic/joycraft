import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { constants, existsSync, lstatSync, mkdirSync, promises as fs, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { workPaths } from './config.mjs';
import { withLock } from './coordinator.mjs';
import { isObject, requireValue, sha256 } from './identity.mjs';
import { sizeOf } from './worktrees.mjs';

// A reviewer breaks the code in a copy, never in the project. Every copy has one home:
// <os temp>/joycraft/<project>-<hash of the repository>/<slug>/<n>/, with its owner file <n>.json beside it.
// A free copy is used again: its files are set back and its packages stay, so nothing is installed twice.
// The end of the queue removes the copies of its slug (close.mjs, archive.mjs). A size counts whole files;
// where the disk clones, a copy takes less than that.
const usage = 'Usage: scratch.mjs take <slug> | release <path> | clean <slug> | clean --stale | list [--root <project>]';
const kind = 'joycraft-scratch';
const day = 24 * 60 * 60 * 1000;
// Packages that work in another folder are cloned. A Python environment names its own folder, so it is
// never cloned, but one that a reviewer makes in the copy stays there for the next one.
const cloned = new Set(['node_modules', 'vendor']);
const kept = new Set([...cloned, '.venv', 'venv']);

// A Git hook sets these for the project; in a copy they would point Git back at it.
const gitEnv = { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined, GIT_OBJECT_DIRECTORY: undefined, GIT_PREFIX: undefined };
const git = (cwd, args) => execFileSync('git', args, { cwd, env: gitEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
const isDir = file => lstatSync(file, { throwIfNoEntry: false })?.isDirectory() === true;
const names = dir => (isDir(dir) ? readdirSync(dir).sort() : []);
const undated = name => name.replace(/^\d{4}-\d{2}-\d{2}-/, '');
const base = () => path.join(realpathSync(tmpdir()), 'joycraft');
const plural = count => `${count} review ${count === 1 ? 'copy' : 'copies'}`;
const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.ceil(bytes / 1e6)} MB`);

function slugOf(value) {
  requireValue(typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value), `The slug must be one folder name: ${value}`);
  return undated(value);
}

/** The project, its Git top folder and the home of its copies, which all linked worktrees share. */
function locate(root) {
  const project = realpathSync(root);
  let common = project, top = null;
  try { [common, top] = git(project, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--show-toplevel']).split('\n').map(item => item && realpathSync(item)); } catch { /* not a Git repository */ }
  const name = path.basename(path.basename(common) === '.git' ? path.dirname(common) : common).replace(/[^\w.-]/g, '-');
  return { project, top, common, home: path.join(base(), `${name}-${sha256(common).slice(0, 10)}`) };
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

/** The processes above this one, nearest first: the shell of one command, then the agent that runs it. */
function ancestors() {
  let table;
  try { table = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,comm='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return []; }
  const processes = new Map([...table.matchAll(/^\s*(\d+)\s+(\d+)\s+(.*)$/gm)].map(([, pid, parent, command]) => [Number(pid), { pid: Number(pid), parent: Number(parent), command }]));
  const found = [];
  for (let at = processes.get(process.ppid); at && at.pid > 1 && !found.includes(at); at = processes.get(at.parent)) found.push(at);
  return found;
}

/** The agent that takes a copy. The shell around one command ends with it, so it says nothing. */
const holder = () => ancestors().find(item => !/(?:^|[/-])(?:(?:ba|z|da|k|fi|c|tc)?sh|timeout|env)$/.test(item.command.trim()))?.pid ?? null;

/** Whether the process that took a copy has ended. Without a process id (no `ps`), a day must pass. */
const gone = owner => (owner.pid ? !alive(owner.pid) : Date.now() - Date.parse(owner.takenAt) > day);

/** Whether the slug's work has ended in the project that took the copy: archived, every spec done, or no project any more. */
function closed({ project, slug }) {
  try {
    if (!existsSync(project)) return true;
    const paths = workPaths(project);
    const folder = home => names(path.join(project, home)).find(name => undated(name) === slug);
    const open = folder(paths.features);
    if (!open) return folder(paths.archive) !== undefined;
    const { specs } = JSON.parse(readFileSync(path.join(project, paths.features, open, 'specs/.joycraft-spec-queue.json'), 'utf8'));
    return specs.length > 0 && specs.every(spec => spec.status === 'done');
  } catch { return false; }
}

/** The owner record beside a copy, or null when the file is not ours for this repository and slug. */
function readOwner(file, { common, slug }) {
  try {
    if (!lstatSync(file).isFile()) return null;
    const owner = JSON.parse(readFileSync(file, 'utf8'));
    return isObject(owner) && owner.kind === kind && owner.repository === common && owner.slug === slug && isObject(owner.packages) ? owner : null;
  } catch { return null; }
}

function writeOwner(file, owner) {
  writeFileSync(`${file}.${process.pid}`, `${JSON.stringify(owner, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${file}.${process.pid}`, file);
}

/** Every copy of the project, or of one slug, and what lies beside them without an owner file of ours. */
function find({ common, home }, only) {
  const copies = [], foreign = [];
  if (!isDir(base())) return { copies, foreign };
  for (const slug of names(home).filter(name => (only ? name === only : !name.startsWith('copies.lock')))) {
    const dir = path.join(home, slug);
    if (!isDir(dir)) { foreign.push(dir); continue; }
    const owned = new Set();
    for (const name of readdirSync(dir)) {
      const number = /^([1-9]\d*)\.json$/.exec(name)?.[1];
      const owner = number && readOwner(path.join(dir, name), { common, slug });
      if (!owner) continue;
      owned.add(name).add(number);
      copies.push({ number: Number(number), file: path.join(dir, name), tree: path.join(dir, number), owner });
    }
    foreign.push(...names(dir).filter(name => !owned.has(name)).map(name => path.join(dir, name)));
  }
  return { copies, foreign };
}

/** Copy one file or link as it is; a file is a clone where Node and the disk allow it. Returns its size. */
async function copyOne(from, to) {
  const stat = lstatSync(from, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) await fs.symlink(await fs.readlink(from), to);
  if (!stat?.isFile()) return 0;
  await fs.copyFile(from, to, constants.COPYFILE_FICLONE);
  return stat.size;
}

/** Copy a package folder to a place that does not exist yet. */
async function copyTree(from, to) {
  // Node's own clone flag writes a full copy on macOS (measured with Node 24); the system's cp clones.
  if (process.platform === 'darwin') { execFileSync('/bin/cp', ['-Rc', from, to], { stdio: ['ignore', 'ignore', 'pipe'] }); return; }
  await fs.mkdir(to);
  await Promise.all((await fs.readdir(from, { withFileTypes: true })).map(entry => (entry.isDirectory() ? copyTree : copyOne)(path.join(from, entry.name), path.join(to, entry.name))));
}

/** Empty a copy but for its packages. A package folder that holds project files (`folders`) is emptied too. */
function wipe(dir, folders, relative = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name), name = relative + entry.name;
    if (!entry.isDirectory() || name === '.git') { rmSync(child, { recursive: true, force: true }); continue; }
    if (kept.has(entry.name) && !folders.has(name)) continue;
    wipe(child, folders, `${name}/`);
    try { rmdirSync(child); } catch { /* it holds packages */ }
  }
}

/** Changes when an install changes the packages. */
const stamp = folder => Math.max(...['', '.package-lock.json', '.modules.yaml', '.yarn-integrity'].map(name => statSync(path.join(folder, name), { throwIfNoEntry: false })?.mtimeMs ?? 0));

/** Make the copy hold the project's current state: tracked and new files, never ignored ones, with the packages. */
async function fill({ top, common }, { tree, file, owner }) {
  const list = (...args) => git(top, ['ls-files', '-z', ...args, '--exclude-standard']).split('\0').filter(Boolean);
  const all = list('--cached', '--others');
  const isLink = name => lstatSync(path.join(top, name), { throwIfNoEntry: false })?.isSymbolicLink();
  const packages = [...list('--others', '--ignored', '--directory'), ...all.filter(isLink)].map(name => name.replace(/\/$/, ''))
    .filter(name => cloned.has(path.posix.basename(name)) && statSync(path.join(top, name), { throwIfNoEntry: false })?.isDirectory());
  const files = all.filter(name => !packages.includes(name));
  const folders = new Set();
  for (const name of files) for (let at = path.posix.dirname(name); at !== '.' && !folders.has(at); at = path.posix.dirname(at)) folders.add(at);

  mkdirSync(tree, { recursive: true });
  wipe(tree, folders);
  for (const name of folders) mkdirSync(path.join(tree, name), { recursive: true });
  let bytes = 0;
  for (const each of await Promise.all(files.map(name => copyOne(path.join(top, name), path.join(tree, name))))) bytes += each;
  for (const name of packages) {
    const from = realpathSync(path.join(top, name)), to = path.join(tree, name), now = stamp(from);
    if (owner.packages[name]?.stamp !== now || !isDir(to)) {
      // Forgotten until the copy is whole, so a stopped run never leaves half of the packages for the next one.
      delete owner.packages[name];
      writeOwner(file, owner);
      rmSync(to, { recursive: true, force: true });
      mkdirSync(path.dirname(to), { recursive: true });
      await copyTree(from, to);
      owner.packages[name] = { stamp: now, bytes: sizeOf(to) };
    }
    bytes += owner.packages[name].bytes;
  }
  // A Git folder of its own that reads the project's objects: a reviewer can check out the base or
  // restore a file here, and nothing it does reaches the project's index, branches or remote.
  git(tree, ['init', '-q', '--template=', '.']);
  mkdirSync(path.join(tree, '.git/objects/info'), { recursive: true });
  writeFileSync(path.join(tree, '.git/objects/info/alternates'), `${path.join(common, 'objects')}\n`);
  let head = null;
  try { head = git(top, ['rev-parse', '-q', '--verify', 'HEAD']).trim(); } catch { /* no commit yet */ }
  if (head) git(tree, ['reset', '-q', head]);
  writeOwner(file, Object.assign(owner, { bytes }));
}

/** Give back the path of a ready copy: a free one of this slug, else a new one. */
export async function take({ root = process.cwd(), slug: value }) {
  const slug = slugOf(value), where = locate(root);
  requireValue(where.top, `Not a Git working tree: ${where.project}`);
  const dir = path.join(where.home, slug);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const copy = withLock(path.join(where.home, 'copies'), () => {
    const free = find(where, slug).copies.find(({ owner }) => owner.project === where.project && (!owner.taken || gone(owner)));
    let number = free?.number ?? 1;
    while (!free && [`${number}`, `${number}.json`].some(name => lstatSync(path.join(dir, name), { throwIfNoEntry: false }))) number += 1;
    const file = path.join(dir, `${number}.json`);
    const owner = { schemaVersion: 1, kind, repository: where.common, project: where.project, slug, pid: holder(), takenAt: new Date().toISOString(), taken: true, bytes: 0, packages: free?.owner.packages ?? {} };
    writeOwner(file, owner);
    return { tree: path.join(dir, `${number}`), file, owner };
  });
  try { await fill(where, copy); } catch (error) {
    remove(copy);
    throw error;
  }
  return path.join(copy.tree, path.relative(where.top, where.project));
}

/** Mark a copy free. The path is the one `take` gave, or any path in the copy. */
export function release(target) {
  const [group, slug, number] = path.relative(base(), realpathSync(target)).split(path.sep);
  const file = path.join(base(), group, slug ?? '', `${number}.json`);
  const owner = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  requireValue(owner?.kind === kind, `Not a Joycraft copy: ${target}`);
  writeOwner(file, { ...owner, taken: false });
}

function remove({ tree, file }) {
  rmSync(tree, { recursive: true, force: true, maxRetries: 3 });
  rmSync(file, { force: true });
}

/** Remove the copies of one slug, or with `stale` those of ended work. Returns what was done, a line for each exception. */
export function clean({ root = process.cwd(), slug: value, stale = false }) {
  const where = locate(root), slug = stale ? null : slugOf(value);
  const result = { removed: 0, bytes: 0, notes: [] };
  if (!isDir(base()) || !isDir(where.home)) return result;
  // A copy that this agent took itself is not in another's hands: at the end of the work it goes too.
  const mine = new Set(ancestors().map(item => item.pid));
  const chosen = withLock(path.join(where.home, 'copies'), () => {
    const { copies, foreign } = find(where, slug);
    result.notes.push(...foreign.map(item => `Left alone: ${item} has no Joycraft owner file for this project.`));
    return copies.filter(({ owner }) => !stale || gone(owner) || closed(owner)).filter(({ tree, file, owner }) => {
      if (owner.taken && owner.pid && !mine.has(owner.pid) && alive(owner.pid)) {
        result.notes.push(`Kept: ${tree} is in use by process ${owner.pid}.`);
        return false;
      }
      writeOwner(file, { ...owner, taken: true, pid: process.pid, packages: {} });
      return true;
    });
  });
  for (const copy of chosen) {
    try { remove(copy); result.removed += 1; result.bytes += copy.owner.bytes; }
    catch (error) { result.notes.push(`Not removed: ${copy.tree}: ${error.message}`); }
  }
  // Only empty folders go; anything else in them stays.
  for (const dir of [...(slug ? [slug] : names(where.home)).map(name => path.join(where.home, name)), where.home]) try { rmdirSync(dir); } catch { /* not empty, or not a folder */ }
  return result;
}

const removedLine = ({ removed, bytes }) => `Removed ${plural(removed)}, ${size(bytes)}.`;

/** The end of a queue or a small job: remove its copies. It never fails the close; each line is a note. */
export function endOfWork(root, slug) {
  try {
    const result = clean({ root, slug });
    return [...(result.removed ? [removedLine(result)] : []), ...result.notes].map(line => `Note: ${line}`);
  } catch (error) { return [`Note: review copies were not removed: ${error.message.split('\n')[0]}`]; }
}

/** What a stopped queue left behind: a key that names those copies, and one line. Null when there is nothing. It reads the owner files only. */
export function leftovers(root) {
  if (!isDir(base())) return null;
  const old = find(locate(root)).copies.filter(({ owner }) => gone(owner) || (!owner.taken && closed(owner)));
  if (!old.length) return null;
  return { key: old.map(({ tree, owner }) => `${tree} ${owner.takenAt}`).sort().join('\n'),
    line: `${old.length} old review ${old.length === 1 ? 'copy' : 'copies'}, ${size(old.reduce((sum, { owner }) => sum + owner.bytes, 0))}: node .joycraft/runtime/scratch.mjs clean --stale` };
}

function age(from) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(from)) / 60_000));
  return minutes < 60 ? `${minutes} min` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;
}

function listLines(root) {
  const { copies, foreign } = find(locate(root));
  return [...copies.map(({ tree, owner }) => `${tree}  ${size(sizeOf(tree))}  ${age(owner.takenAt)}  ${gone(owner) || closed(owner) ? 'old' : owner.taken ? `in use by process ${owner.pid ?? 'unknown'}` : 'free'}`),
    ...foreign.map(item => `${item}  no Joycraft owner file for this project`)];
}

export async function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--root');
  const root = at < 0 ? process.cwd() : path.resolve(argv[at + 1] ?? '');
  const [command, value, ...rest] = at < 0 ? argv : argv.toSpliced(at, 2);
  requireValue(!rest.length && (command === 'list' ? value === undefined : ['take', 'release', 'clean'].includes(command) && value), usage);
  let lines;
  if (command === 'take') lines = [await take({ root, slug: value })];
  else if (command === 'release') { release(value); lines = [`Released ${value}`]; }
  else if (command === 'list') lines = listLines(root);
  else {
    const result = clean({ root, slug: value, stale: value === '--stale' });
    lines = [removedLine(result), ...result.notes];
  }
  process.stdout.write(`${lines.join('\n') || 'No Joycraft copies of this project.'}\n`);
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Scratch stopped: ${String(error.stderr || error.message).trim()}\n`); process.exitCode = 1; });
}
