import { isMainModule } from './main.mjs';
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isObject, relativePath, requireValue } from './identity.mjs';
import { councilDefaults, readCouncil } from './council-config.mjs';

// joycraft.yaml is project-owned. The runtime only reads it; the CLI writes the
// three work folders into it once, on the user's yes, at install or update. The
// parser accepts a small YAML subset (maps, lists, scalars, flow lists) and names
// the line of anything else, so a typo never silently changes behavior.
export const configFile = 'joycraft.yaml';
export const defaults = Object.freeze({
  paths: Object.freeze({ features: 'joycraft/features', archive: 'joycraft/archive', context: 'joycraft/context', readOnly: Object.freeze([]) }),
  hooks: Object.freeze({}),
  cleanup: Object.freeze({ impact: Object.freeze([]), entryWords: 1000, keepWorktrees: Object.freeze([]) }),
  checks: Object.freeze([]),
  tests: Object.freeze({ gateRuns: 'spec' }),
  review: Object.freeze({
    model: 'auto',
    escalateTo: 'inherit',
    highRiskPaths: Object.freeze([]),
    rounds: 3,
  }),
  // The standing check: released blocks, building only warns; since leaves older paperwork alone;
  // timeout is the seconds one check may take.
  standing: Object.freeze({ stage: 'released', since: null, timeout: 300 }),
  council: councilDefaults,
});

// Joycraft 1.x kept its work folders under docs/. A project that never wrote its
// paths keeps them there: the folders it has decide, so a new default moves nothing.
export const legacyPaths = Object.freeze({ features: 'docs/features', archive: 'docs/archive', context: 'docs/context' });
export const workKeys = Object.freeze(['features', 'archive', 'context']);

/**
 * The default work folders for `root`. A path that joycraft.yaml names decides first (`context: docs`
 * is a 1.x value). Else an installed 1.x Joycraft keeps docs/. Else the folders decide: with both
 * families, docs/ wins while it holds a 1.x spec queue, so an open queue never drops out of sight.
 */
export function defaultPaths(root, explicit = {}) {
  const has = folder => existsSync(path.join(root, folder));
  const names = top => Object.values(explicit).some(value => typeof value === 'string' && value.split('/')[0] === top);
  const choose = () => {
    if (names('docs')) return true;
    if (names('joycraft')) return false;
    if (installedOne(root)) return true;
    if (!workKeys.some(key => has(legacyPaths[key]))) return false;
    return !workKeys.some(key => has(defaults.paths[key])) || hasQueue(root, legacyPaths.features);
  };
  return { ...(choose() ? legacyPaths : defaults.paths), readOnly: [] };
}

/** True while .joycraft/installation.json records a 1.x version. */
function installedOne(root) {
  try { return /^1\./.test(JSON.parse(readFileSync(path.join(root, '.joycraft/installation.json'), 'utf8')).joycraft); } catch { return false; }
}

function hasQueue(root, features) {
  try { return readdirSync(path.join(root, features)).some(name => existsSync(path.join(root, features, name, 'specs/.joycraft-spec-queue.json'))); } catch { return false; }
}

function scalar(text, line) {
  const value = text.trim();
  if (value === '') return null;
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
    try { return JSON.parse(value); } catch { throw new Error(`${configFile} line ${line}: a double-quoted value has an escape YAML does not allow here: ${value}`); }
  }
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replaceAll("''", "'");
  requireValue(!/^["']/.test(value), `${configFile} line ${line}: a quoted value must end with its closing quote and nothing after it: ${value}`);
  if (/^\[.*\]$/.test(value)) {
    const inner = value.slice(1, -1).trim();
    return inner === '' ? [] : splitFlow(inner, line).map(item => scalar(item, line));
  }
  requireValue(!/^[{&*!|>%@`]/.test(value), `${configFile} line ${line}: unsupported YAML syntax: ${value}`);
  if (value === 'true' || value === 'false') return value === 'true';
  if (value === 'null' || value === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

function splitFlow(inner, line) {
  const items = [];
  let current = '', quote = null;
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index];
    if (quote) {
      current += char;
      if (quote === '"' && char === '\\' && index + 1 < inner.length) { current += inner[index += 1]; continue; }
      if (quote === "'" && char === "'" && inner[index + 1] === "'") { current += inner[index += 1]; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") { quote = char; current += char; continue; }
    requireValue(char !== '[' && char !== '{', `${configFile} line ${line}: nested flow collections are not supported`);
    if (char === ',') { items.push(current); current = ''; continue; }
    current += char;
  }
  requireValue(quote === null, `${configFile} line ${line}: unterminated quote`);
  items.push(current);
  return items;
}

const stripComment = text => {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote === '"' && char === '\\') { index += 1; continue; }
    if (quote === "'" && char === "'" && text[index + 1] === "'") { index += 1; continue; }
    if (quote) { if (char === quote) quote = null; continue; }
    if (char === '"' || char === "'") quote = char;
    else if (char === '#' && (index === 0 || /\s/.test(text[index - 1]))) return text.slice(0, index);
  }
  return text;
};

/** Parse the supported YAML subset into plain objects. */
export function parseYaml(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((raw, index) => ({ raw: stripComment(raw).replace(/\s+$/, ''), number: index + 1 }))
    .filter(entry => entry.raw.trim() !== '');
  if (lines[0]?.raw.trim() === '---') lines.shift();
  for (const entry of lines) requireValue(entry.raw.trim() !== '---' && entry.raw.trim() !== '...', `${configFile} line ${entry.number}: only one YAML document is supported`);
  for (const entry of lines) requireValue(!entry.raw.includes('\t'), `${configFile} line ${entry.number}: use spaces, not tabs`);
  let position = 0;
  const indentOf = entry => entry.raw.length - entry.raw.trimStart().length;

  function block(indent) {
    const first = lines[position];
    return first.raw.trimStart().startsWith('- ') || first.raw.trim() === '-' ? list(indent) : map(indent);
  }

  const setKey = (obj, key, value) => Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });

  function map(indent, target = {}) {
    while (position < lines.length && indentOf(lines[position]) === indent && !lines[position].raw.trimStart().startsWith('-')) {
      const { raw, number } = lines[position];
      const match = /^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(raw.trim());
      requireValue(match, `${configFile} line ${number}: expected "key: value"`);
      const [, key, rest] = match;
      requireValue(!Object.hasOwn(target, key), `${configFile} line ${number}: duplicate key ${key}`);
      position += 1;
      if (rest !== undefined && rest.trim() !== '') setKey(target, key, scalar(rest, number));
      else if (position < lines.length && indentOf(lines[position]) > indent) setKey(target, key, block(indentOf(lines[position])));
      else if (position < lines.length && indentOf(lines[position]) === indent && /^-(\s|$)/.test(lines[position].raw.trimStart())) setKey(target, key, list(indent));
      else setKey(target, key, null);
    }
    requireValue(position >= lines.length || indentOf(lines[position]) <= indent, `${configFile} line ${lines[position]?.number}: unexpected indentation`);
    return target;
  }

  function list(indent) {
    const items = [];
    while (position < lines.length && indentOf(lines[position]) === indent && /^-(\s|$)/.test(lines[position].raw.trimStart())) {
      const { raw, number } = lines[position];
      const rest = raw.trimStart().slice(1);
      if (rest.trim() === '') {
        position += 1;
        requireValue(position < lines.length && indentOf(lines[position]) > indent, `${configFile} line ${number}: empty list item`);
        items.push(block(indentOf(lines[position])));
      } else if (/^\s+[A-Za-z0-9_.-]+:(\s|$)/.test(rest)) {
        // "- key: value" starts a map whose remaining keys align with the first key.
        const itemIndent = indent + 1 + (rest.length - rest.trimStart().length);
        lines[position] = { raw: `${' '.repeat(itemIndent)}${rest.trimStart()}`, number };
        items.push(map(itemIndent));
      } else { items.push(scalar(rest, number)); position += 1; }
    }
    return items;
  }

  if (lines.length === 0) return {};
  requireValue(indentOf(lines[0]) === 0, `${configFile} line ${lines[0].number}: the first key must not be indented`);
  const result = block(0);
  requireValue(position === lines.length, `${configFile} line ${lines[position]?.number}: unexpected content`);
  return result;
}

const known = { paths: ['features', 'archive', 'context', 'readOnly'], hooks: ['afterArchive'], cleanup: ['impact', 'entryWords', 'keepWorktrees'], checks: null,
  tests: ['focused', 'gate', 'full', 'gateRuns'], review: ['model', 'escalateTo', 'highRiskPaths', 'rounds'], standing: ['stage', 'since', 'timeout'], council: null };
const testCommands = ['focused', 'gate', 'full'];
const reviewModels = ['auto', 'flash', 'inherit', 'pro'];
const escalateModels = ['inherit', 'pro'];

function readStanding(parsed) {
  const standing = { stage: parsed?.stage ?? defaults.standing.stage, since: parsed?.since ?? null, timeout: parsed?.timeout ?? defaults.standing.timeout };
  requireValue(['building', 'released'].includes(standing.stage), `${configFile}: standing.stage must be building or released, not ${JSON.stringify(standing.stage)}`);
  requireValue(standing.since === null || (typeof standing.since === 'string' && isDate(standing.since)), `${configFile}: standing.since must be a date such as 2027-01-31`);
  requireValue(Number.isFinite(standing.timeout) && standing.timeout > 0, `${configFile}: standing.timeout must be a number of seconds above 0`);
  return standing;
}

/** True for a real calendar date written YYYY-MM-DD. */
export const isDate = text => { const at = new Date(`${text}T00:00:00Z`); return /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(at.getTime()) && at.toISOString().startsWith(text); };

function readReview(parsed) {
  const review = {
    model: defaults.review.model,
    escalateTo: defaults.review.escalateTo,
    highRiskPaths: [],
    rounds: parsed?.rounds ?? defaults.review.rounds,
  };
  if (parsed?.model != null || Object.hasOwn(parsed ?? {}, 'model')) {
    requireValue(reviewModels.includes(parsed.model), `${configFile}: review.model must be one of ${reviewModels.join(', ')}, not ${JSON.stringify(parsed.model)}`);
    review.model = parsed.model;
  }
  if (parsed?.escalateTo != null || Object.hasOwn(parsed ?? {}, 'escalateTo')) {
    requireValue(escalateModels.includes(parsed.escalateTo), `${configFile}: review.escalateTo must be one of ${escalateModels.join(', ')}, not ${JSON.stringify(parsed.escalateTo)}`);
    review.escalateTo = parsed.escalateTo;
  }
  if (parsed?.highRiskPaths != null || Object.hasOwn(parsed ?? {}, 'highRiskPaths')) {
    requireValue(Array.isArray(parsed.highRiskPaths), `${configFile}: review.highRiskPaths must be a list of path globs`);
    review.highRiskPaths = parsed.highRiskPaths.map((entry, index) => {
      requireValue(typeof entry === 'string' && entry.trim(), `${configFile}: review.highRiskPaths item ${index + 1} must be a non-empty glob string`);
      return checkGlob(entry.trim(), `review.highRiskPaths item ${index + 1}`);
    });
  }
  requireValue(Number.isInteger(review.rounds) && review.rounds >= 1 && review.rounds <= 20, `${configFile}: review.rounds must be a whole number from 1 to 20, not ${JSON.stringify(review.rounds)}`);
  return review;
}

// tests: the project's test tiers. focused may hold {files}; gateRuns is a recorded
// choice (per wave or per spec), never a duration.
function readTests(parsed) {
  const tests = { gateRuns: defaults.tests.gateRuns };
  for (const key of testCommands) {
    const value = parsed?.[key];
    if (value == null && !Object.hasOwn(parsed ?? {}, key)) continue;
    requireValue(typeof value === 'string' && value.trim(), `${configFile}: tests.${key} must be a command, not empty`);
    tests[key] = value.trim();
  }
  if (parsed?.gateRuns != null || Object.hasOwn(parsed ?? {}, 'gateRuns')) {
    requireValue(parsed.gateRuns === 'wave' || parsed.gateRuns === 'spec', `${configFile}: tests.gateRuns must be wave or spec, not ${JSON.stringify(parsed.gateRuns)}`);
    tests.gateRuns = parsed.gateRuns;
  }
  return tests;
}

/** Read joycraft.yaml (or return defaults) and validate every known field. */
export function readConfig(root = process.cwd()) {
  const file = path.join(root, configFile);
  if (!existsSync(file)) return { source: null, ...structuredClone(defaults), paths: defaultPaths(root) };
  return parseConfig(root, readFileSync(file, 'utf8'));
}

/** The settings in `text`, a joycraft.yaml for the project at `root`. Throws on the first one that is not valid. */
export function parseConfig(root, text) {
  const parsed = parseYaml(text);
  requireValue(isObject(parsed), `${configFile} must be a map of settings`);
  for (const [section, value] of Object.entries(parsed)) {
    requireValue(Object.hasOwn(known, section), `${configFile}: unknown section ${section}; known sections are ${Object.keys(known).join(', ')}`);
    if (section === 'checks' || section === 'council') continue;
    requireValue(value === null || isObject(value), `${configFile}: ${section} must be a map`);
    for (const key of Object.keys(value ?? {})) requireValue(known[section].includes(key), `${configFile}: unknown setting ${section}.${key}`);
  }
  // Normalize first (`./docs/work` is docs/work): the written paths choose the defaults for the others.
  const explicit = Object.fromEntries(Object.entries(parsed.paths ?? {}).filter(([key]) => key !== 'readOnly').map(([key, value]) => {
    requireValue(typeof value === 'string', `${configFile}: paths.${key} must be a project-relative folder`);
    return [key, relativePath(value.replace(/\/+$/, ''))];
  }));
  const paths = { ...defaultPaths(root, explicit), ...explicit };
  const folders = workKeys.map(key => paths[key]);
  requireValue(new Set(folders).size === folders.length, `${configFile}: paths.features, paths.archive and paths.context must differ`);
  // The work folders may sit inside the context home (e.g. context: docs); nothing else may nest.
  for (const ak of workKeys) for (const bk of workKeys) {
    const [a, b] = [paths[ak], paths[bk]];
    requireValue(a === b || !b.startsWith(`${a}/`) || (ak === 'context' && bk !== 'context'), `${configFile}: ${b} cannot sit inside ${a}`);
  }
  // The docs root (the folders' common parent, as cleanup.mjs docsRoot reads it) holds every
  // records-only change, so it can be neither the project root nor a hidden folder.
  const parts = folders.map(folder => folder.split('/'));
  const common = [];
  for (let index = 0; parts.every(list => index < list.length && list[index] === parts[0][index]); index += 1) common.push(parts[0][index]);
  requireValue(common.length > 0 && !common.some(part => part.startsWith('.')),
    `${configFile}: the docs root (the common parent of paths.features ${paths.features}, paths.archive ${paths.archive} and paths.context ${paths.context}) is ${common.length ? `${common.join('/')}, a hidden folder` : 'the project root'}; put all three under one visible folder such as joycraft/`);
  paths.readOnly = readOnlyFolders(parsed.paths?.readOnly, folders, root);

  const hooks = {};
  if (parsed.hooks?.afterArchive != null) {
    requireValue(typeof parsed.hooks.afterArchive === 'string' && parsed.hooks.afterArchive.trim(), `${configFile}: hooks.afterArchive must be a command`);
    hooks.afterArchive = parsed.hooks.afterArchive;
  }
  const impact = parsed.cleanup?.impact ?? [];
  requireValue(Array.isArray(impact), `${configFile}: cleanup.impact must be a list`);
  for (const [index, entry] of impact.entries()) {
    requireValue(isObject(entry) && typeof entry.source === 'string' && Array.isArray(entry.docs) && entry.docs.every(doc => typeof doc === 'string'),
      `${configFile}: cleanup.impact item ${index + 1} needs source (a glob) and docs (a list of files)`);
    checkGlob(entry.source, `cleanup.impact item ${index + 1} source`);
  }
  const entryWords = parsed.cleanup?.entryWords ?? defaults.cleanup.entryWords;
  requireValue(Number.isInteger(entryWords) && entryWords > 0, `${configFile}: cleanup.entryWords must be a positive whole number of words`);
  // Linked worktrees that the project keeps on purpose: a branch, a folder name or a path from the main checkout.
  const keepWorktrees = parsed.cleanup?.keepWorktrees ?? [];
  requireValue(Array.isArray(keepWorktrees) && keepWorktrees.every(entry => typeof entry === 'string' && entry.trim()), `${configFile}: cleanup.keepWorktrees must be a list of branches, folder names or paths`);
  for (const [index, entry] of keepWorktrees.entries()) checkGlob(entry, `cleanup.keepWorktrees item ${index + 1}`);
  // checks: the project's own doc or code checkers; tidy runs each one.
  const checks = parsed.checks ?? [];
  requireValue(Array.isArray(checks), `${configFile}: checks must be a list of name and run`);
  for (const [index, entry] of checks.entries()) {
    const label = `${configFile}: checks item ${index + 1}`;
    requireValue(isObject(entry) && typeof entry.name === 'string' && entry.name.trim(), `${label} needs name`);
    requireValue(typeof entry.run === 'string' && entry.run.trim(), `${label} (${entry.name}) needs run, the command to run`);
    for (const key of Object.keys(entry)) requireValue(['name', 'run', 'timeout'].includes(key), `${label}: unknown setting ${key}`);
    requireValue(entry.timeout == null || (typeof entry.timeout === 'number' && entry.timeout > 0 && Number.isFinite(entry.timeout)), `${label} (${entry.name}): timeout must be a positive number of seconds`);
  }
  return { source: configFile, paths, hooks, cleanup: { impact: impact.map(entry => ({ source: entry.source, docs: entry.docs.map(relativePath) })), entryWords, keepWorktrees: keepWorktrees.map(entry => entry.trim().replace(/\/+$/, '')) },
    checks: checks.map(({ name, run, timeout }) => ({ name, run, ...(timeout == null ? {} : { timeout }) })), tests: readTests(parsed.tests), review: readReview(parsed.review), standing: readStanding(parsed.standing), council: readCouncil(parsed.council) };
}

/** Project-relative work folders for a project. */
export const workPaths = root => readConfig(root).paths;

// paths.readOnly: folders people keep by hand (a wiki). Joycraft reads and maps them and
// never writes, moves or deletes anything in them; a stale page there is a finding for the owner.
function readOnlyFolders(value, work, root) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map((entry, index) => {
    requireValue(typeof entry === 'string' && entry.trim(), `${configFile}: paths.readOnly item ${index + 1} must be a project-relative folder`);
    const folder = relativePath(entry.trim().replace(/\/+$/, ''));
    requireValue(folder !== '.joycraft' && !folder.startsWith('.joycraft/'), `${configFile}: paths.readOnly cannot hold Joycraft's own folder ${folder}`);
    for (const home of work) {
      // On the disk too: a link or another letter case can make two names one folder.
      requireValue(!readOnlyRoot({ readOnly: [folder] }, home, root) && !readOnlyRoot({ readOnly: [home] }, folder, root),
        `${configFile}: paths.readOnly ${folder} overlaps the work folder ${home}; Joycraft writes there, so it cannot be read-only`);
    }
    return folder;
  }).filter((folder, index, all) => all.indexOf(folder) === index);
}

/**
 * `text` (a joycraft.yaml, or null for none) with paths.features, paths.archive and
 * paths.context set to `paths`. Only those lines change: a missing key is added
 * under `paths:`, a different value is replaced, comments and order stay. The
 * result is parsed again, so a file this cannot edit safely throws instead.
 */
export function withPaths(text, paths) {
  // A byte order mark belongs to the file, not to its first key.
  if (text?.startsWith('\uFEFF')) return `\uFEFF${withPaths(text.slice(1), paths)}`;
  const keys = workKeys.map(key => `${key}: ${paths[key]}`);
  if (text == null || text.trim() === '') {
    return ['# joycraft.yaml: project settings for Joycraft. This file is yours. Every setting',
      '# is described in .joycraft/templates/joycraft.yaml.', '', 'paths:', ...keys.map(line => `  ${line}`),
      '  # readOnly: [Wiki]   # folders people keep by hand: Joycraft reads them, never edits them', ''].join('\n');
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  let start = lines.findIndex(line => /^paths:\s*(?:(?:null|~)\s*)?(?:#.*)?$/.test(line));
  requireValue(start !== -1 || !lines.some(line => /^paths:/.test(line)), `${configFile}: its paths line holds a value; write the three folders by hand`);
  if (start === -1) {
    const tail = lines.at(-1) === '' ? lines.pop() : null;
    lines.push(...(lines.length ? [''] : []), 'paths:');
    start = lines.length - 1;
    if (tail !== null) lines.push(tail);
  } else lines[start] = lines[start].replace(/^paths:\s*(?:null|~)/, 'paths:');
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || /^\s/.test(lines[end]) || /^#/.test(lines[end]))) end += 1;
  const child = lines.slice(start + 1, end).find(line => /^\s+[A-Za-z]/.test(line));
  const indent = child ? /^\s+/.exec(child)[0] : '  ';
  const add = [];
  for (const [index, key] of workKeys.entries()) {
    const at = lines.slice(start + 1, end).findIndex(line => line.startsWith(`${indent}${key}:`));
    if (at === -1) { add.push(`${indent}${keys[index]}`); continue; }
    const line = lines[start + 1 + at];
    const comment = /\s+#.*$/.exec(line.slice(indent.length + key.length + 1))?.[0] ?? '';
    lines[start + 1 + at] = `${indent}${keys[index]}${comment}`;
  }
  lines.splice(start + 1, 0, ...add);
  const result = lines.join(eol);
  const parsed = parseYaml(result).paths ?? {};
  requireValue(workKeys.every(key => parsed[key] === paths[key]), `${configFile}: could not set the three paths safely; write them by hand`);
  return result;
}

/**
 * The read-only folder that holds `file`, or null. The disk decides as well as the name, so a
 * link or another letter case that leads into the folder also counts, for a file that does not
 * exist yet too. `root` (the project folder) is required: without it the check would miss those.
 */
export function readOnlyRoot(paths, file, root) {
  requireValue(typeof root === 'string', 'readOnlyRoot needs the project folder');
  const folders = paths?.readOnly ?? [];
  if (!folders.length) return null;
  const named = namedFolder(folders, file);
  if (named) return named;
  const stat = place => { try { return statSync(place, { bigint: true }); } catch { return null; } };
  // A folder that does not exist yet has no identity on the disk: its name decides, in any letter case.
  const fold = place => place.normalize('NFC').toLowerCase();
  const homes = folders.map(folder => {
    const place = path.join(root, folder), info = stat(place);
    return { folder, info, name: info ? null : fold(realPlace(place)) };
  });
  for (let place = realPlace(path.resolve(root, String(file))); ; place = path.dirname(place)) {
    const info = stat(place);
    const home = homes.find(item => item.info ? info && item.info.ino === info.ino && item.info.dev === info.dev : item.name === fold(place));
    if (home) return home.folder;
    if (path.dirname(place) === place) return null;
  }
}

function namedFolder(folders, file) {
  const target = path.posix.normalize(String(file));
  return folders.find(folder => target === folder || target.startsWith(`${folder}/`)) ?? null;
}

/** As readOnlyRoot, for a path that Git lists as changed: a changed link is itself the change, so only the folder that holds it is followed. */
export const readOnlyChange = (paths, file, root) => namedFolder(paths?.readOnly ?? [], file)
  ?? (path.posix.dirname(file) === '.' ? null : readOnlyRoot(paths, path.posix.dirname(file), root));

/**
 * Every script calls this before it writes a project file (tests/runtime-writers.test.ts lists them all).
 * It throws when `target` (project-relative or absolute) is in a read-only folder. `hint` starts the message.
 */
export function requireWritable(root, target, hint = '') {
  const folder = readOnlyRoot(readConfig(root).paths, target, root);
  requireValue(!folder, `${hint}${readOnlyRefusal(target, folder)}`);
}

/**
 * The real path of `place`. For a missing part: the real path of its nearest existing parent, then
 * the missing names. A link to nothing leads to where a write would land.
 */
function realPlace(place) {
  const missing = [];
  for (let current = place, links = 0; ;) {
    try { return path.join(realpathSync.native(current), ...missing); } catch { /* missing, or a link to nothing */ }
    let link = null;
    if (links < 40) { try { link = readlinkSync(current); links += 1; } catch { /* not a link */ } }
    if (link !== null) { current = path.resolve(path.dirname(current), link); continue; }
    if (path.dirname(current) === current) return path.join(current, ...missing);
    missing.unshift(path.basename(current));
    current = path.dirname(current);
  }
}

/** The sentence for a refused write into a read-only folder. */
export const readOnlyRefusal = (file, folder) => `${file} is in ${folder}/, a read-only folder (paths.readOnly in ${configFile}). Joycraft never edits it: report the stale or wrong text to the owner as a finding.`;

/** Globs support only *, ** and ?, which Git pathspecs and globToRegExp read the same way. */
export function checkGlob(glob, label = 'glob') {
  requireValue(typeof glob === 'string' && glob.trim() && !/[[\]{}!\\]/.test(glob), `${configFile}: ${label} may use only *, ** and ? as wildcards: ${glob}`);
  return glob;
}

/** Convert a path glob (`*` within a segment, `**` across segments) to a RegExp. */
export function globToRegExp(glob) {
  let pattern = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      index += 1;
      if (glob[index + 1] === '/') { index += 1; pattern += '(?:.*/)?'; } else pattern += '.*';
    } else if (char === '*') pattern += '[^/]*';
    else if (char === '?') pattern += '[^/]';
    else pattern += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${pattern}$`);
}

export async function main(argv = process.argv.slice(2)) {
  const args = [...argv];
  const at = args.indexOf('--root');
  const root = path.resolve(at === -1 ? '.' : args.splice(at, 2)[1] ?? '.');
  const writable = args.indexOf('--writable');
  requireValue(args.length === 0 || (args.length === 2 && writable === 0), 'Usage: config.mjs [--writable <path>] [--root <project>]');
  // --writable <path>: exit 0 when Joycraft may edit the path, 2 with the reason when it is read-only.
  if (writable === 0) {
    const folder = readOnlyRoot(readConfig(root).paths, relativePath(args[1]), root);
    if (folder) { process.stdout.write(`${readOnlyRefusal(args[1], folder)}\n`); process.exitCode = 2; return { writable: false, folder }; }
    process.stdout.write('writable\n');
    return { writable: true };
  }
  const result = readConfig(root);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Config stopped: ${error.message}\n`); process.exitCode = 1; });
}
