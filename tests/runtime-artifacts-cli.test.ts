import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// 2.0 (F-8): the artifact CLI answers --help and refuses a second build to the same path in words, not EEXIST.
const cli = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'artifacts', 'cli.mjs');
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-artifacts-cli-')));
  dirs.push(root);
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, 'changes.md'), '# Changes\n\nOne change.\n');
  return root;
}

describe('artifacts cli.mjs', () => {
  it('[AC:2.0-artifacts-cli] --help and -h print the usage and exit 0', () => {
    const root = project();
    for (const args of [['--help'], ['-h'], ['build', '--help']]) {
      const result = run(root, ...args);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain('build [--brief <path> [--view <path>]] [--doc <file.md>]... --out <path> --mode claude|portable');
    }
  });

  it('[AC:2.0-artifacts-cli] a second build to the same --out refuses in words, names a free path and keeps the first page', () => {
    const root = project();
    const first = run(root, 'build', '--doc', 'changes.md', '--out', '.joycraft/local/changes.html', '--mode', 'portable');
    expect(first.status, first.stderr).toBe(0);
    const page = readFileSync(join(root, '.joycraft/local/changes.html'));
    const second = run(root, 'build', '--doc', 'changes.md', '--out', '.joycraft/local/changes.html', '--mode', 'portable');
    expect(second.status).toBe(1);
    expect(second.stderr).not.toContain('EEXIST');
    expect(second.stderr).toContain('.joycraft/local/changes.html already exists; build never overwrites a page. Use a new --out path, such as .joycraft/local/changes-2.html.');
    expect(readFileSync(join(root, '.joycraft/local/changes.html')).equals(page)).toBe(true);
  });
});
