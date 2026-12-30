import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// paths.readOnly: no runtime script writes into a folder that the owner keeps by hand.
const runtime = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const run = (root: string, script: string, args: string[], input = '') => spawnSync(process.execPath, [join(runtime, script), ...args], { cwd: root, encoding: 'utf8', input });
const git = (root: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8' }).trim();

function project(yaml = 'paths:\n  readOnly: [Wiki]\n') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-writers-')));
  dirs.push(root);
  mkdirSync(join(root, '.joycraft'));
  put(root, 'joycraft.yaml', yaml);
  put(root, 'Wiki/guide.md', '# Guide\n');
  return root;
}
const wikiFiles = (root: string) => readdirSync(join(root, 'Wiki'), { recursive: true }).map(String).sort();

/**
 * Every write call in the runtime, by file. `checked`: the target can be any project file, so the
 * file calls requireWritable. Else the reason that no read-only folder can hold the target:
 * joycraft.yaml cannot make .joycraft/ read-only, and readConfig refuses a read-only folder that
 * overlaps a work folder, by name, link or letter case. A script that takes --queue or --out, or that
 * reads the 1.x docs/features, can reach other folders: it is `checked`.
 */
const own = 'writes only in .joycraft/';
const writers: Record<string, [number, string]> = {
  'archive.mjs': [18, 'the feature comes from paths.features and goes to paths.archive; relinkLive skips read-only pages; .ignore must be a plain root file'],
  'beta.mjs': [2, own],
  'artifacts/model.mjs': [9, 'checked'],
  'artifacts/preferences.mjs': [5, own],
  'cleanup.mjs': [6, 'age-out moves to the archive and skips read-only pages; preferences are in .joycraft/'],
  'close.mjs': [13, 'moves only from paths.features to paths.archive; a staged read-only change stops the commit, and a feature close needs a clean tree'],
  'completion.mjs': [8, 'checked'],
  'context/cli.mjs': [1, 'checked'],
  'coordinator.mjs': [12, own],
  'council.mjs': [44, 'checked'],
  'delivery.mjs': [7, 'writes only its lock, in the Git folder'],
  'dispatch-preflight.mjs': [1, 'checked'],
  'dispatch-start.mjs': [2, 'makes only a folder in .joycraft/local/; dispatch-preflight.mjs checks and writes --out'],
  'evidence.mjs': [5, 'checked'],
  'finish.mjs': [3, own],
  'follow-ups.mjs': [3, 'checked'],
  'gate.mjs': [11, 'checked'],
  'kickoff.mjs': [6, 'checked'],
  'layout.mjs': [10, 'planMove refuses a read-only target or edit; preferences are in .joycraft/'],
  'preflight.mjs': [2, own],
  'retro.mjs': [6, 'checked'],
  'review-tools.mjs': [6, 'checked'],
  'scratch.mjs': [15, 'writes only in its own new folder in the system temp folder, and in .joycraft/local/'],
  'status.mjs': [1, 'checked by readOnlyRoot: it reports the drift and does not write'],
  'update-check.mjs': [6, own],
  'wave-ctl.mjs': [19, 'checked'],
  'worktrees.mjs': [3, own],
};
const call = /\b(?:writeFile|appendFile|rename|mkdir|copyFile|cp|rm|rmdir|unlink|symlink)(?:Sync)?\(|\bopen(?:Sync)?\([^)]*(?:'[wa]x?\+?'|O_CREAT)|\bcreateWriteStream\(|\['(?:mv|add|rm|commit)'|\['worktree', 'add'|^\s*'commit',/gm;

describe('every runtime writer respects paths.readOnly', () => {
  it('[AC:readonly-writers] lists every write call, so a new one cannot skip the check', () => {
    const found: Record<string, number> = {};
    for (const file of readdirSync(runtime, { recursive: true }).map(name => String(name).replaceAll('\\', '/')).filter(name => name.endsWith('.mjs'))) {
      const count = (readFileSync(join(runtime, file), 'utf8').match(call) ?? []).length;
      if (count) found[file] = count;
    }
    expect(found, 'A runtime file has a new write call. When it can write a project file, call requireWritable(root, target) from config.mjs first. Then update the table in this test.')
      .toEqual(Object.fromEntries(Object.entries(writers).map(([file, [count]]) => [file, count])));
    for (const [file, [, why]] of Object.entries(writers)) {
      if (why === 'checked') expect(readFileSync(join(runtime, file), 'utf8'), file).toMatch(/requireWritable\((?:root|cwd|projectRoot\(\)), /);
    }
  });

  it('[AC:readonly-review-tools] record does not write through an AGENTS.md linked into the folder', () => {
    const root = project();
    symlinkSync('Wiki/guide.md', join(root, 'AGENTS.md'));
    const result = run(root, 'review-tools.mjs', ['record', '--root', root, '--none', 'no app']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Nothing was recorded\. AGENTS\.md is in Wiki\/, a read-only folder/);
    expect(readFileSync(join(root, 'Wiki/guide.md'), 'utf8')).toBe('# Guide\n');
  });

  it('[AC:readonly-retro] prepare refuses --out in the folder, from a subfolder too', () => {
    const root = project();
    put(root, 'src/log.jsonl', '');
    for (const [cwd, source, out] of [[root, 'src/log.jsonl', 'Wiki/retro'], [join(root, 'src'), 'log.jsonl', '../Wiki/retro']]) {
      const result = run(cwd, 'retro.mjs', ['prepare', '--source', source, '--out', out]);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Use another --out path\. .*read-only folder/);
    }
    expect(wikiFiles(root)).toEqual(['guide.md']);
    expect(run(root, 'retro.mjs', ['prepare', '--source', 'src/log.jsonl', '--out', 'retro']).status).toBe(0);
  });

  it('[AC:readonly-kickoff] note does not write through a linked context folder', () => {
    const root = project();
    mkdirSync(join(root, 'joycraft'));
    symlinkSync('../Wiki', join(root, 'joycraft/context'));
    const result = run(root, 'kickoff.mjs', ['note', '--root', root], 'hello');
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/paths\.readOnly Wiki overlaps the work folder joycraft\/context/);
    expect(wikiFiles(root)).toEqual(['guide.md']);
  });

  it('[AC:r4-readonly-queue] status --fix, follow-ups and completion write no old or named queue in the folder, and say so', () => {
    for (const [folder, readOnly] of [['docs/features/old', '[docs, Wiki]'], ['Wiki/old', '[docs, Wiki]']]) {
      const root = project(`paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n  readOnly: ${readOnly}\n`);
      const queue = `${folder}/specs/.joycraft-spec-queue.json`;
      const report = JSON.stringify({ verdict: 'PASS', findings: [{ id: 'F1', class: 'follow-up', summary: 'S' }] });
      put(root, `${folder}/specs/r.json`, report);
      put(root, `${folder}/specs/01.md`, '---\nid: 1\nstatus: todo\n---\n# A\n');
      put(root, `${folder}/specs/02.md`, '---\nid: 2\nstatus: todo\n---\n# B\n\n## acceptance\n\n- It works.\n');
      const spec = (id: number, more: object) => ({ id, file: `0${id}.md`, mode: 'batch', depends_on: [], verification: { inputs: [], criteria: [] }, ...more });
      put(root, queue, JSON.stringify({ schemaVersion: 1, feature: 'old', specs: [spec(1, { status: 'done', acceptedReport: { path: `${folder}/specs/r.json`, sha256: createHash('sha256').update(report).digest('hex') } }), spec(2, { status: 'todo', verification: { inputs: [{ path: `${folder}/specs/02.md`, kind: 'requirement' }], criteria: [{ id: 'c', requirement: { path: `${folder}/specs/02.md`, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } })] }));
      git(root, 'init', '-q', '-b', 'main'); git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
      const status = run(root, 'status.mjs', ['--fix', ...(folder.startsWith('docs') ? [] : ['--queue', queue])]);
      expect(status.status, status.stderr).toBe(2);
      expect(JSON.parse(status.stdout)).toMatchObject({ fixed: [], drift: [{ specId: 1, fixable: false, readOnly: folder.split('/')[0] }] });
      const later = run(root, 'follow-ups.mjs', ['--queue', queue, '--spec', '1', '--finding', 'F1', '--deferred', 'later', '--risk', 'none']);
      expect(later.status).toBe(1);
      expect(later.stderr).toMatch(/Follow-up not recorded: .*read-only folder/);
      const submit = run(root, 'completion.mjs', ['submit', '--queue', queue, '--spec', '2']);
      expect(submit.status, submit.stderr).toBe(2);
      expect(submit.stderr).toMatch(/Nothing was changed\. .*read-only folder/);
      if (folder.startsWith('docs')) expect(run(root, 'gate.mjs', ['check']).stderr).toMatch(/do not edit it\. Stop and tell the user/);
      expect(git(root, 'status', '--porcelain')).toBe('');
    }
  });

  it('[AC:readonly-gate-hook] the Stop hook is not added to a read-only .claude folder', () => {
    const root = project('paths:\n  readOnly: [.claude]\n');
    put(root, '.claude/settings.json', '{}\n');
    put(root, '.joycraft/installation.json', '{"joycraft":"2.0.0","hosts":["claude"],"files":[]}\n');
    const result = run(root, 'gate.mjs', ['hook', '--on', '--root', root]);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/The Stop hook was not added\. .*read-only folder/);
    expect(readFileSync(join(root, '.claude/settings.json'), 'utf8')).toBe('{}\n');
  });

  it('[AC:readonly-artifact-answers] answers are not saved into a brief in the folder', async () => {
    const { replaceBrief } = await import(join(runtime, 'artifacts/model.mjs'));
    const root = project();
    await expect(replaceBrief(root, 'Wiki/guide.md', '# Guide\n', '# Other\n')).rejects.toThrow(/The answers were not saved\. .*read-only folder/);
    expect(readFileSync(join(root, 'Wiki/guide.md'), 'utf8')).toBe('# Guide\n');
  });

  it('[AC:readonly-git-case] close and wave-ctl see a changed page whose folder has another letter case; a changed link is not an edit there', async () => {
    const { readOnlyChange } = await import(join(runtime, 'config.mjs'));
    const root = project('tests:\n  gate: node -e 0\npaths:\n  readOnly: [wiki]\n');
    symlinkSync('Wiki/guide.md', join(root, 'AGENTS.md'));
    expect(readOnlyChange({ readOnly: ['Wiki'] }, 'AGENTS.md', root)).toBeNull();
    if (!existsSync(join(root, 'wiki'))) return;
    git(root, 'init', '-q', '-b', 'main');
    put(root, '.gitignore', '.joycraft/local/\n');
    git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init');
    expect(run(root, 'wave-ctl.mjs', ['init', '--slug', 'w1']).status).toBe(0);
    put(root, 'Wiki/guide.md', '# Edited\n');
    const receipt = JSON.parse(run(root, 'wave-ctl.mjs', ['verify', '--slug', 'w1']).stdout);
    expect(receipt.readOnly).toEqual(['Wiki/guide.md']);
    git(root, 'add', 'Wiki/guide.md');
    put(root, 'joycraft/features/title/brief.md', '# Title\n\n## Done when\n\n1. The title shows. not checked: demo\n\n- Look: not needed: no output\n');
    const closed = run(root, 'close.mjs', ['title', '-m', 'feat: title']);
    expect(closed.status).toBe(2);
    expect(closed.stderr).toMatch(/Wiki\/guide\.md is in wiki\/, a read-only folder/);
  });
});
