// A local, read-only report: which pages of the context map did agents open, and
// did they open them before the work that needs them? It reads the Claude Code
// and Codex session logs on this computer. It keeps counts and dates only: no
// text of a session, no command, no prompt. It sends nothing and writes nothing.
import { createReadStream, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { isMainModule } from './main.mjs';
import { contextMap, linkDefinitions, readableLines, rowTargets } from './wiring.mjs';

const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const isFile = file => { try { return statSync(file).isFile(); } catch { return false; } };
const readers = /^(?:\S*\/)?(?:cat|sed|head|tail|less|more|nl|bat|awk|rg|grep|egrep)$/;

/** When AGENTS.md first named the page, so an older session is not blamed for a page it could not know. */
function mappedSince(root, page) {
  try { return new Date(execFileSync('git', ['log', '--reverse', '--format=%cI', `-S${page}`, '--', 'AGENTS.md'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n')[0]).toISOString(); } catch { return null; }
}

/** The project files behind the map, each with its size and the code paths it names. */
export function mapPages(root) {
  const agents = read(path.join(root, 'AGENTS.md'));
  const definitions = linkDefinitions(readableLines(agents));
  const pages = new Map();
  const lines = contextMap(agents) ?? [];
  // A record is searched, not read. The row says so, or the head of its table ("Search it when…"), or the page's own type.
  let head = '';
  for (const [index, row] of lines.entries()) {
    if (!/^\s*\|/.test(row)) continue;
    if (/^[\s|:-]+$/.test(lines[index + 1] ?? '') && /-/.test(lines[index + 1])) { head = row; continue; }
    for (const page of rowTargets(row, definitions)) {
      if (pages.has(page) || page.startsWith('.joycraft/') || page.startsWith('../') || !existsSync(path.join(root, page))) continue;
      const text = read(path.join(root, page));
      // Files only: a folder would match all work in it.
      const covers = [...new Set([...text.matchAll(/`([\w@.()[\]-]+(?:\/[\w@.()[\]-]+)+)\/?(?::\d+)?`/g)].map(match => match[1]))]
        .filter(item => !item.endsWith('.md') && isFile(path.join(root, item)));
      pages.set(page, { page, since: mappedSince(root, page), record: /\bsearch\b/i.test(`${head} ${row}`) || /^---\r?\n(?:(?!---).*\r?\n)*?type:\s*["']?(?:log|history)\b/.test(text), words: text.split(/\s+/).filter(Boolean).length, covers });
    }
  }
  return [...pages.values()];
}

/** True when a shell command reads `page`: by its path, by a glob, or by name after `cd` into its folder. */
export function commandReads(command, page) {
  const name = path.posix.basename(page), folder = path.posix.dirname(page);
  if (!command.includes(folder === '.' ? name : folder)) return false;
  let inFolder = false;
  return command.split(/&&|\|\||[;|\n]/).some(part => {
    const words = part.trim().split(/\s+/).map(word => word.replace(/^["']+|["']+$/g, ''));
    if (words[0] === 'cd') { inFolder = (words[1] ?? '').replace(/\/$/, '').endsWith(folder); return false; }
    if (!readers.test(words[0] ?? '') || (/sed$/.test(words[0]) && words.some(word => /^-i/.test(word)))) return false;
    return words.slice(1).some(word => word === page || word.endsWith(`/${page}`) || (inFolder && word === name)
      || (/[*{]/.test(word) && word.includes(`${folder}/`) && globRegex(word.slice(word.indexOf(`${folder}/`))).test(page)));
  });
}
const globRegex = glob => new RegExp(`^${glob.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\?/g, '.').replace(/\*+/g, '.*').replace(/\{([^}]*)\}/g, (_, list) => `(${list.replace(/,/g, '|')})`).replace(/[{}]/g, '.')}$`);

const scriptWrites = /\bwrite_text\(|\bwriteFile(?:Sync)?\(|\bopen\([^)\n]*,\s*["'][wa]/;

/**
 * The files a shell command clearly writes, as full paths: a redirect, `tee`, `sed -i`, `perl -i`, or
 * a script in the command that writes files (then each path it quotes). Only files that exist now.
 */
export function commandEdits(command, cwd, exists = isFile) {
  const found = new Set();
  let folder = cwd;
  const add = target => {
    const item = target.replace(/^["']+|["']+$/g, '');
    if (!item || /[$*`<>&\s]/.test(item)) return;
    const file = path.resolve(folder, item);
    if (exists(file)) found.add(file);
  };
  // The body of a heredoc is text or a script, not shell.
  const shell = command.replace(/(<<-?\s*["']?(\w+)["']?[^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, '$1');
  for (const part of shell.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/);
    if (words[0] === 'cd' && words[1] && !/[$`]/.test(words[1])) { folder = path.resolve(folder, words[1].replace(/^["']+|["']+$/g, '').replace(/^~(?=\/|$)/, os.homedir())); continue; }
    for (const match of part.matchAll(/(?:^|[\s1])>{1,2}\s*([^\s>&]+)/g)) add(match[1]);
    if (words[0] === 'tee' || (/^(?:sed|perl)$/.test(words[0]) && words.some(word => /^-\w*i/.test(word)))) words.slice(1).forEach(add);
  }
  if (scriptWrites.test(command)) for (const match of command.matchAll(/["']([\w@.()[\]/-]+\.\w+)["']/g)) add(match[1]);
  return [...found];
}

/** The tool calls of one log line, in one shape: `{ at, open?, command?, edits?, cwd? }`. */
function calls(entry, state) {
  if (entry.type === 'session_meta' || entry.type === 'turn_context') state.cwd = entry.payload?.cwd ?? state.cwd;
  if (entry.cwd) state.cwd = entry.cwd;
  const at = entry.timestamp;
  if (Array.isArray(entry.message?.content)) {
    return entry.message.content.filter(item => item?.type === 'tool_use').map(({ name, input = {} }) => {
      if (name === 'Read') return { at, open: input.file_path };
      if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return { at, edits: [input.file_path ?? input.notebook_path] };
      return { at, command: name === 'Bash' ? input.command : name === 'Grep' ? `grep x ${input.path ?? ''}` : '' };
    });
  }
  const payload = entry.payload;
  if (entry.type === 'response_item' && /^(?:function|custom_tool|local_shell)_call$/.test(payload?.type)) {
    const raw = String(payload.arguments ?? payload.input ?? JSON.stringify(payload.action ?? ''));
    let command = raw, cwd = /\bworkdir["']?\s*:\s*["'`]([^"'`]+)/.exec(raw)?.[1];
    try { const parsed = JSON.parse(raw); command = parsed.cmd ?? parsed.command ?? raw; cwd = parsed.workdir ?? cwd; } catch { /* plain text */ }
    command = Array.isArray(command) ? command.at(-1) : String(command);
    const edits = [...command.matchAll(/\*\*\* (?:Update|Add) File: ([^\n\\]+)/g)].map(match => match[1].trim());
    // Newer Codex logs hold a small script that carries each command as a quoted `cmd`.
    const quoted = [...command.matchAll(/\bcmd["']?\s*:\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g)].map(match => match[2].replace(/\\n/g, '\n').replace(/\\(["'`])/g, '$1'));
    return [edits.length ? { at, cwd, edits } : { at, cwd, command: quoted.length ? quoted.join('\n') : command }];
  }
  return [];
}

/** What one session did with the map: pages opened, and edits of files a page names, before or after it was read. */
export async function sessionUse(file, { pages, inProject, above = () => false, names = () => false, exists = isFile }) {
  const state = { cwd: null }, opened = new Map(), covered = new Map();
  let edits = 0, before = 0, first = null, last = null, inside = false;
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!/"cwd"|"tool_use"|_call"/.test(line)) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    // A Codex log names its folder in its first line: another project's log ends here.
    if (entry.type === 'session_meta' && !inProject(entry.payload?.cwd ?? '') && !above(entry.payload?.cwd ?? '')) return null;
    for (const call of calls(entry, state)) {
      const cwd = call.cwd ?? state.cwd;
      if (!cwd) continue;
      // A session can start above the project, or beside it: then only the calls that name the project count.
      const here = file => file && inProject(path.resolve(cwd, file));
      if (call.open !== undefined || call.edits) { if (!here(call.open ?? call.edits[0]) && !inProject(cwd)) continue; }
      else if (!inProject(cwd) && !names(call.command ?? '')) continue;
      inside = true; first ??= call.at; last = call.at ?? last;
      for (const { page } of pages) {
        if (opened.has(page)) continue;
        if ((here(call.open) && `/${call.open}`.endsWith(`/${page}`)) || (call.command && commandReads(call.command, page))) opened.set(page, { at: call.at, beforeEdit: edits === 0 });
      }
      for (const edit of call.edits ?? commandEdits(call.command ?? '', cwd, exists)) {
        if (!here(edit) || /(?:^|\/)\.joycraft\/local\/(?!worktrees\/)/.test(edit) || /\.md$/i.test(edit)) continue;
        if (edits === 0) before = [...opened.keys()].length;
        edits += 1;
        for (const { page, covers, since } of pages) {
          if (!covered.has(page) && !(since && first < since) && covers.some(item => `/${edit}`.endsWith(`/${item}`))) covered.set(page, opened.has(page));
        }
      }
    }
  }
  return inside ? { opened, covered, edits, before, first, last } : null;
}

/**
 * What the counts suggest, for a person to decide. A page can be rare and still matter, so
 * each line is a question, never an order. Records are searched, not read: they get none.
 */
export function proposals(rows) {
  return rows.filter(row => !row.record).flatMap(row => [
    ...(row.sessions >= 20 && row.opened === 0 ? [{ page: row.page, check: 'never-opened', detail: `No agent opened it in ${row.sessions} sessions. Cut the row, unless the page guards rare work.` }] : []),
    ...(row.words > 3000 ? [{ page: row.page, check: 'too-long', detail: `${row.words} words. Split it, or cut what the code already shows.` }] : []),
    ...(row.changedItsFiles >= 3 && row.hadReadIt * 2 < row.changedItsFiles ? [{ page: row.page, check: 'changed-unread', detail: `${row.changedItsFiles - row.hadReadIt} of ${row.changedItsFiles} sessions changed a file that this page names without reading it first. Sharpen its "read when", or cut the page if nothing went wrong.` }] : []),
  ]);
}

const walk = folder => { try { return readdirSync(folder, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile() && entry.name.endsWith('.jsonl')).map(entry => path.join(entry.parentPath ?? entry.path, entry.name)); } catch { return []; } };

export async function mapUse({ root = '.', since = null, home = os.homedir() } = {}) {
  root = realpathSync(path.resolve(root));
  const pages = mapPages(root);
  let trees = [];
  try { trees = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice(9)); } catch { /* no Git */ }
  const roots = [...new Set([root, `${root}-worktrees`, ...trees])];
  // A log can hold a folder's name in other letter case than the disk does now (macOS and Windows see one folder).
  const same = /^(?:darwin|win32)$/.test(process.platform) ? text => text.toLowerCase() : text => text;
  const inProject = cwd => roots.some(item => `${same(cwd)}/`.startsWith(`${same(item)}/`));
  const above = cwd => cwd.length > 1 && roots.some(item => same(item).startsWith(`${same(cwd)}/`));
  const names = command => roots.some(item => same(command).includes(same(item)));
  // A worktree may be gone by now: then the same file in the project counts.
  const exists = file => isFile(file) || (inProject(file) && file.split('/').some((_, index, parts) => index > 1 && index < parts.length - 1 && isFile(path.join(root, ...parts.slice(index)))));
  const parents = [];
  for (let folder = path.dirname(root); folder !== path.dirname(folder); folder = path.dirname(folder)) parents.push(folder);
  const slug = item => same(item).replace(/[^A-Za-z0-9]/g, '-');
  const projects = path.join(home, '.claude/projects');
  let folders = [];
  try { folders = readdirSync(projects).filter(name => roots.some(item => slug(name).startsWith(slug(item))) || parents.some(item => slug(name) === slug(item))); } catch { /* no Claude Code */ }
  const files = [...folders.flatMap(name => walk(path.join(projects, name))), ...walk(path.join(home, '.codex/sessions'))]
    .filter(file => !since || statSync(file).mtime >= new Date(since));
  const sessions = [];
  for (const file of files) {
    const use = await sessionUse(file, { pages, inProject, above, names, exists });
    if (use && (!since || !use.last || use.last >= since)) sessions.push(use);
  }
  const editing = sessions.filter(use => use.edits);
  // With no edit seen, "before the first edit" has no meaning: null says "cannot tell", a zero would not.
  const seen = count => editing.length ? count : null;
  const rows = pages.map(({ page, record, words, covers, since: mapped }) => ({
    page, record, words, mappedSince: mapped?.slice(0, 10) ?? null, names: covers.length,
    sessions: sessions.filter(use => !mapped || use.first >= mapped).length,
    opened: sessions.filter(use => use.opened.has(page)).length,
    beforeFirstEdit: seen(editing.filter(use => use.opened.get(page)?.beforeEdit).length),
    changedItsFiles: seen(sessions.filter(use => use.covered.has(page)).length),
    hadReadIt: seen(sessions.filter(use => use.covered.get(page)).length),
    last: sessions.map(use => use.opened.get(page)?.at).filter(Boolean).sort().at(-1)?.slice(0, 10) ?? null,
  }));
  return {
    sessions: sessions.length, editing: editing.length,
    editingAfterAPage: seen(editing.filter(use => use.before > 0).length),
    from: sessions.map(use => use.first).filter(Boolean).sort()[0] ?? null,
    pages: rows, proposals: proposals(rows),
    limits: `${editing.length ? '' : 'Cannot tell whether agents read a page before a change: no edit was seen, so those counts are null. '}A floor: it misses deleted logs, other hosts, pages that a subagent prompt quotes, and edits by a script that does not name the file. The map is the one in AGENTS.md now.`,
  };
}

export async function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!['--root', '--since'].includes(argv[index]) || !argv[index + 1]) throw new Error('Usage: map-use.mjs [--root <project>] [--since <YYYY-MM-DD>]');
    options[argv[index].slice(2)] = argv[index + 1];
  }
  const report = await mapUse(options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Map use report stopped: ${error.message}\n`); process.exitCode = 1; });
}
