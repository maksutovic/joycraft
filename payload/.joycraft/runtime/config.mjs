import { isMainModule } from './main.mjs';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isObject, relativePath, requireValue } from './identity.mjs';
import { councilDefaults, readCouncil } from './council-config.mjs';

// joycraft.yaml is project-owned: Joycraft reads it and never rewrites it. The
// parser accepts a small YAML subset (maps, lists, scalars, flow lists) and names
// the line of anything else, so a typo never silently changes behavior.
export const configFile = 'joycraft.yaml';
export const defaults = Object.freeze({
  paths: Object.freeze({ features: 'docs/features', archive: 'docs/archive', context: 'docs/context' }),
  hooks: Object.freeze({}),
  cleanup: Object.freeze({ impact: Object.freeze([]), entryWords: 1000 }),
  checks: Object.freeze([]),
  tests: Object.freeze({ gateRuns: 'spec' }),
  review: Object.freeze({
    model: 'auto',
    escalateTo: 'inherit',
    highRiskPaths: Object.freeze([]),
  }),
  council: councilDefaults,
});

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

const known = { paths: ['features', 'archive', 'context'], hooks: ['afterArchive'], cleanup: ['impact', 'entryWords'], checks: null,
  tests: ['focused', 'gate', 'full', 'gateRuns'], review: ['model', 'escalateTo', 'highRiskPaths'], council: null };
const testCommands = ['focused', 'gate', 'full'];
const reviewModels = ['auto', 'flash', 'inherit', 'pro'];
const escalateModels = ['inherit', 'pro'];

function readReview(parsed) {
  const review = {
    model: defaults.review.model,
    escalateTo: defaults.review.escalateTo,
    highRiskPaths: [],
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
  if (!existsSync(file)) return { source: null, ...structuredClone(defaults) };
  const parsed = parseYaml(readFileSync(file, 'utf8'));
  requireValue(isObject(parsed), `${configFile} must be a map of settings`);
  for (const [section, value] of Object.entries(parsed)) {
    requireValue(Object.hasOwn(known, section), `${configFile}: unknown section ${section}; known sections are ${Object.keys(known).join(', ')}`);
    if (section === 'checks' || section === 'council') continue;
    requireValue(value === null || isObject(value), `${configFile}: ${section} must be a map`);
    for (const key of Object.keys(value ?? {})) requireValue(known[section].includes(key), `${configFile}: unknown setting ${section}.${key}`);
  }
  const paths = { ...defaults.paths };
  for (const [key, value] of Object.entries(parsed.paths ?? {})) {
    requireValue(typeof value === 'string', `${configFile}: paths.${key} must be a project-relative folder`);
    paths[key] = relativePath(value.replace(/\/+$/, ''));
  }
  const folders = Object.values(paths);
  requireValue(new Set(folders).size === folders.length, `${configFile}: paths.features, paths.archive and paths.context must differ`);
  // The work folders may sit inside the context home (e.g. context: docs); nothing else may nest.
  for (const [ak, a] of Object.entries(paths)) for (const [bk, b] of Object.entries(paths)) {
    requireValue(a === b || !b.startsWith(`${a}/`) || (ak === 'context' && bk !== 'context'), `${configFile}: ${b} cannot sit inside ${a}`);
  }
  // The docs root (the folders' common parent, as cleanup.mjs docsRoot reads it) holds every
  // records-only change, so it can be neither the project root nor a hidden folder.
  const parts = folders.map(folder => folder.split('/'));
  const common = [];
  for (let index = 0; parts.every(list => index < list.length && list[index] === parts[0][index]); index += 1) common.push(parts[0][index]);
  requireValue(common.length > 0 && !common.some(part => part.startsWith('.')),
    `${configFile}: the docs root (the common parent of paths.features ${paths.features}, paths.archive ${paths.archive} and paths.context ${paths.context}) is ${common.length ? `${common.join('/')}, a hidden folder` : 'the project root'}; put all three under one visible folder such as docs/`);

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
  return { source: configFile, paths, hooks, cleanup: { impact: impact.map(entry => ({ source: entry.source, docs: entry.docs.map(relativePath) })), entryWords },
    checks: checks.map(({ name, run, timeout }) => ({ name, run, ...(timeout == null ? {} : { timeout }) })), tests: readTests(parsed.tests), review: readReview(parsed.review), council: readCouncil(parsed.council) };
}

/** Project-relative work folders for a project. */
export const workPaths = root => readConfig(root).paths;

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
  const index = argv.indexOf('--root');
  requireValue(argv.length === 0 || (argv.length === 2 && index === 0), 'Usage: config.mjs [--root <project>]');
  const result = readConfig(path.resolve(index === 0 ? argv[1] : '.'));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Config stopped: ${error.message}\n`); process.exitCode = 1; });
}
