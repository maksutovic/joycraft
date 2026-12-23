import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configFile, defaults, legacyPaths, parseConfig, readConfig, readOnlyRoot, withPaths, workKeys } from './config.mjs';
import { ignoredPaths } from './close.mjs';
import { isObject, parseJson, requireValue } from './identity.mjs';
import { checkWiring, contextMap, linkDefinitions, readableLines, rowTargets } from './wiring.mjs';

// The opt-in move of Joycraft's work folders (paths.features, paths.archive,
// paths.context) to the joycraft/ defaults, so a docs/ folder holds only the
// project's own pages. The plan is the default; --yes moves; --decline records
// the no so update stops offering it. It never commits, never edits a
// read-only folder (paths.readOnly) and leaves archived history as it is. It is all
// or nothing: every check runs before the first write, and a failure is undone.

const queueName = path.posix.join('specs', '.joycraft-spec-queue.json');
const preferencesFile = '.joycraft/preferences.json';
const entryFiles = ['AGENTS.md', 'CLAUDE.md'];
const strayAdvice = 'A branch from before the paths changed brought it back. Do not move it, because the queue records its paths. Archive it on that branch as it was before the merge, then merge again.';
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function git(root, args, empty = [], input = '', encoding = 'utf8') {
  try { return execFileSync('git', args, { cwd: root, encoding, input: Buffer.from(input), stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }); }
  catch (error) { return empty.includes(error.status) ? '' : null; }
}

/** Files and links under a folder, project-relative, no links followed. `skip` names folders left out. */
function entriesUnder(root, folder, skip = []) {
  const out = [];
  const walk = dir => {
    if (skip.includes(dir)) return;
    let entries = [];
    try { entries = readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else out.push({ file: child, link: entry.isSymbolicLink(), plain: entry.isFile() });
    }
  };
  walk(folder);
  return out.sort((a, b) => a.file < b.file ? -1 : 1);
}

/** The context pages the move rewrites. Feature and archive folders inside the context home are records: they keep their text. */
const contextPages = (root, { context, features, archive }) => entriesUnder(root, context, [features, archive]).filter(entry => entry.plain && /\.md$/i.test(entry.file)).map(entry => entry.file);

/**
 * `text` with each moved folder prefix replaced, and the number of lines that changed. In a page,
 * `/docs/features` counts only in a link or a table row: in prose it can be an address of the website.
 */
function rewrite(text, moves, page = false) {
  let lines = 0;
  // `docs/context.md` is another file, so a dot and a letter end the match. A folder of one word
  // (`docs`) counts only with its slash: the bare word is prose.
  // A leading `/` is the project root, as the wiring check reads it.
  const patterns = moves.map(({ from, to, fold }) => ({ to, pattern: new RegExp(`(?<![\\p{L}\\p{N}_./-])(/|(?:\\.{1,2}/)*)${escape(from)}(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}_])${from.includes('/') ? '' : '(?=/)'}`, fold ? 'giu' : 'gu') }));
  const next = text.split('\n').map(line => {
    let changed = line;
    const rooted = !page || /^\s*\|/.test(line);
    for (const { pattern, to } of patterns) changed = changed.replace(pattern, (whole, up, at, full) => up === '/' && !rooted && !/(?:\]\(|\]:\s+)<?$/.test(full.slice(0, at)) ? whole : up + to);
    if (changed !== line) lines += 1;
    return changed;
  }).join('\n');
  return { text: next, lines };
}

/** True when `text` names a moved folder with backslashes (`docs\\context`). The move never rewrites those: it lists the file. */
const backslashed = (text, moves) => moves.some(({ from, fold }) => new RegExp(`(?<![\\p{L}\\p{N}_-])${from.split('/').map(escape).join('\\\\{1,2}')}(?![\\p{L}\\p{N}_-])${from.includes('/') ? '' : '(?=\\\\)'}`, fold ? 'iu' : 'u').test(text));

/** True when a relative `src` or `href` in a page would lead nowhere after the move. The move never rewrites HTML: it lists the file. */
function htmlBroken(root, file, text, moves) {
  if (!/\.(?:md|html?)$/i.test(file)) return false;
  const folder = path.posix.dirname(movedPath(file, moves));
  return [...text.matchAll(/\b(?:src|href)\s*=\s*(["'])([^"'#?]+)/gi)].some(([, , link]) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(link)) return false;
    let name = link;
    try { name = decodeURI(link); } catch { /* read it as written */ }
    const target = path.posix.join(path.posix.dirname(file), name);
    return !target.startsWith('..') && existsSync(path.join(root, target)) && path.posix.join(folder, name) !== movedPath(target, moves);
  });
}

/**
 * The project's other files that name a moved folder (code, tests, tool settings, other docs).
 * The move leaves them alone (in a page it does rewrite, a path with backslashes), so the person must see them before the yes. Left out: Joycraft's own
 * installed files, archived history and Git-ignored files. Null without Git: not checked.
 */
function references(root, config, moves, handled) {
  const forms = from => [from, ...(from.includes('/') ? [from.replaceAll('/', '\\'), from.replaceAll('/', '\\\\')] : [])];
  const named = git(root, ['-c', 'submodule.recurse=false', '-c', 'grep.fullName=false', 'grep', '--no-color', '-lIzF', '--untracked', ...(moves.some(move => move.fold) ? ['-i'] : []), ...moves.flatMap(move => forms(move.from)).flatMap(form => ['-e', form]), '--', '.'], [1]);
  // A page can also reach a moved folder by a relative link that does not spell its path.
  const pages = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ':(icase)*.md', ':(icase)*.html', ':(icase)*.htm']);
  if (named === null || pages === null) return null;
  const found = [...new Set([...named.split('\0'), ...pages.split('\0')])];
  let installed = {};
  try { installed = JSON.parse(readFileSync(path.join(root, '.joycraft/installation.json'), 'utf8')).files ?? {}; } catch { /* not installed by the CLI */ }
  const own = new Set(Array.isArray(installed) ? installed.map(file => file.path ?? file) : Object.keys(installed));
  return found.filter(file => {
    if (!file || !existsSync(path.join(root, file)) || lstatSync(path.join(root, file)).isSymbolicLink() || own.has(file)
      || /^\.joycraft(?:-backups)?\//.test(file) || file.startsWith(`${config.paths.archive}/`)) return false;
    const text = readFileSync(path.join(root, file), 'utf8');
    return backslashed(text, moves) || htmlBroken(root, file, text, moves) || (!handled.has(file) && (rewrite(text, moves).lines > 0 || (/\.md$/i.test(file) && updated(root, file, text, moves).lines > 0)));
  })
    .map(file => readOnlyRoot(config.paths, file, root) ? `${file} (read-only: the owner edits it)` : movedPath(file, moves)).sort();
}

/** Where a project path sits after the move. */
function movedPath(file, moves) {
  const move = moves.find(({ from, fold }) => {
    const [name, home] = fold ? [file.toLowerCase(), from.toLowerCase()] : [file, from];
    return name === home || name.startsWith(`${home}/`);
  });
  return move ? move.to + file.slice(move.from.length) : file;
}

/**
 * A page's text with each relative Markdown link that the move would break pointed at its target's
 * new place: `../guides/a.md` in a page that moves, or `context/a.md` in a page that stays.
 */
function relink(root, page, text, moves) {
  const folder = path.posix.dirname(movedPath(page, moves));
  return text.replace(/(\]\(|^ {0,3}\[[^\]\n]+\]:[ \t]+)(?:<([^<>\n]+)>|((?:[^()\s<>]|\([^()\s<>]*\))+))/gm, (whole, open, angled, bare) => {
    const [, link, anchor] = /^([^#?]*)(.*)$/.exec(angled ?? bare);
    if (!link || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) return whole;
    let name = link;
    try { name = decodeURI(link); } catch { /* read it as written */ }
    // A leading `/` is the project root, as the wiring check reads it.
    const rooted = name.startsWith('/');
    const target = rooted ? path.posix.normalize(name.slice(1) || '.') : path.posix.join(path.posix.dirname(page), name);
    if (target.startsWith('..') || !existsSync(path.join(root, target))) return whole;
    const wanted = movedPath(target, moves);
    if ((rooted ? target : path.posix.join(folder, name)) === wanted) return whole;
    const next = rooted ? `/${wanted}` : path.posix.relative(folder, wanted) || '.';
    const written = `${name === link ? next : encodeURI(next)}${link.endsWith('/') ? '/' : ''}${anchor}`;
    return open + (angled === undefined ? written : `<${written}>`);
  });
}

const changedLines = (before, after) => { const next = after.split('\n'); return before.split('\n').filter((line, index) => line !== next[index]).length; };

/** The text a page has after the move, and the number of its lines that change. */
function updated(root, page, text, moves) {
  const next = rewrite(relink(root, page, text, moves), moves, true).text;
  return { text: next, lines: changedLines(text, next) };
}

const lstat = file => { try { return lstatSync(file); } catch { return null; } };

/** Why `folder` or a folder above it is not a plain folder of this project, or null. A missing part ends the walk. */
function notPlain(root, folder) {
  const parts = folder.split('/');
  for (let at = 1; at <= parts.length; at += 1) {
    const place = parts.slice(0, at).join('/');
    const stat = lstat(path.join(root, place));
    if (!stat) return null;
    if (stat.isSymbolicLink()) return `${place} is a symbolic link; move it by hand.`;
    if (!stat.isDirectory()) return `${place} is a file, not a folder; rename it first.`;
    if (lstat(path.join(root, place, '.git'))) return `${place} is its own Git repository; move it by hand.`;
  }
  return null;
}

/** Where `file` leads once the folders have moved, through every link on the way, or null when it leads nowhere. `base` is the real project folder. */
function followMoved(base, file, moves) {
  const local = place => path.relative(base, place).split(path.sep).join('/');
  let parts = file.split('/'), done = base;
  for (let links = 0; parts.length;) {
    const next = path.resolve(done, parts.shift());
    const name = local(next);
    const move = moves.find(({ to }) => name === to || name.startsWith(`${to}/`));
    if (!move && movedPath(name, moves) !== name) return null;
    const stat = lstat(move ? path.join(base, move.from + name.slice(move.to.length)) : next);
    if (!stat && !moves.some(({ to }) => to.startsWith(`${name}/`))) return null;
    if (!stat?.isSymbolicLink()) { done = next; continue; }
    if ((links += 1) > 40) return null;
    const to = readlinkSync(move ? path.join(base, move.from + name.slice(move.to.length)) : next);
    if (path.isAbsolute(to)) done = path.parse(to).root;
    parts = [...to.split(/[\\/]/).filter(Boolean), ...parts];
  }
  return done;
}

/** Every symbolic link of the project that the move would break: in a moved folder, an entry file, or anywhere else Git lists. */
function brokenLinks(root, moves) {
  const base = realpathSync.native(root);
  // The disk can hold a name in another letter case than the link's text.
  const same = (a, b) => a !== null && a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
  // Mode 120000 is a link in the index. Git lists an untracked link like any other file.
  const tracked = (git(root, ['ls-files', '-s', '-z']) ?? '').split('\0').filter(line => line.startsWith('120000')).map(line => line.slice(line.indexOf('\t') + 1));
  const others = (git(root, ['ls-files', '-z', '--others', '--exclude-standard']) ?? '').split('\0').filter(Boolean);
  const links = [...moves.flatMap(move => entriesUnder(root, move.from)).filter(entry => entry.link).map(entry => entry.file),
    ...[...entryFiles, ...tracked, ...others].filter(file => lstat(path.join(root, file))?.isSymbolicLink())];
  return [...new Set(links)].filter(file => {
    let now;
    try { now = realpathSync.native(path.join(root, file)); } catch { return false; }
    return !same(followMoved(base, movedPath(file, moves), moves), path.resolve(base, movedPath(path.relative(base, now).split(path.sep).join('/'), moves)));
  });
}

/** True when the disk opens `folder` in another letter case too (macOS, Windows). */
function foldsCase(root, folder) {
  const [a, b] = [folder, folder.toUpperCase()].map(name => { try { return statSync(path.join(root, name), { bigint: true }); } catch { return null; } });
  return Boolean(a && b && a.ino === b.ino && a.dev === b.dev);
}

/** The project files that the Context Map rows in AGENTS.md lead to, in order; null for a target that is not there. */
function mapTargets(root) {
  let text;
  try { text = readFileSync(path.join(root, 'AGENTS.md'), 'utf8'); } catch { return []; }
  const definitions = linkDefinitions(readableLines(text));
  return (contextMap(text) ?? []).filter(line => /^\s*\|/.test(line)).flatMap(row => rowTargets(row, definitions))
    .map(target => existsSync(path.join(root, target)) ? target : null);
}

/** The feature folders under `home` that hold a spec queue. */
function queuesIn(root, home) {
  const folder = path.join(root, home);
  return lstat(folder)?.isDirectory() ? readdirSync(folder).filter(name => existsSync(path.join(folder, name, queueName))) : [];
}

/** Files not in Git that an ignore rule for the new place hides: after the move `git status` would not show them. */
function hiddenFiles(root, moves) {
  return moves.filter(move => move.exists).flatMap(({ from, to }) => ignoredPaths(root, (git(root, ['ls-files', '-z', '--others', '--exclude-standard', '--', from]) ?? '')
    .split('\0').filter(Boolean).map(file => to + file.slice(from.length))).map(item => item.path));
}

/** The branches that hold an unfinished spec queue in one of the `homes`, with a fixed number of Git processes however many branches there are. */
function openBranches(root, homes) {
  const all = git(root, ['for-each-ref', '--no-merged=HEAD', '--format=%(refname) %(symref)', 'refs/heads', 'refs/remotes']);
  const failed = 'Git could not list the work on other branches. Run git status to see why. Nothing moved.';
  requireValue(all !== null || git(root, ['rev-parse', '--verify', '-q', 'HEAD']) === null, failed);
  const refs = (all ?? '').split('\n')
    .filter(line => line.endsWith(' ')).map(line => line.trim());
  if (!refs.length) return [];
  // `^HEAD`, not `--not`: Git before 2.42 takes no option here. A branch that never changed a queue HEAD has archived is left out: a merge drops that queue.
  const fold = ['.joycraft', ...homes].some(folder => foldsCase(root, folder));
  const listed = (args, lines, encoding) => {
    const result = git(root, args, [], lines.map(line => `${line}\n`).join(''), encoding);
    requireValue(result !== null, failed);
    return result;
  };
  const objects = listed(['rev-list', '--objects', '--stdin'], [...refs, '^HEAD', '--', ...homes.map(home => `:(literal${fold ? ',icase' : ''})${home}`)]);
  const queues = objects.split('\n').filter(line => line.endsWith(`/${queueName}`)).map(line => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]);
  const finished = text => { try { const { specs } = JSON.parse(text); return specs.length > 0 && specs.every(spec => spec.status === 'done'); } catch { return false; } };
  // Each entry is `<id> blob <size>`, the bytes, a line end. Every distinct queue is read once.
  const bytes = listed(['cat-file', '--batch'], queues.map(([id]) => id), 'buffer');
  const open = new Set();
  for (let at = 0; at < bytes.length;) {
    const end = bytes.indexOf(10, at);
    const [id, , size] = bytes.toString('utf8', at, end).split(' ');
    if (!finished(bytes.toString('utf8', end + 1, end + 1 + Number(size)))) open.add(id);
    at = end + 2 + Number(size);
  }
  const wanted = refs.flatMap(ref => [...new Set(queues.filter(([id]) => open.has(id)).map(([, file]) => file))].map(file => [ref, file]));
  const found = listed(['cat-file', '--batch-check=%(objectname)'], wanted.map(([ref, file]) => `${ref}:${file}`)).split('\n');
  return [...new Set(wanted.filter((_, index) => open.has(found[index])).map(([ref]) => ref.replace(/^refs\/(?:heads|remotes)\//, '')))];
}

/** Files that Git ignores by a rule for the old place only: after the move `git add` would take them. A rule inside the folder moves with it. */
function exposedFiles(root, moves) {
  return moves.filter(move => move.exists).flatMap(({ from, to }) => {
    const files = (git(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', from]) ?? '').split('\0').filter(Boolean);
    const outside = ignoredPaths(root, files).filter(({ rule }) => !rule.startsWith(`${from}/`)).map(item => item.path);
    const place = file => to + file.slice(from.length);
    const kept = new Set(ignoredPaths(root, outside.map(place)).map(item => item.path));
    return outside.map(place).filter(file => !kept.has(file));
  });
}

/** What the move does, and why it cannot run (`problems`). Writes nothing. `branches` also looks for open queues on other branches; an offer leaves that out. `edits` holds each file's bytes before and its text after. */
export function planMove(root, { branches = false } = {}) {
  const config = readConfig(root);
  const target = defaults.paths;
  const moves = workKeys.filter(key => config.paths[key] !== target[key]).map(key => ({ key, from: config.paths[key], to: target[key], exists: existsSync(path.join(root, config.paths[key])), fold: foldsCase(root, config.paths[key]) }));
  const paths = Object.fromEntries(workKeys.map(key => [key, target[key]]));
  // joycraft.yaml names the new folder, but only the old one is there: a move stopped halfway, or the old one is the project's.
  const unfinished = config.source === null ? [] : workKeys.filter(key => config.paths[key] === target[key] && existsSync(path.join(root, legacyPaths[key])))
    .map(key => ({ key, from: legacyPaths[key], to: target[key], there: Boolean(lstat(path.join(root, target[key]))), queued: key === 'features' ? queuesIn(root, legacyPaths[key]) : [] }))
    .filter(item => !item.there || item.queued.length);
  if (!moves.length) return { moves, files: [], others: [], problems: [], paths, edits: [], unfinished };
  const problems = [];
  const real = place => { try { return realpathSync.native(path.join(root, place)); } catch { return null; } };
  for (const move of moves) {
    const taken = notPlain(root, path.posix.dirname(move.to));
    if (taken) problems.push(taken);
    else if (lstat(path.join(root, move.to))) {
      problems.push(move.exists ? `${move.to} already exists; move or merge it by hand first.`
        : `${move.to} exists and ${move.from} does not: an earlier move may have stopped halfway. Check git status, move ${move.to} back to ${move.from} with git mv (make the folder ${path.posix.dirname(move.from)} first), then run this again.`);
    } else {
      // The index can hold a file that is not on the disk, as its only copy: a move would replace it.
      const parent = path.posix.dirname(move.to);
      const held = [...new Set((git(root, ['ls-files', '-z', '--', `:(literal,icase)${parent}`]) ?? '').split('\0'))]
        .filter(file => { const name = file.toLowerCase(); return name === parent || name === move.to || name.startsWith(`${move.to}/`); });
      if (held.length) problems.push(`Git already tracks files where ${move.to} would go, but they are not on the disk: ${held.slice(0, 5).join(', ')}${held.length > 5 ? ', …' : ''}. Bring them back to the disk or commit what you want to keep, then move the folder by hand.`);
    }
    const source = notPlain(root, move.from);
    if (source) problems.push(source);
    if (readOnlyRoot(config.paths, move.to, root)) problems.push(`${move.to} is in a read-only folder (paths.readOnly).`);
  }
  const queued = queuesIn(root, config.paths.features);
  if (queued.length) problems.push(`These features have a spec queue, which records file paths: ${queued.join(', ')}. Archive them at session end first.`);
  // A branch from before the paths changed can bring a queue back to docs/features. No close here can archive it.
  const stray = real(config.paths.features) === real(legacyPaths.features) ? [] : queuesIn(root, legacyPaths.features);
  if (stray.length) problems.push(`${legacyPaths.features} holds a feature with a spec queue, but ${configFile} says ${config.paths.features}: ${stray.join(', ')}. ${strayAdvice}`);
  // A merge after the move would bring such a queue back in the old folder, with the old paths in it.
  const homes = [...new Set([config.paths.features, legacyPaths.features])];
  const held = branches ? openBranches(root, homes) : [];
  if (held.length) problems.push(`These branches have an open spec queue in ${homes.join(' or ')}: ${held.join(', ')}. Archive each feature on its branch and merge it first. If nobody needs a branch any more, ask the user what to do with it.`);
  // Git lists a file that a sparse checkout leaves off the disk with S. The checks above cannot see it, and the move would leave it behind.
  const sparse = [...new Set([...moves.map(move => move.from), ...homes])].filter(home => (git(root, ['ls-files', '-t', '-z', '--', `:(literal)${home}`]) ?? '').split('\0')
    .some(line => line.startsWith('S ') && !lstat(path.join(root, line.slice(2)))));
  if (sparse.length) problems.push(`This is a sparse checkout, and files in ${sparse.join(', ')} are not on the disk. Bring them back first: git sparse-checkout add ${sparse.join(' ')}`);
  const moved = moves.map(({ from, to, fold }) => ({ from, to, fold }));
  const broken = brokenLinks(root, moved.filter((_, index) => moves[index].exists));
  if (broken.length) problems.push(`The move would break ${broken.length === 1 ? 'this symbolic link' : 'these symbolic links'}: ${broken.slice(0, 5).join(', ')}${broken.length > 5 ? ', …' : ''}. Change or remove ${broken.length === 1 ? 'it' : 'them'} first.`);

  const files = [], edits = [], prose = [];
  const pages = contextPages(root, config.paths);
  const plain = entryFiles.filter(file => lstat(path.join(root, file))?.isFile()).map(real);
  for (const file of [...entryFiles, ...pages, configFile]) {
    const stat = lstat(path.join(root, file));
    if (!stat && file !== configFile) continue;
    const link = stat?.isSymbolicLink();
    // CLAUDE.md linked to AGENTS.md (or the reverse) gets its edit through the plain one.
    if (link && file !== configFile && plain.includes(real(file))) continue;
    let before = null;
    if (stat) { try { before = readFileSync(path.join(root, file)); } catch { problems.push(`${file} cannot be read.`); continue; } }
    const text = before?.toString('utf8') ?? null;
    const { text: after, lines } = text === null ? { text: null, lines: 0 } : file === configFile ? rewrite(text, moved) : updated(root, file, text, moved);
    // The lines keep their numbers. One that still names an old folder has `/docs/...` in prose, which can be a website address.
    if (text !== null && file !== configFile) after.split('\n').forEach((line, index) => { if (rewrite(line, moved).lines) prose.push(`${movedPath(file, moved)}:${index + 1}`); });
    if (!lines && file !== configFile) continue;
    if (link) problems.push(`${file} is a symbolic link and the move must edit it; make it a plain file, or move by hand.`);
    if (before && !Buffer.from(text, 'utf8').equals(before)) { problems.push(`${file} is not UTF-8 text, so an edit would damage it; save it as UTF-8 first.`); continue; }
    const folder = readOnlyRoot(config.paths, file, root);
    if (folder) problems.push(`${file} is in the read-only folder ${folder} (paths.readOnly) and the move must edit it.`);
    let next = after;
    if (file === configFile) {
      try {
        next = withPaths(after, paths);
        parseConfig(root, next);
      } catch (error) { problems.push(`${configFile} would not be valid after the move: ${error.message}`); }
    }
    edits.push({ file, before, text: next });
    if (lines) files.push({ path: movedPath(file, moved), lines });
  }
  const others = references(root, config, moved, new Set([...entryFiles, configFile, ...pages]));
  return { moves, files, others, prose, exposed: exposedFiles(root, moves), hidden: hiddenFiles(root, moves), problems: [...new Set(problems)], paths, edits, unfinished: unfinished.filter(item => !item.queued.length) };
}

const listLimit = 40;

/** The other files, one per line; a long list becomes folders with counts, so a person can read it. */
function otherLines(others, features) {
  const records = others.filter(file => file.startsWith(`${features}/`));
  const rest = others.filter(file => !records.includes(file));
  const folders = new Map();
  for (const file of rest) {
    const key = file.includes('/') ? `${file.split('/').slice(0, -1).slice(0, 2).join('/')}/` : file;
    folders.set(key, (folders.get(key) ?? 0) + 1);
  }
  return [
    ...(rest.length > listLimit
      ? [...folders].map(([folder, count]) => folder.endsWith('/') ? `${folder} (${count} file(s))` : folder)
      : rest),
    ...(records.length > 5 ? [`${features}/ (${records.length} file(s) of feature records)`] : records),
  ];
}

/** The plan as lines a person reads. */
export function formatMove(plan) {
  const unfinished = (plan.unfinished ?? []).flatMap(({ from, to, there, queued }) => [
    there ? `${configFile} says ${to}, but ${from} has a feature too.` : `${configFile} says ${to}, which does not exist, but ${from} does.`,
    queued.length ? `  It holds a feature with a spec queue: ${queued.join(', ')}. ${strayAdvice}`
      : `  If an earlier move stopped halfway, move ${from} to ${to} with git mv (make the folder ${path.posix.dirname(to)} first), then run this again. If ${from} is your own folder, leave it.`,
  ]);
  if (!plan.moves.length) return unfinished.length ? unfinished : ['Joycraft\'s folders are already in joycraft/. Nothing to move.'];
  return [
    ...unfinished,
    'Move Joycraft\'s folders into joycraft/:',
    ...plan.moves.map(move => move.exists ? `  git mv ${move.from} ${move.to}` : `  ${move.from} does not exist; only its path changes`),
    `  ${configFile}: paths become ${workKeys.map(key => plan.paths[key]).join(', ')}`,
    ...plan.files.filter(file => file.path !== configFile).map(file => `  rewrite ${file.path}: ${file.lines} line(s) name the old folders`),
    ...(plan.others === null ? ['  Not checked (no Git repository): other files that name the old folders.'] : []),
    ...(plan.others?.length ? [
      `  Not changed: ${plan.others.length} other file(s) also name the old folders. Show the user this list, and edit them only on their yes:`,
      ...otherLines(plan.others, plan.paths.features).map(file => `    ${file}`),
    ] : []),
    ...(plan.prose?.length ? [`  Not changed: ${plan.prose.length} line(s) name an old folder with a leading /, which can be a website address. Show the user: ${plan.prose.slice(0, 10).join(', ')}${plan.prose.length > 10 ? ', …' : ''}`] : []),
    ...(plan.exposed?.length ? [`  Git ignores ${plan.exposed.length} file(s) now, but not at the new place. Add an ignore rule for them before you commit: ${plan.exposed.slice(0, 10).join(', ')}${plan.exposed.length > 10 ? ', …' : ''}`] : []),
    ...(plan.hidden?.length ? [`  Git would ignore ${plan.hidden.length} file(s) at the new place, so git status would not show them. Change the ignore rule, or add them to Git first: ${plan.hidden.slice(0, 10).join(', ')}${plan.hidden.length > 10 ? ', …' : ''}`] : []),
    '  Archived features keep their old paths: they are history. Nothing is committed.',
    ...plan.problems.map(problem => `  Cannot move: ${problem}`),
  ];
}

/** Move the folders and rewrite the lines the plan lists. Refuses when the plan has a problem; a failure on the way is undone. */
export function applyMove(root) {
  const plan = planMove(root, { branches: true });
  requireValue(plan.problems.length === 0, `layout.mjs move stopped; nothing moved.\n${plan.problems.map(problem => `- ${problem}`).join('\n')}`);
  if (!plan.moves.length) return plan;
  const at = file => path.join(root, file);
  // A plain rename is only for a folder with no tracked file: after it, Git would not know that a tracked page moved.
  const moveFolder = (from, to, fold) => {
    const tracked = git(root, ['ls-files', '-z', '--', `:(literal${fold ? ',icase' : ''})${from}`]);
    if (tracked === null && lstat(at('.git'))) throw new Error('Git cannot read this repository. Run git status to see why.');
    if (!tracked) { renameSync(at(from), at(to)); return from; }
    // On a disk that ignores letter case, Git still wants the name in its index: `Docs/features`.
    const names = [...new Set(tracked.split('\0').filter(Boolean).map(file => file.slice(0, from.length)))];
    if (names.length > 1) throw new Error(`Git tracks this folder under more than one name: ${names.join(', ')}. Give it one name first.`);
    try { execFileSync('git', ['mv', '--', names[0], to], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { throw new Error(`git mv ${names[0]} ${to} failed: ${String(error.stderr || error.message).trim()}`); }
    return names[0];
  };
  const mapped = mapTargets(root);
  const wiring = () => { const counts = {}; for (const { check } of checkWiring(root).findings) counts[check] = (counts[check] ?? 0) + 1; return counts; };
  const wired = wiring();
  // A write that never started leaves nothing to put back.
  const restore = (file, before) => {
    if (before === null) rmSync(at(file), { force: true });
    else if (!readFileSync(at(file)).equals(before)) writeFileSync(at(file), before);
  };
  const undo = [];
  try {
    // joycraft.yaml goes last: until then it names the folders that a stopped move left behind.
    for (const { file, before, text } of plan.edits.filter(edit => edit.file !== configFile)) {
      undo.push([file, () => restore(file, before)]);
      writeFileSync(at(file), text);
    }
    for (const { from, to, fold } of plan.moves.filter(item => item.exists)) {
      const parent = path.posix.dirname(to);
      if (!existsSync(at(parent))) { undo.push([parent, () => { if (existsSync(at(parent))) rmdirSync(at(parent)); }]); mkdirSync(at(parent)); }
      let source = from;
      undo.push([to, () => { if (!existsSync(at(from)) && existsSync(at(to))) moveFolder(to, source); }]);
      source = moveFolder(from, to, fold);
    }
    // Every Context Map link that led to a page before must still lead to one.
    const after = mapTargets(root);
    const lost = mapped.filter((target, index) => target !== null && !after[index]);
    if (lost.length) throw new Error(`These Context Map links in AGENTS.md would lead nowhere after the move: ${lost.join(', ')}. Write each as a plain project path, then try again.`);
    const { before, text } = plan.edits.find(edit => edit.file === configFile);
    undo.push([configFile, () => restore(configFile, before)]);
    writeFileSync(at(configFile), text);
    // An agent must still reach everything it reached before, also through a link nobody listed.
    const worse = Object.entries(wiring()).filter(([check, count]) => count > (wired[check] ?? 0)).map(([check]) => check);
    if (worse.length) throw new Error(`The entry files would no longer lead agents to the rules (${worse.join(', ')}). Run node .joycraft/runtime/wiring.mjs, and check each link that AGENTS.md or CLAUDE.md goes through.`);
  } catch (error) {
    const left = [];
    for (const [file, back] of undo.reverse()) { try { back(); } catch (failure) { left.push(`- ${file}: ${failure.message}`); } }
    throw new Error(left.length
      ? `layout.mjs move failed (${error.message}), and part of it could not be undone:\n${left.join('\n')}\nRun git status and put these back before you try again.`
      : `layout.mjs move failed and was undone; the files and folders are as they were. ${error.message}`);
  }
  return { ...plan, applied: true };
}

/** Record the no: update stops offering the move. Other preferences stay. */
export function declineMove(root) {
  const file = path.join(realpathSync(root), preferencesFile);
  for (const place of [path.dirname(file), file]) requireValue(!lstat(place)?.isSymbolicLink(), `${path.basename(place)} is a symbolic link; Joycraft does not write through it. Make it plain, then run this again.`);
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
  if (args[1] === '--decline') { const result = declineMove(root); process.stdout.write('Kept the current folders; update will not offer the move again.\n'); return result; }
  if (args[1] === '--yes') {
    const result = applyMove(root);
    process.stdout.write(`${formatMove(result).join('\n')}\n${result.applied ? 'Moved. Review with git status, run node .joycraft/runtime/wiring.mjs, then commit.\n' : ''}`);
    if (result.unfinished.length) process.exitCode = 1;
    return result;
  }
  const plan = planMove(root, { branches: true });
  process.stdout.write(`${formatMove(plan).join('\n')}\n${plan.moves.length && !plan.problems.length ? 'Run with --yes to move, or --decline to keep the folders where they are.\n' : ''}`);
  if (plan.problems.length || plan.unfinished.length) process.exitCode = 1;
  return plan;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`${error.message}\n`); process.exitCode = 1; });
}
