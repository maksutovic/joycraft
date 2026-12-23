import { isMainModule, projectEnv } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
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

/** The first commit that holds this check, else HEAD. Work from before it is not held against anybody. */
const adoption = root => (git(root, 'log', '--full-history', '--diff-filter=A', '--format=%H', '--', '.joycraft/runtime/standing.mjs') ?? '').trim().split('\n').at(-1) || 'HEAD';

// A command that was ever in the table since the check came, and is not there now, was loosened or
// removed. Every version of the page answers that, so a merge, a moved page, a renamed column or a
// later standing.since hides nothing.
function lostRows(root, page, rows, from) {
  const unread = 'Cannot read the Git history, so a removed check cannot be seen. Run it in a full clone, with Git installed.';
  if (git(root, 'rev-parse', '--git-dir') === null) return [unread];
  if (git(root, 'rev-parse', '-q', '--verify', 'HEAD') === null) return []; // No commit yet.
  if (git(root, 'rev-parse', '--is-shallow-repository')?.trim() === 'true') return ['This clone has no history, so a removed check cannot be seen. Fetch the full history.'];
  const settings = git(root, 'log', '--full-history', '-m', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--format=', '--', configFile);
  if (settings === null) return [unread];
  const contexts = [defaults.paths.context, legacyPaths.context, ...[...settings.matchAll(/^[-+].*\bcontext:\s*["']?([^"'\s,}#]+)/gm)].map(match => match[1]).filter(folder => !/^(?:\/|\.\.)/.test(folder))];
  const now = new Set(rows.map(row => row.command)), lost = new Map();
  for (const file of new Set([page, ...contexts.map(folder => path.posix.join(folder, 'promises.md'))])) {
    const commits = git(root, 'log', '--full-history', '--format=%H', `${from}..HEAD`, '--', file);
    if (commits === null) return [unread];
    for (const commit of ['HEAD', ...commits.split('\n').filter(Boolean), from]) {
      for (const row of pageRows(git(root, 'show', `${commit}:./${file}`) ?? '')) if (row.command && !now.has(row.command)) lost.set(row.command, row.promise);
    }
  }
  const agreed = agreedLines(read(root, page)).map(plain), out = [];
  for (const [command, promise] of lost) {
    // One agreement covers one change of that promise.
    const at = agreed.findIndex(line => line.includes(plain(promise)));
    if (at === -1) out.push(`${page}: the check \`${command}\` for "${promise}" was changed or removed without the user's yes. Put it back, or ask, and add the answer under "## Agreed changes": \`- <date> ${promise}: "<the user's words>"\`.`);
    else agreed.splice(at, 1);
  }
  return out;
}

/** The commit to compare a check's file with: `base`, else where this branch left the main one, else the commit before. */
function compareWith(root, base) {
  if (base) return git(root, 'rev-parse', '--verify', '-q', `${base}^{commit}`)?.trim() || null;
  const head = git(root, 'rev-parse', 'HEAD')?.trim();
  for (const name of ['origin/HEAD', 'origin/main', 'origin/master']) {
    const fork = git(root, 'merge-base', 'HEAD', name)?.trim();
    if (fork && fork !== head) return fork;
  }
  return git(root, 'rev-parse', '--verify', '-q', 'HEAD^')?.trim() || null;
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

/** Feature paperwork that claims more than was checked. `fresh(file)` leaves out files from before standing.since. */
function claims(root, features, rows, fresh) {
  const out = [];
  if (!existsSync(path.join(root, features))) return out;
  for (const entry of readdirSync(path.join(root, features), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = `${features}/${entry.name}`, specs = `${folder}/specs`;
    const files = existsSync(path.join(root, specs)) ? readdirSync(path.join(root, specs)).filter(name => name.endsWith('.md')) : [];
    let queued = [];
    try { queued = JSON.parse(read(root, `${specs}/.joycraft-spec-queue.json`)).specs.map(spec => spec.file); } catch { /* no queue; the gate reports one that does not parse */ }
    const bare = files.filter(name => !queued.includes(name) && /^status:\s*["']?done\b/m.test(/^---\r?\n([\s\S]*?)\r?\n---/.exec(read(root, `${specs}/${name}`))?.[1] ?? '') && fresh(`${specs}/${name}`));
    if (bare.length) out.push(`${specs}: done, but no review is on record: ${bare.join(', ')}. Set ${bare.length === 1 ? 'it' : 'them'} to in-review and get an independent review.`);
    const brief = `${folder}/brief.md`;
    if (!existsSync(path.join(root, brief)) || !fresh(brief)) continue;
    // Frontmatter holds options that were asked, not limits that were set.
    const text = blankFences(read(root, brief).replace(/^---\r?\n[\s\S]*?\r?\n---/, header => header.replace(/[^\n]/g, '')));
    const kept = new Set([...[...rows.map(row => `${row.promise} ${row.command}`), ...files.flatMap(name => read(root, `${specs}/${name}`).split('\n').filter(line => settled.test(line)))].join('\n').matchAll(measure)].map(match => size(match[1], match[2])));
    text.split('\n').forEach((line, at) => {
      const found = settled.test(line) ? [] : limits.flatMap(limit => [...line.matchAll(limit)]).filter(match => !kept.has(size(match[1], match[2])));
      if (found.length) out.push(`${brief}:${at + 1} states a limit (${[...new Set(found.map(match => `${match[1]} ${match[2]}`))].join(', ')}) that no check keeps. Add a row to the promises page, or end the line with \`test: <file>\` or \`not checked: <why>\`.`);
    });
  }
  return out;
}

/** Everything that is wrong (`stop`), every known problem inside its date (`open`), and changed check files a person should see (`look`). */
export function standing({ root = process.cwd(), base = null, today = new Date().toISOString().slice(0, 10), timeout } = {}) {
  const { paths, standing: { since, timeout: most } } = readConfig(root);
  const { page, rows } = promiseRows(root, paths.context);
  const stop = [], open = [], look = [], ran = new Map();
  const commit = compareWith(root, base);
  // A push sends the commit, and the checks below run on the files.
  const dirty = (git(root, 'diff', '--name-only', 'HEAD') ?? '').split('\n').filter(Boolean);
  if (dirty.length) look.push(`The checks ran on your files, not on the last commit. Not committed: ${dirty.slice(0, 5).join(', ')}${dirty.length > 5 ? ` and ${dirty.length - 5} more` : ''}.`);
  if (base && !commit) look.push(`The commit to compare with (${base}) is not in this clone, so a changed test file is not shown.`);
  for (const row of rows) {
    const until = knownUntil(row.why), at = `${page}:${row.line}`;
    if (!row.command && !until) { stop.push(`${at} "${row.promise}" has no command.`); continue; }
    if (row.command && !ran.has(row.command)) ran.set(row.command, runCommand(root, row.command, timeout ?? most));
    const result = row.command ? ran.get(row.command) : { ok: false, why: 'no check' };
    if (until && !quoted(row.why)) stop.push(`${at} ${row.promise}: a known problem needs the user's words after its date.`);
    if (until && result.ok) open.push(`${at} ${row.promise}. It passes again: take the date out of its Why.`);
    if (until && !result.ok) { (until < today ? stop : open).push(`${at} ${row.promise}. Known problem ${until < today ? 'overdue since' : 'until'} ${until}.`); continue; }
    if (!result.ok) stop.push(`${at} ${row.promise} (${result.why})${reason(result.output)}`);
    else if (commit) look.push(...changedFiles(root, row, commit));
  }
  const from = adoption(root);
  stop.push(...lostRows(root, page, rows, from));
  const fresh = file => (git(root, 'status', '--porcelain', '--', file) ?? '').trim() !== '' || (since
    ? (git(root, 'log', '-1', '--format=%cs', '--', file) ?? '').trim() >= since
    : (git(root, 'log', '-1', '--format=%H', `${from}..HEAD`, '--', file) ?? '').trim() !== '');
  const paper = [...checkGates(root).failures.filter(item => fresh(item.file ?? item.queuePath)).map(item => item.message), ...claims(root, paths.features, rows, fresh)];
  if (paper.length) stop.push(...paper.slice(0, -1), `${paper.at(-1)}\n    (Old paperwork? standing.since: <date> in joycraft.yaml leaves out what is older.)`);
  return { stop, open, look: [...new Set(look)] };
}

const shown = (lines, most) => [...lines.slice(0, most).map(line => line.trim().slice(0, 300)), ...(lines.length > most ? [`(${lines.length - most} more)`] : [])].map(line => `\n    ${line}`).join('');

/**
 * Up to eight lines of a failed check that say why. First the sentences the test wrote itself
 * (`wrong: ...`, `SomeError: ...`), then the names of failed tests, else the last lines. A test tool
 * prints its summary and pieces of code around them.
 */
function reason(output) {
  const lines = [...new Set((output ?? '').replace(/\x1b\[[\d;]*m/g, '').split('\n').map(line => line.trim()).filter(line => line && !/^at |^(?:❯.*:|>)?\s*\d+\s*\|/.test(line)))];
  const own = lines.filter(line => /^\W*(?:E\s+)?(?:wrong\b|\w*(?:Error|Exception)\b[^:]*:\s*\S)/i.test(line));
  // `expected 'wrong: /a calls an outs…' to be ''` repeats, cut short, a sentence that is there in full.
  const whole = own.filter(line => !/(?:…|\.\.\.)['"]/.test(line));
  const named = lines.filter(line => /\w*error\b|\bfail|\bnot ok\b|\bwrong\b|\bexpected\b|✖|×/i.test(line));
  const best = [whole, own, named].find(list => list.length);
  return best ? shown(best, 8) : shown(lines.slice(-8), 8);
}

export function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--base');
  const base = at === -1 ? null : argv[at + 1];
  if (argv.length !== (at === -1 ? 0 : 2) || base === undefined) throw new Error('Usage: standing.mjs [--base <commit>]');
  // A hook in a linked worktree gets Git's own variables, which tie every Git call to its folder.
  const env = projectEnv();
  for (const name of Object.keys(process.env)) if (!(name in env)) delete process.env[name];
  // The project this file is installed in, from whatever folder it runs.
  const root = realpathSync(path.resolve(process.argv[1], '..', '..', '..'));
  // A new branch has no earlier commit; CI then passes only zeros.
  const { stop, open, look } = standing({ root, base: base && /^0+$/.test(base) ? null : base });
  const warn = readConfig(root).standing.stage === 'building';
  if (stop.length) process.stdout.write(`Standing check: ${stop.length} ${stop.length === 1 ? 'problem' : 'problems'}${warn ? ' (only a warning: standing.stage is building)' : ''}\n${stop.map(line => `- ${line}`).join('\n')}\n`);
  if (open.length) process.stdout.write(`Still open:\n${open.map(line => `- ${line}`).join('\n')}\n`);
  if (look.length) process.stdout.write(`Look at:\n${look.map(line => `- ${line}`).join('\n')}\n`);
  if (stop.length && !warn) process.exitCode = 2;
}

if (isMainModule(import.meta.url)) {
  try { main(); } catch (error) { process.stderr.write(`Standing check stopped: ${error.message}\n`); process.exitCode = 1; }
}
