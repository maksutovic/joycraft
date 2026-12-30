// The Context Map as data, for a screen that shows it (the Claude panel). It only reads.
//   node .joycraft/runtime/map-view.mjs [--root <dir>]            the map, its pages and what cleanup.mjs finds in them
//   node .joycraft/runtime/map-view.mjs --page <path>             the text of AGENTS.md or of one mapped page
import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanupReport, projectRoot } from './cleanup.mjs';
import { contextMap, linkDefinitions, readableLines, rowTargets } from './wiring.mjs';

const usage = 'Use map-view.mjs [--root <dir>] [--page <path>]';
const entry = 'AGENTS.md';
const maxPageBytes = 512 * 1024;
const plain = cell => cell.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1').replace(/[`*]/g, '').replace(/\\\|/g, '|').trim();
const words = text => text.split(/\s+/).filter(Boolean).length;

/** A file inside the project, or null. A link that leads out of the project is not one. */
function inProject(root, file) {
  try {
    const real = realpathSync(path.join(root, file));
    const from = path.relative(realpathSync(root), real);
    return from.startsWith('..') || path.isAbsolute(from) ? null : real;
  } catch { return null; }
}

/** The rows of the map in order: path, when to read it, and the bold line or heading above its table. */
export function mapRows(text) {
  const definitions = linkDefinitions(readableLines(text));
  const rows = [], seen = new Set();
  let group = '', header = null;
  for (const line of contextMap(text) ?? []) {
    if (!/^\s*\|/.test(line)) {
      const title = /^ {0,3}#{1,6}\s+(.+)$/.exec(line)?.[1] ?? /^\s*\*\*(.+?)\*\*/.exec(line)?.[1];
      if (title) group = plain(title).replace(/:$/, '');
      header = null;
      continue;
    }
    const cells = line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/);
    header ??= cells;
    // A path in the "when" column says when to read, not what.
    const about = header.findIndex(cell => /\bwhen\b/i.test(cell));
    const named = cells.map(cell => rowTargets(cell, definitions).length > 0);
    const other = named.findIndex((has, index) => has && index !== about);
    const at = other === -1 ? named.indexOf(true) : other;
    if (at === -1) continue;
    const when = cells.filter((_, index) => index !== at).map(plain).filter(Boolean).join(' ');
    for (const target of new Set(rowTargets(cells[at], definitions))) {
      if (seen.has(target)) continue;
      seen.add(target);
      rows.push({ path: target, when, ...(group ? { group } : {}) });
    }
  }
  return rows;
}

/** The day of the last commit that changed each file. Empty without Git. */
function changedDays(root, files) {
  const days = new Map();
  if (!files.length) return days;
  const ran = spawnSync('git', ['-c', 'core.quotepath=off', 'log', '--format=%x00%cs', '--name-only', '--relative', '--', ...files], { cwd: root, encoding: 'utf8', timeout: 15_000, maxBuffer: 64_000_000 });
  for (const block of (ran.stdout ?? '').split('\0').slice(1)) {
    const [day, ...names] = block.split('\n').filter(Boolean);
    for (const name of names) if (!days.has(name)) days.set(name, day);
  }
  return days;
}

function entryText(root) {
  try { return readFileSync(path.join(root, entry), 'utf8'); } catch { throw new Error('This project has no AGENTS.md, so agents get no map. Ask the agent: "set up Joycraft\'s context map".'); }
}

export function mapView({ root = process.cwd() } = {}) {
  const text = entryText(root);
  const rows = mapRows(text);
  const days = changedDays(root, [entry, ...rows.map(row => row.path).filter(file => !file.startsWith('..') && !path.isAbsolute(file))]); // Git refuses the whole list for one path outside the project.
  let found = [], unchecked;
  try { found = cleanupReport({ root }).findings; } catch (error) { unchecked = error.message; }
  const problems = file => found.filter(item => item.path === file).map(({ check, detail, line, fix }) => ({ check, detail, ...(line ? { line } : {}), fix }));
  const page = row => {
    // `docs/adr/*.md` names the files of a folder.
    const many = /[*?{]/.test(row.path);
    const real = inProject(root, many ? path.dirname(row.path.split(/[*?{]/)[0] + 'x') : row.path);
    if (!real) return { ...row, missing: true, findings: problems(row.path) };
    if (many || statSync(real).isDirectory()) return { ...row, folder: true, findings: problems(row.path) };
    let body;
    try { body = readFileSync(real, 'utf8'); } catch (error) { return { ...row, words: 0, findings: [{ check: 'unreadable', detail: `This page cannot be read: ${error.message}`, fix: 'Let your account read this file.' }] }; }
    const title = readableLines(body.replace(/^---\r?\n[\s\S]*?\n---\r?\n/, '')).map(line => /^#\s+(.+?)\s*#*\s*$/.exec(line)?.[1]).find(Boolean);
    return { ...row, ...(title ? { title: plain(title) } : {}), words: words(body), ...(days.has(row.path) ? { changed: days.get(row.path) } : {}), findings: problems(row.path) };
  };
  const pages = rows.map(page);
  const shown = new Set([entry, ...rows.map(row => row.path)]);
  return {
    entry: { ...page({ path: entry }), hasMap: contextMap(text) !== null },
    pages,
    // What the check finds in other files: a page that no row leads to, a feature that is not archived.
    ...(unchecked ? { unchecked } : {}),
    others: found.filter(item => !shown.has(item.path)).map(({ check, path: file, detail, fix }) => ({ check, path: file, detail, fix })),
  };
}

/** The text of AGENTS.md or of one page that the map names. No other file. */
export function mapPage({ root = process.cwd(), page }) {
  const file = path.posix.normalize(page);
  if (file !== entry && !mapRows(entryText(root)).some(row => row.path === file)) throw new Error(`${file} is not on the Context Map`);
  const real = inProject(root, file);
  if (!real) throw new Error(`${file} is not in this project`);
  const { size } = statSync(real);
  if (statSync(real).isDirectory()) throw new Error(`${file} is a folder`);
  if (size > maxPageBytes) throw new Error(`${file} is too long to show here`);
  return { path: file, text: readFileSync(real, 'utf8') };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const args = process.argv.slice(2);
    const take = flag => { const at = args.indexOf(flag); if (at === -1) return undefined; const [, value] = args.splice(at, 2); if (!value || value.startsWith('--')) throw new Error(usage); return value; };
    const root = path.resolve(take('--root') ?? projectRoot());
    const page = take('--page');
    if (args.length) throw new Error(usage);
    process.stdout.write(`${JSON.stringify(page === undefined ? mapView({ root }) : mapPage({ root, page }), null, 2)}\n`);
  } catch (error) { console.error(`Map view stopped: ${error.message}`); process.exitCode = 1; }
}
