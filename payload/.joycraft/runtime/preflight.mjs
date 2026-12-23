import { isMainModule } from './main.mjs';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statfsSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { blankFences, ownNotFound, tableCells } from './cleanup.mjs';
import { readConfig, requireWritable } from './config.mjs';
import { nextCommand, readLease, shellQuote } from './coordinator.mjs';
import { localPath, nonempty, parseJson, readLocal, relativePath, requireValue, validateQueue } from './identity.mjs';
import { redact } from './redact.mjs';
import { recordedReviewTools } from './review-tools.mjs';

// Preflight: before a queue starts, try each tool, MCP server, variable and sign-in its specs
// need, while the user is still there. The rows are the project's own page, <paths.context>/preflight.md.
// It reports and never installs or repairs. dispatch-preflight.mjs is something else: it checks one
// worker's delivery. No output of a check, no command and no value is ever printed: they can hold a secret.

const seconds = 15;
const permission = 'Permission prompts';
const pageOf = root => path.posix.join(readConfig(root).paths.context, 'preflight.md');
const plain = text => text.toLowerCase().replace(/[`*]/g, '').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
const loose = text => plain(text).replace(/\b(mcp|server|cli)\b/g, '').replace(/\s+/g, ' ').trim();
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
const listDir = dir => { try { return readdirSync(dir); } catch { return []; } };

/** The rows of the first table on the preflight page with a Tool and a Check column, or null with no page. */
export function pageRows(root) {
  const text = read(path.join(root, pageOf(root)));
  if (text === null) return null;
  const lines = blankFences(text.replace(/\r\n/g, '\n')).split('\n');
  const names = line => (line.trim().startsWith('|') ? tableCells(line).map(plain) : []);
  const at = lines.findIndex(line => names(line).includes('tool') && names(line).includes('check'));
  if (at === -1) return [];
  const heads = names(lines[at]), rows = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.trim().startsWith('|')) break;
    const cells = tableCells(line), cell = head => (heads.includes(head) ? cells[heads.indexOf(head)] ?? '' : '');
    if (cells.every(item => /^:?-+:?$/.test(item)) || !cell('tool')) continue;
    const scope = cell('package').replace(/[`\s]/g, '').replace(/\/$/, '');
    rows.push({ tool: cell('tool').replace(/`/g, ''), purpose: cell('for'), fix: cell('when it fails'), scope: scope && scope !== '.' ? scope : null,
      // Only a cell that is one code span runs. All other text is a step for the agent.
      ...(/^`[^`]+`$/.test(cell('check')) ? { command: cell('check').slice(1, -1).trim() } : { step: cell('check') || 'one harmless read' }) });
  }
  return rows;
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

/** Run one check with no input and a time limit, then end all that it started. Its output is read only for "not found". */
function runShell(root, command, limit) {
  return new Promise(resolve => {
    const group = process.platform !== 'win32';
    const child = spawn(command, { cwd: root, shell: true, detached: group, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, CI: '1', GIT_TERMINAL_PROMPT: '0' } });
    let errors = '', done = false;
    const kill = () => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill(); } catch { /* it has ended */ } };
    const finish = why => { if (done) return; done = true; clearTimeout(timer); kill(); child.stderr.destroy(); resolve(why ? { ok: false, why } : { ok: true }); };
    const timer = setTimeout(() => finish(`no answer in ${limit} s`), limit * 1000);
    child.stderr.on('data', data => { if (errors.length < 65536) errors += data; });
    child.on('error', () => finish('it cannot run'));
    const judge = (code, signal) => finish(code === 127 || ownNotFound(errors, command) || /is not recognized as an internal/.test(errors) ? 'not found on this machine'
      : code === 0 ? null : `the check failed (exit ${code ?? signal})`);
    child.on('close', judge);
    // A daemon that the check started can keep the pipe open.
    child.on('exit', (code, signal) => { kill(); setTimeout(judge, 300, code, signal); });
  });
}

async function tryRow(root, row, limit) {
  const names = envNames(row.command);
  if (names) {
    const missing = names.filter(name => !envSet(name, [root, ...(row.scope ? [path.join(root, row.scope)] : [])]));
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

/** What stops any queue later, whatever its specs need. `machine` replaces what this computer says, for tests. */
async function commonRows(root, limit, machine) {
  const rows = [{ tool: 'Git', purpose: 'commits', command: 'git rev-parse HEAD', fix: 'Make a first commit in this folder.', all: true }];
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
  rows.push({ tool: permission, fix: 'Allow it for this project.', risk: true,
    step: 'do one small thing of each kind this work needs (a file edit under .joycraft/local/, the test command, `git commit --dry-run`), so that the host asks for permission now and not later' });
  return rows;
}

const recordFile = queuePath => path.posix.join(path.posix.dirname(path.posix.dirname(queuePath)), 'preflight.json');
const runsOf = (root, queuePath) => { try { return JSON.parse(read(path.join(root, recordFile(queuePath)))).runs ?? []; } catch { return []; } };

/** The specs that the last preflight of this queue left waiting for a broken tool. */
export const waitingSpecs = (root, queuePath) => runsOf(root, relativePath(queuePath)).at(-1)?.waiting ?? [];

export const preflightCommand = queuePath => ['node', '.joycraft/runtime/preflight.mjs', '--queue', queuePath].map(shellQuote).join(' ');

/** True when a queue with work to start has no finished preflight from this session in the last 12 hours. */
export function preflightDue(root, queuePath, session, now = Date.now()) {
  const queue = parseJson(readLocal(root, queuePath), queuePath);
  const last = runsOf(root, queuePath).at(-1);
  return queue.specs.some(spec => spec.status === 'todo')
    && !(last && last.session === session && now - Date.parse(last.at) < 12 * 3600_000 && !last.rows.some(row => row.result === 'untried'));
}

const touches = (spec, scope) => (spec.verification?.inputs ?? []).some(input => input.kind !== 'requirement' && input.path?.startsWith(`${scope}/`));
/** Whether a spec needs a row: `named` when its `tools` says so, `maybe` when it names no tools and works in the row's package. */
function need(row, spec, rows) {
  if (row.all) return 'named';
  if (row.risk) return null;
  if (!spec.tools) return !row.scope || touches(spec, row.scope) ? 'maybe' : null;
  return spec.tools.some(name => matches(row, name, rows)) ? 'named' : null;
}
const matches = (row, name, rows) => plain(row.tool) === plain(name) || (loose(row.tool) === loose(name) && !rows.some(other => plain(other.tool) === plain(name)));

/**
 * Try the rows that a queue, or the named tools of a small job, need. `results` holds what the agent saw
 * when it tried a row itself: `{ tool: { ok, why } }`. A row that only the agent can try is `untried` until then.
 */
export async function preflight({ root = process.cwd(), queuePath = null, tools = null, results = [], limit = seconds, machine, now = Date.now() } = {}) {
  const queue = queuePath ? parseJson(readLocal(root, queuePath), queuePath) : null;
  if (queue) validateQueue(queue, { select: () => false });
  const open = (queue?.specs ?? []).filter(spec => spec.status !== 'done');
  const lease = queue ? readLease(root, queue.feature) : null;
  const page = pageRows(root), own = page ?? [];
  const common = tools ? [] : await commonRows(root, limit, machine);
  const review = recordedReviewTools(root, { host: lease?.host ?? null, touched: queue ? scope => open.some(spec => touches(spec, scope)) : () => true })
    .map(({ label, ok, why, step, scope }) => ({ tool: label, purpose: 'looking at the result', scope, fix: `Install or repair ${label}.`, ...(step ? { step } : { result: ok ? { ok } : { ok, why } }) }));
  let rows = [...own];
  for (const row of [...common, ...review]) if (!rows.some(other => plain(other.tool) === plain(row.tool))) rows.push(row);
  const wanted = [...new Set(tools ?? open.flatMap(spec => spec.tools ?? []))];
  for (const name of wanted) if (!rows.some(row => matches(row, name, rows))) rows.push({ tool: name, step: 'one harmless read', fix: `Install or connect ${name}.`, added: true });
  if (tools) rows = rows.filter(row => tools.some(name => matches(row, name, rows)));
  else if (queue) rows = rows.filter(row => row.risk || open.some(spec => need(row, spec, rows)));

  const last = queue ? runsOf(root, queuePath).at(-1) : null;
  const session = lease?.sessionId ?? null;
  const kept = last && last.session === session && now - Date.parse(last.at) < 3600_000 ? last.rows.filter(row => row.result === 'works' && row.agent).map(row => plain(row.tool)) : [];
  const given = new Map();
  for (const { tool, ok, why } of results) {
    const row = rows.find(item => item.step && plain(redact(item.tool)) === plain(tool)) ?? rows.find(item => item.step && matches(item, tool, rows));
    requireValue(row, `--result "${redact(tool)}" is not a row that you try yourself; those are: ${rows.filter(item => item.step).map(item => redact(item.tool)).join(', ') || 'none'}`);
    given.set(row, ok ? { ok } : { ok, why: why || 'the try failed' });
  }
  const tried = await Promise.all(rows.map(async row => {
    const result = row.result ?? (row.command ? await tryRow(root, row, limit) : given.get(row) ?? (kept.includes(plain(redact(row.tool))) ? { ok: true } : null));
    const specs = open.filter(spec => need(row, spec, rows) === 'named').map(spec => spec.id);
    const maybe = open.filter(spec => need(row, spec, rows) === 'maybe').map(spec => spec.id);
    return { tool: redact(row.tool), purpose: redact(row.purpose ?? ''), fix: redact(row.fix || `Repair ${row.tool}.`), result: !result ? 'untried' : result.ok ? 'works' : 'fails',
      ...(result && !result.ok ? { why: redact(result.why) } : {}), ...(row.step ? { agent: true, step: redact(row.step) } : {}), ...(row.added ? { added: true } : {}), ...(row.risk ? { risk: true } : {}), specs, maybe };
  }));
  // A spec that waits holds the specs that depend on it.
  const waiting = [...new Set(tried.filter(row => row.result === 'fails').flatMap(row => row.specs))];
  const behind = new Set(waiting);
  for (let size = -1; size !== behind.size;) { size = behind.size; for (const spec of open) if (spec.depends_on.some(id => behind.has(id))) behind.add(spec.id); }
  if (queue) {
    const run = { at: new Date(now).toISOString(), session, rows: tried.map(({ tool, result, why, agent, specs, maybe }) => ({ tool, result, ...(why ? { why } : {}), ...(agent ? { agent } : {}), specs: [...specs, ...maybe] })), waiting };
    const runs = runsOf(root, queuePath);
    // The run that this one finishes is not a run of its own.
    if (last && last.session === session && last.rows.some(row => row.result === 'untried')) runs.pop();
    requireWritable(root, recordFile(queuePath));
    writeFileSync(localPath(root, recordFile(queuePath), true), `${JSON.stringify({ schemaVersion: 1, runs: [...runs, run].slice(-20) }, null, 2)}\n`);
  }
  return { page: page !== null, rows: tried, open, waiting, behind: [...behind], small: tools !== null };
}

const list = items => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const title = spec => `${spec.id} (${path.posix.basename(spec.file, '.md').replace(/^\d+[-_]/, '').replace(/[-_]/g, ' ')})`;
const sentence = text => (/[.!?]$/.test(text) ? text : `${text}.`);

/** What the user reads: one line when all works, else what is broken, what waits for it, what to do and what runs meanwhile. Null while a row is untried. */
export function userMessage({ rows, open, behind, small }) {
  if (rows.some(row => row.result === 'untried')) return null;
  const broken = rows.filter(row => row.result === 'fails');
  const count = `Preflight: ${rows.length - broken.length} of ${rows.length} work.`;
  if (!broken.length) return small ? count : `${count} You can walk away.`;
  const named = ids => open.filter(spec => ids.includes(spec.id)).map(title);
  const lines = broken.map(({ tool, purpose, why, fix, specs, maybe, risk }) => {
    const effect = specs.length ? `${specs.length === 1 ? 'Spec' : 'Specs'} ${list(named(specs))} ${specs.length === 1 ? 'waits' : 'wait'} for it.`
      : maybe.length ? `${maybe.length === 1 ? 'Spec' : 'Specs'} ${list(named(maybe))} may need it.` : risk && open.length ? 'It can stop all the work.' : '';
    return `- ${tool}${purpose ? ` (${purpose})` : ''}: ${sentence(why)} ${effect ? `${effect} ` : ''}To do: ${sentence(fix)}`;
  });
  const free = open.filter(spec => !behind.includes(spec.id));
  const meanwhile = !open.length ? [] : free.length ? [`Meanwhile I work on ${free.length === 1 ? 'spec' : 'specs'} ${list(free.map(title))}.`] : ['No spec can start before that.'];
  return [`${count} ${small ? 'To fix:' : 'Before you walk away:'}`, ...lines, ...meanwhile, 'Tell me when it is fixed, and I try it again.'].join('\n');
}

const cell = text => text.replace(/\|/g, '\\|').replace(/\n+/g, ' ');
const resultText = { works: 'works', fails: 'does not work', untried: 'you must try it' };

/** The whole output, for the agent: a table, then its next step. */
export function report(result, { root, queuePath, again }) {
  const { rows, page, waiting } = result, untried = rows.filter(row => row.result === 'untried'), message = userMessage(result);
  const out = ['| Tool | Result | Note |', '|---|---|---|', ...rows.map(row => `| ${cell(row.tool)} | ${resultText[row.result]} | ${cell(row.why ?? (row.result === 'untried' ? row.step : ''))} |`), ''];
  if (!page) out.push(`This project has no ${pageOf(root)}, so only the basics were tried. \`node .joycraft/runtime/preflight.mjs draft\` prints a page: keep and correct the rows this work needs, add its map row, and run this again.`, '');
  if (rows.some(row => row.added)) out.push(`Add a row to ${pageOf(root)} for: ${rows.filter(row => row.added).map(row => row.tool).join(', ')}.`, '');
  if (untried.length) {
    out.push(`Not finished. Try each "you must try it" row now with one harmless read: never send, write, pay, deploy or install. Then run, with what you saw:`,
      `${again} ${untried.map(row => `--result ${shellQuote(`${row.tool}=works`)}`).join(' ')}`, 'Write "=fails: <why>" for one that failed or that you do not have.');
    return out.join('\n');
  }
  if (result.small && !waiting.length && !rows.some(row => row.result === 'fails')) return [...out, 'All work. Go on; the user needs no message.'].join('\n');
  out.push('The user does not see this output. Before your next tool call, write this message to them as normal text, word for word; a thought or a progress line is not enough:', '', message);
  if (queuePath) {
    const next = nextCommand({ root, queuePath });
    out.push('', next === preflightCommand(queuePath) ? 'After that message: no other spec can start. Wait for the user, or end the session as joycraft-session-end says.' : `After that message, do not wait for an answer. Next: ${next}`);
  }
  return out.join('\n');
}

const signIns = [
  ['gh', 'pull requests and CI', 'gh auth status', 'Run `gh auth login`.', root => existsSync(path.join(root, '.github'))],
  ['vercel', 'deploys', 'vercel whoami', 'Run `vercel login`.', root => ['vercel.json', '.vercel'].some(file => existsSync(path.join(root, file)))],
  ['wrangler', 'Cloudflare', 'npx --no-install wrangler whoami', 'Run `npx wrangler login`.', root => listDir(root).some(file => /^wrangler\.(toml|jsonc?)$/.test(file))],
  ['supabase', 'the database', 'supabase projects list', 'Run `supabase login`.', root => existsSync(path.join(root, 'supabase'))],
  ['fly', 'deploys', 'fly auth whoami', 'Run `fly auth login`.', root => existsSync(path.join(root, 'fly.toml'))],
  ['docker', 'local services', 'docker info', 'Start Docker.', root => listDir(root).some(file => /^(docker-)?compose\.ya?ml$/.test(file))],
];

/** The template page with a row for each thing this project's files name. Names only; it writes nothing. */
export function draft(root) {
  const rows = signIns.filter(row => row[4](root)).map(([tool, purpose, command, fix]) => [tool, purpose, `\`${command}\``, fix]);
  for (const file of ['.mcp.json', '.cursor/mcp.json', '.vscode/mcp.json']) {
    let servers = {};
    try { const data = JSON.parse(read(path.join(root, file))); servers = data.mcpServers ?? data.servers ?? {}; } catch { /* no such file */ }
    for (const name of Object.keys(servers)) if (!rows.some(row => row[0] === `${name} MCP`)) rows.push([`${name} MCP`, '', 'list or read one item', 'Connect it again, or sign in to it.']);
  }
  for (const name of new Set(listDir(root).filter(file => /^\.env.*(example|sample|template)/.test(file)).flatMap(file => [...(read(path.join(root, file)) ?? '').matchAll(/^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/gm)].map(match => match[1])))) {
    rows.push([name, '', `\`env ${name}\``, 'Set it in `.env.local`.']);
  }
  const template = readFileSync(new URL('../templates/preflight.md', import.meta.url), 'utf8');
  return rows.length ? template.replace(/(\|---\|---\|---\|---\|\n)[\s\S]*$/, `$1${rows.map(row => `| ${row.map(text => cell(redact(text))).join(' | ')} |`).join('\n')}\n`) : template;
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
  if (drafting) { process.stdout.write(draft(root)); return; }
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
  process.exitCode = result.rows.every(row => row.result === 'works') ? 0 : 2;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Preflight stopped: ${redact(error.message)}\n`); process.exitCode = 1; });
}
