import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { blankFences, knownUntil, promiseRows, runCommand, tableCells } from './cleanup.mjs';
import { readConfig } from './config.mjs';
import { checkGates } from './gate.mjs';

// The standing check: one command for CI, before a deploy and at push. It reads the project
// as it is, so it also sees work that never used Joycraft. It writes nothing it does not remove.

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
const agreedLines = text => (/^## Agreed changes\s*$([\s\S]*?)(?=^## |$(?![\s\S]))/im.exec(blankFences(text))?.[1] ?? '').split('\n').filter(line => /["“][^"”]+["”]/.test(line));

// A command that was ever on the page and is not there now was loosened or removed. The page's own
// history answers that, so a later push hides nothing.
function lostRows(root, page, rows, since) {
  if (git(root, 'rev-parse', '--is-shallow-repository')?.trim() === 'true') return ['This clone has no history, so a removed check cannot be seen. Fetch the full history.'];
  const history = `${git(root, 'log', '--format=', '-p', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--follow', ...(since ? [`--since=${since}T00:00:00`] : []), '--', page) ?? ''}\n${git(root, 'diff', 'HEAD', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--', page) ?? ''}`;
  const now = new Set(rows.map(row => row.command)), lost = new Map();
  for (const line of history.split('\n').filter(line => /^-\s*\|/.test(line))) {
    const cells = tableCells(line.slice(1)), command = /`([^`]+)`/.exec(cells[1] ?? '')?.[1].trim();
    if (command && cells.length === 3 && !now.has(command)) lost.set(command, cells[0]);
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

// A file that a check's command names can be loosened too. So the earlier version of that file runs
// on today's code: when it fails and today's version passes, the check was loosened.
function loosenedFiles(root, page, row, commit, timeout) {
  const out = [];
  for (const file of new Set(row.command.split(/[\s"'=;|&()<>]+/).map(word => word.replace(/^\.\//, '')))) {
    if (!/^[\w@][\w@./-]*\.\w+$/.test(file) || !existsSync(path.join(root, file)) || !statSync(path.join(root, file)).isFile()) continue;
    const before = git(root, 'show', `${commit}:./${file}`);
    if (before === null || before === read(root, file)) continue;
    const copy = path.posix.join(path.posix.dirname(file), `joycraft-before-${path.posix.basename(file)}`);
    let result;
    try { writeFileSync(path.join(root, copy), before, { flag: 'wx' }); result = runCommand(root, row.command.split(file).join(copy), timeout); } finally { rmSync(path.join(root, copy), { force: true }); }
    if (result.ok) continue;
    const agreed = agreedLines(git(root, 'show', `${commit}:./${page}`) ?? '');
    if (agreedLines(read(root, page)).some(line => !agreed.includes(line) && plain(line).includes(plain(row.promise)))) continue;
    out.push(`${file}: the version from ${commit.slice(0, 8)} fails on today's code and today's version passes, so "${row.promise}" was loosened. Restore it, or ask the user, and add the answer under "## Agreed changes" in ${page}.`);
  }
  return out;
}

const limit = /(?:<=?|≤|\b(?:under|below|within|at most|less than|no more than|up to|sub-?|max(?:imum)?(?: of)?))\s*[~`]*(\d[\d,.]*)\s*-?(ms|milliseconds?|s|secs?|seconds?|kb|mb|gb|kib|mib|calls?|quer(?:y|ies)|requests?)\b/i;
const settled = /\btests?:|\bchecks?:|\bnot checked:/i;
const same = text => text.replace(/[`~,\s]/g, '').toLowerCase();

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
    const kept = same([...rows.map(row => `${row.promise} ${row.command}`), ...files.flatMap(name => read(root, `${specs}/${name}`).split('\n').filter(line => settled.test(line)))].join('\n'));
    text.split('\n').forEach((line, at) => {
      const found = limit.exec(line);
      if (found && !settled.test(line) && !kept.includes(same(`${found[1]}${found[2]}`))) out.push(`${brief}:${at + 1} states a limit (${found[1]} ${found[2]}) that no check keeps. Add a row to the promises page, or end the line with \`test: <file>\` or \`not checked: <why>\`.`);
    });
  }
  return out;
}

/** Everything that is wrong (`stop`) and every known problem inside its date (`open`). */
export function standing({ root = process.cwd(), base = null, today = new Date().toISOString().slice(0, 10), timeout = 300 } = {}) {
  const { paths, standing: { since } } = readConfig(root);
  const { page, rows } = promiseRows(root, paths.context);
  const stop = [], open = [], ran = new Map();
  const commit = compareWith(root, base);
  if (base && !commit) stop.push(`The commit to compare with (${base}) is not in this clone. Fetch the full history.`);
  for (const row of rows) {
    const until = knownUntil(row.why), at = `${page}:${row.line}`;
    if (!row.command && !until) { stop.push(`${at} "${row.promise}" has no command.`); continue; }
    if (row.command && !ran.has(row.command)) ran.set(row.command, runCommand(root, row.command, timeout));
    const result = row.command ? ran.get(row.command) : { ok: false, why: 'no check' };
    if (until && !result.ok) { (until < today ? stop : open).push(`${at} ${row.promise}. Known problem ${until < today ? 'overdue since' : 'until'} ${until}.`); continue; }
    if (!result.ok) stop.push(`${at} ${row.promise} (${result.why})${tail(result.output)}`);
    else if (commit) stop.push(...loosenedFiles(root, page, row, commit, timeout));
  }
  if (git(root, 'rev-parse', 'HEAD') !== null) stop.push(...lostRows(root, page, rows, since));
  const fresh = file => !since || (git(root, 'status', '--porcelain', '--', file) ?? '').trim() !== '' || (git(root, 'log', '-1', '--format=%cs', '--', file) ?? '').trim() >= since;
  stop.push(...checkGates(root).failures.filter(item => fresh(item.file ?? item.queuePath)).map(item => item.message), ...claims(root, paths.features, rows, fresh));
  return { stop, open };
}

/** The last lines a failed check printed: the reason is usually there. */
const tail = output => { const lines = (output ?? '').split('\n').filter(line => line.trim()).slice(-12); return lines.length ? `\n${lines.map(line => `    ${line.slice(0, 300)}`).join('\n')}` : ''; };

export function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--base');
  const base = at === -1 ? null : argv[at + 1];
  if (argv.length !== (at === -1 ? 0 : 2) || base === undefined) throw new Error('Usage: standing.mjs [--base <commit>]');
  // A new branch has no earlier commit; CI then passes only zeros.
  const root = realpathSync('.');
  const { stop, open } = standing({ root, base: base && /^0+$/.test(base) ? null : base });
  const warn = readConfig(root).standing.stage === 'building';
  if (stop.length) process.stdout.write(`Standing check: ${stop.length} ${stop.length === 1 ? 'problem' : 'problems'}${warn ? ' (only a warning: standing.stage is building)' : ''}\n${stop.map(line => `- ${line}`).join('\n')}\n`);
  if (open.length) process.stdout.write(`Still open:\n${open.map(line => `- ${line}`).join('\n')}\n`);
  if (stop.length && !warn) process.exitCode = 2;
}

if (isMainModule(import.meta.url)) {
  try { main(); } catch (error) { process.stderr.write(`Standing check stopped: ${error.message}\n`); process.exitCode = 1; }
}
