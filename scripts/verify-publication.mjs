import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';

import { distTag, releaseVersion } from './release-preparation.mjs';
import { verifyExactVersionMetadata } from './release-verification.mjs';

const execFileAsync = promisify(execFile);

/** Revalidate exact-version metadata without npm's additional fetch retries. */
export async function readPublishedMetadata({ packageName, version, timeoutMs }) {
  const processTimeout = Math.min(timeoutMs, 30_000);
  const result = await execFileAsync('npm', [
    'view', `${packageName}@${version}`, 'name', 'version', 'dist.integrity', `dist-tags.${distTag(version)}`,
    '--json', '--prefer-online', '--fetch-retries=0', `--fetch-timeout=${processTimeout}`,
  ], { encoding: 'utf8', timeout: processTimeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024 });
  return JSON.parse(result.stdout);
}

function newerVersion(actual, expected) {
  if (!releaseVersion(actual)) return false;
  // One tag holds one kind of version, so both have the same number of parts: 1.2.3, or 1.2.3 and the beta's number.
  const parts = version => version.replace('-beta.', '.').split('.').map(BigInt);
  const left = parts(actual);
  const right = parts(expected);
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return left[index] > right[index];
  }
  return false;
}

/**
 * npm returns from `npm publish` before the registry lists the new version.
 * The registry recorded 1.5.0 and 1.5.2 7 min 11 s after `npm publish` returned,
 * and 1.5.1 after 2 min 8 s (the `time` field of the packument). The version is not
 * in the registry's own record before then, so a cache-bypassing read cannot see it
 * sooner. Wait long enough for that, with growing intervals so the log stays short.
 */
export const PUBLICATION_TIMEOUT_MS = 20 * 60 * 1000;
export const FIRST_POLL_INTERVAL_MS = 5000;
export const MAX_POLL_INTERVAL_MS = 30_000;

/** Publication is already complete. Poll its visibility without publishing again. */
export async function verifyPublishedRelease({
  packageName, version, integrity,
  timeoutMs = PUBLICATION_TIMEOUT_MS,
  pollIntervalMs = FIRST_POLL_INTERVAL_MS,
  maxPollIntervalMs = MAX_POLL_INTERVAL_MS,
  readMetadata = readPublishedMetadata,
  now = Date.now,
  sleep: wait = sleep,
  log = console.log,
} = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error('Publication timeout must be a positive integer');
  if (!Number.isSafeInteger(pollIntervalMs) || pollIntervalMs <= 0) throw new Error('Publication polling interval must be a positive integer');
  if (!Number.isSafeInteger(maxPollIntervalMs) || maxPollIntervalMs < pollIntervalMs) throw new Error('Maximum polling interval must be an integer no smaller than the first interval');
  if (!packageName || !releaseVersion(version)) {
    throw new Error('Publication requires a package name and stable or beta version');
  }
  const tag = distTag(version);
  const identity = { packageName, version, integrity };
  const expectedCheck = verifyExactVersionMetadata({ ...identity, metadata: { name: packageName, version, dist: { integrity } } });
  if (!expectedCheck.ok) throw new Error(`Invalid retained publication identity: ${expectedCheck.errors.join(', ')}`);

  const started = now();
  const deadline = started + timeoutMs;
  let interval = pollIntervalMs;
  let attempts = 0;
  let observed = `observed ${tag}=missing, integrity=missing`;
  while (now() < deadline) {
    attempts++;
    let metadata;
    let readError;
    try {
      metadata = await readMetadata({ packageName, version, timeoutMs: Math.max(1, deadline - now()) });
    } catch (error) {
      readError = String(error.message ?? error).replace(/\s+/g, ' ').slice(0, 500);
    }
    const latest = metadata?.[`dist-tags.${tag}`];
    const actualIntegrity = metadata?.['dist.integrity'];
    observed = `observed ${tag}=${latest ?? 'missing'}, integrity=${actualIntegrity === integrity ? 'matches' : actualIntegrity ? 'mismatch' : 'missing'}`;
    if (readError) observed += `, registry read failed: ${readError}`;
    log(`Publication check ${attempts} at ${seconds(now() - started)}: expected ${tag}=${version}; ${observed}`);

    for (const [field, expected] of [['name', packageName], ['version', version], ['dist.integrity', integrity]]) {
      if (metadata?.[field] != null && metadata[field] !== expected) {
        throw new Error(`Published ${field} mismatch: expected ${expected}, observed ${metadata[field]}`);
      }
    }
    if (latest != null && (!releaseVersion(latest) || distTag(latest) !== tag)) {
      throw new Error(`Registry ${tag} ${String(latest)} is not a ${tag === 'latest' ? 'stable' : 'beta'} version; inspect the registry before retrying`);
    }
    if (newerVersion(latest, version)) throw new Error(`Registry ${tag} ${latest} is newer than ${version}; no tag was changed`);
    const verified = verifyExactVersionMetadata({ ...identity, metadata: { name: metadata?.name, version: metadata?.version, dist: { integrity: actualIntegrity } } });
    if (now() < deadline && latest === version && verified.ok) {
      log(`Publication verified after ${seconds(now() - started)}: ${packageName}@${version} with the retained integrity is ${tag}.`);
      return { version, attempts };
    }
    const remaining = deadline - now();
    if (remaining > 0) await wait(Math.min(interval, remaining));
    interval = Math.min(maxPollIntervalMs, Math.ceil(interval * 1.5));
  }
  throw new Error([
    `Publication verification deadline expired after ${seconds(timeoutMs)} and ${attempts} checks: expected ${tag}=${version}; ${observed}.`,
    `The publish itself succeeded: this check runs only after npm accepted the retained tarball or the registry already held its integrity.`,
    `The registry has not shown ${packageName}@${version} with that integrity as ${tag} yet, so the GitHub release was not created.`,
    `Re-running the failed publish job is safe: it reuses the retained tarball, skips npm publish when the registry integrity matches, and npm never overwrites a version.`,
    `Before re-running, check: npm view ${packageName}@${version} version dist.integrity dist-tags.${tag} --prefer-online`,
  ].join(' '));
}

function seconds(ms) {
  const total = Math.round(ms / 1000);
  return total < 60 ? `${total}s` : `${Math.floor(total / 60)}m${String(total % 60).padStart(2, '0')}s`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 2 || args[0] !== '--manifest') throw new Error('Usage: node scripts/verify-publication.mjs --manifest <retained-manifest>');
    const manifest = JSON.parse(readFileSync(args[1], 'utf8'));
    await verifyPublishedRelease({ packageName: manifest.packageName, version: manifest.version, integrity: manifest.integrity });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
