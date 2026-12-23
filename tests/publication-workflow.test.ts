import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

describe('production publication workflow', () => {
  it.each([false, true])('publishes once and resumes with retained identity (first verification fails: %s)', async (failFirstVerification) => {
    const root = mkdtempSync(join(tmpdir(), 'joycraft-publish-step-'));
    roots.push(root);
    const bin = join(root, 'bin');
    mkdirSync(bin);
    mkdirSync(join(root, 'release-artifact'));
    mkdirSync(join(root, 'scripts'));
    for (const name of ['verify-publication.mjs', 'release-verification.mjs', 'release-preparation.mjs']) {
      copyFileSync(join('scripts', name), join(root, 'scripts', name));
    }
    const integrity = `sha512-${Buffer.alloc(64, 1).toString('base64')}`;
    writeFileSync(join(root, 'release-artifact/release-artifact.json'), JSON.stringify({ packageName: 'joycraft', version: '0.7.14', integrity }));
    const state = join(root, 'state.json');
    writeFileSync(state, JSON.stringify({ published: false, publications: 0, observations: 0, integrity, failFirstVerification }));
    const npm = join(bin, 'npm');
    writeFileSync(npm, `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const path = process.env.PUBLICATION_FIXTURE_STATE;
const state = JSON.parse(fs.readFileSync(path, 'utf8'));
if (args[0] === 'publish') {
  if (state.published || args[1] !== process.env.TARBALL || !args.includes('latest')) throw new Error('unexpected publication');
  state.published = true;
  state.publications++;
  console.log('+ joycraft@0.7.14');
} else if (args[0] === 'view' && args[1] === 'joycraft@0.7.14' && args[2] === 'dist.integrity') {
  if (!state.published) { console.error('E404 Not Found'); process.exit(1); }
  console.log(JSON.stringify(state.integrity));
} else if (args[0] === 'view' && args[1] === 'joycraft' && args[2] === 'dist-tags.latest') {
  state.observations++;
  console.log(state.observations < 2 ? '0.7.13' : '0.7.14');
} else if (args[0] === 'view' && args[1] === 'joycraft@0.7.14' && args[2] === 'name') {
  if (!args.includes('--prefer-online') || !args.includes('--fetch-retries=0')) throw new Error('metadata reads must revalidate');
  state.observations++;
  const name = state.failFirstVerification && state.observations === 1 ? 'conflicting-metadata' : 'joycraft';
  console.log(JSON.stringify({ name, version: '0.7.14', 'dist.integrity': state.integrity, 'dist-tags.latest': state.observations < 2 ? '0.7.13' : '0.7.14' }));
} else { throw new Error('unexpected npm arguments: ' + JSON.stringify(args)); }
fs.writeFileSync(path, JSON.stringify(state));
`);
    chmodSync(npm, 0o755);
    const workflow = readFileSync('.github/workflows/publish.yml', 'utf8');
    const step = workflow.split('      - name: Publish verified tarball using OIDC\n')[1].split('\n      - name:')[0];
    const script = step.split('        run: |\n')[1].split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
    const options = { cwd: root, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PUBLICATION_FIXTURE_STATE: state, VERSION: '0.7.14', TARBALL: join(root, 'retained.tgz') }, timeout: 25_000 };

    if (failFirstVerification) {
      await expect(exec('bash', ['-e', '-o', 'pipefail', '-c', script], options)).rejects.toThrow(/Published name mismatch/);
      expect(JSON.parse(readFileSync(state, 'utf8'))).toMatchObject({ published: true, publications: 1 });
    } else {
      const first = await exec('bash', ['-e', '-o', 'pipefail', '-c', script], options);
      expect(first.stdout).toContain('observed latest=0.7.13');
      expect(first.stdout).toContain('observed latest=0.7.14');
    }
    await exec('bash', ['-e', '-o', 'pipefail', '-c', script], options);
    expect(JSON.parse(readFileSync(state, 'utf8'))).toMatchObject({ published: true, publications: 1 });
  }, 30_000);
});

describe('the publish step', () => {
  it.each([['2.0.0-beta.3', 'beta'], ['2.0.0', 'latest']])('publishes %s to %s and waits for that tag', async (version, tag) => {
    const root = mkdtempSync(join(tmpdir(), 'joycraft-publish-tag-'));
    roots.push(root);
    for (const dir of ['bin', 'release-artifact', 'scripts']) mkdirSync(join(root, dir));
    for (const name of ['verify-publication.mjs', 'release-verification.mjs', 'release-preparation.mjs']) copyFileSync(join('scripts', name), join(root, 'scripts', name));
    const integrity = `sha512-${Buffer.alloc(64, 1).toString('base64')}`;
    writeFileSync(join(root, 'release-artifact/release-artifact.json'), JSON.stringify({ packageName: 'joycraft', version, integrity }));
    writeFileSync(join(root, 'bin/npm'), `#!/usr/bin/env node
const fs = require('node:fs'); const args = process.argv.slice(2);
if (args[0] === 'publish') fs.writeFileSync('tag.txt', args[args.indexOf('--tag') + 1]);
else if (args[2] === 'dist.integrity') { console.error('E404 Not Found'); process.exit(1); }
else { const field = args.find(arg => arg.startsWith('dist-tags.')); console.log(JSON.stringify({ name: 'joycraft', version: '${version}', 'dist.integrity': '${integrity}', [field]: fs.readFileSync('tag.txt', 'utf8') === field.slice(10) ? '${version}' : '1.14.3' })); }
`);
    chmodSync(join(root, 'bin/npm'), 0o755);
    const step = readFileSync('.github/workflows/publish.yml', 'utf8').split('      - name: Publish verified tarball using OIDC\n')[1].split('\n      - name:')[0];
    const script = step.split('        run: |\n')[1].split('\n').map(line => line.replace(/^ {10}/, '')).join('\n');
    const { stdout } = await exec('bash', ['-e', '-o', 'pipefail', '-c', script], { cwd: root, env: { ...process.env, PATH: `${join(root, 'bin')}:${process.env.PATH}`, VERSION: version, TARBALL: 'x.tgz' }, timeout: 25_000 });
    expect(readFileSync(join(root, 'tag.txt'), 'utf8')).toBe(tag);
    expect(stdout).toContain(`with the retained integrity is ${tag}.`);
  });
});

describe('main\'s release gates on a 2.0 tarball', () => {
  const step = () => {
    const lines = readFileSync('.github/workflows/test.yml', 'utf8').split('\n');
    const start = lines.findIndex(line => line.includes('name: Main\'s release gates on this tarball'));
    const run = lines.findIndex((line, index) => index > start && line.trim() === 'run: |');
    const end = lines.findIndex((line, index) => index > run && line.trim() !== '' && !line.startsWith('          '));
    return lines.slice(run + 1, end).map(line => line.slice(10)).join('\n');
  };
  const migrate = 'FAIL  0.7 0.7.17: dry run, migrate, rollback';
  const removed = `${migrate}\n      rollback preview: exit 1, expected 0\n      \n      error: unknown command 'rollback'\n      `;
  const readme = 'FAIL  every command in the README and guides is one these gates ran';
  const documented = `${readme}\n      Documented but never run: docs/install.md: rollback --yes; docs/prompts.md: rollback`;
  it.each([
    ['only the removed command', [removed, removed.replace('0.7.17', '0.7.0'), documented], 0],
    ['another diagnostic under the same check', [removed, `${migrate}\n      the dry run changed files`], 1],
    ['a migration that fails', [`${migrate}\n      migrate: exit 1, expected 0\n      \n      rollback`], 1],
    ['a preview that fails for another reason', [`${migrate}\n      rollback preview: exit 1, expected 0\n      \n      Error: boom`, removed], 1],
    ['another command that no gate ran', [removed, `${documented}; README.md: update . --new`], 1],
    ['another check', [removed, 'FAIL  init node\n      doctor: exit 1, expected 0'], 1],
    ['no summary line', [removed], 1, ''],
  ])('[AC:r6-ci-rollback] %s', async (_, blocks, status, summary = '\n1/16 release gates passed') => {
    const root = mkdtempSync(join(tmpdir(), 'joycraft-main-gates-'));
    roots.push(root);
    mkdirSync(join(root, 'base/scripts'), { recursive: true });
    writeFileSync(join(root, 'package.json'), '{"version":"2.0.0"}');
    writeFileSync(join(root, 'base/package.json'), '{"version":"1.14.3"}');
    writeFileSync(join(root, 'base/scripts/release-gates.mjs'), `console.log(${JSON.stringify(['PASS  init go', ...blocks, summary].join('\n'))}); process.exitCode = 1;\n`);
    const code = await exec('bash', ['-e', '-c', step()], { cwd: root, env: { ...process.env, TARBALL: 'x.tgz' } }).then(() => 0, error => error.code);
    expect(code).toBe(status);
  });
});
