import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// 2.0 (F-8): the artifact CLI answers --help and refuses a second build to the same path in words, not EEXIST.
const cli = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'artifacts', 'cli.mjs');
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
// No headless marker unless a test sets one: the suite itself may run under CI=true.
const quiet = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['CI', 'CODEX_CI', 'CLAUDE_CODE_SESSION_ATTENDED', 'JOYCRAFT_HEADLESS'].includes(key)));
const run = (cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env: quiet });
const runWith = (env: Record<string, string>, cwd: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', env: { ...quiet, ...env }, timeout: 20000 });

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

  // Queue-stop fix 3: ten Codex runs ended on a localhost link that died with the session.
  it('[AC:2.0-headless-pages] serve in a one-shot run writes the page file, prints its path and serves nothing', async () => {
    const root = project();
    for (const [env, signal] of [[{ CODEX_CI: '1' }, 'CODEX_CI=1'], [{ CLAUDE_CODE_SESSION_ATTENDED: '0' }, 'CLAUDE_CODE_SESSION_ATTENDED=0'], [{ CI: 'true' }, 'CI']] as const) {
      const result = runWith(env, root, 'serve', '--doc', 'changes.md');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toContain(`(${signal}), so nothing was served.`);
      expect(result.stdout).not.toMatch(/https?:\/\/|127\.0\.0\.1/);
      const file = /Page file: (\S+)/.exec(result.stdout)?.[1];
      expect(file).toMatch(/^\.joycraft\/local\/artifacts\/changes(-\d+)?\.html$/);
      expect(readFileSync(join(root, file!), 'utf8')).toContain('One change.');
    }
    // Three runs, three pages: a page is never overwritten.
    expect(['changes.html', 'changes-2.html', 'changes-3.html'].every(name => existsSync(join(root, '.joycraft/local/artifacts', name)))).toBe(true);
    const { headlessSignal } = await import(cli);
    expect(headlessSignal({})).toBeNull();
    expect(headlessSignal({ CI: 'false' })).toBeNull();
    expect(headlessSignal({ CLAUDE_CODE_SESSION_ATTENDED: '1' })).toBeNull();
    expect(headlessSignal({ JOYCRAFT_HEADLESS: '1' })).toBe('JOYCRAFT_HEADLESS=1');
  });
});

describe('artifacts cli.mjs output paths (2.0 rc16)', () => {
  it('[AC:rc16-parallel-pages] headless runs that start together each write their own page', async () => {
    const root = project();
    const results = await Promise.all(Array.from({ length: 8 }, () => new Promise<{ code: number | null; out: string; err: string }>(done => {
      const child = spawn(process.execPath, [cli, 'serve', '--doc', 'changes.md', '--json'], { cwd: root, env: { ...quiet, CI: 'true' } });
      let out = '', err = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.stderr.on('data', chunk => { err += chunk; });
      child.once('close', code => done({ code, out, err }));
    })));
    for (const result of results) expect(result.code, result.err).toBe(0);
    expect(new Set(results.map(result => JSON.parse(result.out).file)).size).toBe(8);
  });

  it('[AC:rc16-parallel-pages] a name taken between the check and the write gives EEXIST in the error code', async () => {
    const root = project();
    const { writeArtifact } = await import(join(dirname(cli), 'model.mjs'));
    await writeArtifact({ root, path: 'a.html', html: 'one' });
    await expect(writeArtifact({ root, path: 'a.html', html: 'two' })).rejects.toMatchObject({ code: 'EEXIST', message: expect.stringContaining('already exists') });
  });

  it('[AC:rc16-readonly-page] a page is never written into a read-only folder, also in another letter case', () => {
    const root = project();
    put(join(root, 'joycraft.yaml'), 'paths:\n  readOnly: [Wiki]\n');
    put(join(root, 'Wiki/a.md'), 'x\n');
    for (const folder of ['Wiki', ...(existsSync(join(root, 'wiki')) ? ['wiki'] : [])]) {
      const result = run(root, 'build', '--doc', 'changes.md', '--out', `${folder}/page.html`, '--mode', 'portable');
      expect(result.status, folder).toBe(1);
      expect(result.stderr).toContain('read-only folder');
      expect(existsSync(join(root, 'Wiki/page.html'))).toBe(false);
    }
  });
});

// rc11: a UI host (an IDE side panel) runs serve and reads one JSON line, even when its environment looks headless.
describe('artifacts cli.mjs serve for UI hosts', () => {
  it('[AC:rc11-serve-json] --json with a headless signal prints only {"file"}', () => {
    const root = project();
    const result = runWith({ CI: 'true' }, root, 'serve', '--doc', 'changes.md', '--json');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim().split('\n')).toHaveLength(1);
    const line = JSON.parse(result.stdout);
    expect(line).toEqual({ file: '.joycraft/local/artifacts/changes.html' });
    expect(existsSync(join(root, line.file))).toBe(true);
  });

  it('[AC:rc11-serve-json] --force-serve --json serves under CI=true and prints {"url","port"} as the first line', async () => {
    const root = project();
    const child = spawn(process.execPath, [cli, 'serve', '--doc', 'changes.md', '--force-serve', '--json'], { cwd: root, env: { ...quiet, CI: 'true' } });
    try {
      const first = await new Promise<string>((accept, reject) => {
        let out = '';
        child.stdout.on('data', chunk => { out += chunk; if (out.includes('\n')) accept(out); });
        child.once('exit', code => reject(new Error(`exited ${code}`)));
        setTimeout(() => reject(new Error('no line')), 15000);
      });
      expect(first.trim().split('\n')).toHaveLength(1);
      const line = JSON.parse(first);
      expect(Object.keys(line).sort()).toEqual(['port', 'url']);
      expect(line.url).toBe(`http://127.0.0.1:${line.port}`);
      const page = await fetch(line.url, { headers: { host: `127.0.0.1:${line.port}` } });
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('One change.');
      expect(existsSync(join(root, '.joycraft/local/artifacts'))).toBe(false);
    } finally { child.kill(); }
  });

  it('[AC:rc11-serve-json] --port refuses a value that is not a port', () => {
    const result = run(project(), 'serve', '--doc', 'changes.md', '--port', 'abc');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--port needs a whole number from 0 to 65535');
  });
});
