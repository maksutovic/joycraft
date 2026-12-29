import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The council runs outside model CLIs. These tests never start one: they check the
// config, the packet, the command lines and environments built for each host, the
// refusal without isolation, escalation, the tournament ranking and its page data.

const runtimeDir = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const councilPath = join(runtimeDir, 'council.mjs');
const configPath = join(runtimeDir, 'config.mjs');
const put = (file: string, body: string | Buffer) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };

const dirs: string[] = [];
const runs = '.joycraft/local/council';
afterEach(() => {
  // A run that no test cleaned names its temporary folder in the project's run.json.
  for (const dir of dirs) for (const id of existsSync(join(dir, runs)) ? readdirSync(join(dir, runs)) : []) {
    const file = join(dir, runs, id, 'run.json');
    const { tmp } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    if (basename(tmp ?? '').startsWith('joycraft-council-')) rmSync(tmp, { recursive: true, force: true });
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = (prefix: string) => { const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix))); dirs.push(dir); return dir; };

const COUNCIL_YAML = `council:
  members:
    - host: claude
      model: claude-opus-5-5
    - host: codex
    - agy
  stages:
    spec: always
    code: high-risk
  escalateAfterFailures: 2
  tournament:
    contestants: 4
    bracket: round-robin
`;

function project(yaml = COUNCIL_YAML) {
  const root = temp('jc-council-');
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root });
  put(join(root, 'AGENTS.md'), '# Rules\n- One global store, on purpose.\n');
  put(join(root, 'docs/context/design.md'), 'Layers are brute-forced, not cached.\n');
  put(join(root, 'docs/features/demo/brief.md'), '---\nfeature: demo\ndecisions: []\n---\n# Demo\n');
  put(join(root, 'docs/features/demo/specs/01-a.md'), '---\nstatus: todo\n---\n# Spec A\n');
  put(join(root, 'src/store.ts'), 'export const store = {};\n');
  put(join(root, 'docs/features/demo/specs/.joycraft-spec-queue.json'), JSON.stringify({ schemaVersion: 1, feature: 'demo', specs: [{ id: 1, file: '01-a.md', depends_on: [], status: 'todo', verification: { inputs: [
    { path: 'docs/features/demo/brief.md', kind: 'requirement' }, { path: 'docs/features/demo/specs/01-a.md', kind: 'requirement' },
    { path: 'src/store.ts', kind: 'code' }, { path: 'tests/store.test.ts', kind: 'check', state: 'absent' }], criteria: [] } }] }));
  if (yaml) put(join(root, 'joycraft.yaml'), yaml);
  return root;
}

/** A PATH holding fake CLIs that only exit; nothing real is ever started. */
function fakeBin() {
  const bin = temp('jc-council-bin-');
  for (const name of ['claude', 'codex', 'agy', 'pi', 'omp', 'opencode', 'copilot']) {
    put(join(bin, name), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}

const queue = 'docs/features/demo/specs/.joycraft-spec-queue.json';
const darwin = { platform: 'darwin', exists: () => true, probe: () => true };

describe('council config', () => {
  it('is off by default and parses members, stages, escalation and tournament', async () => {
    const { readConfig } = await import(configPath);
    expect(readConfig(project(''))?.council).toEqual({ members: [], stages: { spec: 'off', code: 'off', ui: 'off' }, seats: { spec: 'all', code: 'all', ui: 'all' }, escalateAfterFailures: 2,
      tournament: { contestants: 3, bracket: 'single', judge: 'council-then-user' }, saved: {}, limits: { maxMembers: 5, timeout: 900, packetKB: 1024 } });
    const council = readConfig(project()).council;
    expect(council.members).toEqual([{ host: 'claude', model: 'claude-opus-5-5' }, { host: 'codex' }, { host: 'agy' }]);
    expect(council.stages).toEqual({ spec: 'always', code: 'high-risk', ui: 'off' });
    expect(council.escalateAfterFailures).toBe(2);
    expect(council.tournament).toEqual({ contestants: 4, bracket: 'round-robin', judge: 'council-then-user' });
  });

  it.each([
    ['council:\n  members:\n    - host: grok\n', /council.members item 1.host must be one of claude, codex/],
    ['council:\n  members:\n    - claude\n    - claude\n', /has claude twice/],
    ['council:\n  stages:\n    spec: sometimes\n', /council.stages.spec must be one of off, high-risk, always/],
    ['council:\n  stages:\n    code: always\n', /turns on code but council.members is empty/],
    ['council:\n  tournament:\n    bracket: swiss\n', /council.tournament.bracket must be one of single, round-robin/],
    ['council:\n  tournament:\n    contestants: 12\n', /contestants must be a whole number from 2 to 8/],
    ['council:\n  tournament:\n    judge: crowd\n', /judge must be one of council-then-user, user, council/],
    ['council:\n  seats: some\n', /council.seats.spec must be one of all, native/],
    ['council:\n  seats:\n    build: native\n', /unknown stage council.seats.build/],
    ['council:\n  quorum: 2\n', /unknown setting council.quorum/],
    ['council:\n  members:\n    - host: codex\n      token: x\n', /unknown setting council.members item 1.token/],
    ['council:\n  members:\n    - host: codex\n      effort: huge\n', /item 1.effort must be one of low, medium, high, xhigh, max/],
    ['council:\n  members:\n    - host: codex\n      name: ..\n', /item 1.name may use only/],
    ['council:\n  members:\n    - agy\n    - antigravity\n', /has agy twice/],
    ['council:\n  limits:\n    maxMembers: 1\n  members:\n    - claude\n    - codex\n', /maxMembers is 1/],
  ])('refuses %j with a clear error', (yaml, message) => {
    const root = project(yaml);
    const result = spawnSync(process.execPath, [configPath, '--root', root], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(message);
  });

  it('turns escalation off with 0 or off', async () => {
    const { readConfig } = await import(configPath);
    expect(readConfig(project('council:\n  members:\n    - codex\n  escalateAfterFailures: off\n')).council.escalateAfterFailures).toBe(0);
  });
});

describe('saved councils', () => {
  const SAVED = `${COUNCIL_YAML}  saved:
    release-panel:
      about: Three reviewers look for what breaks
      stage: code
      question: Find what fails for a person who updates.
      members:
        - codex
        - host: claude
          model: claude-opus-5-6
          effort: high
          name: skeptic
    ui-cup:
      stage: ui
      contestants: 5
      bracket: single
      judge: user
`;
  const setup = (yaml = SAVED) => { const root = project(yaml); put(join(root, 'fresh.ts'), 'export {};\n'); return root; };

  it('[AC:saved-council] reads them, and lists each with a readable line per member', async () => {
    const { savedCouncils } = await import(councilPath);
    expect(savedCouncils(setup())).toEqual({ councils: [
      { name: 'release-panel', stage: 'code', about: 'Three reviewers look for what breaks', question: 'Find what fails for a person who updates.', members: ['codex', 'skeptic, claude-opus-5-6, high effort'] },
      { name: 'ui-cup', stage: 'ui', contestants: 5, bracket: 'single', judge: 'user', members: ['claude-claude-opus-5-5, claude-opus-5-5', 'codex', 'agy'] },
    ] });
    const listed = spawnSync(process.execPath, [councilPath, 'saved'], { cwd: project(''), encoding: 'utf8' });
    expect([listed.status, JSON.parse(listed.stdout)]).toEqual([0, { councils: [] }]);
  });

  it.each([
    ['    a b: x\n', /council\.saved|line/],
    ['    one:\n      about: x\n', /council\.saved\.one\.stage must be one of spec, code, ui, build/],
    ['    _one:\n      stage: code\n', /starts with a letter or digit/],
    ['    one:\n      stage: code\n      members: []\n', /council\.saved\.one\.members is empty; add members, or remove the line/],
    ['    one:\n      stage: code\n      rounds: 2\n', /unknown setting council\.saved\.one\.rounds/],
    ['    one:\n      stage: ui\n      contestants: 9\n', /council\.saved\.one\.contestants must be a whole number/],
    ['    one:\n      stage: code\n      members:\n        - grok\n', /council\.saved\.one\.members item 1 names "grok", which is not in council\.members \(.*codex.*\) and not a host/],
    ['    one:\n      stage: code\n      judge: user\n', /council\.saved\.one\.judge works only with stage ui or build/],
  ])('[AC:saved-council] refuses %j and names the setting', async (body, message) => {
    const { readConfig } = await import(configPath);
    expect(() => readConfig(project(`${COUNCIL_YAML}  saved:\n${body}`))).toThrow(message);
  });

  it('[AC:saved-council] needs a member somewhere, except to build', async () => {
    const { readConfig } = await import(configPath);
    expect(() => readConfig(project('council:\n  saved:\n    one:\n      stage: code\n'))).toThrow(/council\.saved\.one has no members/);
    expect(readConfig(project('council:\n  saved:\n    one:\n      stage: build\n')).council.saved).toEqual({ one: { stage: 'build' } });
  });

  it('[AC:saved-council] prepare uses the saved values, a flag wins, and both questions reach the members', async () => {
    const { prepare } = await import(councilPath);
    const root = setup();
    const env = { PATH: fakeBin() };
    const run = (more: object) => prepare({ root, files: ['src/store.ts'], host: 'claude', env, ...darwin, ...more });
    const saved = run({ saved: 'release-panel', question: 'This time only the installer.' });
    expect([saved.stage, saved.members.map((member: any) => [member.name, member.runAs])]).toEqual(['code', [['codex', 'cli'], ['skeptic', 'subagent']]]);
    const task = readFileSync(join(root, saved.runDir, 'TASK.md'), 'utf8');
    expect(task).toContain('Find what fails for a person who updates.');
    expect(task).toContain('This time only the installer.');
    const cup = run({ saved: 'ui-cup', contestants: '3', bracket: undefined, members: [], contestantArgs: ['A=src'] });
    expect(JSON.parse(readFileSync(join(root, cup.runDir, 'run.json'), 'utf8')).tournament).toEqual({ contestants: 3, bracket: 'single', judge: 'user' });
    expect(run({ saved: 'release-panel', members: ['skeptic'] }).members.length).toBe(1);
    // --members reaches past the saved members to everyone in council.members.
    expect(run({ saved: 'release-panel', members: ['agy'] }).members.map((member: any) => member.name)).toEqual(['agy']);
    // A word means the saved member before one of the same name or host in council.members.
    const strong = setup(COUNCIL_YAML + '  saved:\n    deep:\n      stage: code\n      members:\n        - host: codex\n          model: strong-model\n          effort: high\n');
    expect(prepare({ root: strong, files: ['src/store.ts'], host: 'claude', env, ...darwin, saved: 'deep', members: ['codex'] }).members.map((member: any) => member.model)).toEqual(['strong-model']);
    expect(() => run({ saved: 'release-panel', members: ['nobody'] })).toThrow(/members: codex, skeptic, claude-claude-opus-5-5, agy\)/);
    expect(() => run({ saved: 'nope' })).toThrow('No saved council nope; saved councils: release-panel, ui-cup');
    const cli = spawnSync(process.execPath, [councilPath, 'prepare', '--saved', 'release-panel', '--host', 'claude', '--members', 'skeptic', '--files', 'src/store.ts'], { cwd: root, encoding: 'utf8' });
    expect(JSON.parse(cli.stdout).stage, cli.stderr).toBe('code');
  });

  it('[AC:saved-council] a diff is enough to review, and words are enough to build from', async () => {
    const { prepare } = await import(councilPath);
    const root = setup(`${SAVED}    page-cup:\n      stage: build\n      contestants: 2\n      members:\n        - host: claude\n`);
    for (const args of [['add', '-Af'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'base']]) execFileSync('git', args, { cwd: root });
    const run = (more: object) => prepare({ root, host: 'claude', env: { PATH: fakeBin() }, ...darwin, ...more });
    expect(() => run({ saved: 'release-panel', diffBase: 'HEAD' })).toThrow(/Nothing to review: no committed or tracked file changed since HEAD/);
    put(join(root, 'src/store.ts'), 'export const changed = true;\n');
    expect(run({ saved: 'release-panel', diffBase: 'HEAD' }).changed).toEqual(['src/store.ts']);
    expect(() => run({ saved: 'release-panel' })).toThrow(/Nothing to review: pass --queue, --files, --diff or --contestant/);
    expect(() => run({ saved: 'page-cup' })).toThrow(/Nothing to build from/);
    const cup = run({ saved: 'page-cup', question: 'A settings page.' });
    expect(cup.members.length).toBe(2);
    const task = readFileSync(join(root, cup.runDir, 'TASK.md'), 'utf8');
    expect(task).toContain('A settings page.');
    expect(task).not.toContain('- INPUTS/');
    // A review of a diff alone names no INPUTS folder, and versions alone need no change.
    writeFileSync(join(root, 'src/store.ts'), 'export const changed = 1;\n');
    const review = run({ saved: 'release-panel', diffBase: 'HEAD' });
    expect(readFileSync(join(root, review.runDir, 'TASK.md'), 'utf8')).not.toContain('- INPUTS/');
    execFileSync('git', ['checkout', '-q', '--', 'src/store.ts'], { cwd: root });
    expect(run({ stage: 'code', contestantArgs: ['A=src'], diffBase: 'HEAD' }).files).toContain('changes.diff');
    // A change that the council may not see is named, not called "no change".
    execFileSync('git', ['checkout', '-q', '--', 'src/store.ts'], { cwd: root });
    put(join(root, '.env'), 'A=1\n');
    for (const args of [['add', '-Af'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'env']]) execFileSync('git', args, { cwd: root });
    put(join(root, '.env'), 'A=2\n');
    expect(() => run({ saved: 'release-panel', diffBase: 'HEAD' })).toThrow(/the only tracked change since HEAD is in \.env/);
  });

  it('[AC:saved-council] council.md says when to save one and how to start it', () => {
    const page = readFileSync(join(runtimeDir, '../references/council.md'), 'utf8');
    for (const word of ['council.saved', '--saved <name>', 'save this panel']) expect(page).toContain(word);
  });
});

describe('council install', () => {
  it('imports only runtime files every host installs (wave-ctl.mjs ships only to Antigravity)', () => {
    for (const file of ['council.mjs', 'council-config.mjs']) expect(readFileSync(join(runtimeDir, file), 'utf8')).not.toMatch(/from '\.\/wave-ctl\.mjs'/);
  });
});

describe('native members: the app the council runs in', () => {
  const seats = 'council:\n  members:\n    - host: claude\n      model: claude-x\n    - host: codex\n      model: gpt-x\n    - host: agy\n      model: gemini-x\n  seats:\n    spec: native\n    code: native\n';
  async function plan(yaml: string, options: Record<string, unknown>) {
    const { prepare } = await import(councilPath);
    const root = project(yaml);
    const result = prepare({ root, stage: 'code', files: ['src/store.ts'], env: { PATH: fakeBin() }, ...darwin, ...options });
    dirs.push(JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8')).tmp);
    return result;
  }
  const who = (result: { members: { name: string; host: string; model?: string; runAs: string }[] }) => result.members.map(member => [member.host, member.model, member.runAs]);

  it.each([['claude', 'claude', 'claude-x'], ['codex', 'codex', 'gpt-x'], ['antigravity', 'agy', 'gemini-x']])('[AC:native-seats] in %s, only its own configured model reviews', async (host, name, model) => {
    for (const stage of ['spec', 'code']) expect(who(await plan(seats, { host, stage }))).toEqual([[name, model, 'subagent']]);
  });

  it('[AC:native-seats] all three stay available: for a UI tournament, and when the person names them', async () => {
    const hosts = (result: { members: { host: string }[] }) => result.members.map(member => member.host);
    expect(hosts(await plan(seats, { host: 'agy', stage: 'build' }))).toEqual(['claude', 'codex', 'agy']);
    expect(who(await plan(seats, { host: 'agy', members: ['claude', 'codex', 'agy'] }))).toEqual([['claude', 'claude-x', 'cli'], ['codex', 'gpt-x', 'cli'], ['agy', 'gemini-x', 'subagent']]);
  });

  it('[AC:native-seats] an app with no member of its own still reviews, on its current model', async () => {
    const result = await plan(seats, { host: 'pi' });
    expect(who(result)).toEqual([['pi', undefined, 'subagent']]);
    expect(result.plan[0]).toMatch(/^pi: a subagent of the agent you are in, model not set \(that agent's current one\)/);
    expect(result.next.join('\n')).toContain('Subagent pi (your own current model, not a smaller one): work in');
  });

  it('[AC:native-council] works with no council settings: three subagents of the app, with a report each', async () => {
    const result = await plan('', { host: 'antigravity' });
    expect(result.members).toMatchObject(['agy', 'agy-2', 'agy-3'].map(name => ({ name, host: 'agy', runAs: 'subagent' })));
    expect(new Set(result.members.map((member: { report: string }) => member.report)).size).toBe(3);
    expect(result.next.join('\n')).not.toMatch(/council.mjs run/);
  });

  it('[AC:native-council] takes any number by name, each on the model that members gives the app', async () => {
    expect(who(await plan(seats, { host: 'codex', members: ['native', 'native'] }))).toEqual([['codex', 'gpt-x', 'subagent'], ['codex', 'gpt-x', 'subagent']]);
    expect(who(await plan('', { host: 'codex', members: ['codex'] }))).toEqual([['codex', undefined, 'subagent']]);
    await expect(plan('', { host: 'codex', members: ['claude'] })).rejects.toThrow(/claude is not a council member/);
    await expect(plan('', { members: ['native'] })).rejects.toThrow(/name it with --host/);
  });

  it('[AC:native-council] a native member in the list is one seat: never the same app twice', async () => {
    const yaml = 'council:\n  members: [native, codex]\n';
    expect(who(await plan(yaml, { host: 'codex' }))).toEqual([['codex', undefined, 'subagent']]);
    expect(who(await plan(yaml, { host: 'claude' }))).toEqual([['claude', undefined, 'subagent'], ['codex', undefined, 'cli']]);
  });

  it('[AC:native-seats] stages and saved councils need no member when their seat is native', async () => {
    const { readConfig } = await import(configPath);
    const { savedCouncils, stageCheck } = await import(councilPath);
    const yaml = 'council:\n  seats: native\n  stages:\n    code: always\n  saved:\n    quick:\n      stage: code\n';
    const root = project(yaml);
    expect(readConfig(root).council.seats).toEqual({ spec: 'native', code: 'native', ui: 'native' });
    expect(stageCheck({ root, stage: 'code' }).run).toBe(true);
    expect(savedCouncils(root).councils[0].members).toEqual(['the agent you are in']);
    expect(who(await plan(yaml, { host: 'claude', saved: 'quick', stage: undefined }))).toEqual([['claude', undefined, 'subagent']]);
  });

  it('[AC:native-seats] a native member keeps its model and effort when only native seats', async () => {
    const yaml = 'council:\n  members:\n    - host: native\n      effort: high\n    - codex\n  seats: native\n';
    expect((await plan(yaml, { host: 'claude' })).members).toMatchObject([{ host: 'claude', effort: 'high' }]);
    expect((await plan(yaml, { host: 'claude' })).members).toHaveLength(1);
  });

  it('[AC:native-host] the command finds its app by itself, and asks when two could be it', () => {
    const root = project('');
    const start = (env: Record<string, string>, ...more: string[]) => spawnSync(process.execPath, [councilPath, 'prepare', '--stage', 'code', '--files', 'src/store.ts', ...more], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH!, TMPDIR: tmpdir(), ...env } });
    const one = start({ ANTIGRAVITY_AGENT: '1' });
    expect(one.stderr).toBe('');
    expect(JSON.parse(one.stdout).members[0]).toMatchObject({ host: 'agy', runAs: 'subagent' });
    expect(start({ ANTIGRAVITY_AGENT: '1', CLAUDECODE: '1' }).stderr).toMatch(/More than one app could be running this \(claude, antigravity\): name yours with --host/);
    expect(JSON.parse(start({ ANTIGRAVITY_AGENT: '1', CLAUDECODE: '1' }, '--host', 'claude').stdout).members[0].host).toBe('claude');
  });
});

describe('council packets and runners', () => {
  it('copies the inputs and the project rules into a packet outside the project, and gives the own host to subagents', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const env = { PATH: fakeBin() };
    const result = prepare({ root, stage: 'spec', queuePath: queue, rules: ['docs/context/design.md'], host: 'claude', question: 'check the store rule', env, ...darwin });
    const run = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
    dirs.push(run.tmp);
    expect(run.tmp.startsWith(root)).toBe(false);
    expect(run.inputs).toEqual(['docs/features/demo/brief.md', 'docs/features/demo/specs/01-a.md', 'src/store.ts']);
    expect(run.rules).toEqual(['AGENTS.md', 'docs/context/design.md']);
    expect(result.members.map((member: { name: string; runAs: string }) => [member.name, member.runAs]))
      .toEqual([['claude-claude-opus-5-5', 'subagent'], ['codex', 'cli'], ['agy', 'cli']]);
    const work = join(run.tmp, 'work', 'codex');
    expect(readFileSync(join(work, 'RULES/docs/context/design.md'), 'utf8')).toContain('brute-forced');
    expect(readFileSync(join(work, 'INPUTS/src/store.ts'), 'utf8')).toContain('store');
    const task = readFileSync(join(work, 'TASK.md'), 'utf8');
    expect(task).toContain("project's OWN stated rules");
    expect(task).toContain('not against\ngeneral best practice');
    expect(task).toContain('The person asked: check the store rule');
    expect(result.next[0]).toMatch(/Before anything is sent, show the user the plan/);
    expect(result.next[1]).toBe(`node .joycraft/runtime/council.mjs run --run ${result.run}`);
    expect(result.next[2]).toContain('Subagent claude-claude-opus-5-5 (model claude-opus-5-5)');
  });

  it('refuses outside members without isolation and lets subagents stand in, saying why', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const result = prepare({ root, stage: 'spec', queuePath: queue, host: 'claude', env: { PATH: fakeBin() }, platform: 'win32', exists: () => false });
    dirs.push(JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8')).tmp);
    expect(result.isolation.ok).toBe(false);
    expect(result.members.every((member: { runAs: string }) => member.runAs === 'subagent')).toBe(true);
    expect(result.members[1].fallback).toMatch(/only on macOS.*cannot keep them away from your files, sign-ins and connectors; a subagent of claude stands in/);
    expect(result.next.some((line: string) => line.includes('council.mjs run'))).toBe(false);
  });

  it('never copies a secret or connector config, and removes a failed run', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    put(join(root, '.env'), 'TOKEN=x\n');
    put(join(root, '.mcp.json'), '{}');
    for (const file of ['.env', '.mcp.json']) {
      expect(() => prepare({ root, stage: 'code', files: [file], host: 'claude', env: { PATH: fakeBin() }, ...darwin })).toThrow(/secret or a connector config/);
    }
    expect(existsSync(join(root, '.joycraft/local/council')) ? readdirSync(join(root, '.joycraft/local/council')) : []).toEqual([]);
  });

  it('keeps the packet under packetKB', async () => {
    const { prepare } = await import(councilPath);
    const root = project('council:\n  members:\n    - codex\n  limits:\n    packetKB: 16\n');
    put(join(root, 'big.txt'), 'x'.repeat(40_000));
    expect(() => prepare({ root, stage: 'code', files: ['big.txt'], env: { PATH: fakeBin() }, ...darwin })).toThrow(/council.limits.packetKB is 16/);
  });
});

describe('council isolation per host', () => {
  const home = '/Users/someone';
  const base = { workdir: '/tmp/jc/work/m', scratch: '/tmp/jc/home/m', project: '/Users/someone/code/app', profilePath: '/tmp/jc/jail/m.sb', timeout: 600, home };
  const leaky = { HOME: home, PATH: '/usr/bin', OPENAI_API_KEY: 'sk-real', ANTHROPIC_API_KEY: 'sk-ant-real', SUPABASE_ACCESS_TOKEN: 'sbp_real', AWS_SECRET_ACCESS_KEY: 'real', GITHUB_TOKEN: 'ghp_real' };

  it('claude: read-only tools, no MCP servers, sandboxed, no real HOME or secret', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'claude', model: 'claude-opus-5-5', effort: 'high' }, cliPath: '/opt/bin/claude', env: leaky });
    expect(plan.argv.slice(0, 3)).toEqual(['/usr/bin/sandbox-exec', '-f', base.profilePath]);
    expect(plan.argv).toEqual(expect.arrayContaining(['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--model', 'claude-opus-5-5', '--effort', 'high']));
    expect(plan.argv[plan.argv.indexOf('--tools') + 1]).toBe('Read,Grep,Glob');
    expect(plan.argv[plan.argv.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(plan.argv[plan.argv.indexOf('--setting-sources') + 1]).toBe('project');
    expect(plan.env.HOME).toBe(base.scratch);
    for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY']) expect(plan.env).not.toHaveProperty(key);
    expect(plan.env.SUPABASE_ACCESS_TOKEN).toBe('council-invalid');
    expect(JSON.stringify(plan.env)).not.toContain('real');
    expect(plan.profile).toMatch(/\(deny process-exec\*\)\n\(allow process-exec\* \(literal "\/opt\/bin\/claude"\) \(literal "\/usr\/bin\/security"\)\)/);
    expect(plan.profile).toContain('login.keychain-db');
    // Only its own sign-in: not the rest of ~/.claude, the caches or the other host folders.
    expect(plan.profile).not.toMatch(/"\/Users\/someone\/\.claude"|Caches|\.gemini|Preferences/);
  });

  it('claude gets a fresh config folder; CLAUDE_CONFIG_DIR only names the sign-in to look up', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: { ...leaky, CLAUDE_CONFIG_DIR: `${home}/.claude-work` } });
    expect(plan.env).toMatchObject({ CLAUDE_CONFIG_DIR: `${base.scratch}/.claude`, CLAUDE_SECURESTORAGE_CONFIG_DIR: `${home}/.claude-work` });
    expect(plan.profile).not.toContain(`"${home}/.claude-work"`);
  });

  it('codex: its own read-only permission profile, no apps, plugins, hooks, web search or user config', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'codex', model: 'gpt-x', effort: 'xhigh' }, cliPath: '/opt/bin/codex', env: leaky, lastMessage: '/tmp/jc/out/last.md' });
    expect(plan.argv[0]).toBe('/opt/bin/codex');
    expect(plan.profile).toBeNull();
    const argv = plan.argv.join(' ');
    for (const flag of ['exec', '--ignore-user-config', '--ephemeral', '--disable apps', '--disable plugins', '--disable hooks', 'web_search="disabled"', 'permissions.council.network.enabled=false', '-C /tmp/jc/work/m', '-m gpt-x', 'model_reasoning_effort="xhigh"', '"/private/tmp"="deny"', '"/private/var/tmp"="deny"']) expect(argv).toContain(flag);
    expect(argv).toContain(`"${base.workdir}"="read"`);
    expect(argv).not.toMatch(/dangerously|danger-full-access/);
    expect(plan.env.CODEX_HOME).toBe(`${base.scratch}/.codex`);
    expect(plan.env.HOME).toBe(base.scratch);
    expect(plan.env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('agy: skips its own prompts only inside the sandbox, with every write and command tool denied', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'agy', effort: 'high' }, cliPath: '/opt/bin/agy', env: leaky });
    expect(plan.argv.slice(0, 3)).toEqual(['/usr/bin/sandbox-exec', '-f', base.profilePath]);
    expect(plan.argv).toEqual(expect.arrayContaining(['--dangerously-skip-permissions', '--sandbox', '--no-server', '--print-timeout', '600s', '--effort', 'high']));
    expect(JSON.parse(plan.argv[plan.argv.indexOf('--settings') + 1]).permissions.deny).toEqual(['command(*)', 'read_url(*)', 'mcp(*)', 'write_file(*)', 'edit_file(*)']);
    expect(plan.profile).not.toContain('Keychains');
    expect(plan.profile).not.toContain('/usr/bin/security');
  });

  it.each(['pi', 'omp', 'opencode', 'copilot'])('%s is refused as an outside member, and works as the host you are in', async host => {
    const { prepare } = await import(councilPath);
    const root = project(`council:\n  members:\n    - ${host}\n`);
    const options = { root, stage: 'code', files: ['src/store.ts'], env: { PATH: fakeBin() }, ...darwin };
    expect(() => prepare({ ...options, host: 'claude' })).toThrow(new RegExp(`${host} cannot join from outside: .*only claude, codex, agy run as outside members.*--members`));
    const own = prepare({ ...options, host });
    dirs.push(JSON.parse(readFileSync(join(root, own.runDir, 'run.json'), 'utf8')).tmp);
    expect(own.members[0].runAs).toBe('subagent');
  });

  it('[AC:r4-tmpdir] with an unusual TMPDIR, a member may not read the other members\' copies or another run', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, workdir: '/opt/ci/run/work/m', scratch: '/opt/ci/run/home/m', tmp: '/opt/ci/run', member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: leaky });
    const rules = plan.profile.split('\n').filter((line: string) => line.includes('file-read-data'));
    // The whole temp folder, so another council run in it stays unread too.
    expect(rules[0]).toMatch(/^\(deny .*\(subpath "\/opt\/ci"\)/);
    expect(rules[1]).toMatch(/^\(allow .*\(subpath "\/opt\/ci\/run\/work\/m"\)/);
  });

  it('a build contestant may write only the out folder of its copy', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: leaky, write: true });
    expect(plan.argv[plan.argv.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,Edit,Write');
    const writes = plan.profile.split('\n').filter((line: string) => line.startsWith('(allow file-write*')).join('\n');
    expect(writes).toContain(`(subpath "${base.workdir}/out")`);
    expect(writes).not.toContain(`(subpath "${base.workdir}")`);
  });

  it('escapes every path in a profile, and refuses one with a control character', async () => {
    const { sandboxProfile, quoted } = await import(councilPath);
    expect(sandboxProfile({ home, project: '/w/a"b\\c' })).toContain('(subpath "/w/a\\"b\\\\c")');
    expect(() => quoted('/w/a\nb')).toThrow(/control character. Rename that folder/);
  });

  it('the scratch home holds only the host sign-in and empty MCP configs', async () => {
    const { scratchHome } = await import(councilPath);
    const fakeHome = temp('jc-council-home-');
    put(join(fakeHome, '.gemini/antigravity-cli/antigravity-oauth-token'), 'x');
    put(join(fakeHome, '.gemini/antigravity-cli/history.db'), 'x');
    put(join(fakeHome, '.gemini/config/mcp_config.json'), '{"mcpServers":{"prod":{}}}');
    put(join(fakeHome, '.codex/auth.json'), '{}');
    put(join(fakeHome, '.codex/config.toml'), '[mcp_servers.prod]');
    put(join(fakeHome, '.ssh/id_rsa'), 'secret');
    const agy = scratchHome({ host: 'agy', dir: join(temp('jc-s-'), 'agy'), env: {}, home: fakeHome });
    // A private copy: the member cannot change the real sign-in, and its history stays out of the user's.
    expect(readdirSync(join(agy, '.gemini/antigravity-cli'))).toEqual(['antigravity-oauth-token']);
    expect(lstatSync(join(agy, '.gemini/antigravity-cli/antigravity-oauth-token')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(agy, '.gemini/config/mcp_config.json'), 'utf8')).toBe('{"mcpServers":{}}\n');
    expect(existsSync(join(agy, '.ssh'))).toBe(false);
    const codex = scratchHome({ host: 'codex', dir: join(temp('jc-s-'), 'codex'), env: {}, home: fakeHome });
    expect(readdirSync(join(codex, '.codex'))).toEqual(['auth.json']);
    expect(readlinkSync(join(codex, '.codex/auth.json'))).toBe(join(fakeHome, '.codex/auth.json'));
  });

  it('claude prefers a private .credentials.json copy with no keychain exposure, and never mounts writable Keychains', async () => {
    const { memberLaunch, sandboxProfile, scratchHome } = await import(councilPath);
    const fakeHome = temp('jc-council-claude-home-');
    put(join(fakeHome, 'Library/Keychains/login.keychain-db'), 'KEYS');
    put(join(fakeHome, 'Library/Keychains/other.keychain-db'), 'OTHER-KEYS');

    // Case 1: .credentials.json absent -> fallback links only login.keychain-db (never whole Library/Keychains) and grants read-only access only.
    const noCredsScratch = scratchHome({ host: 'claude', dir: join(temp('jc-s-'), 'claude-no-creds'), env: {}, home: fakeHome });
    expect(lstatSync(join(noCredsScratch, 'Library/Keychains')).isSymbolicLink()).toBe(false);
    expect(readdirSync(join(noCredsScratch, 'Library/Keychains'))).toEqual(['login.keychain-db']);
    expect(readlinkSync(join(noCredsScratch, 'Library/Keychains/login.keychain-db'))).toBe(join(fakeHome, 'Library/Keychains/login.keychain-db'));
    const fallbackPlan = memberLaunch({ ...base, home: fakeHome, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: leaky });
    expect(fallbackPlan.profile).toContain('(allow file-read-data (literal ');
    expect(fallbackPlan.profile).toContain('login.keychain-db');
    expect(fallbackPlan.profile).not.toMatch(/\(allow file-write\*[^)]*keychain/i);
    expect(sandboxProfile({ home: fakeHome, keychain: true })).not.toMatch(/\(allow file-write\*[^)]*keychain/i);

    // Case 2: .credentials.json present -> private copy inside scratch, zero Library/Keychains mount, zero keychain/security sandbox rules.
    put(join(fakeHome, '.claude/.credentials.json'), '{"claudeAiOauth":{"accessToken":"tok"}}');
    const withCredsScratch = scratchHome({ host: 'claude', dir: join(temp('jc-s-'), 'claude-creds'), env: {}, home: fakeHome });
    expect(lstatSync(join(withCredsScratch, '.claude/.credentials.json')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(withCredsScratch, '.claude/.credentials.json'), 'utf8')).toBe('{"claudeAiOauth":{"accessToken":"tok"}}');
    expect(existsSync(join(withCredsScratch, 'Library/Keychains'))).toBe(false);
    const credsPlan = memberLaunch({ ...base, home: fakeHome, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: leaky });
    expect(credsPlan.profile).not.toContain('login.keychain-db');
    expect(credsPlan.profile).not.toContain('Keychains');
    expect(credsPlan.profile).not.toContain('/usr/bin/security');
    expect(credsPlan.profile).not.toContain(join(fakeHome, '.claude/.credentials.json'));
  });
});

// Real sandbox-exec canaries. Skipped where macOS cannot start a sandbox (Linux, or a sandboxed host).
const canStart = process.platform === 'darwin' && spawnSync('/usr/bin/sandbox-exec', ['-p', '(version 1)(allow default)', '/usr/bin/true']).status === 0;

it.runIf(process.env.JOYCRAFT_REQUIRE_SANDBOX)('the sandbox starts on the machine that must test it', () => { expect(canStart).toBe(true); });

describe.runIf(canStart)('the member sandbox, for real', () => {
  async function jail(options: Record<string, unknown> = {}) {
    const { sandboxProfile } = await import(councilPath);
    const base = temp('jc-jail-');
    const [fakeHome, root, workdir, scratch] = ['home', 'project', 'work', 'scratch'].map(name => { mkdirSync(join(base, name)); return join(base, name); });
    put(join(fakeHome, '.ssh/id_fake'), 'PLANTED');
    put(join(fakeHome, 'Library/Keychains/login.keychain-db'), 'KEYS');
    put(join(root, 'code.ts'), 'PROJECT');
    put(join(base, 'other-member.md'), 'OTHER');
    put(join(workdir, 'TASK.md'), 'TASK');
    const profile = join(base, 'member.sb');
    const starts = [process.execPath, realpathSync(process.execPath)];
    writeFileSync(profile, sandboxProfile({ home: fakeHome, project: root, reads: [workdir, ...starts], writes: [scratch], starts, ...options }));
    const run = (code: string) => new Promise<string>(resolve => {
      const child = spawn('/usr/bin/sandbox-exec', ['-f', profile, process.execPath, '-e', `const fs = require('fs'), net = require('net'), cp = require('child_process'); const say = fn => { try { console.log('YES ' + fn()); } catch (e) { console.log('NO ' + e.code); } }; ${code}`], { cwd: workdir, env: { HOME: scratch, PATH: '/usr/bin:/bin' } });
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.stderr.on('data', chunk => { out += chunk; });
      child.on('close', () => resolve(out.trim()));
    });
    return { base, fakeHome, root, workdir, scratch, run };
  }
  const read = (file: string) => `say(() => fs.readFileSync(${JSON.stringify(file)}, 'utf8'));`;
  const write = (file: string) => `say(() => fs.writeFileSync(${JSON.stringify(file)}, 'x'));`;
  const connect = (target: unknown) => `net.connect(${JSON.stringify(target)}).on('connect', () => { console.log('YES'); process.exit(); }).on('error', e => { console.log('NO ' + e.code); process.exit(); });`;

  it('reads its own copy, and no home folder, project, other member or keychain', async () => {
    const { base, fakeHome, root, workdir, run } = await jail();
    expect(await run(read(join(workdir, 'TASK.md')))).toBe('YES TASK');
    for (const file of [join(fakeHome, '.ssh/id_fake'), join(root, 'code.ts'), join(base, 'other-member.md'), join(fakeHome, 'Library/Keychains/login.keychain-db')]) expect(await run(read(file)), file).toBe('NO EPERM');
    expect(await run(`say(() => fs.readdirSync(${JSON.stringify(homedir())}));`)).toBe('NO EPERM');
    const claude = await jail({ keychain: true });
    expect(await claude.run(read(join(claude.fakeHome, 'Library/Keychains/login.keychain-db')))).toBe('YES KEYS');
    expect(await claude.run(read(join(claude.fakeHome, '.ssh/id_fake')))).toBe('NO EPERM');
    // Keychain fallback is strictly read-only: login.keychain-db and lock files are never writable.
    expect(await claude.run(write(join(claude.fakeHome, 'Library/Keychains/login.keychain-db')))).toBe('NO EPERM');
    expect(await claude.run(write(join(claude.fakeHome, 'Library/Keychains/.flABCDEF')))).toBe('NO EPERM');
    expect(readFileSync(join(claude.fakeHome, 'Library/Keychains/login.keychain-db'), 'utf8')).toBe('KEYS');
  });

  it('writes its scratch folder and nothing else', async () => {
    const { base, fakeHome, root, workdir, scratch, run } = await jail();
    expect(await run(write(join(scratch, 'ok')))).toMatch(/^YES/);
    for (const file of [join(base, 'x'), join(fakeHome, 'x'), join(root, 'x'), join(workdir, 'x'), '/private/tmp/jc-council-canary', '/Users/Shared/jc-council-canary']) {
      expect(await run(write(file)), file).toBe('NO EPERM');
      expect(existsSync(file)).toBe(false);
    }
  });

  it('starts no other program', async () => {
    const { run } = await jail();
    for (const program of ['/bin/sh', '/usr/bin/open', '/usr/bin/security', '/usr/bin/git']) expect(await run(`say(() => cp.execFileSync(${JSON.stringify(program)}, ['--version']));`), program).toBe('NO EPERM');
  });

  it('reaches no Unix socket and no local port', async () => {
    const { base, run } = await jail({ listen: true });
    const socket = join(base, 's.sock');
    const listen = (target: unknown) => new Promise<ReturnType<typeof createServer>>(resolve => { const server = createServer(client => client.end()); server.listen(target as string, () => resolve(server)); });
    const servers = [await listen(socket), await listen({ port: 0, host: '127.0.0.1' })];
    try {
      expect(await run(connect({ path: socket }))).toBe('NO EPERM');
      expect(await run(connect({ port: (servers[1].address() as { port: number }).port, host: '127.0.0.1' }))).toBe('NO EPERM');
    } finally { for (const server of servers) server.close(); }
  });
});

describe('council secrets', () => {
  it('knows secret files, and lets templates and source files through', async () => {
    const { isSecret } = await import(councilPath);
    for (const file of ['.env', 'app/.env.production', '.envrc', '.dev.vars', '.git-credentials', 'infra/prod.tfvars', 'infra/prod.auto.tfvars.json', '.npmrc', '.mcp.json', 'config/credentials.json', 'config/credentials.yml.enc', '.aws/credentials', 'secrets.yaml', 'key.pem', 'id_ed25519', 'service-account.json']) expect(isSecret(file), file).toBe(true);
    for (const file of ['.env.example', 'app/.env.sample', 'prod.tfvars.example', 'src/auth/credentials.ts', 'src/secrets/index.ts', 'src/environment.ts', '.docker/Dockerfile']) expect(isSecret(file), file).toBe(false);
  });

  it('[AC:r4-names] the plan names every changed file whose content is in the diff', async () => {
    const { isSecret, prepare } = await import(councilPath);
    const root = project();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', ...args], { cwd: root });
    put(join(root, 'config/app.json'), '{"a":1}\n');
    git('add', '-Af'); git('commit', '-qm', 'base');
    put(join(root, 'config/app.json'), '{"a":2}\n');
    const result = prepare({ root, stage: 'code', files: ['src/store.ts'], diffBase: 'HEAD', env: { PATH: fakeBin() }, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8')).tmp);
    expect(result.changed).toEqual(['config/app.json']);
    expect(result.plan.join('\n')).toContain('config/app.json');
    for (const file of ['kubeconfig.yaml', 'helm/secrets.prod.yaml', 'secrets/db_password', 'deploy/deploy_key', 'android/key.properties', '.codex/auth.json', 'passwords.txt', 'rootkey.csv', '.yarnrc.yml', '.aws/config', 'wp-config.php', 'sa-key.json', 'appsettings.Production.json', 'auth.json', '.my.cnf']) expect(isSecret(file), file).toBe(true);
    for (const file of ['src/secrets/index.ts', 'src/passwords.ts', 'docs/secrets.md', 'gradle.properties', 'appsettings.json', 'application.yml', 'src/auth.ts', 'i18n/key.json']) expect(isSecret(file), file).toBe(false);
  });

  it('leaves every secret file out of --diff, renamed and deleted ones too, and names them', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', ...args], { cwd: root });
    const body = (tag: string) => Array.from({ length: 8 }, (_, i) => `${tag}_${i}=LEAK-${tag}-${i}`).join('\n') + '\n';
    for (const [file, tag] of [['.env.production', 'CHANGED'], ['.dev.vars', 'DELETED'], ['old.tfvars', 'RENAMED']]) put(join(root, file), body(tag));
    git('add', '-Af'); git('commit', '-qm', 'base');
    put(join(root, '.env.production'), `${body('CHANGED')}NEW=LEAK-NEW\n`);
    rmSync(join(root, '.dev.vars'));
    renameSync(join(root, 'old.tfvars'), join(root, 'settings.txt'));
    put(join(root, 'src/store.ts'), 'export const store = { visible: 1 };\n');
    put(join(root, '.env.example'), 'TOKEN=placeholder\n');
    git('add', '-Af');
    const result = prepare({ root, stage: 'code', files: ['src/store.ts'], diffBase: 'HEAD', host: 'claude', env: { PATH: fakeBin() }, ...darwin });
    const { tmp } = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
    dirs.push(tmp);
    const diff = readFileSync(join(tmp, 'work/codex/changes.diff'), 'utf8');
    expect(diff).toContain('visible: 1');
    expect(diff).toContain('TOKEN=placeholder');
    expect(diff).not.toContain('LEAK');
    expect(result.leftOut).toEqual(['.dev.vars', '.env.production', 'old.tfvars', 'settings.txt']);
    expect(readFileSync(join(tmp, 'work/codex/TASK.md'), 'utf8')).toContain('Left out of the packet because they may hold secrets: .dev.vars');
  });

  it('[AC:r5-left-out] a file with a secret-looking name is left out and named, and the council goes on; alone, it stops', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const held = ['public/locales/en/auth.json', 'public/locales/en/forgot-password.json'];
    for (const file of held) put(join(root, file), '{"title":"HELD"}\n');
    put(join(root, 'public/locales/en/home.json'), '{"title":"Home"}\n');
    const options = { root, stage: 'code', host: 'claude', env: { PATH: `${fakeBin()}:${process.env.PATH}` }, ...darwin };
    for (const files of [['src/store.ts', ...held], ['src/store.ts', 'public']]) {
      const result = prepare({ ...options, files });
      const { tmp } = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
      dirs.push(tmp);
      expect(result.leftOut).toEqual(held);
      expect(result.plan.join('\n')).toContain(`Left out, because the name looks like a secret or a connector config: ${held.join(', ')}.`);
      expect(readFileSync(join(tmp, 'packet/TASK.md'), 'utf8')).toContain(`Left out of the packet because they may hold secrets: ${held.join(', ')}.`);
      expect(result.files).toContain('INPUTS/src/store.ts');
      expect(readdirSync(tmp, { recursive: true }).map(String).filter(file => /auth\.json|forgot-password/.test(file) && file.includes('INPUTS'))).toEqual([]);
    }
    expect(() => prepare({ ...options, files: held })).toThrow(/Nothing to review: .*auth\.json.* looks like a secret/);
  });

  it('[AC:r3-secrets] knows the other common secret names, and lets ordinary files through', async () => {
    const { isSecret } = await import(councilPath);
    for (const file of ['deploy/prod.env', 'app.env', 'docker/db.env', '.env-prod', '.env_local', 'env.production', '.flaskenv', '.cursor/mcp.json', '.vscode/mcp.json', '.codex/config.toml', 'secrets/stripe.txt', 'config/secrets/db.yml',
      'kubeconfig', 'prod.kubeconfig', 'local.settings.json', '.claude/settings.local.json', 'gcp-service-account-prod.json', 'firebase-adminsdk-x1.json', 'app-firebase-adminsdk-x1.json', 'team.kdbx', '_netrc', '.vault-token', '.vault_pass']) expect(isSecret(file), file).toBe(true);
    for (const file of ['tokens.json', 'design/tokens.json', 'src/env.ts', 'src/env.d.ts', 'src/secrets/index.ts', 'docs/secrets.md', '.claude/settings.json', 'src/environment.json', 'config.toml', 'src/mcp.ts', 'deploy/prod.env.example']) expect(isSecret(file), file).toBe(false);
  });

  it('[AC:r3-diff] a submodule diff stays short, and new untracked files are named in the plan and the task', async () => {
    const { prepare, safeDiff } = await import(councilPath);
    const root = project();
    const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.t', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'pipe' });
    const lib = temp('jc-council-lib-');
    git(lib, 'init', '-q'); put(join(lib, '.env'), 'A=1\n'); git(lib, 'add', '-Af'); git(lib, 'commit', '-qm', 'one');
    git(root, 'submodule', '--quiet', 'add', lib, 'lib'); git(root, 'add', '-A'); git(root, 'commit', '-qm', 'base');
    git(root, 'config', 'diff.submodule', 'diff');
    put(join(root, 'lib/.env'), 'A=LEAK\n'); git(join(root, 'lib'), 'commit', '-qam', 'two');
    put(join(root, 'src/new.ts'), 'x\n'); put(join(root, 'src/given.ts'), 'x\n');
    expect(safeDiff(root, 'HEAD').diff.toString()).toMatch(/Subproject commit/);
    expect(safeDiff(root, 'HEAD').diff.toString()).not.toContain('LEAK');
    const result = prepare({ root, stage: 'code', files: ['src/given.ts'], diffBase: 'HEAD', host: 'claude', env: { PATH: `${fakeBin()}:${process.env.PATH}` }, ...darwin });
    const { tmp } = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
    dirs.push(tmp);
    expect(result.plan.at(-1)).toMatch(/Not in the packet: 1 new file\(s\) that Git does not track yet: src\/new\.ts/);
    expect(readFileSync(join(tmp, 'packet/TASK.md'), 'utf8')).toContain('New files you do not have, because Git does not track them yet: src/new.ts.');
  });

  it('[AC:r3-folder] a folder in --files gives no ignored file, the result lists the packet, and its folder is private', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    put(join(root, '.gitignore'), '*.csv\n');
    put(join(root, 'src/dump.csv'), 'people\n');
    const options = { root, stage: 'code', host: 'claude', env: { PATH: fakeBin() }, ...darwin };
    const result = prepare({ ...options, files: ['src'] });
    const { tmp } = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
    dirs.push(tmp);
    expect(result.files).toEqual(['INPUTS/src/store.ts', 'RULES/AGENTS.md']);
    expect(existsSync(join(tmp, 'work/codex/INPUTS/src/dump.csv'))).toBe(false);
    if (process.platform !== 'win32') expect(lstatSync(tmp).mode & 0o777).toBe(0o700);
    put(join(root, 'raw/a.csv'), 'x\n');
    expect(() => prepare({ ...options, files: ['raw'] })).toThrow(/raw holds no file that Git tracks/);
  });

  it('refuses a --diff value that git would read as an option', async () => {
    const { prepare } = await import(councilPath);
    expect(() => prepare({ root: project(), stage: 'code', files: ['src/store.ts'], diffBase: '-O/etc/hosts', env: { PATH: fakeBin() }, ...darwin })).toThrow(/--diff takes a git revision/);
  });

  it('refuses a file behind a folder link that leaves the project', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const outside = temp('jc-council-out-');
    put(join(outside, 'a.txt'), 'x');
    symlinkSync(outside, join(root, 'linked'));
    expect(() => prepare({ root, stage: 'code', files: ['linked/a.txt'], env: { PATH: fakeBin() }, ...darwin })).toThrow(/leaves the project/);
  });
});

describe('council before and after a run', () => {
  const pass = 'ok\n```json\n{"verdict": "PASS", "summary": "s", "findings": []}\n```';
  async function three(answers: Record<string, unknown>, stage = 'code', extra: Record<string, unknown> = {}) {
    const council = await import(councilPath);
    const root = project('council:\n  members:\n    - host: claude\n      model: claude-opus-5-6\n      effort: high\n    - codex\n    - antigravity\n  tournament:\n    judge: council\n');
    const env = { PATH: fakeBin() };
    const prepared = council.prepare({ root, stage, files: ['src/store.ts'], env, ...darwin, ...extra });
    dirs.push(JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8')).tmp);
    council.recordConsent(root, prepared.run);
    await council.runCouncil({ root, id: prepared.run, env, home: temp('jc-council-realhome-'), launcher: async (plan: { cwd: string; out: string }) => {
      const answer = answers[plan.cwd.split('/').at(-1) as string] as { text?: string; code?: number; timedOut?: boolean };
      writeFileSync(plan.out, answer.text ?? '');
      return { code: answer.code ?? 0, timedOut: answer.timedOut ?? false, seconds: 1, stderr: '' };
    } });
    return { council, root, prepared, result: council.collect({ root, id: prepared.run }) };
  }

  it('the plan names each member: CLI, model, effort, how it runs and who gets the files', async () => {
    const { prepared } = await three({ 'claude-claude-opus-5-6': { text: pass }, codex: { text: pass }, agy: { text: pass } });
    expect(prepared.plan[0]).toMatch(/Claude Code CLI \(.*\/claude\), model claude-opus-5-6, effort high\. Runs on its own, isolated, on a copy\. The project files in the packet go to Anthropic\./);
    expect(prepared.plan[1]).toMatch(/Codex CLI .*model not set \(the default\).*go to OpenAI/);
    expect(prepared.plan[2]).toMatch(/Antigravity CLI .*go to Google/);
  });

  it('is unanimous only when every chosen member answered', async () => {
    const all = await three({ 'claude-claude-opus-5-6': { text: pass }, codex: { text: pass }, agy: { text: pass } });
    expect(all.result).toMatchObject({ councilVerdict: 'PASS', consensus: 'unanimous', headline: 'Council verdict: PASS (unanimous; 3 of 3 members answered: 3 PASS).' });
    // A member that failed or timed out does not count, even when it printed a PASS.
    const one = await three({ 'claude-claude-opus-5-6': { text: pass }, codex: { text: pass, code: 71 }, agy: { text: pass, timedOut: true } });
    expect(one.result).toMatchObject({ councilVerdict: 'INCOMPLETE', consensus: 'incomplete', missing: ['codex: failed (exit 71)', 'agy: timed out'],
      headline: 'Council verdict: INCOMPLETE (1 of 3 members answered: 1 PASS). No answer from codex: failed (exit 71); agy: timed out.' });
    expect(one.result.next[0]).toMatch(/ask: try again, or go on with 1 of 3/);
    expect(readFileSync(join(one.root, one.result.report), 'utf8').split('\n')[2]).toBe(`**${one.result.headline}**`);
    const empty = await three({ 'claude-claude-opus-5-6': { text: pass }, codex: { text: '' }, agy: { text: '```json\n{"verdict": "MAYBE"}\n```' } });
    expect(empty.result.missing).toEqual(['codex: returned nothing', 'agy: gave no verdict']);
  });

  it('bad scores do not crash collect, and no winner is picked without every member', async () => {
    const good = '```json\n{"scores": [{"contestant": "A", "score": 3}, {"contestant": "B", "score": 7}]}\n```';
    const { result, council, root, prepared } = await three({ 'claude-claude-opus-5-6': { text: good }, codex: { text: '```json\n{"scores": {"A": 9}, "findings": 3}\n```' }, agy: { text: '```json\n{"scores": [null, {"contestant": "A", "score": "high"}]}\n```' } },
      'ui', { contestantArgs: ['A=src/store.ts', 'B=AGENTS.md'] });
    expect(JSON.parse(readFileSync(join(root, prepared.runDir, 'council-report.json'), 'utf8')).ranking.map((item: { contestant: string }) => item.contestant)).toEqual(['B', 'A']);
    expect(result).toMatchObject({ winner: null, missing: ['codex: gave no score from 0 to 10 for A, B', 'agy: gave no score from 0 to 10 for A, B'] });
    const view = { root, id: prepared.run, brief: 'docs/features/demo/brief.md', decision: 'x', out: 'v.json' };
    council.tournamentView(view);
    expect(JSON.parse(readFileSync(join(root, 'v.json'), 'utf8')).summary).toBe(`You pick the winner. The council's ranking shows after your pick. ${result.headline}`);
    expect(result.headline).toBe('Council ui: INCOMPLETE (1 of 3 members answered). No answer from codex: gave no score from 0 to 10 for A, B; agy: gave no score from 0 to 10 for A, B.');
    expect(() => council.tournamentView({ ...view, recordWinner: true })).toThrow(/a member gave no answer/);
  });

  it('removes each scratch home, with its sign-in, after the run', async () => {
    const { root, prepared } = await three({ 'claude-claude-opus-5-6': { text: pass }, codex: { text: '' }, agy: { text: pass } });
    const { tmp } = JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8'));
    expect(existsSync(join(tmp, 'work'))).toBe(true);
    expect(readdirSync(join(tmp, 'home'))).toEqual([]);
  });

  it('detect starts the sandbox once; a sandboxed host gets subagents and the reason', async () => {
    const { detect, prepare } = await import(councilPath);
    const root = project();
    const env = { PATH: fakeBin() };
    const blocked = { ...darwin, probe: () => false };
    expect(detect({ root, env, ...darwin }).isolation.ok).toBe(true);
    // Setup offers no council that this machine cannot isolate.
    expect(detect({ root: project(''), env, host: 'claude', ...darwin }).ask).toBe(true);
    expect(detect({ root: project(''), env, host: 'claude', ...blocked }).ask).toBe(false);
    expect(detect({ root: project(''), env, host: 'claude', platform: 'linux' }).ask).toBe(false);
    expect(detect({ root, env, ...blocked }).isolation).toMatchObject({ ok: false, reason: expect.stringMatching(/did not start a sandbox here/) });
    const result = prepare({ root, stage: 'code', files: ['src/store.ts'], host: 'claude', env, ...blocked });
    dirs.push(JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8')).tmp);
    expect(result.members.map((member: { runAs: string }) => member.runAs)).toEqual(['subagent', 'subagent', 'subagent']);
  });

  it('takes antigravity for agy, as a host and as a member', async () => {
    const { detect, prepare } = await import(councilPath);
    const { readConfig } = await import(configPath);
    const root = project('council:\n  members:\n    - antigravity\n');
    expect(readConfig(root).council.members).toEqual([{ host: 'agy' }]);
    const bin = temp('jc-council-bin-');
    put(join(bin, 'agy'), '#!/bin/sh\n'); chmodSync(join(bin, 'agy'), 0o755);
    expect(detect({ root: project(''), env: { PATH: bin }, host: 'antigravity', ...darwin }).ask).toBe(false);
    const result = prepare({ root, stage: 'code', files: ['src/store.ts'], host: 'antigravity', members: ['antigravity'], env: { PATH: bin }, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8')).tmp);
    expect(result.members).toMatchObject([{ host: 'agy', runAs: 'subagent' }]);
  });

  it('prepares a build with no members and no --host, and with a CLAUDE.md linked to AGENTS.md', async () => {
    const { prepare } = await import(councilPath);
    const root = project('');
    symlinkSync('AGENTS.md', join(root, 'CLAUDE.md'));
    const result = prepare({ root, stage: 'build', files: ['src/store.ts'], contestants: '2', env: { PATH: fakeBin() }, ...darwin });
    const run = JSON.parse(readFileSync(join(root, result.runDir, 'run.json'), 'utf8'));
    dirs.push(run.tmp);
    expect(result.members.map((member: { runAs: string }) => member.runAs)).toEqual(['subagent', 'subagent']);
    expect(run.rules).toEqual(['AGENTS.md']);
  });

  it('a run id cannot leave the runs folder', async () => {
    const { loadRun } = await import(councilPath);
    expect(() => loadRun(project(), '..')).toThrow(/--run takes a run id/);
  });

  it.skipIf(process.platform === 'win32')('stops its members when the runner is stopped, and counts none of them', async () => {
    const { prepare, recordConsent, collect } = await import(councilPath);
    const root = project('council:\n  members:\n    - codex\n');
    const bin = temp('jc-council-bin-');
    const pidFile = join(bin, 'pid');
    put(join(bin, 'codex'), `#!/bin/sh\necho $$ > ${pidFile}\nsleep 60 & wait\n`); chmodSync(join(bin, 'codex'), 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: temp('jc-council-realhome-') };
    const prepared = prepare({ root, stage: 'code', files: ['src/store.ts'], env, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8')).tmp);
    recordConsent(root, prepared.run);
    const runner = spawn(process.execPath, [councilPath, 'run', '--run', prepared.run], { cwd: root, env, stdio: 'ignore' });
    const closed = new Promise<number | null>(resolve => { runner.on('close', resolve); });
    while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8').trim()) await new Promise(resolve => { setTimeout(resolve, 20); });
    const pid = Number(readFileSync(pidFile, 'utf8'));
    runner.kill('SIGTERM');
    expect(await closed).toBe(143);
    expect(() => process.kill(pid, 0)).toThrow();
    expect(collect({ root, id: prepared.run }).missing).toEqual(['codex: stopped']);
  });
});

describe('council run, collect and escalation', () => {
  it('asks before the first outside run, then launches each outside member with its jail', async () => {
    const { prepare, runCouncil, recordConsent, collect } = await import(councilPath);
    const root = project();
    const env = { PATH: fakeBin(), HOME: temp('jc-council-realhome-'), OPENAI_API_KEY: 'sk-real' };
    const prepared = prepare({ root, stage: 'spec', queuePath: queue, host: 'claude', env, ...darwin });
    const run = JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8'));
    dirs.push(run.tmp);
    await expect(runCouncil({ root, id: prepared.run, env, home: env.HOME, launcher: async () => ({ code: 0 }) })).rejects.toMatchObject({ exitCode: 3, message: expect.stringMatching(/Ask the user first/) });
    recordConsent(root, prepared.run);
    const launched: { argv: string[]; env: Record<string, string>; cwd: string }[] = [];
    const answers: Record<string, string> = {
      codex: 'Looks wrong.\n```json\n{"verdict": "FAIL", "summary": "s", "findings": [{"severity": "blocker", "where": "01-a.md", "issue": "adds a cache", "rule": "Layers are brute-forced"}]}\n```',
      agy: 'Fine.\n```json\n{"verdict": "PASS", "summary": "ok", "findings": []}\n```',
    };
    await runCouncil({ root, id: prepared.run, env, home: env.HOME, launcher: async (plan: { argv: string[]; env: Record<string, string>; cwd: string; out: string }) => {
      launched.push(plan);
      writeFileSync(plan.out, answers[plan.cwd.split('/').at(-1) as string]);
      return { code: 0, seconds: 1 };
    } });
    expect(launched.map(plan => plan.cwd.split('/').at(-1)).sort()).toEqual(['agy', 'codex']);
    for (const plan of launched) {
      expect(plan.env.HOME).not.toBe(env.HOME);
      expect(plan.env).not.toHaveProperty('OPENAI_API_KEY');
      expect(plan.cwd.startsWith(root)).toBe(false);
    }
    expect(launched.find(plan => plan.cwd.endsWith('agy'))?.argv[0]).toBe('/usr/bin/sandbox-exec');
    put(join(root, run.members[0].report), 'Agree with codex.\n```json\n{"verdict": "FAIL", "summary": "cache", "findings": []}\n```');
    const result = collect({ root, id: prepared.run });
    expect(result).toMatchObject({ councilVerdict: 'FAIL', consensus: 'majority', missing: [] });
    const report = JSON.parse(readFileSync(join(root, result.json), 'utf8'));
    expect(report.disagreements.join('\n')).toMatch(/Verdicts differ/);
    expect(report.disagreements.join('\n')).toMatch(/codex sees a blocker \(01-a.md: adds a cache\) that agy passed/);
    expect(readFileSync(join(root, result.report), 'utf8')).toContain('rule: Layers are brute-forced');
  });

  it('[AC:r3-consent] a yes counts for the vendors it named; a member of a new vendor is asked again', async () => {
    const { prepare, runCouncil, recordConsent, hasConsent } = await import(councilPath);
    const root = project('council:\n  members:\n    - claude\n    - codex\n');
    const env = { PATH: fakeBin() };
    // The user is asked about Claude only: codex is in joycraft.yaml, but not in this run.
    const one = prepare({ root, stage: 'code', files: ['src/store.ts'], members: ['claude'], env, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, one.runDir, 'run.json'), 'utf8')).tmp);
    const command = `node .joycraft/runtime/council.mjs consent --yes --run ${one.run}`;
    await expect(runCouncil({ root, id: one.run, env })).rejects.toMatchObject({ exitCode: 3, message: expect.stringContaining(command) });
    // Without the run, nobody was named, so nothing is recorded.
    expect(() => recordConsent(root)).toThrow(/name the run: consent --yes --run <id>/);
    expect(hasConsent(root, [{ host: 'claude' }])).toBe(false);
    expect(recordConsent(root, one.run)).toEqual(['Anthropic']);
    expect(hasConsent(root)).toBe(false);
    const { run: id, runDir } = prepare({ root, stage: 'code', files: ['src/store.ts'], env, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, runDir, 'run.json'), 'utf8')).tmp);
    const started: string[] = [];
    const options = { root, id, env, home: temp('jc-council-realhome-'), launcher: async (plan: { cwd: string; out: string }) => { started.push(plan.cwd); writeFileSync(plan.out, ''); return { code: 0, seconds: 1 }; } };
    await expect(runCouncil(options)).rejects.toMatchObject({ exitCode: 3, message: expect.stringContaining('OpenAI') });
    expect(started).toEqual([]);
    expect(recordConsent(root, id)).toEqual(['Anthropic', 'OpenAI']);
    await runCouncil(options);
    expect(started).toHaveLength(2);
    // A yes from before vendors were stored names nobody.
    put(join(root, '.joycraft/local/council-consent.json'), '{"outsideRuns":true}');
    expect(hasConsent(root)).toBe(false);
  });

  it('escalates after council.escalateAfterFailures failed review rounds, and only with members', async () => {
    const { escalation } = await import(councilPath);
    const root = project();
    const report = (n: number, verdict: string) => put(join(root, `docs/features/demo/specs/review-${n}.report.json`), JSON.stringify({ verdict, createdAt: `2026-12-2${n}T00:00:00Z`,
      subject: { queuePath: queue, specId: 1, inputs: [{ path: 'src/store.ts', sha256: String(n).repeat(64) }] } }));
    report(1, 'FAIL');
    expect(escalation({ root, queuePath: queue, specId: '1' })).toMatchObject({ failures: 1, after: 2, escalate: false });
    report(2, 'PASS');
    report(3, 'FAIL');
    const second = escalation({ root, queuePath: queue, specId: '1' });
    expect(second).toMatchObject({ failures: 2, escalate: true });
    expect(second.then).toMatch(/prepare --stage code/);
    const none = project('');
    put(join(none, 'docs/features/demo/specs/review-1.report.json'), readFileSync(join(root, 'docs/features/demo/specs/review-1.report.json')));
    expect(escalation({ root: none, queuePath: queue, specId: '1' })).toMatchObject({ escalate: false, reason: 'no council members in joycraft.yaml' });
  });

  it('checks a stage: always, off, and high-risk by path', async () => {
    const { stageCheck } = await import(councilPath);
    const root = project();
    expect(stageCheck({ root, stage: 'spec', queuePath: queue })).toMatchObject({ run: true, mode: 'always' });
    expect(stageCheck({ root, stage: 'ui' })).toMatchObject({ run: false, reason: 'council.stages.ui is off' });
    expect(stageCheck({ root, stage: 'code', queuePath: queue, specId: '1' })).toMatchObject({ run: false });
    expect(stageCheck({ root, stage: 'code', paths: ['src/auth/session.ts'] })).toMatchObject({ run: true, reason: 'high-risk-path:src/auth/session.ts' });
  });
});

describe('UI tournaments', () => {
  it('ranks contestants by single elimination and by round robin', async () => {
    const { rankContestants } = await import(councilPath);
    const scores = [{ A: 6, B: 8, C: 5, D: 9 }, { A: 7, B: 9, C: 4, D: 6 }, { A: 5, B: 7, C: 8, D: 7 }];
    const single = rankContestants(scores, ['A', 'B', 'C', 'D'], 'single');
    expect(single.matches).toEqual([{ round: 1, a: 'A', b: 'B', winner: 'B' }, { round: 1, a: 'C', b: 'D', winner: 'D' }, { round: 2, a: 'B', b: 'D', winner: 'B' }]);
    expect(single.ranking.map((item: { contestant: string }) => item.contestant)).toEqual(['B', 'D', 'A', 'C']);
    const robin = rankContestants(scores, ['A', 'B', 'C', 'D'], 'round-robin');
    expect(robin.matches).toHaveLength(6);
    expect(robin.ranking[0]).toMatchObject({ contestant: 'B', wins: 3 });
  });

  it('builds the decision page view: renders side by side, the ranking, and the council pick', async () => {
    const { prepare, collect, tournamentView } = await import(councilPath);
    const { loadArtifact } = await import(join(runtimeDir, 'artifacts', 'model.mjs'));
    const root = project('council:\n  members:\n    - codex\n    - agy\n  tournament:\n    judge: council\n');
    for (const id of ['A', 'B', 'C']) put(join(root, `renders/${id}.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47, id.charCodeAt(0)]));
    put(join(root, 'docs/features/demo/brief.md'), `---\nfeature: demo\ndecisions: [${JSON.stringify({ id: 'home-layout', status: 'open', answer: null, question: 'Which layout?', options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }], affected: ['home-layout'] })}]\n---\n# Demo\n`);
    const prepared = prepare({ root, stage: 'ui', files: ['docs/features/demo/brief.md'], contestantArgs: ['A=renders/A.png', 'B=renders/B.png', 'C=renders/C.png'], bracket: 'single', host: 'claude', env: { PATH: fakeBin() }, ...darwin });
    const run = JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8'));
    dirs.push(run.tmp);
    expect(readdirSync(join(run.tmp, 'work/codex/contestants')).sort()).toEqual(['A', 'B', 'C']);
    expect(run.tournament).toEqual({ contestants: 3, bracket: 'single', judge: 'council' });
    const answer = (scores: number[]) => `\`\`\`json\n${JSON.stringify({ summary: 's', scores: ['A', 'B', 'C'].map((contestant, i) => ({ contestant, score: scores[i], reason: `r${contestant}` })) })}\n\`\`\``;
    put(join(root, run.members[0].report), answer([5, 9, 6]));
    put(join(root, run.members[1].report), answer([4, 8, 7]));
    expect(collect({ root, id: prepared.run })).toMatchObject({ ranking: ['B', 'C', 'A'], winner: 'B' });
    const yaml = existsSync(join(root, 'joycraft.yaml')) ? readFileSync(join(root, 'joycraft.yaml'), 'utf8') : '';
    writeFileSync(join(root, 'joycraft.yaml'), `${yaml}\npaths:\n  readOnly: [Wiki]\n`);
    mkdirSync(join(root, 'Wiki')); cpSync(join(root, 'docs/features/demo/brief.md'), join(root, 'Wiki/brief.md'));
    const pick = { root, id: prepared.run, decision: 'home-layout', recordWinner: true };
    expect(() => tournamentView({ ...pick, brief: 'docs/features/demo/brief.md', out: 'Wiki/view.json' })).toThrow(/Use another --out path\. .*read-only folder/);
    expect(() => tournamentView({ ...pick, brief: 'Wiki/brief.md', out: 'view.json' })).toThrow(/The winner was not recorded\. .*read-only folder/);
    expect(existsSync(join(root, 'Wiki/view.json')) || existsSync(join(root, 'view.json'))).toBe(false);
    const result = tournamentView({ root, id: prepared.run, brief: 'docs/features/demo/brief.md', decision: 'home-layout', out: 'docs/features/demo/tournament.json', recordWinner: true });
    expect(result.recorded).toBe('B');
    const view = JSON.parse(readFileSync(join(root, 'docs/features/demo/tournament.json'), 'utf8'));
    expect(view.summary).toMatch(/Council ranking \(single\): 1\. B, 2\. C, 3\. A\. The council picked B\./);
    expect(view.comparisons[0].images.map((image: { label: string }) => image.label)).toEqual(['A — #3', 'B — #1', 'C — #2']);
    expect(readFileSync(join(root, 'docs/features/demo/brief.md'), 'utf8')).toMatch(/"answer": "B"/);
    // The artifact engine accepts the view as it is.
    const { model } = await loadArtifact({ root, brief: 'docs/features/demo/brief.md', view: 'docs/features/demo/tournament.json' });
    expect(model.comparisons[0].images).toHaveLength(3);
    expect(model.questions.map((question: { id: string }) => question.id)).toEqual(['home-layout']);
  });

  it('hides the council\'s places, scores and favorite until the user has picked', async () => {
    const { prepare, collect, tournamentView } = await import(councilPath);
    const root = project('council:\n  members:\n    - codex\n');
    for (const id of ['A', 'B']) put(join(root, `renders/${id}.png`), Buffer.from([1, 2, 3]));
    const prepared = prepare({ root, stage: 'ui', files: ['docs/features/demo/brief.md'], contestantArgs: ['A=renders/A.png', 'B=renders/B.png'], env: { PATH: fakeBin() }, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8')).tmp);
    put(join(root, `${prepared.runDir}/members/codex.md`), '```json\n{"scores": [{"contestant": "A", "score": 3}, {"contestant": "B", "score": 7}]}\n```');
    const collected = collect({ root, id: prepared.run });
    expect(collected).not.toHaveProperty('ranking');
    expect(collected.headline).toBe('Council ui: complete (1 of 1 member answered).');
    expect(collected).toMatchObject({ winner: null, next: [expect.stringMatching(/^The user picks first\..*name no place, score or favorite/)] });
    const brief = 'docs/features/demo/brief.md';
    const view = () => { const result = tournamentView({ root, id: prepared.run, brief, decision: 'pick', out: 'view.json' }); return { result, page: JSON.parse(readFileSync(join(root, 'view.json'), 'utf8')) }; };
    const plain = [['A', undefined], ['B', undefined]];
    const labels = (page: { comparisons: { images: { label: string; caption?: string }[] }[] }) => page.comparisons[0].images.map(image => [image.label, image.caption]);
    const first = view();
    expect(first.result.addDecision.options).toEqual([{ value: 'A', label: 'Version A' }, { value: 'B', label: 'Version B' }]);
    expect(first.page.summary).toBe("You pick the winner. The council's ranking shows after your pick.");
    expect(labels(first.page)).toEqual(plain);
    // The question is open in the brief: still hidden. Answered: the ranking shows.
    const decide = (answer: string | null) => put(join(root, brief), `---\nfeature: demo\ndecisions: [${JSON.stringify({ ...first.result.addDecision, status: answer ? 'clarified' : 'open', answer })}]\n---\n# Demo\n`);
    decide(null);
    expect(labels(view().page)).toEqual(plain);
    decide('A');
    expect(view().page.summary).toMatch(/^Council ranking \(.+\): 1\. B, 2\. A\.$/);
    expect(labels(view().page)[1]).toEqual(['B — #1', expect.stringMatching(/^codex: 7\/10/)]);
  });

  it('a build stage gives each member a contestant in turn', async () => {
    const { prepare } = await import(councilPath);
    const root = project();
    const prepared = prepare({ root, stage: 'build', files: ['docs/features/demo/brief.md'], contestants: '4', host: 'claude', env: { PATH: fakeBin() }, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8')).tmp);
    expect(prepared.members.map((member: { name: string; runAs: string }) => `${member.name}:${member.runAs}`))
      .toEqual(['A-claude-claude-opus-5-5:subagent', 'B-codex:cli', 'C-agy:cli', 'D-claude-claude-opus-5-5:subagent']);
  });
});

describe('the codex judge command line', () => {
  it('puts the prompt before the images, so `-i` cannot take it as an image', async () => {
    const { memberArgv } = await import(councilPath);
    const argv: string[] = memberArgv({ host: 'codex', workdir: '/w', lastMessage: '/w/last.txt', images: ['/w/a.png', '/w/b.png'] });
    const prompt = argv.findIndex(arg => arg.startsWith('Read TASK.md'));
    expect(prompt).toBeGreaterThan(0);
    expect(argv.slice(prompt + 1)).toEqual(['-i', '/w/a.png', '-i', '/w/b.png']);
    expect(argv.slice(0, prompt)).not.toContain('-i');
    const plain: string[] = memberArgv({ host: 'codex', workdir: '/w' });
    expect(plain.at(-1)).toMatch(/^Read TASK\.md/);
  });
});
