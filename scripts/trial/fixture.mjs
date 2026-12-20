#!/usr/bin/env node
// A throwaway fixture project that runs the branch build, so new rules are used
// for real before they ship (docs/archive/2026-11-29-governance-and-canon,
// spec 02). This repository itself runs the published release; the branch is
// tried here. Not shipped: package `files` is `dist` and `payload`.
//
// It packs the branch, then makes two Git projects with a tiny sample app:
//   fresh/    the branch installed with `init`
//   upgrade/  the published release installed first, then updated to the branch
// and prints a short checklist. The folder stays until you delete it.
//
// Usage: node scripts/trial/fixture.mjs [--base <dir>]   (default: the OS temp folder)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PUBLISHED = ['init', '.', '--yes', '--harness', 'claude'];

const sh = (command, args, cwd) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** `npm pack` of the branch into `folder`; returns the tarball path. */
async function defaultPack(folder, repo) {
  const [record] = JSON.parse(sh('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', folder], repo));
  return path.join(folder, record.filename);
}

/** The branch CLI from the tarball, run in `cwd`. */
function branchCliFor(tarball) {
  return (args, cwd) => sh('npx', ['--yes', '--package', tarball, 'joycraft', ...args], cwd);
}

async function defaultPublishedInstall(cwd) {
  sh('npx', ['--yes', 'joycraft@latest', ...PUBLISHED], cwd);
}

const SAMPLE = {
  'package.json': `${JSON.stringify({ name: 'fixture-app', private: true, type: 'module', scripts: { test: 'node --test' } }, null, 2)}\n`,
  'src/sum.js': 'export const sum = (a, b) => a + b;\n',
  'test/sum.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { sum } from '../src/sum.js';\n\ntest('sum adds', () => assert.equal(sum(2, 3), 5));\n",
  'AGENTS.md': '# Fixture app\n\nA tiny app for trying a Joycraft build. Run tests with `npm test`.\n',
};

function sampleApp(dir) {
  for (const [file, text] of Object.entries(SAMPLE)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  sh('git', ['init', '-q'], dir);
  commit(dir, 'chore: sample app');
}

function commit(dir, message) {
  sh('git', ['add', '-A'], dir);
  sh('git', ['-c', 'user.name=Joycraft fixture', '-c', 'user.email=fixture@localhost', 'commit', '-q', '-m', message], dir);
}

/**
 * Set up `<base>/joycraft-fixture-<version>/` with fresh/ and upgrade/. `pack`,
 * `branchCli` and `publishedInstall` can be replaced (the test does, to stay off
 * the network). Throws one line on a stop.
 */
export async function setupFixture({
  repo = here,
  base = tmpdir(),
  build = true,
  pack = (folder) => defaultPack(folder, repo),
  branchCli,
  publishedInstall = defaultPublishedInstall,
  log = (line) => console.log(line),
} = {}) {
  const version = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8')).version;
  const folder = path.join(base, `joycraft-fixture-${version}`);
  if (existsSync(folder)) throw new Error(`A fixture for ${version} already exists: ${folder}`);
  if (build) sh('pnpm', ['build'], repo);
  mkdirSync(folder, { recursive: true });
  const tarball = await pack(folder);
  const cli = branchCli ?? branchCliFor(tarball);

  const fresh = path.join(folder, 'fresh');
  mkdirSync(fresh);
  sampleApp(fresh);
  await cli(['init', '.', '--yes', '--harness', 'claude'], fresh);
  commit(fresh, `chore: install Joycraft ${version} (branch)`);

  const upgrade = path.join(folder, 'upgrade');
  mkdirSync(upgrade);
  sampleApp(upgrade);
  try {
    await publishedInstall(upgrade);
  } catch (error) {
    throw new Error(`The published install failed: npx joycraft@latest ${PUBLISHED.join(' ')} (${error.message.trim().split('\n')[0]}). Delete ${folder} before the next run.`);
  }
  commit(upgrade, 'chore: install the published Joycraft');
  // The fixture stands in for the user's yes to a major update.
  await cli(['update', '.', '--yes', '--major'], upgrade);

  log(`Fixture ready: ${folder}`);
  for (const line of [
    `Branch build ${version} is installed in fresh/ (init) and upgrade/ (published release, then update).`,
    '1. In fresh/, open your agent and run one small job (for example: "add a subtract function").',
    '2. In upgrade/, run one short feature: a brief, 2 specs, review and session end.',
    '3. Check that each new rule in the release notes shows up and nothing old breaks.',
    '4. Note any problem in the feature brief before you open the release PR.',
    `5. Delete the folder when you are done: rm -rf ${folder}`,
  ]) log(line);
  return { folder, version, tarball };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--base');
  if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'))) {
    console.error('--base needs a folder: node scripts/trial/fixture.mjs --base <dir>');
    process.exit(1);
  }
  setupFixture({ base: at < 0 ? tmpdir() : path.resolve(args[at + 1]) }).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
