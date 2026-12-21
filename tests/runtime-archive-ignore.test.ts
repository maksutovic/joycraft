import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// drift-tidy spec 6: setup and update offer to hide the archive from search.
const repo = join(__dirname, '..');
const runtime = join(repo, 'payload', '.joycraft', 'runtime', 'archive.mjs');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const ignore = (root: string, flag: string) => {
  const result = spawnSync(process.execPath, [runtime, 'ignore', flag], { cwd: root, encoding: 'utf8' });
  expect([result.status, result.stderr]).toEqual([0, '']);
  return JSON.parse(result.stdout);
};

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture(config?: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-archive-ignore-')));
  dirs.push(root);
  git(root, 'init', '-q', '-b', 'main');
  put(join(root, 'README.md'), 'x\n');
  if (config) put(join(root, 'joycraft.yaml'), config);
  git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'init');
  return root;
}

describe('archive.mjs ignore', () => {
  it('[AC:spec-6-1] --check reports missing on a fresh fixture; --apply adds the line once; a second --apply is byte-identical', () => {
    const root = fixture();
    const file = join(root, '.ignore');
    expect(ignore(root, '--check')).toEqual({ file: '.ignore', line: 'joycraft/archive/', status: 'missing' });
    expect(existsSync(file)).toBe(false);
    expect(ignore(root, '--apply').status).toBe('added');
    const once = readFileSync(file);
    expect(once.toString()).toBe('joycraft/archive/\n');
    expect(ignore(root, '--apply').status).toBe('present');
    expect(readFileSync(file).equals(once)).toBe(true);
    expect(ignore(root, '--check').status).toBe('present');
  });

  it('[AC:spec-6-2] a custom paths.archive in joycraft.yaml is used', () => {
    // Spec 29: docs/old keeps the docs root under docs/, which config now requires.
    const root = fixture('paths:\n  archive: docs/old\n');
    put(join(root, '.ignore'), 'node_modules/');
    expect(ignore(root, '--check')).toEqual({ file: '.ignore', line: 'docs/old/', status: 'missing' });
    ignore(root, '--apply');
    expect(readFileSync(join(root, '.ignore'), 'utf8')).toBe('node_modules/\ndocs/old/\n');
  });

  it('[AC:spec-6-3] setup.md and update.md each name archive.mjs ignore once', () => {
    for (const name of ['setup.md', 'update.md']) {
      const text = readFileSync(join(repo, 'payload', '.joycraft', 'references', name), 'utf8');
      expect(text.match(/archive\.mjs ignore/g), name).toHaveLength(1);
    }
  });

  it('[review-b-7] a line with leading spaces is not the archive line; CRLF stays CRLF; equivalent spellings count as present', () => {
    const root = fixture();
    put(join(root, '.ignore'), 'node_modules/\r\n  joycraft/archive/\r\n');
    expect(ignore(root, '--check').status).toBe('missing');
    expect(ignore(root, '--apply').status).toBe('added');
    expect(readFileSync(join(root, '.ignore'), 'utf8')).toBe('node_modules/\r\n  joycraft/archive/\r\njoycraft/archive/\r\n');
    put(join(root, '.ignore'), 'node_modules/\r\nlast');
    ignore(root, '--apply');
    expect(readFileSync(join(root, '.ignore'), 'utf8')).toBe('node_modules/\r\nlast\r\njoycraft/archive/\r\n');
    for (const spelling of ['./joycraft/archive/', 'joycraft/archive/**', '/joycraft/archive', 'joycraft/archive', 'joycraft/archive/  ']) {
      put(join(root, '.ignore'), `x\n${spelling}\n`);
      expect(ignore(root, '--check').status, spelling).toBe('present');
    }
  });

  it('[review-b-8] --decline records the no in preferences, keeping other keys; --check then reports declined', () => {
    const root = fixture();
    const prefs = join(root, '.joycraft/preferences.json');
    put(prefs, JSON.stringify({ schemaVersion: 1, artifacts: { pages: 'local' } }));
    expect(ignore(root, '--decline').status).toBe('declined');
    expect(JSON.parse(readFileSync(prefs, 'utf8'))).toEqual({ schemaVersion: 1, artifacts: { pages: 'local' }, archive: { ignore: 'declined' } });
    expect(existsSync(join(root, '.ignore'))).toBe(false);
    expect(ignore(root, '--check').status).toBe('declined');
    for (const name of ['setup.md', 'update.md']) {
      const text = readFileSync(join(repo, 'payload', '.joycraft', 'references', name), 'utf8');
      expect(text, name).toMatch(/archive\.mjs ignore --check`[^.]*`missing`/);
      expect(text, name).toContain('--decline');
    }
  });

  it('[AC:spec-29-4] a symlinked .ignore is refused; docs/archive/* counts as present (here joycraft/archive/*); a run from a subfolder uses the root .ignore', () => {
    const linked = fixture();
    put(join(linked, 'shared.txt'), 'node_modules/\n');
    symlinkSync('shared.txt', join(linked, '.ignore'));
    for (const flag of ['--check', '--apply']) {
      const result = spawnSync(process.execPath, [runtime, 'ignore', flag], { cwd: linked, encoding: 'utf8' });
      expect(result.status, flag).toBe(1);
      expect(result.stderr).toContain('.ignore');
    }
    expect(readFileSync(join(linked, 'shared.txt'), 'utf8')).toBe('node_modules/\n');
    expect(lstatSync(join(linked, '.ignore')).isSymbolicLink()).toBe(true);

    const star = fixture();
    for (const spelling of ['joycraft/archive/*', '/joycraft/archive/*']) {
      put(join(star, '.ignore'), `x\n${spelling}\n`);
      expect(ignore(star, '--check').status, spelling).toBe('present');
    }

    const nested = fixture();
    mkdirSync(join(nested, '.joycraft'), { recursive: true });
    mkdirSync(join(nested, 'docs'), { recursive: true });
    expect(ignore(join(nested, 'docs'), '--apply').status).toBe('added');
    expect(readFileSync(join(nested, '.ignore'), 'utf8')).toBe('joycraft/archive/\n');
    expect(existsSync(join(nested, 'docs', '.ignore'))).toBe(false);
    expect(ignore(join(nested, 'docs'), '--check').status).toBe('present');
  });

  it('[AC:spec-1-6] ignore --check from a subfolder prints the root status; archive.mjs keeps no projectRoot of its own', () => {
    const root = fixture();
    mkdirSync(join(root, '.joycraft'), { recursive: true });
    mkdirSync(join(root, 'src', 'deep'), { recursive: true });
    put(join(root, '.ignore'), 'joycraft/archive/\n');
    const fromRoot = spawnSync(process.execPath, [runtime, 'ignore', '--check'], { cwd: root, encoding: 'utf8' });
    const fromSub = spawnSync(process.execPath, [runtime, 'ignore', '--check'], { cwd: join(root, 'src', 'deep'), encoding: 'utf8' });
    expect([fromSub.status, fromSub.stderr]).toEqual([0, '']);
    expect(fromSub.stdout).toBe(fromRoot.stdout);
    expect(JSON.parse(fromSub.stdout).status).toBe('present');
    const source = readFileSync(runtime, 'utf8');
    expect(source).not.toMatch(/function projectRoot/);
    expect(source).toMatch(/import \{[^}]*\bprojectRoot\b[^}]*\} from '\.\/cleanup\.mjs'/);
  });

  it('[AC:spec-9-3] archive from a subfolder previews and applies against the project root', () => {
    const root = fixture();
    const folder = 'docs/features/x', queuePath = `${folder}/specs/.joycraft-spec-queue.json`, attest = '.joycraft/local/attest.json';
    put(join(root, `${folder}/brief.md`), '# Brief\n');
    put(join(root, `${folder}/specs/01-a.md`), '---\nid: 1\nstatus: done\n---\n# A\n');
    const decision = JSON.stringify({ schemaVersion: 1, kind: 'legacy', queuePath, statement: 'Accept it as it is.', statedAt: '2026-11-21T00:00:00Z', specs: [1], reason: 'Done before the gates.' });
    put(join(root, `${folder}/specs/legacy.json`), decision);
    const sha256 = createHash('sha256').update(Buffer.from(decision)).digest('hex');
    put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'x', specs: [{ id: 1, file: '01-a.md', status: 'done', mode: 'batch', depends_on: [], verification: { inputs: [] }, ownerAcceptance: { path: `${folder}/specs/legacy.json`, sha256, legacy: true } }] }));
    put(join(root, 'docs/context/decision-log.md'), '# Decisions\n');
    put(join(root, '.gitignore'), '.joycraft/local/\n');
    put(join(root, attest), JSON.stringify({ schemaVersion: 1, phase: 'session-end', host: { sessionId: 's', quiescent: true, activeWorkers: [], dependentWork: [] }, durableContext: { carried: true, references: ['docs/context/decision-log.md'] } }));
    put(join(root, 'tests/c.test.ts'), `const p = '${folder}/brief.md';\n`);
    put(join(root, 'src/deep/keep.txt'), 'k\n');
    git(root, 'add', '.'); git(root, 'commit', '-q', '-m', 'feature');
    const deep = join(root, 'src', 'deep');
    const run = (cwd: string, ...extra: string[]) => spawnSync(process.execPath, [runtime, 'archive', '--feature', 'x', '--phase', 'session-end', '--attestation', attest, ...extra], { cwd, encoding: 'utf8' });
    const fromRoot = run(root), fromSub = run(deep);
    expect([fromRoot.status, fromRoot.stderr]).toEqual([0, '']);
    expect([fromSub.status, fromSub.stderr]).toEqual([0, '']);
    expect(JSON.parse(fromSub.stdout)).toEqual(JSON.parse(fromRoot.stdout));
    const applied = run(deep, '--apply');
    expect([applied.status, applied.stderr]).toEqual([0, '']);
    expect(JSON.parse(applied.stdout).status).toBe('archived');
    expect(existsSync(join(root, folder))).toBe(false);
    expect(existsSync(join(root, 'docs/archive/x'))).toBe(true);
    expect(execFileSync('find', ['.'], { cwd: deep, encoding: 'utf8' }).trim().split('\n').sort()).toEqual(['.', './keep.txt']);
  });
});
