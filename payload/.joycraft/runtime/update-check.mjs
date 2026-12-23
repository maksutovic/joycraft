#!/usr/bin/env node
import { isMainModule } from './main.mjs';
// Daily check for a newer Joycraft, the known problems on the promises page and old review copies. Prints nothing unless there is something to say,
// and never fails a session. A release the user only needs to hear about prints one
// plain line, then stays quiet about that version for seven days. An automatic update
// or a migration prints JSON for the flow in references/update.md. The one request reads the public package document
// (every version's metadata, about 25 KB compressed), never project data.
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, openSync, closeSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const registry = 'https://registry.npmjs.org/joycraft';
const changelog = 'https://github.com/maksutovic/joycraft/blob/main/CHANGELOG.md';
const listed = 5;
const day = 24 * 60 * 60 * 1000;
const retryAfter = 60 * 60 * 1000;
const snoozeFor = 7 * day;
const lockFor = 10_000;
const deadline = 2_000;
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// A beta such as 2.0.0-beta.1, on npm's `beta` tag. Only a project that runs a beta hears about betas.
const betaVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-beta\.(0|[1-9]\d*)$/;
const isVersion = value => typeof value === 'string' && (stable.test(value) || betaVersion.test(value));
const policies = ['notify', 'auto-safe', 'off'];

const readJson = path => {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
};

/**
 * Where settings, snooze and cache live: the same project folder in the repo's main
 * checkout when root is in a linked worktree and Joycraft is installed there, else root.
 */
export function sharedRoot(root) {
  try {
    const listing = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: deadline });
    const listed = [...listing.matchAll(/^worktree (.+)$/gm)].map(match => match[1]);
    if (!listed.length || !existsSync(listed[0])) return root;
    const trees = listed.filter(path => existsSync(path)).map(path => realpathSync(path));
    const here = realpathSync(root);
    const own = trees.filter(tree => here === tree || here.startsWith(`${tree}${sep}`)).sort((a, b) => b.length - a.length)[0];
    if (!own || own === trees[0]) return root;
    const counterpart = join(trees[0], relative(own, here));
    if (existsSync(join(counterpart, '.joycraft', 'installation.json'))) return counterpart;
  } catch { /* not a Git repo */ }
  return root;
}

/** Return the path of a file in base's .joycraft/local, or null when a parent is a link. */
function localPath(base, name) {
  let current = resolve(base);
  for (const part of ['.joycraft', 'local']) {
    current = join(current, part);
    try { if (!lstatSync(current).isDirectory()) return null; }
    catch (error) {
      if (error.code !== 'ENOENT') return null;
      mkdirSync(current);
    }
  }
  return join(current, name);
}

function writeLocal(root, name, value) {
  const path = localPath(root, name);
  if (!path) return false;
  const temporary = `${path}.${process.pid}`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temporary, path);
  return true;
}

export function isNewer(candidate, installed) {
  const parts = version => version.match(stable) ?? version.match(betaVersion);
  const a = parts(candidate), b = parts(installed);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i += 1) if (BigInt(a[i]) !== BigInt(b[i])) return BigInt(a[i]) > BigInt(b[i]);
  // A release is newer than its own betas.
  if (a[4] === undefined || b[4] === undefined) return a[4] === undefined && b[4] !== undefined;
  return BigInt(a[4]) > BigInt(b[4]);
}

export function updateKind(latest, installed) {
  if (betaVersion.test(latest)) return 'beta';
  const [major, minor] = latest.split('.'), [fromMajor, fromMinor] = installed.split('.');
  if (BigInt(major) !== BigInt(fromMajor)) return 'migration';
  return BigInt(minor) === BigInt(fromMinor) ? 'patch' : 'minor';
}
const oneLine = value => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : '';

function holdLock(root) {
  const path = localPath(root, 'update-check.lock');
  if (!path) return null;
  try { if (Date.now() - statSync(path).mtimeMs > lockFor) unlinkSync(path); } catch { /* no lock yet */ }
  try { closeSync(openSync(path, 'wx')); return () => { try { unlinkSync(path); } catch { /* already gone */ } }; }
  catch { return null; }
}

/** One network read per day; concurrent sessions and failures fall back to the cache. */
async function latestRelease(root, { fetcher, now }) {
  const cachePath = localPath(root, 'update-check.json');
  if (!cachePath) return null;
  const cache = readJson(cachePath);
  if (typeof cache.fetchedAt === 'number' && now - cache.fetchedAt < day) return cache;
  if (typeof cache.failedAt === 'number' && now - cache.failedAt < retryAfter) return cache;
  const release = holdLock(root);
  if (!release) return cache;
  try {
    const response = await fetcher(registry, { signal: AbortSignal.timeout(deadline), headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error(`registry ${response.status}`);
    const packument = await response.json();
    const version = packument?.['dist-tags']?.latest;
    const versions = packument?.versions;
    if (typeof version !== 'string' || !stable.test(version) || !versions || typeof versions !== 'object' || !versions[version]) throw new Error('not a stable release');
    const notesOf = key => versions[key]?.joycraft?.release === key ? versions[key].joycraft : {};
    const releases = Object.keys(versions)
      .filter(key => stable.test(key) && !isNewer(key, version))
      .sort((a, b) => isNewer(a, b) ? 1 : isNewer(b, a) ? -1 : 0)
      .map(key => ({ version: key, summary: oneLine(notesOf(key).summary) }));
    const notes = notesOf(version);
    const beta = packument['dist-tags'].beta;
    const fresh = { fetchedAt: now, version, summary: oneLine(notes.summary), autoSafeEligible: notes.autoSafeEligible === true, releases,
      ...(typeof beta === 'string' && betaVersion.test(beta) && versions[beta] ? { beta: { version: beta, summary: oneLine(notesOf(beta).summary) } } : {}) };
    writeLocal(root, 'update-check.json', fresh);
    return fresh;
  } catch {
    writeLocal(root, 'update-check.json', { ...cache, failedAt: now });
    return cache;
  } finally { release(); }
}

export async function check(root, { fetcher = fetch, now = Date.now(), base = sharedRoot(root) } = {}) {
  const installed = readJson(join(root, '.joycraft/installation.json')).joycraft;
  if (!isVersion(installed)) return null;
  const { update, snoozes } = updateSettings(root, base);
  const policy = policies.includes(update.policy) ? update.policy : 'notify';
  if (policy === 'off') return null;
  const cache = await latestRelease(base, { fetcher, now });
  const { version: latest, summary: about } = newest(cache, installed);
  if (typeof latest !== 'string' || !isNewer(latest, installed)) return null;
  if (snoozes.some(snoozed => snoozed?.version === latest && now < snoozed.until)) return null;
  const kind = updateKind(latest, installed);
  const summary = about || 'See the changelog for what changed.';
  if (update.pin === true) return { action: 'note', installed, latest, kind, message: `Joycraft ${latest} is available. This project stays on ${installed} by choice.` };
  const releases = kind === 'beta' ? [{ version: latest, summary: oneLine(about) }] : sinceInstalled(cache, installed, latest);
  const action = policy === 'auto-safe' && kind === 'patch' && cache.autoSafeEligible === true ? 'apply' : 'ask';
  return { action, installed, latest, kind, summary, releases, changelog, message: `Joycraft ${latest} is available (you have ${installed}; ${kind}). ${describe(releases)} Changelog: ${changelog}` };
}

/** The release to offer: npm's latest, or for a project on a beta the newer of latest and the newest beta. */
function newest(cache, installed) {
  const release = { version: cache?.version, summary: cache?.summary };
  if (!betaVersion.test(installed) || !betaVersion.test(cache?.beta?.version ?? '')) return release;
  return typeof release.version === 'string' && isNewer(release.version, cache.beta.version) ? release : cache.beta;
}

/** Releases after the installed one up to latest, newest first. A cache from before release lists holds only latest. */
function sinceInstalled(cache, installed, latest) {
  const known = Array.isArray(cache.releases) ? cache.releases : [{ version: latest, summary: cache.summary }];
  return known
    .filter(entry => typeof entry?.version === 'string' && stable.test(entry.version) && isNewer(entry.version, installed) && !isNewer(entry.version, latest))
    .map(entry => ({ version: entry.version, summary: oneLine(entry.summary) }))
    .reverse();
}

function describe(releases) {
  const shown = releases.slice(0, listed).map(entry => `${entry.version}: ${entry.summary || 'no summary.'}`.replace(/([^.!?])$/, '$1.'));
  const more = releases.length - shown.length;
  return `${shown.join(' ')}${more > 0 ? ` and ${more} more.` : ''}`;
}

/**
 * The update settings for root. Every write goes to base's file and changes one key there.
 * A linked worktree's own file is only read: it supplies each key that base's file does
 * not set, and a snooze in either file holds. So a write changes the key it sets and no other.
 */
function updateSettings(root, base) {
  const { update: shared = {} } = readJson(join(base, '.joycraft/local/preferences.json'));
  if (base === root) return { update: shared, snoozes: [shared?.snoozed] };
  const { update: own = {} } = readJson(join(root, '.joycraft/local/preferences.json'));
  return { update: { ...own, ...shared }, snoozes: [shared?.snoozed, own?.snoozed] };
}

function savePreference(root, change) {
  const path = localPath(root, 'preferences.json');
  if (!path) throw new Error('.joycraft/local is not a plain directory');
  const preferences = readJson(path);
  return writeLocal(root, 'preferences.json', { ...preferences, update: change(preferences.update ?? {}) });
}

export const snooze = (root, version, now = Date.now(), base = sharedRoot(root)) => {
  if (!isVersion(version)) throw new Error('Snooze needs a version');
  return savePreference(base, update => ({ ...update, snoozed: { version, until: now + snoozeFor } }));
};

export const setPolicy = (root, policy) => {
  if (!policies.includes(policy)) throw new Error(`Policy must be one of: ${policies.join(', ')}`);
  return savePreference(sharedRoot(root), update => ({ ...update, policy }));
};

export const setPin = (root, pin) => savePreference(sharedRoot(root), update => ({ ...update, pin }));

/** The one line for a release the user only needs to hear about; null when the JSON flow applies. */
export function notice(result) {
  if (!result || result.action === 'apply') return null;
  // A pinned project hears of a new major once in seven days too, not in every session.
  if (result.action === 'note') return result.message;
  if (result.kind === 'migration') return null;
  if (betaVersion.test(result.installed)) return `Joycraft ${result.latest} is available (this project tests ${result.installed}). Say "update Joycraft" to update, or "leave the Joycraft beta" to go back.`;
  return `Joycraft ${result.latest} is available (you have ${result.installed}). Say "update Joycraft" to update, or "no Joycraft updates" to turn this off.`;
}

/**
 * A read-only report for a UI host: the installed version, the cached latest release and
 * whether an update is due. It writes no file and creates no folder. With refresh, it reads
 * the registry when the cache is a day old, as check does, and saves the cache.
 */
export async function status(root, { refresh = false, fetcher = fetch, now = Date.now(), base = sharedRoot(root) } = {}) {
  const installed = readJson(join(root, '.joycraft/installation.json')).joycraft;
  const { update, snoozes } = updateSettings(root, base);
  const cache = refresh ? (await latestRelease(base, { fetcher, now }) ?? {}) : readJson(join(base, '.joycraft/local/update-check.json'));
  const valid = isVersion(installed);
  const offer = newest(cache, valid ? installed : '');
  const latest = isVersion(offer.version) ? offer.version : null;
  const updateAvailable = Boolean(valid && latest && isNewer(latest, installed));
  const kind = updateAvailable ? updateKind(latest, installed) : null;
  const snoozed = snoozes.find(entry => entry?.version === latest && now < entry.until);
  return {
    schemaVersion: 1,
    installed: valid ? installed : null,
    latest,
    updateAvailable,
    kind,
    major: kind === 'migration',
    summary: updateAvailable ? oneLine(offer.summary) || null : null,
    checkedAt: typeof cache.fetchedAt === 'number' ? new Date(cache.fetchedAt).toISOString() : null,
    policy: policies.includes(update.policy) ? update.policy : 'notify',
    pinned: update.pin === true,
    snoozedUntil: snoozed ? new Date(snoozed.until).toISOString() : null,
  };
}

/** The line about known problems on the promises page, or null. Runs no check; a page that does not read never stops a session. */
async function knownProblems(root, now) {
  try { return (await import('./standing.mjs')).openLine(root, new Date(now).toISOString().slice(0, 10)); } catch { return null; }
}

/** The line about review copies that a stopped queue left, or null. Like a release, the same copies are named once in seven days. */
async function oldCopies(root, base, now) {
  try {
    const found = (await import('./scratch.mjs')).leftovers(root);
    const said = found && readJson(join(base, '.joycraft/local/old-copies.json'));
    if (!found || (said.key === found.key && now < said.until)) return null;
    writeLocal(base, 'old-copies.json', { key: found.key, until: now + snoozeFor });
    return found.line;
  } catch { return null; }
}

export async function main(argv, root = process.cwd(), options = {}) {
  const [command = 'check', value] = argv;
  if (command === 'check') {
    let result = null;
    const base = sharedRoot(root);
    try { result = await check(root, { ...options, base }); } catch { /* a version check never stops a session */ }
    const now = options.now ?? Date.now();
    const line = notice(result), said = [await knownProblems(root, now), line, await oldCopies(root, base, now)].filter(Boolean).join(' ');
    if (said) console.log(said);
    if (line) {
      try { snooze(root, result.latest, now, base); } catch { /* the line still showed */ }
    } else if (result) console.log(JSON.stringify(result, null, 2));
    return result;
  }
  if (command === 'status') {
    const flags = argv.slice(1);
    const unknown = flags.find(flag => !['--json', '--refresh'].includes(flag));
    if (unknown) throw new Error(`Unknown argument: ${unknown}. Use status --json [--refresh]`);
    const result = await status(root, { ...options, refresh: flags.includes('--refresh') });
    console.log(flags.includes('--json') ? JSON.stringify(result) : JSON.stringify(result, null, 2));
    return result;
  }
  if (command === 'snooze') return snooze(root, value);
  if (command === 'policy') return setPolicy(root, value);
  if (command === 'pin') return setPin(root, true);
  if (command === 'unpin') return setPin(root, false);
  throw new Error('Use check, status --json [--refresh], snooze <version>, policy notify|auto-safe|off, pin or unpin');
}

if (isMainModule(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => { console.error(`Update check stopped: ${error.message}`); process.exitCode = 1; });
}
