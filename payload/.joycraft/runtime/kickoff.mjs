import { isMainModule } from './main.mjs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { defaults, requireWritable, workPaths } from './config.mjs';

// The kickoff captures a founder's context in a bare project. The agent runs the
// conversation; this helper keeps the parts that must not drift: detection, the
// verbatim notes, the question budget, and the write rules.
/** The verbatim kickoff notes, in the project's context folder (paths.context). */
export const notesPath = root => { try { return `${workPaths(root).context}/kickoff-notes.md`; } catch { return `${defaults.paths.context}/kickoff-notes.md`; } };
export const statePath = '.joycraft/local/kickoff.json';
export const topics = ['users-and-purpose', 'first-outcome', 'constraints', 'stack', 'non-goals', 'undecided'];
export const questionsPerRound = 3;
// Files a kickoff may create: knowledge homes and host entry files, never a manifest or source.
const homes = /^((?:docs|joycraft)\/.+\.md|joycraft\.yaml|AGENTS\.md|CLAUDE\.md|GEMINI\.md|\.github\/copilot-instructions\.md)$/;
const contextFolder = root => path.posix.dirname(notesPath(root));
/** A test for one project: the homes above, and Markdown in its own context folder (paths.context). */
const knowledgeFiles = root => { const context = `${contextFolder(root)}/`; return file => homes.test(file) || (file.startsWith(context) && file.endsWith('.md')); };
const skipDirs = new Set(['node_modules', '.git']);

const read = file => { try { return readFileSync(file, 'utf8'); } catch { return null; } };

function files(root, dir = '') {
  const out = [];
  let entries;
  try { entries = readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    if (skipDirs.has(entry.name)) continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...files(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** Bare: nothing outside docs/, joycraft/, joycraft.yaml, README*, LICENSE*, host entry files and dotfiles. */
export function detectBare(root) {
  const context = `${contextFolder(root)}/`;
  const source = files(root).filter(file => !file.startsWith(context) && !file.split('/').some(part => part.startsWith('.'))
    && !file.startsWith('docs/') && !file.startsWith('joycraft/') && file !== 'joycraft.yaml' && !/^(README|LICENSE|AGENTS\.md$|CLAUDE\.md$|GEMINI\.md$)/i.test(file));
  return { bare: source.length === 0, source: source.slice(0, 5) };
}

/** Git as setup settles it: `git` is true inside a Git work tree, `commit` when HEAD names a commit.
 * Submit and the small-job close need both, so setup asks once and the runtime refuses early. */
export function gitState(root) {
  const ok = args => { try { execFileSync('git', args, { cwd: root, stdio: 'ignore' }); return true; } catch { return false; } };
  const git = ok(['rev-parse', '--is-inside-work-tree']);
  return { git, commit: git && ok(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']) };
}

/** The plain refusal when a step needs a commit and the folder has none. */
export const noGitCommit = verb => `this folder is not a Git repository with a commit. Run git init, commit, then ${verb} again.`;

/** Offer automatically only on a bare project; an explicit request works anywhere. */
export function shouldOffer(root, { requested = false } = {}) {
  return requested || detectBare(root).bare;
}

const hash = text => createHash('sha256').update(text).digest('hex');
const readState = root => JSON.parse(read(path.join(root, statePath)) ?? 'null');
function writeState(root, state) {
  const dir = path.join(root, path.dirname(statePath));
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(dir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 });
  }
  writeFileSync(path.join(root, statePath), `${JSON.stringify(state, null, 2)}\n`);
}

/** Record what exists before the kickoff writes anything, so the check can prove what changed. */
export function startKickoff(root) {
  const before = Object.fromEntries(files(root).map(file => [file, hash(readFileSync(path.join(root, file)))]));
  const agents = read(path.join(root, 'AGENTS.md'));
  const state = { schemaVersion: 1, before, agentsLines: agents ? agents.split('\n').filter(line => line.trim()) : [], answered: [], rounds: 0, done: false };
  writeState(root, state);
  return state;
}

/** Append one user message verbatim; summarizing happens elsewhere, at the end. */
export function appendNote(root, text) {
  requireWritable(root, notesPath(root), 'The note was not saved. ');
  const file = path.join(root, notesPath(root));
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '# Kickoff notes\n\nThe user\'s own words from the project kickoff, verbatim and in order. Summaries live in the linked context files.\n');
  }
  appendFileSync(file, `\n---\n\n${text.replace(/\s+$/, '')}\n`);
}

/** Mark topics the user has answered and return the next round: at most three open topics, none repeated. */
export function nextRound(root, { answered = [], enough = false } = {}) {
  const state = readState(root) ?? startKickoff(root);
  for (const topic of answered) {
    if (!topics.includes(topic)) throw new Error(`Unknown kickoff topic: ${topic}; use ${topics.join(', ')}`);
    if (!state.answered.includes(topic)) state.answered.push(topic);
  }
  const open = topics.filter(topic => !state.answered.includes(topic));
  state.done = enough || open.length === 0;
  const ask = state.done ? [] : open.slice(0, questionsPerRound);
  if (ask.length) state.rounds += 1;
  writeState(root, state);
  return { ask, open, done: state.done, rounds: state.rounds };
}

function links(text) {
  return [...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(match => match[1]).filter(link => !/^[a-z]+:/i.test(link));
}

/** The write rules: no scaffold or manifest, no empty file, no dangling link, existing guidance kept. */
export function checkKickoff(root) {
  const state = readState(root);
  if (!state) throw new Error('No kickoff in progress; run start first');
  const problems = [];
  const isKnowledge = knowledgeFiles(root);
  const now = files(root);
  for (const file of now) {
    if (file.split('/').some(part => part.startsWith('.'))) continue;
    if (!(file in state.before) && !isKnowledge(file)) problems.push(`created ${file}: the kickoff writes knowledge files only, no scaffold or manifest`);
    if (file in state.before && state.before[file] !== hash(readFileSync(path.join(root, file))) && !isKnowledge(file)) problems.push(`changed ${file}`);
  }
  for (const file of now.filter(name => isKnowledge(name) && !(name in state.before && state.before[name] === hash(readFileSync(path.join(root, name)))))) {
    const text = readFileSync(path.join(root, file), 'utf8');
    if (!text.trim() || !text.split('\n').some(line => line.trim() && !line.startsWith('#'))) problems.push(`${file} is empty`);
    for (const link of links(text)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), link));
      if (target.startsWith('..') || !existsSync(path.join(root, target))) problems.push(`${file} links to missing ${link}`);
    }
  }
  const agents = read(path.join(root, 'AGENTS.md'));
  if (state.agentsLines.length) {
    const kept = agents ? agents.split('\n') : [];
    let at = 0;
    for (const line of state.agentsLines) {
      const found = kept.indexOf(line, at);
      if (found < 0) { problems.push(`AGENTS.md lost an existing line: ${line.slice(0, 60)}`); break; }
      at = found + 1;
    }
  }
  return problems;
}

/** One screen: each written file and what it holds. */
export function summary(root) {
  const state = readState(root);
  if (!state) throw new Error('No kickoff in progress; run start first');
  const lines = ['Captured in the kickoff:'];
  for (const file of files(root).filter(knowledgeFiles(root))) {
    const text = readFileSync(path.join(root, file), 'utf8');
    if (state.before[file] === hash(text)) continue;
    const headings = [...text.matchAll(/^#{2,3} (.+)$/gm)].map(match => match[1]).filter(heading => heading !== 'Sources');
    const what = file === notesPath(root) ? [`${text.split('\n---\n').length - 1} message(s), verbatim`]
      : headings.length ? [headings.slice(0, 6).join(', ')] : [text.split('\n').find(line => line.trim() && !line.startsWith('#'))?.slice(0, 100) ?? ''];
    lines.push(`- ${file}${file in state.before ? ' (edited)' : ' (new)'}: ${what.join(' ')}`);
  }
  const open = topics.filter(topic => !state.answered.includes(topic));
  if (open.length) lines.push(`Still open: ${open.join(', ')}.`);
  lines.push('What should I correct before the first brief?');
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    if (['--enough', '--requested'].includes(rest[index])) { flags[rest[index]] = true; continue; }
    flags[rest[index]] = rest[index + 1]; index += 1;
  }
  const root = path.resolve(flags['--root'] ?? '.');
  requireDir(root);
  let result;
  if (command === 'detect') result = { ...detectBare(root), git: gitState(root).git, offer: shouldOffer(root, { requested: flags['--requested'] === true }) };
  else if (command === 'start') { startKickoff(root); result = { started: true, notes: notesPath(root) }; }
  else if (command === 'note') { appendNote(root, readFileSync(0, 'utf8')); result = { appended: notesPath(root) }; }
  else if (command === 'round') result = nextRound(root, { answered: (flags['--answered'] ?? '').split(',').filter(Boolean), enough: flags['--enough'] === true });
  else if (command === 'check') {
    const problems = checkKickoff(root);
    result = { ok: problems.length === 0, problems };
    if (problems.length) process.exitCode = 2;
  } else if (command === 'summary') { process.stdout.write(`${summary(root)}\n`); return null; }
  else throw new Error('Usage: kickoff.mjs detect|start|note|round|check|summary --root <project> [--requested] [--answered topics] [--enough]');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

function requireDir(root) {
  if (!lstatSync(root).isDirectory()) throw new Error(`Not a directory: ${root}`);
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Kickoff stopped: ${error.message}\n`); process.exitCode = 1; });
}
