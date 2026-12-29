import { isMainModule, projectEnv } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { isatty } from 'node:tty';
import { blankFences, knownUntil, pageRows, promiseRows, runCommand } from './cleanup.mjs';
import { configFile, defaults, legacyPaths, readConfig } from './config.mjs';
import { checkGates } from './gate.mjs';

// The standing check: one command for CI, before a deploy and at push. It reads the project
// as it is, so it also sees work that never used Joycraft. It writes nothing.

const git = (root, ...args) => {
  try { return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 }); } catch { return null; }
};
const read = (root, file) => { try { return readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };
const plain = text => text.replace(/[`*_\\]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** Rows with `Known problem until <date>`, the earliest first. Runs nothing. */
export function openProblems(root) {
  return promiseRows(root, readConfig(root).paths.context).rows
    .map(row => ({ ...row, until: knownUntil(row.why) })).filter(row => row.until).sort((a, b) => a.until.localeCompare(b.until));
}

/** One line about the open known problems for the start of a session, or null. */
export function openLine(root, today) {
  const open = openProblems(root);
  if (!open.length) return null;
  const [{ promise, until }] = open;
  return `${open.length === 1 ? 'Known problem' : `${open.length} known problems, first`}: ${promise.replace(/[.\s]+$/, '')} (${until < today ? 'overdue since' : 'until'} ${until}). Say "fix it" or "leave it until <date>".`;
}

/** The lines under "## Agreed changes" that quote the user. */
const quoted = text => /["“][^"”]+["”]/.test(text);
const agreedLines = text => (/^## Agreed changes\s*$([\s\S]*?)(?=^## |$(?![\s\S]))/im.exec(blankFences(text))?.[1] ?? '').split('\n').filter(quoted);

/**
 * The one commit that this work is compared with: where it left `given`, else what the remote has of
 * this branch, else where it left the main one. `far` is false when only the commit before was found.
 */
function baseOf(root, given) {
  const fork = ref => git(root, 'merge-base', 'HEAD', ref)?.trim() || null;
  const at = given && fork(given);
  if (at) return { commit: at, far: true };
  const head = git(root, 'rev-parse', '-q', '--verify', 'HEAD')?.trim();
  for (const name of ['@{upstream}', 'origin/HEAD', 'origin/main', 'origin/master']) {
    const commit = fork(name);
    if (commit && commit !== head) return { commit, far: true };
  }
  return { commit: git(root, 'rev-parse', '-q', '--verify', 'HEAD^')?.trim() || head || null, far: false };
}

/** The checks of the base that are gone or changed now. What happened in between is not looked at. */
function lostRows(root, page, rows, { commit, far }) {
  if (git(root, 'rev-parse', '--git-dir') === null) return ['Cannot read the Git history, so a removed check cannot be seen. Run it in a full clone, with Git installed.'];
  if (!commit) return []; // No commit yet.
  if (!far && git(root, 'rev-parse', '--is-shallow-repository')?.trim() === 'true') return ['This clone has no history, so a removed check cannot be seen. Fetch the full history.'];
  const show = file => git(root, 'show', `${commit}:./${file}`);
  const context = /^\s+context:\s*["']?([^"'\s#]+)/m.exec(show(configFile) ?? '')?.[1];
  const before = [...(context ? [path.posix.join(context, 'promises.md')] : []), page, ...[legacyPaths, defaults.paths].map(paths => `${paths.context}/promises.md`)].map(show).find(text => text !== null) ?? '';
  const now = new Set(rows.map(row => row.command)), old = agreedLines(before);
  const agreed = agreedLines(read(root, page)).filter(line => !old.includes(line)).map(plain);
  return pageRows(before).filter(row => row.command && !now.has(row.command) && !agreed.some(line => line.includes(plain(row.promise))))
    .map(({ command, promise }) => `${page}: the check \`${command}\` for "${promise}" was changed or removed without the user's yes. Put it back, or ask, and add the answer under "## Agreed changes": \`- <date> ${promise}: "<the user's words>"\`.`);
}

/**
 * `fresh(file)`: true for work added since this check came, or after the day `since`. A file that was
 * moved or edited later keeps the time it was added.
 */
function newWork(root, since) {
  const from = (git(root, 'log', '--full-history', '--diff-filter=A', '--format=%H', '--', '.joycraft/runtime/standing.mjs') ?? '').trim().split('\n').at(-1) || 'HEAD';
  const start = Number(git(root, 'log', '-1', '--format=%at', from) ?? 0), added = new Map();
  const names = ['--name-status', '-M', '--diff-filter=AR', '--relative'], files = ['--', '*.md', '*.json'];
  const now = `\x01${Math.floor(Date.now() / 1000)} ${new Date().toLocaleDateString('sv')}\n`;
  const log = `${git(root, 'log', '--topo-order', '--reverse', '--format=%x01%at %as', ...names, ...(since ? ['HEAD'] : [`${from}..HEAD`]), ...files) ?? ''}\n${now}${git(root, 'diff', ...names, 'HEAD', ...files) ?? ''}`;
  let when = null;
  for (const line of log.split('\n')) {
    if (line.startsWith('\x01')) { const [time, day] = line.slice(1).split(' '); when = { time: Number(time), day }; continue; }
    const [kind, file, to] = line.split('\t');
    if (kind === 'A') added.set(file, when);
    else if (to) { if (added.has(file)) added.set(to, added.get(file)); else added.delete(to); }
  }
  const untracked = new Set((git(root, 'ls-files', '--others', '--exclude-standard', ...files) ?? '').split('\n'));
  return file => { const at = untracked.has(file) ? { time: Infinity, day: now.trim().split(' ')[1] } : added.get(file); return Boolean(at) && (since ? at.day > since : at.time >= start); };
}

// The numbers and exceptions of a check live in the file its command names. No script can tell a new
// screen from a higher limit, so its changed lines are shown and never stop anything.
function changedFiles(root, row, commit) {
  const out = [];
  for (const file of new Set(row.command.split(/[\s"'=;|&()<>]+/).map(word => word.replace(/^\.\//, '')))) {
    if (!/^[\w@][\w@./-]*\.\w+$/.test(file) || git(root, 'cat-file', '-t', `${commit}:./${file}`)?.trim() !== 'blob') continue;
    const hunks = (git(root, 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', commit, '--', file) ?? '').split(/^@@.*$/m).slice(1).map(hunk => hunk.split('\n').filter(line => /^[-+]\s*\S/.test(line)));
    // A line that was taken out says more than a line that was added.
    const lines = [...hunks.filter(hunk => hunk.some(line => line[0] === '-')), ...hunks.filter(hunk => hunk.every(line => line[0] === '+'))].flat();
    if (lines.length) out.push(`${file} changed since ${commit.slice(0, 8)}. A new screen or a new answer is right. A higher limit, a new exception or a removed rule needs the user's words.${shown(lines, 20)}`);
  }
  return out;
}

const words = { one: 1, two: 2, three: 3, five: 5, ten: 10 };
const amount = '(\\d[\\d,.]*|one|two|three|five|ten)[\\s`]*-?(ms|milliseconds?|s|secs?|seconds?|kb|mb|gb|kib|mib|calls?|quer(?:y|ies)|requests?)\\b';
const limits = [new RegExp(`(?:<=?|≤|\\b(?:under|below|within|at most|less than|faster than|no more than|(?:not|never) exceeds?|up to|sub-?|max(?:imum)?(?: of)?))\\s*[~\`]*${amount}`, 'gi'),
  new RegExp(`(?<![\\w.,])${amount}[\\s\`]*or (?:less|fewer|faster)\\b`, 'gi')];
const settled = /\btests?:|\bchecks?:|\bnot checked:/i;
const measure = new RegExp(`(?<![\\w.,])${amount}(?![\\w])`, 'gi');
/** `1 second`, `1 s` and `1000 ms` are one limit. */
const size = (number, unit) => {
  const count = words[number.toLowerCase()] ?? Number(number.replace(/,/g, '')), kind = unit.toLowerCase();
  if (/^m/.test(kind) && !/^m(i?b)/.test(kind)) return `${count} ms`;
  if (/^s/.test(kind)) return `${count * 1000} ms`;
  return `${count} ${kind.replace(/ies$/, 'y').replace(/s$/, '')}`;
};

/** Feature paperwork that claims more than was checked. `fresh(file)` leaves out old files. */
function claims(root, features, rows, fresh) {
  const stop = [], look = [];
  if (!existsSync(path.join(root, features))) return { stop, look };
  for (const entry of readdirSync(path.join(root, features), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = `${features}/${entry.name}`, specs = `${folder}/specs`;
    const files = existsSync(path.join(root, specs)) ? readdirSync(path.join(root, specs)).filter(name => name.endsWith('.md')) : [];
    let queued = [];
    try { queued = JSON.parse(read(root, `${specs}/.joycraft-spec-queue.json`)).specs.map(spec => spec.file); } catch { /* no queue; the gate reports one that does not parse */ }
    const bare = files.filter(name => !queued.includes(name) && /^status:\s*["']?done\b/m.test(/^---\r?\n([\s\S]*?)\r?\n---/.exec(read(root, `${specs}/${name}`))?.[1] ?? '') && fresh(`${specs}/${name}`));
    if (bare.length) stop.push(`${specs}: done, but no review is on record: ${bare.join(', ')}. Set ${bare.length === 1 ? 'it' : 'them'} to in-review and get an independent review.`);
    const brief = `${folder}/brief.md`;
    if (!existsSync(path.join(root, brief)) || !fresh(brief)) continue;
    // Frontmatter holds options that were asked, not limits that were set.
    const text = blankFences(read(root, brief).replace(/^---\r?\n[\s\S]*?\r?\n---/, header => header.replace(/[^\n]/g, '')));
    const kept = new Set([...[...rows.map(row => `${row.promise} ${row.command}`), ...files.flatMap(name => read(root, `${specs}/${name}`).split('\n').filter(line => settled.test(line)))].join('\n').matchAll(measure)].map(match => size(match[1], match[2])));
    text.split('\n').forEach((line, at) => {
      const found = settled.test(line) ? [] : limits.flatMap(limit => [...line.matchAll(limit)]).filter(match => !kept.has(size(match[1], match[2])));
      if (found.length) look.push(`${brief}:${at + 1} states a limit (${[...new Set(found.map(match => `${match[1]} ${match[2]}`))].join(', ')}) that no check keeps. Add a row to the promises page, or end the line with \`test: <file>\` or \`not checked: <why>\`.`);
    });
  }
  return { stop, look };
}

/** Everything that is wrong (`stop`), every known problem inside its date (`open`), and what a person should see (`look`). `slow` is printed once, when a check takes long. */
export function standing({ root = process.cwd(), base = null, today = new Date().toISOString().slice(0, 10), timeout, slow = '', push = false } = {}) {
  const { paths, standing: { since, timeout: most } } = readConfig(root);
  const { page, rows, unread } = promiseRows(root, paths.context);
  const stop = [], open = [], look = [], ran = new Map();
  const from = baseOf(root, base), { commit } = from;
  // A push sends the commit, and the checks below run on the files.
  const list = (label, ...args) => { const files = (git(root, ...args) ?? '').split('\n').filter(Boolean); return files.length ? ` ${label}: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}.` : ''; };
  const left = list('Not committed', 'diff', '--name-only', 'HEAD') + list('Not in Git', 'ls-files', '--others', '--exclude-standard');
  if (left) look.push(`The checks ran on your files, not on the last commit.${left}`);
  // Nothing is wrong when HEAD is already on the remote, or with the first push of all.
  const remote = (...args) => git(root, 'for-each-ref', '--count=1', ...args, 'refs/remotes/origin');
  if (base && git(root, 'merge-base', 'HEAD', base) === null) look.push(`The commit to compare with (${base}) is not in this clone, so the last commit that is known was taken.`);
  else if (!from.far && commit && commit !== git(root, 'rev-parse', 'HEAD')?.trim() && !remote('--contains', 'HEAD') && !(push && !remote())) look.push('Found no commit where this work started, so only the last commit was compared: a check removed before it is not seen. Give the commit with --base.');
  for (const line of unread) look.push(`${page}:${line} is a table that is not read. If its commands are checks, it needs the header \`| Promise | Check | Why |\`, outside a quote.`);
  let told = false;
  for (const row of rows) {
    const until = knownUntil(row.why), at = `${page}:${row.line}`;
    if (!row.command && !until) { stop.push(`${at} "${row.promise}" has no command that can be read. Give each check its own row, with one command in backticks in the Check column.`); continue; }
    if (row.command && !ran.has(row.command)) {
      const start = Date.now();
      ran.set(row.command, runCommand(root, row.command, timeout ?? most, told ? '' : slow));
      told ||= Date.now() - start > 2000;
    }
    const result = row.command ? ran.get(row.command) : { ok: false, why: 'no check' };
    if (until && !quoted(row.why)) stop.push(`${at} ${row.promise}: a known problem needs the user's words after its date.`);
    if (until && result.ok) open.push(`${at} ${row.promise}. It passes again: take the date out of its Why.`);
    if (until && !result.ok) { (until < today ? stop : open).push(`${at} ${row.promise}. Known problem ${until < today ? 'overdue since' : 'until'} ${until}.`); continue; }
    if (!result.ok) stop.push(`${at} ${row.promise} (${result.why})${reason(result.output)}`);
    else if (commit) look.push(...changedFiles(root, row, commit));
  }
  stop.push(...lostRows(root, page, rows, from));
  const fresh = newWork(root, since);
  const foundClaims = claims(root, paths.features, rows, fresh);
  const paper = [...checkGates(root).failures.filter(item => fresh(item.file ?? item.queuePath)).map(item => item.message), ...foundClaims.stop];
  if (paper.length) stop.push(...paper.slice(0, -1), `${paper.at(-1)}\n    (Old paperwork? standing.since: <date> in joycraft.yaml leaves out what was added up to that day.)`);
  look.push(...foundClaims.look);
  return { stop, open, look: [...new Set(look)] };
}

const shown = (lines, most) => [...lines.slice(0, most).map(line => line.trim().slice(0, 300)), ...(lines.length > most ? [`(${lines.length - most} more)`] : [])].map(line => `\n    ${line}`).join('');

/**
 * Up to eight lines of a failed check that say why. First the sentences the test wrote itself
 * (`wrong: ...`, `SomeError: ...`), then the names of failed tests, else the last lines. A test tool
 * prints its summary and pieces of code around them.
 */
function reason(output) {
  const lines = [...new Set((output ?? '').replace(/\x1b\[[\d;]*m/g, '').split('\n').map(line => line.trim()).filter(line => line && !/^at |^(?:❯.*:|>)?\s*\d+\s*\||^::(?:error|warning|notice|debug|group|endgroup)(?:\s|:|$)/i.test(line)))];
  const own = lines.filter(line => /^\W*(?:E\s+)?(?:wrong\b|\w*(?:Error|Exception)\b[^:]*:\s*\S)/i.test(line));
  // `expected 'wrong: /a calls an outs…' to be ''` repeats, cut short, a sentence that is there in full.
  const whole = own.filter(line => !/(?:…|\.\.\.)['"]/.test(line));
  const named = lines.filter(line => /\w*error\b|\bfail|\bnot ok\b|\bwrong\b|\bexpected\b|✖|×/i.test(line));
  const best = [whole, own, named].find(list => list.length);
  return best ? shown(best, 8) : shown(lines.slice(-8), 8);
}

/** A new branch has no earlier commit; Git and CI then give only zeros, or nothing. */
const none = commit => /^0*$/.test(commit ?? '');

/**
 * What Git tells a pre-push hook on stdin: `<local ref> <commit> <remote ref> <commit>` for each ref.
 * `all` is false when nobody closed the pipe: after two seconds without data the push goes on without it.
 */
const pushList = () => new Promise(resolve => {
  let text = '', timer;
  const end = all => { clearTimeout(timer); process.stdin.destroy(); resolve({ all, refs: text.split('\n').filter(Boolean).map(line => line.split(' ')) }); };
  const wait = () => { clearTimeout(timer); timer = setTimeout(end, 2000, false); };
  if (isatty(0)) return resolve({ all: false, refs: [] });
  wait();
  process.stdin.setEncoding('utf8').on('data', part => { text += part; wait(); }).on('end', () => end(true)).on('error', () => end(false));
});

export async function main(argv = process.argv.slice(2)) {
  const rest = argv.filter(word => word !== '--push'), hook = rest.length < argv.length;
  if (rest.length && (rest[0] !== '--base' || rest.length > 2)) throw new Error('Usage: standing.mjs [--base <commit> | --push]');
  // A hook in a linked worktree gets Git's own variables, which tie every Git call to its folder.
  const env = projectEnv();
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  // The project this file is installed in, from whatever folder it runs.
  const root = realpathSync(path.resolve(process.argv[1], '..', '..', '..'));
  const { all, refs } = hook ? await pushList() : { refs: [] };
  const branches = refs.filter(([, commit, ref]) => ref?.startsWith('refs/heads/') && !none(commit));
  if (all && refs.length && !branches.length) return; // Only a tag, or a branch that is deleted.
  const head = git(root, 'rev-parse', '-q', '--verify', 'HEAD')?.trim();
  const base = hook ? branches.find(([, commit]) => commit === head)?.[3] : rest[1];
  const { stop, open, look } = standing({ root, base: none(base) || (hook && git(root, 'cat-file', '-e', base) === null) ? null : base, push: hook, slow: 'The standing check runs the checks of the promises page. This can take minutes.' });
  const warn = readConfig(root).standing.stage === 'building';
  if (stop.length) process.stdout.write(`Standing check: ${stop.length} ${stop.length === 1 ? 'problem' : 'problems'}${warn ? ' (only a warning: standing.stage is building)' : ''}\n${stop.map(line => `- ${line}`).join('\n')}\n`);
  if (open.length) process.stdout.write(`Still open:\n${open.map(line => `- ${line}`).join('\n')}\n`);
  if (look.length) process.stdout.write(`Look at:\n${look.map(line => `- ${line}`).join('\n')}\n`);
  if (stop.length && !warn) process.exitCode = 2;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Standing check stopped: ${error.message}\n`); process.exitCode = 1; });
}
