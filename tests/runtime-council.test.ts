import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The council runs outside model CLIs. These tests never start one: they check the
// config, the packet, the command lines and environments built for each host, the
// refusal without isolation, escalation, the tournament ranking and its page data.

const runtimeDir = join(__dirname, '..', 'payload', '.joycraft', 'runtime');
const councilPath = join(runtimeDir, 'council.mjs');
const configPath = join(runtimeDir, 'config.mjs');
const put = (file: string, body: string | Buffer) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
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
const darwin = { platform: 'darwin', exists: () => true };

describe('council config', () => {
  it('is off by default and parses members, stages, escalation and tournament', async () => {
    const { readConfig } = await import(configPath);
    expect(readConfig(project(''))?.council).toEqual({ members: [], stages: { spec: 'off', code: 'off', ui: 'off' }, escalateAfterFailures: 2,
      tournament: { contestants: 3, bracket: 'single', judge: 'council-then-user' }, limits: { maxMembers: 5, timeout: 900, packetKB: 1024 } });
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
    ['council:\n  quorum: 2\n', /unknown setting council.quorum/],
    ['council:\n  members:\n    - host: codex\n      token: x\n', /unknown setting council.members item 1.token/],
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

describe('council install', () => {
  it('imports only runtime files every host installs (wave-ctl.mjs ships only to Antigravity)', () => {
    for (const file of ['council.mjs', 'council-config.mjs']) expect(readFileSync(join(runtimeDir, file), 'utf8')).not.toMatch(/from '\.\/wave-ctl\.mjs'/);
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
    expect(result.next[0]).toBe(`node .joycraft/runtime/council.mjs run --run ${result.run}`);
    expect(result.next[1]).toContain('Subagent claude-claude-opus-5-5 (model claude-opus-5-5)');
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
    const plan = memberLaunch({ ...base, member: { host: 'claude', model: 'claude-opus-5-5' }, cliPath: '/opt/bin/claude', env: leaky });
    expect(plan.argv.slice(0, 3)).toEqual(['/usr/bin/sandbox-exec', '-f', base.profilePath]);
    expect(plan.argv).toEqual(expect.arrayContaining(['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands', '--model', 'claude-opus-5-5']));
    expect(plan.argv[plan.argv.indexOf('--tools') + 1]).toBe('Read,Grep,Glob');
    expect(plan.argv[plan.argv.indexOf('--permission-mode') + 1]).toBe('dontAsk');
    expect(plan.argv).not.toContain('bypassPermissions');
    expect(plan.env.HOME).toBe(base.scratch);
    for (const key of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY']) expect(plan.env).not.toHaveProperty(key);
    expect(plan.env.SUPABASE_ACCESS_TOKEN).toBe('council-invalid');
    expect(plan.env.GITHUB_TOKEN).toBe('council-invalid');
    expect(JSON.stringify(plan.env)).not.toContain('real');
    expect(plan.profile).toContain(`(deny file-read-data (subpath "${home}"))`);
    expect(plan.profile).toContain(`(deny file-read-data file-write* (subpath "${base.project}"))`);
    expect(plan.profile).toContain(`(deny file-read-data file-write* (subpath "${home}/.gemini/config"))`);
    expect(plan.profile).toContain(`(deny file-write* (subpath "${base.workdir}"))`);
    expect(plan.profile).toContain('(remote tcp "*:5432")');
    expect(plan.profile).toContain('/var/run/docker.sock');
  });

  it('claude keeps a CLAUDE_CONFIG_DIR the user set, as a path only', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: { ...leaky, CLAUDE_CONFIG_DIR: `${home}/.claude-harvest` } });
    expect(plan.env.CLAUDE_CONFIG_DIR).toBe(`${home}/.claude-harvest`);
    expect(plan.profile).toContain(`(allow file-write* (subpath "${home}/.claude-harvest")`);
  });

  it('codex: its own read-only permission profile, no apps, plugins, hooks, web search or user config', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'codex', model: 'gpt-x' }, cliPath: '/opt/bin/codex', env: leaky, lastMessage: '/tmp/jc/out/last.md' });
    expect(plan.argv[0]).toBe('/opt/bin/codex');
    expect(plan.profile).toBeNull();
    const argv = plan.argv.join(' ');
    for (const flag of ['exec', '--ignore-user-config', '--ephemeral', '--disable apps', '--disable plugins', '--disable hooks', 'web_search="disabled"', 'permissions.council.network.enabled=false', '-C /tmp/jc/work/m', '-m gpt-x']) expect(argv).toContain(flag);
    expect(argv).toContain(`"${base.workdir}"="read"`);
    expect(argv).not.toMatch(/dangerously|danger-full-access/);
    expect(plan.env.CODEX_HOME).toBe(`${base.scratch}/.codex`);
    expect(plan.env.HOME).toBe(base.scratch);
    expect(plan.env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('agy: skips its own prompts only inside the sandbox, which keeps it read-only', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'agy' }, cliPath: '/opt/bin/agy', env: leaky });
    expect(plan.argv.slice(0, 3)).toEqual(['/usr/bin/sandbox-exec', '-f', base.profilePath]);
    expect(plan.argv).toEqual(expect.arrayContaining(['--dangerously-skip-permissions', '--sandbox', '--no-server', '--print-timeout', '600s']));
    expect(plan.profile).toContain(`(deny file-write* (subpath "${base.workdir}"))`);
    expect(plan.profile).toContain(`(deny file-read-data file-write* (subpath "${home}/.gemini/config"))`);
    expect(plan.profile).toContain(`(subpath "${home}/.gemini/antigravity-cli")`);
  });

  it.each(['pi', 'omp', 'opencode', 'copilot'])('%s is sandboxed with a scratch HOME and read-only tools', async host => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host }, cliPath: `/opt/bin/${host}`, env: leaky });
    expect(plan.argv[0]).toBe('/usr/bin/sandbox-exec');
    expect(plan.env.HOME).toBe(base.scratch);
    expect(plan.argv.join(' ')).not.toMatch(/--auto\b|allow-all|dangerously|--approve|-a\b/);
  });

  it('a build contestant may write only its own copy', async () => {
    const { memberLaunch } = await import(councilPath);
    const plan = memberLaunch({ ...base, member: { host: 'claude' }, cliPath: '/opt/bin/claude', env: leaky, write: true });
    expect(plan.argv[plan.argv.indexOf('--tools') + 1]).toBe('Read,Grep,Glob,Edit,Write');
    expect(plan.profile).toContain(`(subpath "${base.workdir}")`);
    expect(plan.profile).not.toContain(`(deny file-write* (subpath "${base.workdir}"))`);
    expect(plan.profile).toContain(`(deny file-read-data file-write* (subpath "${base.project}"))`);
  });

  it('the scratch home links only the host sign-in and empty MCP configs', async () => {
    const { scratchHome } = await import(councilPath);
    const fakeHome = temp('jc-council-home-');
    put(join(fakeHome, '.gemini/antigravity-cli/token'), 'x');
    put(join(fakeHome, '.gemini/config/mcp_config.json'), '{"mcpServers":{"prod":{}}}');
    put(join(fakeHome, '.codex/auth.json'), '{}');
    put(join(fakeHome, '.codex/config.toml'), '[mcp_servers.prod]');
    put(join(fakeHome, '.ssh/id_rsa'), 'secret');
    const agy = scratchHome({ host: 'agy', dir: join(temp('jc-s-'), 'agy'), env: {}, home: fakeHome });
    expect(lstatSync(join(agy, '.gemini/antigravity-cli')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(agy, '.gemini/config/mcp_config.json'), 'utf8')).toBe('{"mcpServers":{}}\n');
    expect(existsSync(join(agy, '.ssh'))).toBe(false);
    const codex = scratchHome({ host: 'codex', dir: join(temp('jc-s-'), 'codex'), env: {}, home: fakeHome });
    expect(readdirSync(join(codex, '.codex'))).toEqual(['auth.json']);
    expect(readlinkSync(join(codex, '.codex/auth.json'))).toBe(join(fakeHome, '.codex/auth.json'));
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
    recordConsent(root);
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

  it('suggests the brief decision when it is missing, with the council top pick recommended', async () => {
    const { prepare, collect, tournamentView } = await import(councilPath);
    const root = project('council:\n  members:\n    - codex\n');
    for (const id of ['A', 'B']) put(join(root, `renders/${id}.png`), Buffer.from([1, 2, 3]));
    const prepared = prepare({ root, stage: 'ui', files: ['docs/features/demo/brief.md'], contestantArgs: ['A=renders/A.png', 'B=renders/B.png'], env: { PATH: fakeBin() }, ...darwin });
    dirs.push(JSON.parse(readFileSync(join(root, prepared.runDir, 'run.json'), 'utf8')).tmp);
    put(join(root, `${prepared.runDir}/members/codex.md`), '```json\n{"scores": [{"contestant": "A", "score": 3}, {"contestant": "B", "score": 7}]}\n```');
    collect({ root, id: prepared.run });
    const result = tournamentView({ root, id: prepared.run, brief: 'docs/features/demo/brief.md', decision: 'pick', out: 'view.json' });
    expect(result.addDecision.options).toEqual([{ value: 'A', label: 'Version A', description: 'Council place 2' }, { value: 'B', label: 'Version B', description: 'Council place 1', recommended: true }]);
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
