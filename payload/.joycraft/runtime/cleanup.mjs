import { isMainModule, projectEnv } from './main.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDate, parseYaml, readConfig, readOnlyRefusal, readOnlyRoot } from './config.mjs';
import { isObject, parseJson, requireValue } from './identity.mjs';
import { namesCommand } from './queue-check.mjs';
import { reviewLoopRange } from './review-tools.mjs';
import { projectStatus } from './status.mjs';
import { blockFinding, managedState } from './wiring.mjs';
import { listWorktrees } from './worktrees.mjs';

// A sweep for stale project knowledge. Every check is deterministic: files,
// links, frontmatter and Git history. It reports and edits no file; only
// `age-out --apply` moves files (git mv). The joycraft-cleanup skill tidies the
// entry files and audits the other docs.
const entryFiles = ['AGENTS.md', 'CLAUDE.md'];
// Entry files by name at any depth, as entry-check.mjs counts them: tidy never edits one.
const entryNames = [...entryFiles, 'AGENTS.override.md'];
const isEntry = file => entryNames.includes(path.posix.basename(file));

function markdownFiles(root, folder, skip = []) {
  const out = [];
  const walk = relative => {
    if (skip.includes(relative)) return;
    let entries;
    try { entries = readdirSync(path.join(root, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && entry.name.endsWith('.md')) out.push(child);
    }
  };
  walk(folder);
  return out.sort();
}

// An entry file's own text: without Joycraft's managed block, and without the
// `## Review loop` section through its marker line. A part with no end marker stays.
function ownText(text) {
  const lines = text.split('\n');
  const cut = (start, end) => { if (start !== -1 && end > start) lines.splice(start, end - start + 1); };
  const { range } = managedState(text);
  if (range) cut(range.open, range.close);
  // The same range review-tools.mjs writes: an owner's own section, or one in a code fence, stays.
  const loop = reviewLoopRange(lines.join('\n'));
  if (loop.state === 'owned') cut(loop.start, loop.end);
  return lines.join('\n');
}

const readText = (root, file) => { try { return readFileSync(path.join(root, file), 'utf8'); } catch { return null; } };

/**
 * Files named `names` anywhere in the project, as project-relative paths. Git
 * lists them when it can, so ignored folders are skipped; otherwise a walk
 * that skips dot folders and node_modules does.
 */
function filesNamed(root, names) {
  try {
    const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...names.map(name => `:(glob)**/${name}`)],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    return listed.split('\0').filter(file => file && existsSync(path.join(root, file))).sort();
  } catch { /* not a Git repository: walk */ }
  const out = [];
  const walk = (relative, depth) => {
    let entries;
    try { entries = readdirSync(path.join(root, relative), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (depth < 6 && !entry.name.startsWith('.') && entry.name !== 'node_modules') walk(child, depth + 1); }
      else if (entry.isFile() && names.includes(entry.name)) out.push(child);
    }
  };
  walk('', 0);
  return out.sort();
}

// A fence opens with three or more backticks or tildes at any indent (list items
// indent theirs) and closes on a line of the same character, at least as long.
// An unclosed fence runs to the end of the file, as in CommonMark.
export function blankFences(text) {
  let fence = null;
  return text.split('\n').map(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (!fence) {
      // A backtick fence's info string has no backtick; ```npm test``` is inline code.
      if (!marker || (marker[0] === '`' && line.trimStart().slice(marker.length).includes('`'))) return line;
      fence = marker;
    } else if (marker && marker[0] === fence[0] && marker.length >= fence.length && /^\s*[`~]+\s*$/.test(line)) {
      fence = null;
    }
    return ' '.repeat(line.length);
  }).join('\n');
}

// An ISO date, YYYY-MM-DD. Month names and version numbers do not match.
const isoDate = /(?<![\d.])(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])(?!\d)/;
// Codex stops reading instruction files at this many bytes (project_doc_max_bytes).
export const codexBytes = 32768;
// Words after `pnpm`, `yarn` or `bun` that are the tool's own commands, not package scripts.
const managerCommands = new Set(['add', 'audit', 'bin', 'build', 'cache', 'ci', 'config', 'create', 'dedupe', 'deploy', 'dlx', 'doctor', 'env', 'exec', 'fetch',
  'help', 'i', 'import', 'info', 'init', 'install', 'link', 'list', 'login', 'logout', 'ls', 'outdated', 'pack', 'patch', 'pm', 'prune', 'publish', 'rebuild',
  'remove', 'rm', 'root', 'run', 'set', 'setup', 'store', 'uninstall', 'unlink', 'up', 'update', 'upgrade', 'version', 'why', 'workspace', 'workspaces', 'x']);

/** The package script a code span runs, or null: `npm run x`, `npm test`, `pnpm x`, `yarn x`, `bun run x`. */
function scriptName(span) {
  const match = /^(npm|pnpm|yarn|bun)\s+(?:(run|run-script)\s+)?([A-Za-z0-9][A-Za-z0-9:_.-]*)(?:\s|$)/.exec(span.trim());
  if (!match) return null;
  const [, manager, run, name] = match;
  if (run) return name;
  if (manager === 'npm') return name === 'test' ? name : null;
  if (manager === 'bun' && name === 'test') return null;
  return managerCommands.has(name) ? null : name;
}

// File types a backticked name with a slash is read as a path for; a name with a
// slash and no extension counts only when it ends in / or its first folder exists.
const pathExtensions = new Set(['md', 'mdx', 'txt', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'tsx', 'jsx',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'cs', 'php', 'sh', 'sql', 'html', 'css', 'scss', 'svg', 'png', 'lock', 'env', 'xml', 'csv']);

/**
 * A backticked span that names a project path, normalized, or null. Skipped:
 * anything with spaces, globs, placeholders (<slug>, [slug], {x}, $VAR, ...),
 * URLs and other colon forms, absolute, home, parent and flag-like spans, and
 * names without a slash (a bare file name could live in any folder).
 */
export function projectPath(span, exists = () => true) {
  let value = span.trim().replace(/#.*$/, '').replace(/:\d+(?::\d+)?$/, '');
  if (!value || /\s/.test(value) || /[*?<>[\]{}$%:@`'"|\\]/.test(value) || value.includes('...')) return null;
  if (/^[-/~.]/.test(value) && !value.startsWith('./') && !/^\.[A-Za-z0-9_]/.test(value)) return null;
  if (!value.includes('/')) return null;
  value = path.posix.normalize(value);
  if (value.startsWith('../') || value === '..' || value === '.') return null;
  const extension = /\.([A-Za-z0-9]+)$/.exec(value.replace(/\/$/, ''))?.[1]?.toLowerCase();
  if (span.trim().endsWith('/') || pathExtensions.has(extension) || exists(value.split('/')[0])) return value;
  return null;
}

/**
 * Markdown links (checked for existence), backticked project paths and
 * `@path` import lines (references only). Imports resolve from the file's folder,
 * as Claude Code reads them.
 */
export function references(file, text) {
  const dir = path.posix.dirname(file);
  const links = [], mentions = [], nearby = [], imports = [], importLines = [];
  // Blank out fenced code so examples are not read as links; keep line numbers.
  text = blankFences(text);
  // Offsets where each line starts, built once; a lookup is a binary search.
  const starts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) starts.push(index + 1);
  const lineOf = index => {
    let low = 0, high = starts.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= index) low = mid; else high = mid - 1; }
    return low + 1;
  };
  const add = (raw, index) => {
    const target = raw.split('#')[0];
    if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return;
    let decoded = target;
    try { decoded = decodeURI(target); } catch { /* keep the raw text when an escape is malformed */ }
    links.push({ target: path.posix.normalize(path.posix.join(dir, decoded)), line: lineOf(index) });
  };
  for (const match of text.matchAll(/\[[^\]]*\]\((?:<([^>]+)>|([^)\s]+))(?:\s+"[^"]*")?\)/g)) add(match[1] ?? match[2], match.index);
  for (const match of text.matchAll(/^ {0,3}\[[^\]]+\]:\s+(?:<([^>]+)>|(\S+))/gm)) add(match[1] ?? match[2], match.index);
  for (const match of text.matchAll(/`([A-Za-z0-9_.\/-]+\.md)`/g)) {
    if (match[1].includes('/')) mentions.push({ target: path.posix.normalize(match[1]), line: lineOf(match.index) });
    // A page names a sibling as a reader would: from its own folder. An entry file at the root has no other reading.
    if (dir !== '.') nearby.push({ target: path.posix.normalize(path.posix.join(dir, match[1])), line: lineOf(match.index) });
  }
  for (const match of text.matchAll(/^[ \t]*@(\S+)[ \t]*$/gm)) {
    const target = match[1];
    importLines.push({ raw: target, line: lineOf(match.index) });
    if (/^[~/]/.test(target) || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    imports.push({ target: path.posix.normalize(path.posix.join(dir, target)), line: lineOf(match.index) });
  }
  // Single-backtick spans on one line; fenced blocks are already blank.
  const spans = [];
  for (const match of text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
    const line = lineOf(match.index);
    // `before` is the text that leads to the span, from the line above when a sentence wraps.
    const own = text.slice(starts[line - 1], match.index);
    const above = line > 1 && !/^\s*(?:[-*+>|#]|\d+[.)])/.test(own) ? text.slice(starts[line - 2], starts[line - 1]).trimEnd() : '';
    spans.push({ span: match[1], line, before: above ? `${above} ${own.trimStart()}` : own });
  }
  return { links, mentions, nearby, imports, importLines, spans };
}

function frontmatter(text) {
  const block = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!block) return null;
  try { return parseYaml(block[1]); } catch (error) { return { unreadable: error.message.replace(/^joycraft\.yaml /, '') }; }
}

/** A page that records the past: `type: log|history` frontmatter, a decision log or a shipped ledger. */
function historyPage(file, text) {
  const name = path.posix.basename(file);
  if (name === 'decision-log.md' || /^shipped.*\.md$/.test(name)) return true;
  const type = frontmatter(text)?.type;
  return type === 'log' || type === 'history';
}

// A section headed Proposed, Deferred, Accepted or Open (`## Open / Proposed`, `## Deferred: billing`)
// holds plans, not claims about the code. `## Open the app` is not one.
const planLabel = '(?:proposed|deferred|accepted|open)';
const planHeading = new RegExp(`^${planLabel}(?:\\s*(?:/|,|&|\\band\\b|\\bor\\b)\\s*${planLabel})*(?:\\s+(?:questions?|items?|work|changes?|decisions?|ideas?|issues?|paths?|plans?|proposals?|features?|designs?))?(?:\\s*[:(].*|\\s+[–—-]\\s.*)?\\s*$`, 'i');

/** For each line of `text`, the heading of the plan section it sits in, or null. Subsections count. */
function planSections(text) {
  let label = null, level = 0;
  return blankFences(text).split('\n').map(line => {
    const heading = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!heading) return label;
    if (label === null || heading[1].length <= level) {
      const title = heading[2].replace(/[*_`]/g, '').trim();
      [label, level] = planHeading.test(title) ? [title, heading[1].length] : [null, 0];
    }
    return label;
  });
}

/** True when the words before a path on its line forbid making it: ``Do not create `docs/x/` ``. A new clause ends that. */
const forbidsMaking = before => /\b(?:do not|don['’]t|never|must not|may not|cannot|no longer)\s+(?:\w+\s+)?(?:re-?)?(?:create|make|add|restore|reintroduce)\b(?:(?!\b(?:to|in|into|use|see|read|put|but|instead)\b)[^.;:])*$/i.test(before.replace(/`[^`]*`/g, ''));

const inside = (file, folder) => file === folder || file.startsWith(`${folder}/`);
/** A backlog file, by its path under the docs root: a `backlog` folder on the way, or a name that starts with `backlog` in any case. */
const backlogFile = relative => relative.toLowerCase().split('/').slice(0, -1).includes('backlog') || path.posix.basename(relative).toLowerCase().startsWith('backlog');

/**
 * The project root: the nearest folder up from `start` (default: the working
 * directory) that holds a `.joycraft/` folder, else `start` itself. Every
 * command without --root starts here.
 */
export function projectRoot(start = process.cwd()) {
  for (let current = path.resolve(start); ; current = path.dirname(current)) {
    try { if (lstatSync(path.join(current, '.joycraft')).isDirectory()) return current; } catch { /* keep looking */ }
    if (path.dirname(current) === current) return path.resolve(start);
  }
}

// Every Git call: raw non-ASCII names and room for a large diff or log.
const gitArgs = args => ['-c', 'core.quotepath=false', ...args];
const gitOptions = { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 };

/**
 * The paths of `paths` that Git ignores, from one `git check-ignore --stdin`
 * call. Git stops at a path it cannot check (in a submodule, beyond a
 * symlink); the paths it did not answer are then checked one at a time.
 */
function gitIgnored(root, paths) {
  if (paths.length === 0) return new Set();
  const result = spawnSync('git', ['check-ignore', '-z', '-v', '-n', '--stdin'], { cwd: root, input: paths.join('\0'), stdio: ['pipe', 'pipe', 'ignore'], ...gitOptions });
  // -v -n: source, line, pattern and path for each path; an empty or `!` pattern is not ignored.
  const fields = (result.stdout ?? '').split('\0');
  const ignored = new Set(), answered = new Set();
  for (let index = 0; index + 3 < fields.length; index += 4) {
    answered.add(fields[index + 3]);
    if (fields[index + 2] && !fields[index + 2].startsWith('!')) ignored.add(fields[index + 3]);
  }
  if (result.status === 0 || result.status === 1) return ignored;
  for (const file of paths.filter(file => !answered.has(file))) {
    if (spawnSync('git', ['check-ignore', '-q', '--', file], { cwd: root, stdio: 'ignore' }).status === 0) ignored.add(file);
  }
  return ignored;
}

/** The folders among `folders` that no commit ever touched. Without the whole Git history none can be told apart, so none is left out. */
function neverHere(root, folders) {
  if (!folders.length) return new Set();
  let touched;
  try {
    git(root, ['rev-parse', '--verify', 'HEAD']);
    if (git(root, ['rev-parse', '--is-shallow-repository']) === 'true') return new Set();
    touched = git(root, ['log', '--no-renames', '--format=', '--name-only', '--relative', '--', ...folders.map(folder => `:(literal)${folder}`)]).split('\n');
  } catch { return new Set(); }
  return new Set(folders.filter(folder => !touched.some(file => file.startsWith(folder))));
}

// `raw` keeps leading spaces, which `git status --porcelain` output needs.
function git(root, args, { raw = false, env } = {}) {
  const out = execFileSync('git', gitArgs(args), { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], ...gitOptions, ...(env ? { env } : {}) });
  return raw ? out : out.trim();
}

/** Context pages whose mapped code changed in commits after the page last changed. */
function impactDrift(root, impact, findings, skipped) {
  if (impact.length === 0) return;
  try { git(root, ['rev-parse', '--verify', 'HEAD']); } catch { skipped.push({ check: 'impact-drift', reason: 'Not a Git repository with commits.' }); return; }
  for (const entry of impact) {
    for (const doc of entry.docs) {
      if (!existsSync(path.join(root, doc))) { findings.push({ check: 'impact-drift', path: doc, detail: `Mapped to ${entry.source} in joycraft.yaml, but the page does not exist.`, fix: 'Create the page or remove it from cleanup.impact.' }); continue; }
      const last = git(root, ['log', '-1', '--format=%H', '--', doc]);
      if (!last) { skipped.push({ check: 'impact-drift', path: doc, reason: 'The page has no commit yet.' }); continue; }
      const commits = git(root, ['log', '--format=%h', `${last}..HEAD`, '--', `:(glob)${entry.source}`]).split('\n').filter(Boolean);
      if (commits.length) {
        const files = [...new Set(git(root, ['diff', '--name-only', '-z', last, 'HEAD', '--', `:(glob)${entry.source}`]).split('\0').filter(Boolean))];
        findings.push({ check: 'impact-drift', path: doc, detail: `${commits.length} commit(s) changed ${entry.source} after this page last changed: ${files.slice(0, 8).join(', ')}${files.length > 8 ? ', …' : ''}.`, fix: 'Read the changed code and update the page, or, if it is still true, add a `verified: <today>` line to it.', commits });
      }
    }
  }
}

// Every check this script runs: id, kind, what it finds. `mechanical` means a
// script can check the fix (session end may make it); `report` waits for a person.
export const checkList = [
  ['unarchived', 'report', 'A feature whose specs are all done, still in paths.features'],
  ['status-drift', 'mechanical', 'A spec whose queue status and frontmatter status differ (status.mjs --fix)'],
  ['frontmatter-unreadable', 'report', 'Context-page frontmatter that cleanup cannot parse'],
  ['stale-after', 'report', 'A context page whose stale_after date has passed'],
  ['working-link', 'report', 'A guide or entry file linking a feature or archive folder'],
  ['deprecated-link', 'report', 'A link to a page marked status: deprecated'],
  ['broken-link', 'report', 'A Markdown link to a file that does not exist'],
  ['missing-path', 'mechanical', 'A backticked project path that does not exist and Git does not ignore (fixed when Git shows one rename)'],
  ['unmapped', 'report', 'A context page that other context pages mention but no link reaches from an entry file'],
  ['entry-size', 'report', "An entry file whose own text (not Joycraft's block or review-loop section) is over cleanup.entryWords words (default 1000)"],
  ['temporal', 'report', 'A date (YYYY-MM-DD) or a link to a dated file in an entry file, outside code spans'],
  ['script-name', 'report', 'A package script that an entry file names and no package.json defines'],
  ['gate-rule', 'report', 'An entry-file line outside a table that names the recorded tests.gate or tests.full command'],
  ['codex-bytes', 'report', 'AGENTS.md files from the root to one folder over 32,768 bytes, the Codex limit'],
  ['managed-block', 'mechanical', "Joycraft's AGENTS.md block differs from entry-check.mjs block"],
  ['loose-joycraft-lines', 'mechanical', "Joycraft 1.x's own lines in AGENTS.md with no markers"],
  ['entry-file-linked', 'report', "AGENTS.md is a symbolic link and Joycraft's lines in it are not current; the owner decides"],
  ['managed-block-ambiguous', 'report', "Joycraft's AGENTS.md markers cannot be edited safely; the owner decides"],
  ['import', 'report', 'An @path line in an entry file (not @AGENTS.md in CLAUDE.md), or AGENTS.override.md'],
  ['orphan', 'report', 'A context page that nothing links to'],
  ['impact-drift', 'report', 'A page in cleanup.impact whose mapped code changed after the page last changed'],
  ['unknown-worktree', 'report', 'A linked worktree that worktrees.mjs did not create'],
  // tidy only: range-scoped checks.
  ['tidy', 'report', 'tidy: the range cannot be read (shallow clone or no Git); everything else is skipped'],
  ['gone-symbol', 'mechanical', 'tidy: a backticked name in a mapped page that the range removed from all code (report-only in an entry file)'],
  ['new-doc', 'report', 'tidy: Markdown the range added under the docs root, outside features, archive and backlog, by folder'],
  ['promise', 'report', 'tidy: a promise on <paths.context>/promises.md whose Check command exits non-zero, or a row with no command'],
];

/** Report stale working material, link problems, unmapped pages and code drift. */
export function cleanupReport({ root = process.cwd(), now = Date.now() } = {}) {
  const config = readConfig(root);
  const { features, archive, context } = config.paths;
  const findings = [], skipped = [];

  const status = projectStatus({ root });
  for (const item of [...status.readyToArchive, ...(status.notReadyToArchive ?? [])]) {
    const blocked = item.blockers?.length ? ` Before the archive: ${item.blockers.join('; ')}.` : '';
    findings.push({ check: 'unarchived', path: item.folder, detail: `Every spec is done, but the feature is still in ${features}.${blocked}`, fix: 'Archive it at session end (archive.mjs), after carrying durable facts into the context home.' });
  }
  for (const item of status.drift) findings.push({ check: 'status-drift', path: item.file, detail: `Queue says ${item.queue}, frontmatter says ${item.frontmatter}.`, fix: item.fixable ? 'Run status.mjs --fix.' : item.reason });

  const pages = markdownFiles(root, context, [features, archive]);
  const authorities = [...entryFiles.filter(file => existsSync(path.join(root, file))), ...pages];
  const referenced = new Set();
  const deprecated = new Set();
  for (const page of pages) {
    const meta = frontmatter(readText(root, page) ?? '');
    if (meta?.unreadable) { findings.push({ check: 'frontmatter-unreadable', path: page, detail: `Frontmatter uses YAML that cleanup cannot read (${meta.unreadable}), so its status and stale_after are not checked.`, fix: 'Use plain key: value lines, lists and quoted strings in the frontmatter.' }); continue; }
    if (meta?.status === 'deprecated') deprecated.add(page);
    const staleAfter = meta?.stale_after == null ? NaN : Date.parse(String(meta.stale_after));
    if (Number.isFinite(staleAfter) && staleAfter <= now) findings.push({ check: 'stale-after', path: page, detail: `stale_after ${meta.stale_after} has passed.`, fix: 'Recheck the page against its sources, then move stale_after forward or mark it deprecated.' });
  }
  // Read and parse each file once; the checks below share the result.
  const parsed = new Map(authorities.map(file => {
    const text = readText(root, file) ?? '';
    return [file, { text, ...references(file, text) }];
  }));
  for (const file of authorities) {
    const { links, mentions, nearby, imports } = parsed.get(file);
    for (const ref of nearby) if (ref.target !== file) referenced.add(ref.target);
    for (const ref of [...links, ...mentions, ...imports]) {
      if (ref.target !== file) referenced.add(ref.target);
      // A record rightly links the brief or the archive that it records.
      if (!historyPage(file, parsed.get(file).text) && (inside(ref.target, features) || inside(ref.target, archive))) {
        findings.push({ check: 'working-link', path: file, line: ref.line, detail: `Links to ${ref.target}, which is ${inside(ref.target, archive) ? 'history' : 'working material'}, not current knowledge.`, fix: `Move the fact it relies on into ${context}/ and link that instead.` });
      }
      if (deprecated.has(ref.target)) findings.push({ check: 'deprecated-link', path: file, line: ref.line, detail: `Links to ${ref.target}, which is marked status: deprecated.`, fix: 'Link the current page instead, or drop the link.' });
    }
    for (const ref of links) {
      if (!existsSync(path.join(root, ref.target))) findings.push({ check: 'broken-link', path: file, line: ref.line, detail: `Links to ${ref.target}, which does not exist.`, fix: 'Fix the link or remove it.' });
    }
  }
  // missing-path: a backticked project path that names nothing in the project,
  // read from the root or, in a context page, from the page's own folder.
  // History pages (a decision log, a shipped ledger) rightly name removed paths.
  // Joycraft's managed block is Joycraft's text, so its lines are not read here:
  // entry-check.mjs reports a page that the block names and the project lacks (block-page).
  const exists = relative => existsSync(path.join(root, relative));
  const missing = [];
  for (const file of authorities) {
    const { text, spans } = parsed.get(file);
    if (historyPage(file, text)) continue;
    const range = file === 'AGENTS.md' && managedState(text).range;
    const managed = line => range && line > range.open + 1 && line < range.close + 1;
    const seen = new Set();
    // A plan or a "do not create" rule rightly names a path that is not there. An Accepted section may be built, so it is read.
    const plans = planSections(text);
    for (const { span, line, before } of spans) {
      if (managed(line) || (plans[line - 1] && !/^accepted\b/i.test(plans[line - 1])) || forbidsMaking(before)) continue;
      const target = projectPath(span, exists);
      if (!target || seen.has(target)) continue;
      seen.add(target);
      const local = path.posix.normalize(path.posix.join(path.posix.dirname(file), target));
      if (exists(target) || exists(local)) continue;
      const top = target.split('/')[0];
      missing.push({ file, line, target, local, elsewhere: target.endsWith('/') && !exists(top) && !exists(path.posix.join(path.posix.dirname(file), top)) });
    }
  }
  // A path that Git ignores is local or made at run time: its absence here says nothing.
  const ignored = gitIgnored(root, [...new Set(missing.map(item => item.target))]);
  // A folder that this project never had is someone else's: a drive, a bucket, an archive that the page describes.
  const never = neverHere(root, [...new Set(missing.filter(item => item.elsewhere && !ignored.has(item.target)).flatMap(item => [item.target, item.local]))]);
  for (const { file, line, target, local } of missing) {
    if (!ignored.has(target) && !(never.has(target) && never.has(local))) findings.push({ check: 'missing-path', path: file, line, detail: `Names ${target}, which does not exist.`, fix: 'Point it at the current path, or remove the line if the thing is gone.' });
  }
  // unmapped: a context page that only other context pages reference. An entry
  // file must link, name or @-import it, or agents reach it only by chance. Pages nothing
  // references at all are reported once, as orphan.
  const mapped = new Set();
  for (const file of authorities.filter(file => entryFiles.includes(file))) {
    const { links, mentions, imports } = parsed.get(file);
    for (const ref of [...links, ...mentions, ...imports]) mapped.add(ref.target);
  }
  // Follow Markdown links on from a mapped page: a hub page maps the pages it links.
  for (const file of mapped) {
    if (!file.endsWith('.md') || inside(file, features) || inside(file, archive)) continue;
    const text = parsed.has(file) ? null : readText(root, file);
    for (const ref of (parsed.get(file) ?? (text === null ? { links: [] } : references(file, text))).links) mapped.add(ref.target);
  }
  // History is kept for lookup and needs no row. A log has a row in the records part of the map.
  const record = page => frontmatter(parsed.get(page).text)?.type === 'history';
  for (const page of pages) {
    if (referenced.has(page) && !mapped.has(page) && !record(page)) findings.push({ check: 'unmapped', path: page, detail: `Only other ${context}/ pages mention this page, and no link leads to it from ${entryFiles.join(' or ')}, so agents may not know when to read it.`, fix: 'Add a context-map row with a "read when", link it from a mapped page, or merge it into one.' });
  }
  // entry-size: entry files load into every session; keep them within budget.
  const entries = authorities.filter(file => entryFiles.includes(file));
  for (const file of entries) {
    const words = ownText(parsed.get(file).text).split(/\s+/).filter(Boolean).length;
    if (words > config.cleanup.entryWords) findings.push({ check: 'entry-size', path: file, detail: `${words} own words; the budget is ${config.cleanup.entryWords} (cleanup.entryWords). Joycraft's block and review-loop section are not counted.`, fix: 'Move reference detail into context pages and leave a map row that says when to read each.', words });
  }
  // temporal: an entry file is a lasting entry point. A date, or a pointer to a
  // dated file, outside a code span does not last. The record that owns it keeps it.
  const dated = target => target.split('/').some(part => isoDate.exec(part)?.index === 0);
  for (const file of entries) {
    const { text, mentions } = parsed.get(file);
    const lines = blankFences(text).split('\n');
    const pointers = new Map(mentions.filter(ref => dated(ref.target)).map(ref => [ref.line, ref.target]));
    lines.forEach((line, index) => {
      const date = isoDate.exec(line.replace(/`[^`\n]*`/g, ''))?.[0];
      const pointer = line ? pointers.get(index + 1) : undefined;
      if (!date && !pointer) return;
      findings.push({ check: 'temporal', path: file, line: index + 1, detail: date ? `Has the date ${date}; an entry file holds nothing temporal.` : `Points at ${pointer}, a dated file; an entry file holds nothing temporal.`, fix: 'Move it to the record that owns it: a decision to the decision log, an operation or a status to its log, open work to the backlog or a handoff. A hold in force stays as one rule, without its date.' });
    });
  }
  // script-name: a package script that an entry file tells agents to run and no package.json defines.
  const named = entries.flatMap(file => {
    const seen = new Set();
    return parsed.get(file).spans.map(({ span, line }) => ({ file, line, span: span.trim(), script: scriptName(span) })).filter(item => item.script && !seen.has(item.script) && seen.add(item.script));
  });
  if (named.length) {
    const manifests = filesNamed(root, ['package.json']);
    const scripts = new Set(manifests.flatMap(file => { try { return Object.keys(JSON.parse(readText(root, file)).scripts ?? {}); } catch { return []; } }));
    if (manifests.length === 0) skipped.push({ check: 'script-name', reason: 'No package.json; script names in other manifests are not checked.' });
    else for (const item of named) {
      if (!scripts.has(item.script)) findings.push({ check: 'script-name', path: item.file, line: item.line, detail: `Names the package script ${item.script} (\`${item.span}\`), which no package.json defines.`, fix: 'Name a script that exists, or remove the command.' });
    }
  }
  // gate-rule: a rule line that names the recorded gate or full command makes
  // every agent run it after every change. The Commands table row is where it belongs.
  // Only a line that says when to run it is a rule (after each change, always, before a merge or
  // commit); a bare mention is not. The owner's recorded `kept` answer is final.
  const gates = [...new Set([config.tests.gate, config.tests.full].filter(Boolean))];
  const when = /\b(?:after (?:every|each|any) (?:change|edit|step|commit)|every (?:change|edit|time)|each time|whenever|always|before (?:merg|commit|push|finish|you finish|handing|opening|done|any|each|every)\w*)/i;
  let kept = false;
  try { kept = gates.length > 0 && gateRulePreference({ root }) === 'kept'; } catch { /* unreadable preferences: report as before */ }
  if (gates.length && !kept) for (const file of entries) {
    blankFences(parsed.get(file).text).split('\n').forEach((line, index) => {
      if (line.trim().startsWith('|') || !when.test(line)) return;
      const command = gates.find(gate => namesCommand(line, gate));
      if (command) findings.push({ check: 'gate-rule', path: file, line: index + 1, command, detail: `Names the project gate \`${command}\` in a rule, so every agent runs it after each change.`, fix: 'Keep the command in the Commands table and say when it runs: once per spec at review or once per wave, not after every change.' });
    });
  }
  // codex-bytes: Codex joins AGENTS.md from the root down to the working folder and stops at its byte limit.
  const sizes = new Map(filesNamed(root, ['AGENTS.md']).map(file => [path.posix.dirname(file), statSync(path.join(root, file)).size]));
  const chain = folder => {
    let bytes = sizes.get('.') ?? 0;
    if (folder === '.') return bytes;
    const parts = folder.split('/');
    for (let depth = 1; depth <= parts.length; depth += 1) bytes += sizes.get(parts.slice(0, depth).join('/')) ?? 0;
    return bytes;
  };
  for (const folder of sizes.keys()) {
    const bytes = chain(folder);
    const parent = folder === '.' ? 0 : chain(path.posix.dirname(folder));
    if (bytes > codexBytes && parent <= codexBytes) findings.push({ check: 'codex-bytes', path: folder === '.' ? 'AGENTS.md' : `${folder}/AGENTS.md`, detail: `The AGENTS.md files from the root to this folder have ${bytes} bytes together; Codex reads at most ${codexBytes}.`, fix: 'Move reference detail into context pages until the files fit.', bytes });
  }
  // managed-block: Joycraft's own lines in AGENTS.md are the block that this version generates.
  // A file with no Joycraft line at all is the wiring check's finding.
  if (parsed.has('AGENTS.md')) {
    const block = blockFinding(root, parsed.get('AGENTS.md').text);
    if (block && !block.advice) findings.push(block.finding);
  }
  // import: `@path` imports and AGENTS.override.md work in one host only.
  for (const file of entries) {
    for (const { raw, line } of parsed.get(file).importLines) {
      if (file === 'CLAUDE.md' && /^(?:\.\/)?AGENTS\.md$/.test(raw)) continue;
      findings.push({ check: 'import', path: file, line, detail: `Imports ${raw} with an @ line, which only Claude Code reads.`, fix: 'Name the page in the context map with a "read when" and remove the import.' });
    }
  }
  // Only at the root: a file of that name in a fixture or an example folder is not the project's own.
  if (exists('AGENTS.override.md')) {
    const file = 'AGENTS.override.md';
    findings.push({ check: 'import', path: file, detail: 'AGENTS.override.md replaces AGENTS.md in Codex only, so hosts get different instructions.', fix: 'Move its text into AGENTS.md and remove the file.' });
  }
  for (const page of pages) {
    if (!referenced.has(page) && !mapped.has(page) && !record(page)) findings.push({ check: 'orphan', path: page, detail: `Nothing in ${entryFiles.join(', ')} or ${context}/ links to this page, so agents may never read it.`, fix: 'Add it to the context map with a "read when", or merge it into a linked page.' });
  }

  impactDrift(root, config.cleanup.impact, findings, skipped);

  try {
    for (const tree of listWorktrees({ root, sizes: false }).trees.filter(tree => tree.owner !== 'joycraft' && !tree.kept)) {
      findings.push({ check: 'unknown-worktree', path: tree.path, detail: `A linked worktree${tree.branch ? ` on ${tree.branch}` : ''} that worktrees.mjs did not create.`, fix: 'Ask whether it is kept on purpose: then add it to cleanup.keepWorktrees in joycraft.yaml. Else check it for unmerged work and remove it with git worktree remove.' });
    }
  } catch { skipped.push({ check: 'unknown-worktree', reason: 'Not a Git repository.' }); }

  markReadOnly(root, findings, config.paths);
  const counts = Object.fromEntries([...new Set(findings.map(item => item.check))].map(check => [check, findings.filter(item => item.check === check).length]));
  return { config: config.source ?? 'defaults', paths: config.paths, counts, findings, skipped };
}

/**
 * A finding in a read-only folder (paths.readOnly) is the owner's to fix: it is
 * never fixable by an agent, and its fix says to report it.
 */
function markReadOnly(root, findings, paths) {
  for (const item of findings) {
    const folder = item.path && readOnlyRoot(paths, item.path, root);
    if (!folder) continue;
    item.readOnly = true;
    if ('fixable' in item) item.fixable = false;
    item.fix = readOnlyRefusal(item.path, folder);
  }
  return findings;
}

/** Pages in read-only folders that an entry file links or names: mapped, so tidy reads them for drift. */
function readOnlyMapped(root, paths) {
  if (!paths.readOnly?.length) return [];
  const pages = new Set();
  for (const file of entryNames.filter(name => existsSync(path.join(root, name)))) {
    const { links, mentions } = references(file, readText(root, file) ?? '');
    for (const ref of [...links, ...mentions]) if (ref.target.endsWith('.md') && readOnlyRoot(paths, ref.target, root) && existsSync(path.join(root, ref.target))) pages.add(ref.target);
  }
  return [...pages];
}

// tidy: drift that a stateless Git range caused, so session end can clean it.
const emptyTree = head => (head.length === 64 ? '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321' : '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
const tryGit = (root, args) => { try { return git(root, args); } catch { return null; } };

/** The common parent of the work folders: where docs live. */
export function docsRoot({ features, archive, context }) {
  const parts = [features, archive, context].map(folder => folder.split('/'));
  const common = [];
  for (let index = 0; parts.every(part => index < part.length && part[index] === parts[0][index]); index += 1) common.push(parts[0][index]);
  return common.join('/') || '.';
}

/**
 * The range tidy reads. On a branch: the merge base with the default branch.
 * On the default branch, or detached on its tip: the last 7 days or 100
 * commits, whichever is smaller (approximate). `base` overrides. A shallow clone or no Git gives { skipped }.
 */
export function tidyRange(root, { base, now = Date.now() } = {}) {
  const head = tryGit(root, ['rev-parse', '--verify', '--quiet', 'HEAD']);
  if (!head) return { skipped: 'Not a Git repository with commits.' };
  if (base) {
    const resolved = tryGit(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    requireValue(resolved, `cleanup.mjs tidy: --base ${base} is not a commit`);
    return { base: resolved, head, approximate: false };
  }
  if (tryGit(root, ['rev-parse', '--is-shallow-repository']) === 'true') return { skipped: 'A shallow clone has no reliable range; fetch the history or pass --base.' };
  const remote = tryGit(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  const trunk = remote ?? ['main', 'master'].find(name => tryGit(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]));
  const branch = tryGit(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  if (trunk && branch !== trunk && branch !== trunk.replace(/^[^/]+\//, '')) {
    const fork = tryGit(root, ['merge-base', trunk, 'HEAD']);
    // A detached HEAD on the trunk (a CI checkout) has no range of its own: read it as the trunk.
    if (fork && (branch || fork !== head)) return { base: fork, head, approximate: false };
  }
  const since = Math.floor((now - 7 * 24 * 3600 * 1000) / 1000);
  const recent = git(root, ['rev-list', '--first-parent', '--max-count=100', `--since=${since}`, 'HEAD']).split('\n').filter(Boolean);
  if (recent.length === 0) return { base: head, head, approximate: true };
  return { base: tryGit(root, ['rev-parse', '--verify', '--quiet', `${recent.at(-1)}^`]) ?? emptyTree(head), head, approximate: true };
}

// A generic identifier: 3+ word characters with a letter, in any language.
const identifiers = text => (text.match(/[A-Za-z0-9_]{3,}/g) ?? []).filter(word => /[A-Za-z]/.test(word));
const notMarkdown = ['--', '.', ':(exclude)*.md'];
// Lockfiles name packages, not code: a large one removed must not cost a large diff.
const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'Cargo.lock', 'Gemfile.lock',
  'poetry.lock', 'uv.lock', 'Pipfile.lock', 'composer.lock', 'go.sum', 'mix.lock', 'Package.resolved', 'pubspec.lock'].map(name => `:(exclude,glob)**/${name}`);
/**
 * A backticked word names code only when it has an identifier's shape: an
 * underscore, a digit, a capital after the first letter, or a call `name(`.
 * Plain words (`get`, `data`, `the`) and short capitals (`TODO`) do not.
 */
const codeShaped = (word, span) => !/^[A-Z]{1,4}$/.test(word)
  && (/[_\d]/.test(word) || /[A-Z]/.test(word.slice(1)) || new RegExp(`(?<![A-Za-z0-9_])${word}\\s*\\(`).test(span));

/** Map-reached pages: the entry files, the context pages and the mapped pages of read-only folders. */
function mappedPages(root, paths) {
  const { features, archive, context } = paths;
  return [...entryNames.filter(file => existsSync(path.join(root, file))), ...markdownFiles(root, context, [features, archive]), ...readOnlyMapped(root, paths)];
}

/**
 * gone-symbol: identifiers on code lines the range removed that a mapped page
 * still names in backticks, and that no code at HEAD has. One `git grep -q` per
 * symbol: it stops at the first hit, where listing every hit took minutes in a
 * repository with large one-line data files. A symbol not looked up within
 * `budget` milliseconds gives no finding.
 */
function goneSymbols(root, config, range, read, budget) {
  // Binary files give one "Binary files differ" line, never their bytes.
  const diff = git(root, ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', range.base, range.head, ...notMarkdown, ...lockfiles]);
  const removed = new Set(diff.split('\n').filter(line => line.startsWith('-') && !line.startsWith('---')).flatMap(line => identifiers(line.slice(1))));
  if (removed.size === 0) return [];
  const named = [];
  for (const file of mappedPages(root, config.paths)) {
    const text = read(file);
    if (text == null || historyPage(file, text)) continue;
    const plans = planSections(text);
    for (const { span, line } of references(file, text).spans) {
      if (/[\s/]/.test(span.trim())) continue;
      for (const symbol of new Set(identifiers(span))) if (removed.has(symbol) && codeShaped(symbol, span)) named.push({ file, line, symbol, plan: plans[line - 1] });
    }
  }
  if (named.length === 0) return [];
  const gone = new Set(), end = Date.now() + budget;
  for (const symbol of new Set(named.map(item => item.symbol))) {
    const left = end - Date.now();
    if (left <= 0) break;
    const hit = spawnSync('git', gitArgs(['grep', '-F', '-w', '-q', '-I', '-e', symbol, range.head, ...notMarkdown]), { cwd: root, timeout: left, ...gitOptions });
    if (hit.error?.code === 'ETIMEDOUT') break;
    requireValue(hit.status === 0 || hit.status === 1, `git grep failed: ${hit.stderr}`);
    if (hit.status === 1) gone.add(symbol);
  }
  return markReadOnly(root, named.filter(item => gone.has(item.symbol)).map(({ file, line, symbol, plan }) => ({
    check: 'gone-symbol', path: file, line, symbol, fixable: !isEntry(file) && !plan,
    detail: `Names ${symbol}, which this range removed from the code; no code at ${range.head.slice(0, 7)} has it.`,
    fix: isEntry(file) ? 'Report it: tidy never edits an entry file.' : plan ? `Report it: this line is in the section "${plan}", a plan that the owner keeps.` : 'Fix this line to name the current code, or remove it.',
  })), config.paths);
}

/** Findings the range caused. `read(file)` gives a page's text (the working tree by default). */
function rangeFindings(root, config, range, read = file => readText(root, file), budget = 60_000) {
  const { features, archive } = config.paths;
  const docs = docsRoot(config.paths);
  const findings = goneSymbols(root, config, range, read, budget);
  // new-doc: Markdown the range added under the docs root, outside the work folders and the backlog,
  // that no entry file names (a page the map names already has its home).
  // Read the entry files as unmapped does: links (anchor and ./ stripped), backticked paths and @-imports.
  const named = new Set(entryNames.filter(file => existsSync(path.join(root, file))).flatMap(file => {
    const { links, mentions, imports } = references(file, read(file) ?? '');
    return [...links, ...mentions, ...imports].map(ref => ref.target);
  }));
  const entryNamed = file => named.has(file);
  const added = git(root, ['diff', '--name-only', '--diff-filter=A', '-z', range.base, range.head, '--', docs]).split('\0')
    .filter(file => file.endsWith('.md') && !inside(file, features) && !inside(file, archive) && !readOnlyRoot(config.paths, file, root)
      && !backlogFile(docs === '.' ? file : file.slice(docs.length + 1)) && !entryNamed(file));
  const groups = new Map();
  for (const file of added) { const folder = path.posix.dirname(file); groups.set(folder, [...(groups.get(folder) ?? []), file]); }
  for (const [folder, files] of groups) {
    findings.push({ check: 'new-doc', path: folder, count: files.length, files, fixable: false, detail: `${files.length} new doc(s) in this range.`, fix: 'Carry durable facts to their context home; leave the doc as working material.' });
  }
  return findings;
}

// Runs one check command in its own process group and ends everything it started: when it is
// done, at the timeout (exit 124) and when this run is stopped. A shell does not pass a kill on, and
// a database or server leaves the group, so a mark in the environment finds it too. Each process gets
// up to two seconds to end by itself.
const runner = `
const { spawn, spawnSync } = require('node:child_process');
const [run, ms, slow] = [process.argv[1], Number(process.argv[2]), process.argv[3]];
const windows = process.platform === 'win32', parent = process.ppid;
const mark = 'JOYCRAFT_RUN=' + require('node:crypto').randomUUID();
const child = spawn(run, { shell: true, detached: !windows, stdio: 'inherit', env: { ...process.env, JOYCRAFT_RUN: mark.slice(13) } });
const send = (pids, signal) => pids.filter(pid => { try { return process.kill(pid, signal); } catch { return false; } });
const started = () => {
  const list = spawnSync('ps', ['xeww', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 9000, maxBuffer: 2 ** 28 }).stdout ?? '';
  return [-child.pid, ...list.split('\\n').filter(line => line.includes(mark)).map(line => parseInt(line, 10))];
};
let ending = false;
const finish = code => {
  if (ending) return;
  ending = true;
  if (windows) { if (child.exitCode === null) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); process.exit(code); }
  const pids = send(started(), 'SIGTERM'), last = Date.now() + 2000;
  const wait = () => {
    if (send(pids, 0).length) { if (Date.now() < last) return setTimeout(wait, 50); send(pids, 'SIGKILL'); }
    process.exit(code);
  };
  wait();
};
if (slow) setTimeout(() => { if (!ending) try { require('node:fs').writeSync(3, slow + '\\n'); } catch { /* nobody reads it */ } }, 2000);
setTimeout(() => { if (!ending) process.stderr.write('\\0joycraft-timeout\\n'); finish(124); }, ms);
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => finish(130));
setInterval(() => { if (process.ppid !== parent) finish(130); }, 500);
child.on('error', () => process.exit(127));
child.on('exit', code => finish(code ?? 1));
`;

// `path:line: message`. The path starts with no space and holds none (a
// Windows drive is allowed), so a stack-trace line ` at f (x.js:3:4)` is not one.
const checkLine = /^((?:[A-Za-z]:[\\/])?[^\s:]+):(\d+):\s*(.*)$/;
// `path:line rule message` (markdownlint-cli2): only when the path ends in a file
// extension with a letter, so `localhost:3000 ready` and `127.0.0.1:8080 listening` are not findings.
const spacedLine = /^((?:[A-Za-z]:[\\/])?[^\s:]*[^\s:/\\.]\.(?=[\w-]*[A-Za-z])[\w-]+):(\d+)\s+(\S.*)$/;

/** A checker's `path:line` output line as { file, line, message }, the path project-relative, or null. */
export function checkFinding(text, root) {
  const match = checkLine.exec(text) ?? spacedLine.exec(text);
  if (!match) return null;
  let file = match[1];
  if (path.isAbsolute(file) || path.win32.isAbsolute(file)) {
    const bases = [root]; try { bases.push(realpathSync(root)); } catch { /* the root as given */ }
    const inside = bases.map(base => path.relative(base, file)).find(relative => relative && !relative.startsWith('..') && !path.isAbsolute(relative));
    if (inside) file = inside.split(path.sep).join('/');
  }
  return { file: path.posix.normalize(file), line: Number(match[2]), message: match[3] };
}

// A shell's "command not found" line: `sh: 1: x: not found` (dash), `bash: x: command not found`
// (also `bash: line 1: x: ...`, `/bin/sh: x: ...`), `zsh: command not found: x`. Group 1 or 2 is the name.
const notFound = /^[^\s:]+:(?: (?:line )?\d+:)? (?:([^:\n]+): (?:command )?not found|command not found: (.+?))\s*$/gm;
const baseWord = word => path.posix.basename(word.replace(/^['"]|['"]$/g, '').replaceAll('\\', '/'));
/** A not-found line on stderr that names a word of `run` (by basename), so the missing tool is the check's own. */
export function ownNotFound(stderr, run) {
  const words = new Set(String(run).split(/[\s|&;()<>]+/).filter(Boolean).map(baseWord));
  return [...String(stderr).matchAll(notFound)].some(match => words.has(baseWord((match[1] ?? match[2]).trim())));
}

/**
 * The project's own checkers (joycraft.yaml checks:). Each line of stdout or
 * stderr that reads `path:line: message` is a finding. A command not found,
 * also one that exits 0 after a shell's "not found" line naming a word of its
 * `run` and gives no finding,
 * or one that runs past its timeout (default 120 seconds), is skipped.
 */
function customChecks(root, checks, skipped) {
  const findings = [];
  for (const { name, run, timeout = 120 } of checks) {
    const { result, skip } = runCheck(root, run, timeout);
    if (skip) { skipped.push({ check: name, reason: skip }); continue; }
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    let found = 0;
    for (const text of output.split(/\r?\n/)) {
      const finding = checkFinding(text, root);
      if (!finding) continue;
      found += 1;
      findings.push({ check: name, path: finding.file, line: finding.line, detail: finding.message, fix: `Fix it as ${name} says, then run tidy again.`, fixable: false });
    }
    // A missing tool in a pipeline: the shell says so on stderr, but the last command's exit 0 wins.
    if (result.status === 0 && found === 0 && ownNotFound(result.stderr ?? '', run)) { skipped.push({ check: name, reason: `Command not found: ${run}` }); continue; }
    if (result.status !== 0 && found === 0) findings.push({ check: name, path: '.', detail: `${run} failed (exit ${result.status ?? result.signal}) with no path:line output.`, fix: `Run ${run} and read its output.`, fixable: false });
  }
  return findings;
}

/**
 * Run one check command from the project root. `skip` is set when the command
 * is not found or runs past `timeout` seconds; otherwise `result` is the run.
 * `slow` is a line for the person who waits, printed after two seconds.
 */
function runCheck(root, run, timeout, slow = '') {
  const result = spawnSync(process.execPath, ['-e', runner, run, String(timeout * 1000), slow],
    { cwd: root, env: projectEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe', 2], timeout: (timeout + 30) * 1000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error?.code === 'ETIMEDOUT' || (result.status === 124 && (result.stderr ?? '').includes('\0joycraft-timeout'))) return { result, skip: `timed out after ${timeout}s` };
  if (result.error?.code === 'ENOENT' || result.status === 127 || /is not recognized as an internal or external command/.test(result.stderr ?? '')) return { result, skip: `Command not found: ${run}` };
  return { result, skip: null };
}

/** The cells of one Markdown table row; `\\|` and a `|` inside a code span stay in the cell. */
export function tableCells(line) {
  const cells = [];
  let cell = '', code = false;
  const text = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (char === '\\' && text[at + 1] === '|') { cell += '|'; at += 1; continue; }
    if (char === '`') code = !code;
    if (char === '|' && !code) { cells.push(cell.trim()); cell = ''; continue; }
    cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

/**
 * The rows of the promises page (`<paths.context>/promises.md`), outside fenced code:
 * `{ line, promise, command, why }`. Command is null when the Check cell holds no backticked command or
 * more than one, or when the row stands below no table: nothing is run on a guess. No page gives no rows.
 * `unread` holds the header line of each other table with a command in it.
 */
export function promiseRows(root, context) {
  const page = path.posix.join(context, 'promises.md');
  const unread = new Set();
  try { return { page, rows: statSync(path.join(root, page)).isFile() ? pageRows(readFileSync(path.join(root, page), 'utf8'), unread) : [], unread: [...unread] }; } catch { return { page, rows: [], unread: [] }; }
}

/** The rows in the text of a promises page, as `promiseRows` gives them: every table with a Promise and a Check column. */
export function pageRows(text, unread = new Set()) {
  // A fenced format example or a comment is no table: blank it, keeping line numbers.
  const lines = blankFences(text.replace(/\r\n/g, '\n')).replace(/^[ \t]*<!--[\s\S]*?-->/gm, comment => comment.replace(/[^\n]/g, ' ')).split('\n').map(line => line.trim());
  // A table in a quote is an example: it is not run, only named.
  const quote = lines.map(line => line.startsWith('>'));
  quote.forEach((is, at) => { if (is) lines[at] = lines[at].replace(/^[>\s]+/, ''); });
  const dashes = line => /^[\s|:-]*-[\s|:-]*$/.test(line ?? ''), row = line => (line ?? '').includes('|');
  const rows = [];
  // Where the columns of the last table are: null below no table, false for a table of something else.
  let columns = null, header = 0, agreed = false;
  lines.forEach((line, at) => {
    if (/^#/.test(line)) agreed = /agreed changes/i.test(line);
    // An empty line ends a table for Markdown, not for a person who adds a row below it.
    if (!line || dashes(line)) return;
    const ruled = dashes(lines[at + 1]) && row(lines[at + 1]); // `---` alone is a line across the page.
    if (agreed || !row(line) || (!lines[at - 1] && !line.startsWith('|') && !ruled)) { columns = null; return; }
    const cells = tableCells(line), names = cells.map(cell => cell.replace(/[*_`]|\(.*?\)/g, '').trim());
    const promise = names.findIndex(name => /^promises?$/i.test(name)), check = names.findIndex(name => /^(?:checks?|(?:check )?commands?)$/i.test(name));
    if (promise !== -1 && check !== -1 && !quote[at]) { columns = { promise, check }; return; }
    if (ruled && (quote[at] || !row(lines[at - 1]))) { columns = false; header = at + 1; return; }
    if (columns === false && /`[^`]+`/.test(line)) unread.add(header);
    if (columns === false || quote[at] || (!columns && !(line.startsWith('|') && line.includes('`')))) return;
    const own = columns ?? { promise: 0, check: -1 };
    const commands = [...(cells[own.check] ?? '').matchAll(/(`+)(.+?)\1(?!`)/g)].map(match => match[2].trim()).filter(Boolean);
    const why = cells.filter((_, index) => index !== own.check && index !== own.promise).join(' ');
    rows.push({ line: at + 1, promise: cells[own.promise] ?? '', command: commands.length === 1 ? commands[0] : null, why });
  });
  return rows;
}

/** Run one check command as the promises page and the standing check do: `{ ok, why }`. One that cannot run or runs out of time is not ok. */
export function runCommand(root, command, timeout = 300, slow = '') {
  const { result, skip } = runCheck(root, command, timeout, slow);
  const output = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.replace('\0joycraft-timeout\n', '');
  if (skip) return { ok: false, why: skip.replace(/^timed(.*)/, 'Timed$1; a check that needs longer: raise standing.timeout in joycraft.yaml'), output };
  if (result.status !== 0) return { ok: false, why: `${command} exit ${result.status ?? result.signal}`, output };
  return ownNotFound(result.stderr ?? '', command) ? { ok: false, why: `Command not found: ${command}` } : { ok: true, why: null };
}

/** Run each promise on the promises page. One that fails, cannot run or runs past `timeout` seconds (standing.timeout) is one finding at its row. */
export function promiseChecks(root, context, { timeout = readConfig(root).standing.timeout } = {}) {
  const { page, rows } = promiseRows(root, context);
  const findings = [];
  const fix = 'Fix it in one more spec, change or remove the promise, or open the PR anyway.';
  for (const { line, promise, command, why: note } of rows) {
    if (knownUntil(note)) continue; // The standing check holds this row to its date.
    if (!command) { findings.push({ check: 'promise', path: page, line, detail: `Promise has no command that can be read: ${promise}`, fix: 'Give each check its own row, with one backticked command in the Check cell.', fixable: false }); continue; }
    const { ok, why } = runCommand(root, command, timeout);
    if (!ok) findings.push({ check: 'promise', path: page, line, detail: `Promise broke: ${promise} (${why})`, fix, fixable: false });
  }
  return findings;
}

/** The date in a Why cell that says `Known problem until 2027-01-31`, or null. A date that does not exist is none. */
export const knownUntil = why => { const date = /\bknown problem until (\d{4}-\d\d-\d\d)\b/i.exec(why ?? '')?.[1]; return date && isDate(date) ? date : null; };

/**
 * The tidy report: range findings, context pages first, at most `limit` of them.
 * `quick` (start advice) skips the project's own checkers, the promises and the standing count.
 */
export function tidyReport({ root = process.cwd(), base, now = Date.now(), limit = 10, quick = false, promiseTimeout } = {}) {
  const config = readConfig(root);
  const range = tidyRange(root, { base, now });
  const out = { base: range.base ?? null, head: range.head ?? null, approximate: range.approximate ?? false, findings: [], more: 0, moreByCheck: {}, standing: 0, skipped: [] };
  const all = quick ? [] : [...customChecks(root, config.checks, out.skipped), ...promiseChecks(root, config.paths.context, { timeout: promiseTimeout })];
  if (range.skipped) out.skipped.push({ check: 'tidy', reason: range.skipped });
  else all.push(...rangeFindings(root, config, range, undefined, quick ? 3000 : undefined));
  markReadOnly(root, all, config.paths);
  const rank = item => (inside(item.path, config.paths.context) ? 0 : 1);
  all.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path) || (a.line ?? 0) - (b.line ?? 0));
  out.findings = all.slice(0, limit);
  out.more = all.length - out.findings.length;
  // Per check, so one noisy check does not hide another.
  const count = {};
  for (const item of all.slice(limit)) count[item.check] = (count[item.check] ?? 0) + 1;
  out.moreByCheck = count;
  out.all = all;
  if (range.skipped || quick) return out;
  // Findings that the range did not cause fold into one count.
  out.standing = cleanupReport({ root, now }).findings.length;
  return out;
}

/** The diff of one file against HEAD as Git stores it: every byte as text, no driver, no textconv. */
// GIT_DIFF_OPTS (such as --unified=5) and GIT_EXTERNAL_DIFF would change the hunks verify compares.
const diffEnvironment = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !['GIT_DIFF_OPTS', 'GIT_EXTERNAL_DIFF'].includes(name.toUpperCase())));
const rawDiff = (root, file, cached) => git(root, ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', 'diff', ...(cached ? ['--cached'] : []), 'HEAD', '--text', '--no-textconv', '--no-ext-diff', '--no-color', '--no-renames', '-U0', '--', file], { raw: true, env: diffEnvironment() });
// A diff header that changes no line: a mode, a type (symlink or file) or binary content.
const notLines = /^(?:old mode|new mode|new file mode|deleted file mode|Binary files|GIT binary patch)/m;
// The lines of a file diff header: everything Git may print before the first hunk.
const headerLine = /^(?:diff --git |index |--- |\+\+\+ |old mode |new mode |new file mode |deleted file mode |similarity index |dissimilarity index |rename from |rename to |copy from |copy to |Binary files |GIT binary patch)/;
const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * Read a one-file `git diff` line by line. Lines split on "\n" only, so a CR,
 * U+2028 or U+2029 inside a line stays inside it; text after the second `@@`
 * (the funcname context) is never read. Body lines are taken by their first
 * character and counted against the hunk header. Returns `{ hunks }`, each
 * with its old and new ranges and its `removed` and `added` text (a trailing
 * CR dropped), or `{ error }` when any line is not a kind Git prints, a hunk
 * holds more or fewer lines than its header says, or the number of `@@` lines
 * differs from the hunks read: the caller then refuses the file.
 */
export function parseDiff(diff) {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const hunks = [];
  let hunk = null, oldLeft = 0, newLeft = 0, files = 0;
  const closed = () => !hunk || (oldLeft === 0 && newLeft === 0);
  for (const [at, line] of lines.entries()) {
    const where = `diff line ${at + 1}`;
    if (line.startsWith('@@ ')) {
      if (!closed()) return { error: `A hunk holds fewer lines than its header says (${where}).` };
      const match = hunkHeader.exec(line);
      if (!match || files !== 1) return { error: `A hunk header Git did not write (${where}).` };
      const [, start, count = '1', newStart, newCount = '1'] = match;
      hunk = { start: Number(start), count: Number(count), newStart: Number(newStart), newCount: Number(newCount), removed: [], added: [] };
      [oldLeft, newLeft] = [hunk.count, hunk.newCount];
      hunks.push(hunk);
      continue;
    }
    const kind = line[0];
    if (hunk && !closed() && (kind === '-' || kind === '+' || kind === ' ')) {
      const text = line.slice(1).replace(/\r$/, '');
      if (kind !== '+' && oldLeft-- <= 0) return { error: `A hunk holds more removed lines than its header says (${where}).` };
      if (kind !== '-' && newLeft-- <= 0) return { error: `A hunk holds more added lines than its header says (${where}).` };
      if (kind === '-') hunk.removed.push(text);
      if (kind === '+') hunk.added.push(text);
      continue;
    }
    if (hunk && kind === '\\' && line.startsWith('\\ ')) continue;
    if (closed() && headerLine.test(line)) {
      if (line.startsWith('diff --git ')) { files += 1; hunk = null; }
      if (hunk || files !== 1) return { error: `A diff header line outside one file header (${where}).` };
      continue;
    }
    return { error: `A diff line Git does not print in a hunk or header (${where}).` };
  }
  if (!closed()) return { error: 'A hunk holds fewer lines than its header says (end of diff).' };
  const headers = lines.filter(line => line.startsWith('@@ ')).length;
  if (headers !== hunks.length) return { error: `The diff has ${headers} hunk headers but ${hunks.length} hunks were read.` };
  return { hunks };
}

/** A line names `symbol` as a whole word, with or without backticks; spaces inside a backticked span do not hide it. */
const stillNames = (text, symbol) => new RegExp(`(?<![A-Za-z0-9_])${symbol}(?![A-Za-z0-9_])`)
  .test(text.replace(/`([^`]*)`/g, (_, span) => span.replace(/\s+/g, '')));

/**
 * tidy --verify: measure again on the working tree. Pass only when the changes
 * against HEAD replace or delete nothing but lines that a fixable finding at
 * HEAD names, add no file, and clear each finding they touch (the new line no
 * longer names the symbol as a word); then give the one commit message. The
 * index must hold none or all of each touched file's change, so `git commit -a`
 * (and a staged commit) commits the verified change. An entry file is never
 * a tidy edit; a file Git hides (assume-unchanged, skip-worktree) is refused.
 */
export function tidyVerify({ root = process.cwd(), base, now = Date.now() } = {}) {
  const config = readConfig(root);
  const range = tidyRange(root, { base, now });
  if (range.skipped) return { status: 'skipped', skipped: [{ check: 'tidy', reason: range.skipped }], message: null };
  const atHead = file => tryGit(root, ['show', `${range.head}:${file}`]);
  const before = rangeFindings(root, config, range, atHead).filter(item => item.fixable && item.line);
  const after = rangeFindings(root, config, range).filter(item => item.fixable);
  const out = { status: 'clean', base: range.base, head: range.head, cleared: 0, remaining: after, refused: [], message: null };
  const names = args => git(root, args).split('\0').filter(Boolean);
  // The working tree and the index each against HEAD: a staged change hidden by the working tree still counts.
  const changed = [...new Set([['diff', 'HEAD'], ['diff', '--cached', 'HEAD']].flatMap(view => names([...view, '--name-only', '--no-renames', '-z'])))];
  const untracked = names(['ls-files', '-z', '--others', '--exclude-standard']);
  for (const file of untracked) out.refused.push({ path: file, reason: 'An untracked file: tidy adds no file.' });
  const named = new Map();
  // file -> line -> the gone symbols a finding at HEAD names there.
  for (const item of before) {
    if (!named.has(item.path)) named.set(item.path, new Map());
    named.get(item.path).set(item.line, [...(named.get(item.path).get(item.line) ?? []), item.symbol]);
  }
  // assume-unchanged (lowercase tag) and skip-worktree (S) hide an edit from git diff and git commit -a.
  for (const entry of names(['ls-files', '-v', '-z'])) {
    const [tag, file] = [entry[0], entry.slice(2)];
    if ((tag === 'S' || /[a-z]/.test(tag)) && (isEntry(file) || named.has(file) || changed.includes(file))) {
      out.refused.push({ path: file, reason: 'Git hides changes to this file (assume-unchanged or skip-worktree): clear the bit with git update-index, then verify again.' });
    }
  }
  if (changed.length === 0 && out.refused.length === 0) return out;
  let lines = 0;
  for (const file of changed) {
    if (isEntry(file)) { out.refused.push({ path: file, reason: 'An entry file: tidy never edits one.' }); continue; }
    const folder = readOnlyRoot(config.paths, file, root);
    if (folder) { out.refused.push({ path: file, reason: readOnlyRefusal(file, folder) }); continue; }
    if (!named.has(file)) { out.refused.push({ path: file, reason: 'No fixable tidy finding names this file.' }); continue; }
    // Nothing staged, or all of it: then git commit -a and a staged commit hold the verified working tree.
    const [diff, staged] = [rawDiff(root, file, false), rawDiff(root, file, true)];
    if (staged && staged !== diff) { out.refused.push({ path: file, reason: 'The index holds part of the change: stage the whole fix (git add) or unstage it (git restore --staged), then verify again.' }); continue; }
    if (notLines.test(diff)) { out.refused.push({ path: file, reason: 'Changes the file mode, type or binary content: a tidy edit only replaces or deletes named lines.' }); continue; }
    const parsed = parseDiff(diff);
    if (parsed.error) { out.refused.push({ path: file, reason: `The diff could not be read line by line: ${parsed.error}` }); continue; }
    const { hunks } = parsed;
    if (hunks.length === 0) { out.refused.push({ path: file, reason: 'The change shows no line hunk: a tidy edit only replaces or deletes named lines.' }); continue; }
    for (const { start: first, count: size, newStart, newCount: added, added: fresh } of hunks) {
      const outside = size === 0 ? [first] : Array.from({ length: size }, (_, at) => first + at).filter(line => !named.get(file).has(line));
      if (size === 0 || outside.length) { out.refused.push({ path: file, line: outside[0], reason: 'Edits a line that no finding names.' }); continue; }
      if (added > size) { out.refused.push({ path: file, line: first, reason: 'Adds lines: a tidy edit only replaces or deletes the named lines.' }); continue; }
      lines += size;
      // The edited lines, as they read now, must not still hold a finding or name a gone symbol.
      const symbols = new Set(Array.from({ length: size }, (_, at) => named.get(file).get(first + at)).flat());
      for (const symbol of symbols) {
        if (fresh.some(text => stillNames(text, symbol))) out.refused.push({ path: file, line: first, reason: `The edit leaves the finding: it still names ${symbol}.` });
      }
      const last = Number(newStart) + added - 1;
      for (const item of after.filter(item => item.path === file && item.line >= Number(newStart) && item.line <= last && !symbols.has(item.symbol))) {
        out.refused.push({ path: file, line: item.line, reason: `The edit leaves the finding: it still names ${item.symbol ?? item.check}.` });
      }
    }
  }
  if (out.refused.length) return { ...out, status: 'refused' };
  // Nothing cleared, nothing to commit.
  if (lines === 0) return out;
  const key = item => `${item.check}\0${item.path}\0${item.symbol ?? item.line}`;
  const left = new Set(after.map(key));
  out.cleared = before.filter(item => !left.has(key(item))).length;
  out.status = 'pass';
  out.message = `docs: tidy ${lines} doc line${lines === 1 ? '' : 's'} after ${range.head.slice(0, 7)}\n\nJoycraft-Tidy: ${range.base}..${range.head}`;
  return out;
}

// Project files by name, at any depth and with any extension: never working docs.
const projectFiles = /^(?:readme|changelog|contributing|license|licence|security|code_of_conduct)(?:\.|$)/i;

/**
 * Pages that the map reaches: the entry files at any depth, the context pages,
 * and every page they link, name or @-import. A backticked name may carry
 * `#anchor` or `:line`, and may be read from the project, the page's folder or
 * the docs root.
 */
function mapReached(root, { features, archive, context }, docs) {
  const sources = [...new Set([...filesNamed(root, entryNames), ...markdownFiles(root, context, [features, archive])])];
  const reached = new Set(sources);
  for (const file of sources) {
    const text = readText(root, file);
    if (text == null) continue;
    const { links, mentions, nearby, imports, spans } = references(file, text);
    for (const ref of [...links, ...mentions, ...nearby, ...imports]) reached.add(ref.target);
    for (const { span } of spans) {
      const name = span.trim().replace(/#.*$/, '').replace(/(?::\d+){1,2}$/, '');
      if (!name.endsWith('.md') || /\s/.test(name) || /^[a-z][a-z0-9+.-]*:/i.test(name)) continue;
      for (const base of ['.', path.posix.dirname(file), docs]) reached.add(path.posix.normalize(path.posix.join(base, name)));
    }
  }
  return reached;
}

/** Paths that `.joycraft/installation.json` lists: files Joycraft installed. */
function installedFiles(root) {
  try { return new Set(JSON.parse(readFileSync(path.join(root, '.joycraft/installation.json'), 'utf8')).files.map(file => file.path)); } catch { return new Set(); }
}

/**
 * age-out: working docs with no commit for `days` days. A working doc is
 * Markdown under the docs root that no map reaches: not an entry file, a
 * README-like project file, a page in context, features or archive, a backlog
 * folder or backlog* file, CLAUDE.local.md, a path with a dot segment under the
 * docs root, a file that .joycraft/installation.json lists, or a page linked,
 * named or @-imported from an entry file or a context page. A merge counts as a
 * change to its first parent. `apply` moves each with git mv to
 * <archive>/working/<its path under the docs root> and commits nothing.
 * Nothing is dropped without a word: a docs root that cannot be read (`.`, a
 * symlink on the way, no tracked files) gives one `skipped` entry, and a
 * working doc that is a symlink, has no commit Git can show, has uncommitted
 * changes, is missing from the working tree or whose target exists is listed
 * in `skipped` and not moved.
 */
export function ageOut({ root = process.cwd(), days, apply = false, now = Date.now() } = {}) {
  requireValue(Number.isInteger(days) && days > 0, 'cleanup.mjs age-out: --days must be a positive whole number');
  const paths = readConfig(root).paths;
  const { features, archive, context } = paths;
  const docs = docsRoot(paths);
  const none = reason => ({ days, count: 0, docs: [], skipped: [{ path: docs, reason }], applied: false });
  // A docs root of `.` would make every Markdown file in the project a working doc.
  if (docs === '.') return none('age-out needs a docs folder; the docs root is the project root');
  // Git lists a symlinked folder as one link, never the files behind it.
  const parts = docs.split('/');
  for (let at = 1; at <= parts.length; at += 1) {
    const segment = parts.slice(0, at).join('/');
    let link = false;
    try { link = lstatSync(path.join(root, segment)).isSymbolicLink(); } catch { break; }
    if (link) return none(`${segment} is a symlink: age-out reads only a real docs folder`);
  }
  // Mode 120000 is a symlink, 160000 a submodule: neither is a doc to move.
  const entries = git(root, ['ls-files', '-s', '-z', '--', docs]).split('\0').filter(Boolean).map(line => {
    const tab = line.indexOf('\t');
    return { mode: line.slice(0, 6), file: line.slice(tab + 1) };
  });
  if (entries.length === 0) {
    // On a case-insensitive disk a `Docs` root opens the tracked `docs/`, but Git matches names by case.
    const tracked = existsSync(path.join(root, docs)) && git(root, ['ls-files', '-z', '--', `:(icase)${docs}`]).split('\0').find(Boolean);
    const named = tracked ? tracked.split('/').slice(0, parts.length).join('/') : null;
    if (named && named !== docs) return none(`The docs root ${docs} differs in case from ${named}, which Git tracks: write it as ${named} in joycraft.yaml paths`);
    return none(`Git tracks no file under ${docs}`);
  }
  const under = file => file.slice(docs.length + 1);
  const reached = mapReached(root, paths, docs);
  const installed = installedFiles(root);
  const working = file => {
    const name = path.posix.basename(file);
    return file.endsWith('.md') && !entryNames.includes(name) && name !== 'CLAUDE.local.md' && !projectFiles.test(name)
      && !under(file).split('/').some(part => part.startsWith('.')) && !installed.has(file)
      && ![features, archive, context].some(folder => inside(file, folder)) && !readOnlyRoot(paths, file, root) && !reached.has(file)
      && !backlogFile(under(file));
  };
  const tracked = entries.filter(({ file }) => working(file));
  // Log and status name files from the top of the repository; ls-files names them from root.
  const prefix = git(root, ['rev-parse', '--show-prefix']);
  const fromRoot = file => (prefix && file.startsWith(prefix) ? file.slice(prefix.length) : file);
  const last = new Map();
  // -z: names arrive raw and NUL-ended, so a tab or a double quote in a name is not quoted.
  for (const entry of git(root, ['log', '-z', '--format=%x01%ct', '--name-only', '--no-renames', '--diff-merges=first-parent', '--', docs]).split('\x01').filter(Boolean)) {
    const [time, ...files] = entry.split('\0');
    for (const file of files.map(name => name.replace(/^\n/, '')).filter(Boolean).map(fromRoot)) if (!last.has(file)) last.set(file, Number(time) * 1000);
  }
  // Uncommitted: staged or unstaged changes; -z keeps non-ASCII names raw.
  const dirty = new Set(git(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=no', '--', docs], { raw: true }).split('\0').filter(Boolean).map(line => fromRoot(line.slice(3))));
  const skipped = [], old = [];
  for (const { mode, file } of tracked) {
    // A file added but not yet committed is new, not old.
    if (!last.has(file)) { if (!dirty.has(file)) skipped.push({ path: file, reason: 'Git shows no commit for it, so its age is unknown.' }); continue; }
    if (now - last.get(file) <= days * 86400000) continue;
    const doc = { path: file, days: Math.floor((now - last.get(file)) / 86400000), to: `${archive}/working/${under(file)}` };
    let link = mode === '120000';
    try { link ||= lstatSync(path.join(root, file)).isSymbolicLink(); } catch { /* missing: checked below */ }
    if (link) skipped.push({ path: file, reason: 'It is a symlink: moving it would break its link.' });
    else if (mode === '160000') skipped.push({ path: file, reason: 'It is a submodule, not a doc.' });
    else if (dirty.has(file)) skipped.push({ path: file, reason: 'It has uncommitted changes.' });
    else if (!existsSync(path.join(root, file))) skipped.push({ path: file, reason: 'It is missing from the working tree.' });
    else if (existsSync(path.join(root, doc.to))) skipped.push({ path: file, reason: `${doc.to} already exists.` });
    else old.push(doc);
  }
  // Every move is checked above, before the first git mv.
  if (apply) {
    for (const doc of old) {
      mkdirSync(path.join(root, path.dirname(doc.to)), { recursive: true });
      try { git(root, ['mv', '--', doc.path, doc.to]); doc.moved = true; } catch (error) { doc.moved = false; skipped.push({ path: doc.path, reason: `git mv failed: ${String(error.stderr ?? error.message).trim()}` }); }
    }
  }
  return { days, count: old.length, docs: old, skipped, applied: apply };
}

const usage = 'Usage: cleanup.mjs [--checks | tidy [--base <ref>] [--verify] | age-out --days <n> [--apply] | gate-rule (--check | --record rewritten|kept)] [--root <project>]';

const preferencesFile = '.joycraft/preferences.json';

/** The project's preferences (schemaVersion 1 when absent), refusing a symlinked path, as archive.mjs does. */
function readPreferences(root) {
  let current = realpathSync(root);
  for (const part of preferencesFile.split('/')) {
    current = path.join(current, part);
    if (!existsSync(current) && !isLink(current)) return { schemaVersion: 1 };
    const stat = lstatSync(current);
    requireValue(!stat.isSymbolicLink() && (part === 'preferences.json' ? stat.isFile() : stat.isDirectory()), `Expected a plain project file: ${preferencesFile}`);
  }
  const preferences = parseJson(readFileSync(current), preferencesFile);
  requireValue(isObject(preferences), `${preferencesFile} must contain an object`);
  return preferences;
}
function isLink(file) { try { return lstatSync(file).isSymbolicLink(); } catch { return false; } }

/**
 * The user's answer to the gate-rule offer, kept in preferences as `cleanup.gateRule`:
 * `rewritten` or `kept`, else `unset`. `record` writes it and keeps the other keys.
 */
export function gateRulePreference({ root = process.cwd(), record } = {}) {
  if (record === undefined) {
    const value = readPreferences(root).cleanup?.gateRule;
    return ['rewritten', 'kept'].includes(value) ? value : 'unset';
  }
  requireValue(['rewritten', 'kept'].includes(record), `cleanup.mjs gate-rule --record takes rewritten or kept, not ${record}`);
  const preferences = readPreferences(root);
  const target = path.join(realpathSync(root), preferencesFile), temporary = `${target}.cleanup-${process.pid}`;
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(temporary, `${JSON.stringify({ ...preferences, cleanup: { ...(isObject(preferences.cleanup) ? preferences.cleanup : {}), gateRule: record } }, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(temporary, target);
  return record;
}

export async function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  const take = flag => { const at = args.indexOf(flag); if (at === -1) return undefined; const value = args[at + 1]; requireValue(value && !value.startsWith('--'), usage); args.splice(at, 2); return value; };
  const has = flag => { const at = args.indexOf(flag); if (at !== -1) args.splice(at, 1); return at !== -1; };
  const flag = take('--root');
  const root = flag === undefined ? projectRoot() : path.resolve(flag);
  if (has('--checks')) {
    requireValue(args.length === 0, usage);
    const { gateChecks } = await import('./entry-check.mjs');
    for (const [id, kind, finds] of checkList) process.stdout.write(`${id}\t${kind}${gateChecks.includes(id) ? ' gate' : ''}\t${finds}\n`);
    return checkList;
  }
  if (args[0] === 'tidy') {
    args.shift();
    const base = take('--base');
    if (has('--verify')) {
      requireValue(args.length === 0, usage);
      const result = tidyVerify({ root, base });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (result.status === 'refused') process.exitCode = 2;
      return result;
    }
    requireValue(args.length === 0, usage);
    const { all, ...result } = tidyReport({ root, base });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    if (result.findings.length) process.exitCode = 2;
    return result;
  }
  if (args[0] === 'gate-rule') {
    args.shift();
    const record = take('--record');
    const check = has('--check');
    requireValue(args.length === 0 && (record === undefined) === check, usage);
    const result = gateRulePreference({ root, record });
    process.stdout.write(`${result}\n`);
    return result;
  }
  if (args[0] === 'age-out') {
    args.shift();
    const days = Number(take('--days'));
    const apply = has('--apply');
    requireValue(args.length === 0, usage);
    const result = ageOut({ root, days, apply });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result;
  }
  requireValue(args.length === 0, usage);
  const result = cleanupReport({ root });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.findings.length) process.exitCode = 2;
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Cleanup stopped: ${error.message}\n`); process.exitCode = 1; });
}
