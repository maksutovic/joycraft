import { isMainModule } from './main.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statfsSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { blankFences, ownNotFound, tableCells } from './cleanup.mjs';
import { readConfig } from './config.mjs';
import { ensureLocal, nextCommand, openWork, preflightCommand, preflightRecord, preflightRuns, readLease, shellQuote } from './coordinator.mjs';
import { currentHost, hostLabels } from './host.mjs';
import { nonempty, parseJson, readLocal, relativePath, requireValue, validateQueue } from './identity.mjs';
import { redact } from './redact.mjs';
import { recordedReviewTools } from './review-tools.mjs';

// Preflight: before a queue starts, try each tool, MCP server, variable and sign-in its specs
// need, while the user is still there. The rows are the project's own page, <paths.context>/preflight.md.
// It reports and never installs or repairs. dispatch-preflight.mjs is something else: it checks one
// worker's delivery. No output of a check and no value is ever printed: they can hold a secret. The agent sees
// which commands ran, so that it can notice an odd one; the user's message holds none.

const seconds = 15;
const permission = 'Permission prompts';
const pageOf = root => path.posix.join(readConfig(root).paths.context, 'preflight.md');
const plain = text => text.toLowerCase().replace(/[`*]/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
const loose = text => plain(text).replace(/\b(mcp|server|cli)\b/g, '').replace(/\s+/g, ' ').trim();
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const listDir = dir => { try { return readdirSync(dir); } catch { return []; } };

// The words people use for each column, the best one first.
const columns = {
  tool: ['tool', 'name', 'tool or server', 'cli', 'service', 'server', 'mcp', 'mcp server', 'variable'],
  check: ['check', 'command', 'how to check', 'check command', 'test', 'try'],
  purpose: ['for', 'what for', 'used for', 'purpose', 'why'],
  fix: ['when it fails', 'if it fails', 'on failure', 'fix', 'what to do', 'to do'],
  scope: ['package', 'folder', 'path'],
};
const separator = cells => cells.every(item => /^:?-+:?$/.test(item));

/** The folders that a Package cell names, or null for all packages: also when a part of it is no folder of this project. */
function packages(root, text) {
  const folders = text.replace(/[`*]/g, '').split(/[,;]/).map(item => item.trim()).filter(Boolean).map(item => path.posix.normalize(item).replace(/\/$/, ''));
  // Each part is looked up by its exact letters: a disk can take `Src` for `src`, and the inputs of a spec do not.
  const known = folder => folder !== '.' && folder.split('/').every((part, at, parts) => listDir(path.join(root, ...parts.slice(0, at))).includes(part)) && listDir(path.join(root, folder)).length > 0;
  return folders.length && folders.every(known) ? folders : null;
}

/**
 * The rows of each table of checks on the preflight page, or null with no page. `problems` names what looks like
 * a check and cannot be read: a row that is lost without a word would be a tool that nobody tried. Another table
 * or a line with a pipe is the page's own text.
 */
export function pageRows(root) {
  const text = read(path.join(root, pageOf(root)));
  if (text === null) return null;
  const lines = blankFences(text.replace(/\r\n/g, '\n')).split('\n').map(line => {
    const cells = tableCells(line), piped = /^\s*\|/.test(line);
    return cells.length > 1 || piped ? { cells, piped, rule: separator(cells) } : null;
  });
  const rows = [], problems = [];
  // `at`: where the columns of the last table of checks are; null after any other table.
  let at = null, tables = 0;
  lines.forEach((entry, index) => {
    if (!entry || entry.rule) return;
    const { cells, piped } = entry, names = cells.map(plain), line = `line ${index + 1}`;
    const found = Object.fromEntries(Object.entries(columns).map(([key, words]) => [key, names.indexOf(words.find(word => names.includes(word)))]));
    const readable = found.tool !== -1 && found.check !== -1;
    if (readable || lines[index + 1]?.rule) {
      at = readable ? { ...found, count: cells.length, piped } : null;
      if (readable) tables += 1;
      else if (names.some(name => /\b(checks?|commands?)\b/.test(name))) problems.push(`${line}: a table without a Tool and a Check column`);
      return;
    }
    // A row can stand apart from its table. With no pipe in front it is a row there only when it has the form of one.
    if (!at || (!piped && !lines[index - 1] && !(cells.length === at.count && (cells.length > 2 || !at.piped)))) return;
    const cell = key => (at[key] >= 0 ? cells[at[key]] ?? '' : '');
    if (cells.length > at.count) problems.push(`${line}: a row with more cells than its header`);
    else if (!cell('tool')) { if (cells.some(Boolean)) problems.push(`${line}: a row that names no tool`); }
    else {
      const check = cell('check');
      rows.push({ tool: cell('tool').replace(/[`*]/g, ''), purpose: cell('purpose'), fix: cell('fix'), scopes: packages(root, cell('scope')),
        // Only a cell that is one code span runs. All other text is a step for the agent.
        ...(/^`[^`]+`$/.test(check) ? { command: check.slice(1, -1).trim() } : { step: check || 'one harmless read' }) });
    }
  });
  if (!tables && !problems.length) problems.push('it has no table with a Tool and a Check column');
  return { rows, problems };
}

const envNames = command => (/^env(\s+[A-Z_][A-Z0-9_]*(=\S*)?)+$/.test(command) ? command.split(/\s+/).slice(1).map(word => word.split('=')[0]) : null);

/** True when a variable has a value, in this shell or in a .env file of these folders. The value stays here. */
function envSet(name, folders) {
  if (process.env[name]?.trim()) return true;
  return folders.flatMap(dir => listDir(dir).filter(file => /^\.env(\.|$)/.test(file) && !/example|sample|template/.test(file)).map(file => read(path.join(dir, file)) ?? ''))
    .some(text => text.split(/\r?\n/).some(line => {
      const value = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=\\s*(.*)$`).exec(line)?.[1].trim();
      return Boolean(value) && !/^(""|''|#.*)$/.test(value);
    }));
}

const portUsed = port => Promise.all(['127.0.0.1', '::1'].map(host => new Promise(resolve => {
  const socket = net.connect({ port, host });
  const end = used => { socket.destroy(); resolve(used); };
  socket.setTimeout(1000, () => end(false)).once('connect', () => end(true)).once('error', () => end(false));
}))).then(found => found.includes(true));

/**
 * The program that a check could not find, or null. The exit code counts first: with exit 0 a missing program
 * in front of `||` is one that the check has an answer for. In a pipe or before `;` its exit code is lost.
 */
function missingProgram(errors, command, code) {
  const names = [...errors.matchAll(/^[^\s:]+:(?: (?:line )?\d+:)? (?:([^:\n]+): (?:command )?not found|command not found: (.+?))\s*$/gm)].map(match => (match[1] ?? match[2]).trim());
  const answered = name => new RegExp(`(^|[\\s;&|(/])${name.replace(/[^\w-]/g, '\\$&')}(?![\\w-])(?:[^|;&]|>&|&>)*\\|\\|`).test(command);
  const own = names.filter(name => ownNotFound(`sh: ${name}: not found`, command)).find(name => code !== 0 || !answered(name));
  const first = command.split(/\s+/)[0];
  if (own) return own;
  return code === 127 || (code !== 0 && /is not recognized as an internal/.test(errors)) ? names[0] ?? path.posix.basename(first.includes('=') ? 'the missing program' : first) : null;
}

/** Run one check with no input and a time limit, then end all that it started. Its output is read only for "not found". */
function runShell(root, command, limit) {
  return new Promise(resolve => {
    const group = process.platform !== 'win32';
    const child = spawn(command, { cwd: root, shell: true, detached: group, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, CI: '1', GIT_TERMINAL_PROMPT: '0' } });
    let errors = '', done = false;
    const kill = () => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill(); } catch { /* it has ended */ } };
    const finish = (why, missing) => { if (done) return; done = true; clearTimeout(timer); kill(); child.stderr.destroy(); resolve(why ? { ok: false, why, ...(missing ? { missing } : {}) } : { ok: true }); };
    const timer = setTimeout(() => finish(`no answer in ${limit} s`), limit * 1000);
    child.stderr.on('data', data => { if (errors.length < 65536) errors += data; });
    child.on('error', () => finish('it cannot run'));
    const judge = (code, signal) => {
      const missing = missingProgram(errors, command, code);
      if (missing) finish('not found on this machine', missing);
      else finish(code === 0 ? null : `the check failed (exit ${code ?? signal})`);
    };
    child.on('close', judge);
    // A daemon that the check started can keep the pipe open.
    child.on('exit', (code, signal) => { kill(); setTimeout(judge, 300, code, signal); });
  });
}

async function tryRow(root, row, limit) {
  const names = envNames(row.command);
  if (names) {
    const missing = names.filter(name => !envSet(name, [root, ...(row.scopes ?? []).map(folder => path.join(root, folder))]));
    return missing.length ? { ok: false, why: `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set` } : { ok: true };
  }
  const port = /^port (\d{1,5})$/.exec(row.command)?.[1];
  if (port) return await portUsed(Number(port)) ? { ok: false, why: `port ${port} is in use` } : { ok: true };
  return runShell(root, row.command, limit);
}

/** Minutes until this Mac sleeps, from `pmset -g`; 0 when it does not, or when an agent or caffeinate holds it awake. */
export function sleepMinutes(text) {
  const line = /^\s*sleep\s+(\d+)(.*)$/m.exec(text ?? '');
  return !line || /caffeinate|claude|codex|chatgpt|antigravity|cursor|amphetamine/i.test(line[2]) ? 0 : Number(line[1]);
}

function pmset() {
  return new Promise(resolve => {
    if (process.platform !== 'darwin') { resolve(null); return; }
    const child = spawn('pmset', ['-g'], { stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    let text = '';
    child.stdout.on('data', data => { text += data; });
    child.on('error', () => resolve(null)).on('close', () => resolve(text));
  });
}

/** The changed files that are not the queue's own: a feature closes only on a clean tree. Null when Git cannot say. */
function unsaved(root, queue, queuePath) {
  let entries;
  try { entries = execFileSync('git', ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', '.'], { cwd: root, encoding: 'utf8', timeout: seconds * 1000, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }).split('\0').filter(Boolean); } catch { return null; }
  const prefix = execFileSync('git', ['rev-parse', '--show-prefix'], { cwd: root, encoding: 'utf8' }).trim();
  const files = entries.map(entry => entry.slice(3)).map(file => (file.startsWith(prefix) ? file.slice(prefix.length) : file));
  const page = pageOf(root), own = [path.posix.dirname(path.posix.dirname(queuePath)), page, ...queue.specs.flatMap(spec => (spec.verification?.inputs ?? []).map(input => path.posix.normalize(input.path).replace(/\/$/, '')))];
  // The map row of a page that the agent wrote just now.
  if (files.includes(page)) own.push('AGENTS.md', 'CLAUDE.md');
  return files.filter(file => !own.some(item => file === item || file.startsWith(`${item}/`)));
}

/** `.claude/ (60), src/ (2) and AGENTS.md`: the top folders and files, the fullest first. */
function places(files) {
  const counts = new Map();
  for (const file of files) { const top = file.includes('/') ? `${file.split('/')[0]}/` : file; counts.set(top, (counts.get(top) ?? 0) + 1); }
  const names = [...counts].sort((left, right) => right[1] - left[1]).map(([name, count]) => (name.endsWith('/') ? `${name} (${count})` : name));
  return list(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more places`] : names);
}

/** What stops any queue later, whatever its specs need. `machine` replaces what this computer says, for tests. */
async function commonRows(root, limit, machine, queue, queuePath) {
  const loose = queue ? unsaved(root, queue, queuePath) ?? [] : [], one = loose.length === 1;
  const rows = [{ tool: 'Git', purpose: 'commits', command: 'git rev-parse HEAD', fix: 'Make a first commit in this folder.', all: true }];
  if (loose.length && (await runShell(root, rows[0].command, limit)).ok) {
    rows[0] = { tool: 'Git', purpose: 'commits', command: 'git status', result: { ok: false, why: `${loose.length} ${one ? 'file is' : 'files are'} changed and not committed: ${places(loose)}` },
      fix: `Commit ${one ? 'it' : 'them'}, or tell me that I may.`, risk: `The feature cannot be closed until ${one ? 'it is' : 'they are'} saved.` };
  }
  const { focused, gate } = readConfig(root).tests;
  for (const program of new Set([focused, gate].filter(Boolean).map(command => command.trim().split(/\s+/)[0]))) {
    // A program with a path can be the work of a spec, and shell syntax has no one program.
    if (/^[\w.-]+$/.test(program) && program !== 'cd') rows.push({ tool: program, purpose: 'the test command', command: process.platform === 'win32' ? `where ${program}` : `command -v ${program}`, fix: `Install ${program}.`, all: true });
  }
  const { free = (({ bavail, bsize }) => bavail * bsize)(statfsSync(root)) / 1e9, power = await pmset() } = machine ?? {};
  rows.push({ tool: 'Disk space', result: free < 5 ? { ok: false, why: `${free.toFixed(1)} GB free` } : { ok: true }, fix: 'Free some space: 5 GB or more.', risk: true });
  if (power !== null) {
    const minutes = sleepMinutes(power);
    rows.push({ tool: 'Staying awake', result: minutes ? { ok: false, why: `this Mac sleeps after ${minutes} min` } : { ok: true }, fix: 'Run `caffeinate -i` in a terminal, and keep the lid open.', risk: true });
  }
  rows.push({ tool: permission, fix: 'Allow what is named here for this project.', risk: true,
    step: `do one small thing of each kind this work needs (a file edit under .joycraft/local/, the test command, \`git commit --dry-run\`${queue ? `; for the reviews, read and edit one file in the folder that \`node .joycraft/runtime/scratch.mjs take ${queue.feature}\` prints, then \`release\` it` : ''}), so that the host asks for permission now and not later`,
    form: 'refused: <each command or action, in full>' });
  return rows;
}

/** True for a row that says `only in <app>` when this is known to be another app. */
function elsewhere(row, host) {
  const said = /\bonly in ([^;.(]+)/i.exec(row.purpose ?? '')?.[1].toLowerCase();
  const apps = said ? [...Object.entries(hostLabels), ['cursor', 'Cursor'], ['vscode', 'VS Code']].filter(([, label]) => new RegExp(`(^|\\W)${label.toLowerCase()}(\\W|$)`).test(said)).map(([name]) => name) : [];
  return Boolean(host) && apps.length > 0 && !apps.includes(host);
}

const touches = (spec, scope) => (spec.verification?.inputs ?? []).some(input => input.kind !== 'requirement' && input.path?.startsWith(`${scope}/`));
/** Whether a spec needs a row: `named` when its `tools` says so, `maybe` when it names no tools and works in the row's package. */
function need(row, spec, rows) {
  if (row.all) return 'named';
  if (row.risk) return null;
  if (!spec.tools) return !row.scopes || row.scopes.some(folder => touches(spec, folder)) ? 'maybe' : null;
  return spec.tools.some(name => matches(row, name, rows)) ? 'named' : null;
}
const matches = (row, name, rows) => plain(row.tool) === plain(name) || (loose(row.tool) === loose(name) && !rows.some(other => plain(other.tool) === plain(name)));

/**
 * Try the rows that a queue, or the named tools of a small job, need. `results` holds what the agent saw
 * when it tried a row itself: `{ tool, ok, why }`. A row that only the agent can try is `untried` until then.
 */
export async function preflight({ root = process.cwd(), queuePath = null, tools = null, results = [], limit = seconds, machine, now = Date.now(), host = currentHost() } = {}) {
  const queue = queuePath ? parseJson(readLocal(root, queuePath), queuePath) : null;
  if (queue) validateQueue(queue, { select: () => false });
  const open = (queue?.specs ?? []).filter(spec => spec.status !== 'done');
  const lease = queue ? readLease(root, queue.feature) : null;
  const page = pageRows(root), own = page?.rows ?? [];
  const common = tools ? [] : await commonRows(root, limit, machine, queue, queuePath);
  const review = recordedReviewTools(root, { host: lease?.host ?? null, touched: queue ? scope => open.some(spec => touches(spec, scope)) : () => true })
    .map(({ label, ok, why, step, scope }) => ({ tool: label, purpose: 'looking at the result', scopes: scope ? [scope] : null, fix: `Install or repair ${label}.`, ...(step ? { step } : { result: ok ? { ok } : { ok, why } }) }));
  const asked = tools ?? open.flatMap(spec => spec.tools ?? []);
  // `only in Codex` under For: another app does not have it. A spec that names it still needs it.
  let rows = own.filter(row => !elsewhere(row, host) || asked.some(name => matches(row, name, own)));
  for (const row of [...common, ...review]) if (!rows.some(other => plain(other.tool) === plain(row.tool))) rows.push(row);
  const wanted = [...new Set(tools ?? open.flatMap(spec => spec.tools ?? []))];
  for (const name of wanted) if (!rows.some(row => matches(row, name, rows))) {
    // An agent that tries a variable itself could print it.
    rows.push({ tool: name, added: true, ...(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(name) ? { command: `env ${name}`, fix: `Set ${name} in \`.env.local\`.` } : { step: 'one harmless read', fix: `Install or connect ${name}.` }) });
  }
  if (tools) rows = rows.filter(row => tools.some(name => matches(row, name, rows)));
  else if (queue) rows = rows.filter(row => row.risk || open.some(spec => need(row, spec, rows)));

  const last = queue ? preflightRuns(root, queue.feature).at(-1) : null;
  const session = lease?.sessionId ?? null;
  const kept = last && last.session === session && now - Date.parse(last.at) < 3600_000 ? last.rows.filter(row => row.result === 'works' && row.agent).map(row => plain(row.tool)) : [];
  const given = new Map();
  for (const { tool, ok, why } of results) {
    const row = rows.find(item => item.step && plain(redact(item.tool)) === plain(tool)) ?? rows.find(item => item.step && matches(item, tool, rows));
    requireValue(row, `--result "${redact(tool)}" is not a row that you try yourself; those are: ${rows.filter(item => item.step).map(item => redact(item.tool)).join(', ') || 'none'}`);
    requireValue(ok || !row.form || /^refused: \S/.test(why ?? ''), `The user can only allow what they can read. Name each one: --result '${row.tool}=fails: ${row.form}'`);
    given.set(row, ok ? { ok } : { ok, why: why || 'the try failed' });
  }
  const tried = await Promise.all(rows.map(async row => {
    const result = row.result ?? (row.command ? await tryRow(root, row, limit) : given.get(row) ?? (kept.includes(plain(redact(row.tool))) ? { ok: true } : null));
    const specs = open.filter(spec => need(row, spec, rows) === 'named').map(spec => spec.id);
    const maybe = open.filter(spec => need(row, spec, rows) === 'maybe').map(spec => spec.id);
    const names = row.command ? envNames(row.command) : null, fix = row.fix || `Repair ${row.tool}.`;
    return { tool: redact(row.tool), purpose: redact(row.purpose ?? ''), result: !result ? 'untried' : result.ok ? 'works' : 'fails',
      // To sign in to a program that is not there cannot work.
      fix: redact(result?.missing && !/\binstall\b/i.test(fix) ? `Install \`${result.missing}\`. Then: ${fix}` : fix),
      ...(row.command ? { ran: redact(names ? `env ${names.join(' ')}` : row.command) } : {}),
      ...(result && !result.ok ? { why: redact(result.why) } : {}), ...(row.step ? { agent: true, step: redact(row.step) } : {}), ...(row.added ? { added: true } : {}), ...(row.risk ? { risk: row.risk } : {}), ...(row.form ? { form: row.form } : {}), specs, maybe };
  }));
  const untried = tried.filter(row => row.result === 'untried');
  // Nothing says which tools the work needs: no page, and a spec that does not name its tools.
  const unknown = !page && !tools && (!queue || open.some(spec => !spec.tools));
  const problems = tools ? [] : page?.problems ?? [];
  // A spec waits for a tool that fails. One that waited goes on waiting until each of its tools was seen to work.
  const waiting = open.filter(spec => tried.some(row => row.specs.includes(spec.id) && (row.result === 'fails' || (row.result === 'untried' && last?.waiting.includes(spec.id))))).map(spec => spec.id);
  if (queue) {
    const run = { at: new Date(now).toISOString(), session, finished: !untried.length && !unknown && !problems.length,
      rows: tried.map(({ tool, result, why, fix, agent, specs, maybe }) => ({ tool, result, ...(why ? { why, fix } : {}), ...(agent ? { agent } : {}), specs: [...specs, ...maybe] })), waiting };
    const runs = preflightRuns(root, queue.feature), file = preflightRecord(root, queue.feature);
    // The run that this one finishes is not a run of its own.
    if (last && last.session === session && !last.finished) runs.pop();
    ensureLocal(root);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify({ schemaVersion: 1, runs: [...runs, run].slice(-20) }, null, 2)}\n`);
  }
  const work = queue ? openWork(root, queuePath, queue) : { open: [], decisions: [], waiting: [], free: [] };
  return { ...work, page: page !== null, unknown, problems, unread: page?.problems ?? [], rows: tried, small: tools !== null };
}

const list = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const title = spec => `${spec.id} (${path.posix.basename(spec.file, '.md').replace(/^\d+[-_]/, '').replace(/[-_]/g, ' ')})`;
const sentence = text => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * What the user reads: one line when all works, else what is broken or asks for an answer, what waits for it,
 * what to do and what runs meanwhile. Null while something the work needs was not tried.
 */
export function userMessage({ rows, open, waiting, decisions, free, small, unknown, problems }) {
  if (unknown || problems.length || rows.some(row => row.result === 'untried')) return null;
  const broken = rows.filter(row => row.result === 'fails');
  const count = `Preflight: ${rows.length - broken.length} of ${rows.length} work.`;
  if (!broken.length && !decisions.length) return small ? count : `${count} You can walk away.`;
  const some = ids => { const specs = open.filter(spec => ids.includes(spec.id)); return [`${specs.length === 1 ? 'Spec' : 'Specs'} ${list(specs.map(title))}`, specs.length === 1]; };
  const lines = broken.map(({ tool, purpose, why, fix, specs, maybe, risk }) => {
    // A spec in review goes on: only one that has not started waits.
    const held = specs.filter(id => waiting.includes(id)), may = [...specs, ...maybe].filter(id => !held.includes(id));
    const effect = held.length ? `${some(held)[0]} ${some(held)[1] ? 'waits' : 'wait'} for it.` : may.length ? `${some(may)[0]} may need it.` : risk && open.length ? (risk === true ? 'It can stop all the work.' : risk) : '';
    return `- ${tool}${purpose ? ` (${purpose})` : ''}: ${sentence(why)} ${effect ? `${effect} ` : ''}To do: ${sentence(fix)}`;
  });
  const questions = [...new Set(decisions.map(item => item.item))].map(id => {
    const of = decisions.filter(item => item.item === id), [names, one] = some(of.map(item => item.specId));
    return `- Your answer: ${sentence(redact(of[0].question ?? `decision ${id} in the brief`))} ${names} ${one ? 'waits' : 'wait'} for it.`;
  });
  const meanwhile = !open.length ? [] : free.length ? [`Meanwhile I work on ${free.length === 1 ? 'spec' : 'specs'} ${list(free.map(title))}.`] : ['No spec can start before that.'];
  return [`${count} ${small ? 'To fix:' : 'Before you walk away:'}`, ...lines, ...questions, ...meanwhile, ...(broken.length ? ['Tell me when it is fixed, and I try it again.'] : [])].join('\n');
}

const cell = text => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const resultText = { works: 'works', fails: 'does not work', untried: 'you must try it' };

/** The whole output, for the agent: a table, then its next step. */
export function report(result, { root, queuePath, again }) {
  const { rows, page, unknown, problems, unread, free, open } = result, untried = rows.filter(row => row.result === 'untried'), message = userMessage(result);
  const out = ['| Tool | Result | Command that ran | Note |', '|---|---|---|---|',
    ...rows.map(row => `| ${cell(row.tool)} | ${resultText[row.result]} | ${row.ran ? `\`${cell(row.ran)}\`` : ''} | ${cell(row.why ?? (row.result === 'untried' ? row.step : ''))} |`), ''];
  const ownWay = 'Use only the host\'s connection or the CLI\'s own sign-in. When there is none, the result is "fails": never look for a token or another way in.';
  // One order at a time: the page first, then what is on it.
  if (unknown || problems.length) {
    out.push(unknown ? `Only the basics above were tried. Nothing is known yet about this project's own tools, sign-ins and variables, because it has no ${pageOf(root)}. Do not tell the user that they can walk away.`
      : `A part of ${pageOf(root)} cannot be read, so its tools were not tried: ${problems.join('; ')}. Do not tell the user that they can walk away.`, '',
    `This is your work, not the user's. Do it now, then run \`${again}\` again: ${unknown ? 'write that page from what `node .joycraft/runtime/preflight.mjs draft` prints. Keep and correct the rows this work needs, and add its map row. No tools needed? Leave the header alone. Try no tool yourself before that.' : 'correct the page. Each row stands in a table with the columns Tool, For, Check and When it fails.'}`);
    return out.join('\n');
  }
  if (unread.length) out.push(`A part of ${pageOf(root)} cannot be read; correct it: ${unread.join('; ')}.`, '');
  if (rows.some(row => row.added)) out.push(`Add a row to ${pageOf(root)} for: ${rows.filter(row => row.added).map(row => row.tool).join(', ')}.${page ? '' : ' There is no such page yet: `node .joycraft/runtime/preflight.mjs draft` prints one.'}`, '');
  if (untried.length) {
    out.push(`Not finished. Try each "you must try it" row now with one harmless read: never send, write, pay, deploy or install. ${ownWay} Then run, with what you saw:`,
      `${again} ${untried.map(row => `--result ${shellQuote(`${row.tool}=works`)}`).join(' ')}`, `Write "=fails: <why>" for one that failed or that you do not have${untried.some(row => row.form) ? `; for ${untried.filter(row => row.form).map(row => `${row.tool} "=fails: ${row.form}"`).join(', ')}` : ''}.`);
    return out.join('\n');
  }
  if (result.small && !rows.some(row => row.result === 'fails')) return [...out, 'All work. Go on; the user needs no message.'].join('\n');
  const apart = queuePath ? open.filter(spec => spec.execution?.parallel === true) : [];
  if (apart.length) out.push(`${apart.length === 1 ? 'Spec' : 'Specs'} ${list(apart.map(title))} ${apart.length === 1 ? 'runs in its own tree' : 'run in their own trees'}. Ignored files such as \`.env.local\` are not there, so a variable that was found here can be missing there: put them in the tree before its worker starts.`, '');
  // Text between two tool calls can end as hidden thinking (so it was in 15 of 15 real runs), so the message is the end of a turn, and the work goes on in the background.
  const sure = 'The user sees only the final message of a turn: not this output, not your thinking, and often not text between tool calls.', last = 'End the turn. Your final message is the text under this line, word for word.';
  if (queuePath && open.length && free.length) out.push(`${sure} So do these two steps now:`,
    `1. Start the next spec with a worker that runs in the background and wakes you when it is done. Do not wait for it. The worker's first command: ${nextCommand({ root, queuePath })}`, `2. ${last} You go on when the worker reports.`,
    'Only when your host has no such worker: write the text as your reply, run that command yourself, go on, and repeat the text in your last message.');
  else if (queuePath && open.length) out.push(`${sure} No other spec can start. If this session did work, end it first as joycraft-session-end says. ${last}`);
  else out.push(`${sure} When the work cannot go on without what fails, end the turn now. Otherwise go on. In both cases your final message holds the text under this line, word for word.`);
  out.push('---', message);
  return out.join('\n');
}

// Each command here must fail when the user is signed out. `wrangler whoami` exits 0 then, and `--json` is not in
// each version, so its text decides: each version since 2.0 says "You are logged in".
const signIns = [
  ['gh', 'pull requests and CI', 'gh auth status', 'Run `gh auth login`.', root => existsSync(path.join(root, '.github'))],
  ['vercel', 'deploys', 'vercel whoami', 'Run `vercel login`.', root => ['vercel.json', '.vercel'].some(file => existsSync(path.join(root, file)))],
  ['wrangler', 'Cloudflare', 'npx --no-install wrangler whoami | grep "You are logged in"', 'Run `npx wrangler login`.', root => listDir(root).some(file => /^wrangler\.(toml|jsonc?)$/.test(file))],
  ['supabase', 'the database', 'supabase projects list', 'Run `supabase login`.', root => existsSync(path.join(root, 'supabase'))],
  ['fly', 'deploys', 'fly auth whoami', 'Run `fly auth login`.', root => existsSync(path.join(root, 'fly.toml'))],
  ['docker', 'local services', 'docker info', 'Start Docker.', root => listDir(root).some(file => /^(docker-)?compose\.ya?ml$/.test(file))],
];

const json = file => { try { return JSON.parse(read(file)) ?? {}; } catch { return {}; } };
/** The names of the servers in one JSON config that are not turned off. */
const jsonServers = (file, key = 'mcpServers') => Object.entries(json(file)[key] ?? {}).filter(([, value]) => value?.disabled !== true && value?.enabled !== false).map(([name]) => name);
/** The names in Codex's TOML: `[mcp_servers.x]`, without the ones that say `enabled = false`. */
function tomlServers(file) {
  const parts = (read(file) ?? '').split(/^(?=\s*\[)/m).map(part => ({ name: /^\s*\[mcp_servers\.(?:"([^"]+)"|'([^']+)'|([\w-]+))\]/.exec(part)?.slice(1).find(Boolean), off: /^\s*enabled\s*=\s*false\b/m.test(part) }));
  return parts.filter(part => part.name && !part.off).map(part => part.name);
}

/** The MCP servers each app has: in this project's files, and in the user's own settings on this computer. Names only. */
function mcpServers(root, home) {
  const at = (...parts) => path.join(root, ...parts), user = (...parts) => path.join(home, ...parts);
  const here = json(user('.claude.json')).projects?.[path.resolve(root)] ?? {};
  const off = [...[user('.claude/settings.json'), at('.claude/settings.json'), at('.claude/settings.local.json')].map(json), here].flatMap(settings => settings.disabledMcpjsonServers ?? []);
  const shared = jsonServers(at('.mcp.json'));
  return {
    project: [
      ['Claude Code', shared.filter(name => !off.includes(name))],
      // These read .mcp.json too.
      ['Copilot CLI', shared.filter(name => !off.includes(name))],
      ['Oh My Pi', shared.filter(name => !off.includes(name))],
      ['Codex', tomlServers(at('.codex/config.toml'))],
      ['Antigravity', jsonServers(at('.agents/mcp_config.json'))],
      ['OpenCode', jsonServers(at('opencode.json'), 'mcp')],
      ['Cursor', jsonServers(at('.cursor/mcp.json'))],
      ['VS Code', jsonServers(at('.vscode/mcp.json'), 'servers')],
    ],
    own: [
      ['Claude Code', [...jsonServers(user('.claude.json')), ...Object.keys(here.mcpServers ?? {})]],
      ['Codex', tomlServers(user('.codex/config.toml'))],
      ['Antigravity', jsonServers(user('.gemini/config/mcp_config.json'))],
    ],
  };
}

/** The template page with a row for each thing this project's files name. Names only; it writes nothing. */
export function draft(root, { home = homedir() } = {}) {
  const rows = signIns.filter(row => row[4](root)).map(([tool, purpose, command, fix]) => [tool, purpose, `\`${command}\``, fix]);
  const servers = mcpServers(root, home);
  const named = new Set(servers.project.flatMap(([, names]) => names));
  for (const name of named) {
    const apps = [...new Set([...servers.project, ...servers.own].filter(([, names]) => names.includes(name)).map(([app]) => app))];
    rows.push([`${name} MCP`, `only in ${list(apps)}`, 'list or read one item', 'Connect it again, or sign in to it.']);
  }
  for (const name of new Set(listDir(root).filter(file => /^\.env.*(example|sample|template)/.test(file)).flatMap(file => [...(read(path.join(root, file)) ?? '').matchAll(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/gm)].map(match => match[1])))) {
    rows.push([name, '', `\`env ${name}\``, 'Set it in `.env.local`.']);
  }
  const template = readFileSync(new URL('../templates/preflight.md', import.meta.url), 'utf8');
  return rows.length ? template.replace(/(\|---\|---\|---\|---\|\n)[\s\S]*$/, `$1${rows.map(row => `| ${row.map(text => cell(redact(text))).join(' | ')} |`).join('\n')}\n`) : template;
}

/** The user's own servers in the running app that the draft does not name, or ''. They never go on the page by themselves: a team shares it. */
export function draftNote(root, { home = homedir(), host = currentHost() } = {}) {
  const servers = mcpServers(root, home), app = hostLabels[host], named = servers.project.flatMap(([, names]) => names);
  const more = [...new Set(servers.own.find(([name]) => name === app)?.[1] ?? [])].filter(name => !named.includes(name));
  return more.length ? `Not part of the page: ${app} on this computer also has the MCP servers ${redact(list(more))}. Add a row, with "only in ${app}" under For, only for one that this project's work needs.\n` : '';
}

const usage = 'Usage: preflight.mjs --queue <queue> | --tools <a,b> | draft [--result "<tool>=works" | --result "<tool>=fails: <why>"]... [--timeout <seconds>] [--root <project>]';

export async function main(argv = process.argv.slice(2)) {
  const drafting = argv[0] === 'draft', flags = { '--result': [] }, words = drafting ? argv.slice(1) : argv;
  for (let at = 0; at < words.length; at += 2) {
    const name = words[at], value = words[at + 1];
    requireValue(['--queue', '--tools', '--result', '--timeout', '--root'].includes(name) && nonempty(value) && (name === '--result' || flags[name] === undefined), usage);
    if (name === '--result') flags[name].push(value); else flags[name] = value;
  }
  const root = path.resolve(flags['--root'] ?? '.');
  if (drafting) { process.stdout.write(draft(root)); process.stderr.write(draftNote(root)); return; }
  const limit = Number(flags['--timeout'] ?? seconds);
  requireValue(limit > 0 && !(flags['--queue'] && flags['--tools']), usage);
  const results = flags['--result'].map(text => {
    const found = /^(.+?)=(works|fails)(?::\s*(.*))?$/s.exec(text);
    requireValue(found, usage);
    return { tool: found[1], ok: found[2] === 'works', why: found[3] };
  });
  const queuePath = flags['--queue'] ? relativePath(flags['--queue']) : null;
  const tools = flags['--tools']?.split(',').map(name => name.trim()).filter(Boolean) ?? null;
  const result = await preflight({ root, queuePath, tools, results, limit });
  const again = `${queuePath ? preflightCommand(queuePath) : `node .joycraft/runtime/preflight.mjs${tools ? ` --tools ${shellQuote(tools.join(','))}` : ''}`}`;
  process.stdout.write(`${report(result, { root, queuePath, again })}\n`);
  process.exitCode = userMessage(result) !== null && result.rows.every(row => row.result === 'works') && !result.decisions.length ? 0 : 2;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Preflight stopped: ${redact(error.message)}\n`); process.exitCode = 1; });
}
