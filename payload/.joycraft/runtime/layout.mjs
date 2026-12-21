import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configFile, defaults, readConfig, readOnlyRoot, withPaths, workKeys } from './config.mjs';
import { isObject, parseJson, requireValue } from './identity.mjs';

// The opt-in move of Joycraft's work folders (paths.features, paths.archive,
// paths.context) to the joycraft/ defaults, so a docs/ folder holds only the
// project's own pages. The plan is the default; --yes moves; --decline records
// the no so update stops offering it. It never commits, never edits a
// read-only folder (paths.readOnly) and leaves archived history as it is.

const queueName = path.posix.join('specs', '.joycraft-spec-queue.json');
const preferencesFile = '.joycraft/preferences.json';
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function git(root, args, empty = []) {
  try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) { return empty.includes(error.status) ? '' : null; }
}

/** Markdown files under a folder, project-relative, no symlinks followed. */
function markdown(root, folder) {
  const out = [];
  const walk = dir => {
    let entries = [];
    try { entries = readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) out.push(child);
    }
  };
  walk(folder);
  return out.sort();
}

/** `text` with each moved folder prefix replaced, and the number of lines that changed. */
function rewrite(text, moves) {
  let lines = 0;
  const next = text.split('\n').map(line => {
    let changed = line;
    for (const { from, to } of moves) changed = changed.replace(new RegExp(`(?<![\\w./-])${escape(from)}(?![\\w-])`, 'g'), to);
    if (changed !== line) lines += 1;
    return changed;
  }).join('\n');
  return { text: next, lines };
}

/**
 * The project's other files that name a moved folder (code, tests, tool settings, other docs).
 * The move leaves them alone, so the person must see them before the yes. Left out: Joycraft's own
 * installed files, archived history and Git-ignored files. Null without Git: not checked.
 */
function references(root, config, moves, handled) {
  const found = git(root, ['grep', '-lIzF', '--untracked', ...moves.flatMap(move => ['-e', move.from]), '--', '.'], [1]);
  if (found === null) return null;
  let installed = {};
  try { installed = JSON.parse(readFileSync(path.join(root, '.joycraft/installation.json'), 'utf8')).files ?? {}; } catch { /* not installed by the CLI */ }
  const own = new Set(Array.isArray(installed) ? installed.map(file => file.path ?? file) : Object.keys(installed));
  return found.split('\0').filter(file => file && !handled.has(file) && !own.has(file)
    && !/^\.joycraft(?:-backups)?\//.test(file) && !file.startsWith(`${config.paths.archive}/`)
    && rewrite(readFileSync(path.join(root, file), 'utf8'), moves).lines).sort()
    .map(file => readOnlyRoot(config.paths, file) ? `${file} (read-only: the owner edits it)` : file);
}

/** What the move does, and why it cannot run (`problems`). Writes nothing. */
export function planMove(root) {
  const config = readConfig(root);
  const target = defaults.paths;
  const moves = workKeys.filter(key => config.paths[key] !== target[key]).map(key => ({ key, from: config.paths[key], to: target[key], exists: existsSync(path.join(root, config.paths[key])) }));
  const problems = [];
  for (const move of moves) {
    if (existsSync(path.join(root, move.to))) problems.push(`${move.to} already exists; move or merge it by hand first.`);
    if (move.exists && lstatSync(path.join(root, move.from)).isSymbolicLink()) problems.push(`${move.from} is a symbolic link; move it by hand.`);
    if (readOnlyRoot(config.paths, move.to)) problems.push(`${move.to} is in a read-only folder (paths.readOnly).`);
  }
  const features = path.join(root, config.paths.features);
  const queued = existsSync(features) ? readdirSync(features).filter(name => existsSync(path.join(features, name, queueName))) : [];
  if (queued.length) problems.push(`These features have a spec queue, which records file paths: ${queued.join(', ')}. Archive them at session end first.`);
  const files = [];
  const moved = moves.map(({ from, to }) => ({ from, to }));
  for (const file of ['AGENTS.md', 'CLAUDE.md', configFile]) {
    const text = existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : null;
    if (text === null) continue;
    const { lines } = rewrite(text, moved);
    if (lines) files.push({ path: file, lines });
  }
  const context = moves.find(move => move.key === 'context');
  for (const page of markdown(root, config.paths.context)) {
    const { lines } = rewrite(readFileSync(path.join(root, page), 'utf8'), moved);
    if (lines) files.push({ path: context ? `${context.to}${page.slice(context.from.length)}` : page, lines });
  }
  const handled = new Set(['AGENTS.md', 'CLAUDE.md', configFile, ...markdown(root, config.paths.context)]);
  const others = moves.length ? references(root, config, moved, handled) : [];
  return { moves, files, others, problems, paths: { ...Object.fromEntries(workKeys.map(key => [key, target[key]])) } };
}

/** The plan as lines a person reads. */
export function formatMove(plan) {
  if (!plan.moves.length) return ['Joycraft\'s folders are already in joycraft/. Nothing to move.'];
  return [
    'Move Joycraft\'s folders into joycraft/:',
    ...plan.moves.map(move => move.exists ? `  git mv ${move.from} ${move.to}` : `  ${move.from} does not exist; only its path changes`),
    `  ${configFile}: paths become ${workKeys.map(key => plan.paths[key]).join(', ')}`,
    ...plan.files.filter(file => file.path !== configFile).map(file => `  rewrite ${file.path}: ${file.lines} line(s) name the old folders`),
    ...(plan.others === null ? ['  Not checked (no Git repository): other files that name the old folders.'] : []),
    ...(plan.others?.length ? [
      `  Not changed: ${plan.others.length} other file(s) also name the old folders. Show the user this list, and edit them only on their yes:`,
      ...plan.others.map(file => `    ${file}`),
    ] : []),
    '  Archived features keep their old paths: they are history. Nothing is committed.',
    ...plan.problems.map(problem => `  Cannot move: ${problem}`),
  ];
}

/** Move the folders and rewrite the lines the plan lists. Refuses when the plan has a problem. */
export function applyMove(root) {
  const plan = planMove(root);
  requireValue(plan.problems.length === 0, `layout.mjs move stopped; nothing moved.\n${plan.problems.map(problem => `- ${problem}`).join('\n')}`);
  if (!plan.moves.length) return plan;
  const moved = plan.moves.map(({ from, to }) => ({ from, to }));
  // Rewrite the lines first in the old places, then move: the plan's files are read once.
  const config = readConfig(root);
  const pages = ['AGENTS.md', 'CLAUDE.md', ...markdown(root, config.paths.context)];
  for (const file of pages) {
    const local = path.join(root, file);
    if (!existsSync(local)) continue;
    const before = readFileSync(local, 'utf8');
    const { text, lines } = rewrite(before, moved);
    if (lines) writeFileSync(local, text);
  }
  const yaml = existsSync(path.join(root, configFile)) ? readFileSync(path.join(root, configFile), 'utf8') : null;
  writeFileSync(path.join(root, configFile), withPaths(yaml === null ? null : rewrite(yaml, moved).text, plan.paths));
  for (const move of plan.moves.filter(item => item.exists)) {
    mkdirSync(path.dirname(path.join(root, move.to)), { recursive: true });
    const tracked = git(root, ['ls-files', '--', move.from]);
    if (!(tracked && git(root, ['mv', '--', move.from, move.to]) !== null)) renameSync(path.join(root, move.from), path.join(root, move.to));
  }
  return { ...plan, applied: true };
}

/** Record the no: update stops offering the move. Other preferences stay. */
export function declineMove(root) {
  const file = path.join(realpathSync(root), preferencesFile);
  const preferences = existsSync(file) ? parseJson(readFileSync(file, 'utf8'), preferencesFile) : { schemaVersion: 1 };
  requireValue(isObject(preferences), `${preferencesFile} must contain an object`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ ...preferences, layout: { ...(isObject(preferences.layout) ? preferences.layout : {}), move: 'declined' } }, null, 2)}\n`);
  return 'declined';
}

const usage = 'Usage: layout.mjs move [--yes | --decline] [--root <project>]';

export async function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  const at = args.indexOf('--root');
  const root = path.resolve(at === -1 ? '.' : (args.splice(at, 2)[1] ?? '.'));
  requireValue(args[0] === 'move' && args.length <= 2 && (args.length === 1 || ['--yes', '--decline'].includes(args[1])), usage);
  if (args[1] === '--decline') { process.stdout.write('Kept the current folders; update will not offer the move again.\n'); return declineMove(root); }
  if (args[1] === '--yes') {
    const result = applyMove(root);
    process.stdout.write(`${formatMove(result).join('\n')}\n${result.applied ? 'Moved. Review with git status, run node .joycraft/runtime/wiring.mjs, then commit.\n' : ''}`);
    return result;
  }
  const plan = planMove(root);
  process.stdout.write(`${formatMove(plan).join('\n')}\n${plan.moves.length && !plan.problems.length ? 'Run with --yes to move, or --decline to keep the folders where they are.\n' : ''}`);
  if (plan.problems.length) process.exitCode = 1;
  return plan;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
