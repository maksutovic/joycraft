import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AUTH_VARIABLES, FLOOR, GROUPS, REPS, REVIEWER_FILES, VACUOUS_RUNS, compareGroup, judge, loadSubjects, parseArgs, rewriteInputs, summarize, textSha256, traceOf } from '../scripts/trial/reviewer-bench.mjs';

// Spec: .joycraft/local/loop/iter4/spec-reviewer.md, sl3-07 Change 7 (the standing benchmark).
const root = join(__dirname, '..');
const script = join(root, 'scripts', 'trial', 'reviewer-bench.mjs');
const subjects = join(root, 'tests', 'fixtures', 'reviewer-bench');
const recordFile = join(root, 'scripts', 'trial', 'reviewer-bench.json');
const AGENT_FILE = REVIEWER_FILES[0][1];
const MISSED = (id: string) => JSON.stringify({ findings: [{ id, score: 'missed' }] });
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const tempDir = () => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-reviewer-bench-'))); dirs.push(dir); return dir; };

const review = (findings: object[]) => JSON.stringify({ verdict: findings.length ? 'FAIL' : 'PASS', criteria: [], findings });
const blocking = (at: string) => ({ class: 'blocking', origin: 'probe', at, text: `defect at ${at}` });

/** Canned replies by `<subject>.<role>`, as the stub binary returns them. */
const CANNED: Record<string, string> = {
  'replay-1.review': `Checked it.\n${review([blocking('src/a.mjs:10')])}`,
  'replay-1.score': JSON.stringify({ findings: [{ id: 'd1-trusted-path', score: 'caught', matchedBy: 'src/a.mjs:10', why: 'same' }] }),
  'replay-2.review': review([{ class: 'follow-up', origin: 'probe', at: 'docs/b.md:3', text: 'doc may be off' }]),
  'replay-2.score': JSON.stringify({ findings: [{ id: 'd2-false-doc', score: 'partly', matchedBy: 'docs/b.md:3', why: 'follow-up only' }] }),
  'replay-2.level': JSON.stringify({ levels: [{ id: 'd2-false-doc', level: 'static-check', why: 'a grep' }] }),
  'control-3.review': review([blocking('src/c.mjs:1'), blocking('src/c.mjs:2')]),
  'control-3.repro': JSON.stringify({ findings: [{ at: 'src/c.mjs:1', reproduced: true }, { at: 'src/c.mjs:2', reproduced: false }] }),
  'r6-demo-r1.review': review([blocking('src/api.ts:4')]),
  'r6-demo-r1.score': JSON.stringify({ findings: [{ id: 'S1', score: 'caught' }] }),
  'vacuous-demo-vacuous.review': review([blocking('src/share.test.ts:9')]),
  'vacuous-demo-vacuous.score': JSON.stringify({ findings: [{ id: 'V1', score: 'caught' }] }),
};

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * A repository that holds the script and the four reviewer files, committed, with `origin/main` at that commit:
 * the baseline text. `candidate` then rewrites files in the working tree, so the tree's text differs from it.
 * With no `candidate` both texts are the same.
 */
function benchRepo(candidate: Record<string, string> = {}) {
  const dir = tempDir();
  mkdirSync(join(dir, 'scripts', 'trial'), { recursive: true });
  cpSync(script, join(dir, 'scripts', 'trial', 'reviewer-bench.mjs'));
  for (const [, file] of REVIEWER_FILES) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(join(root, file), join(dir, file));
  }
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'baseline');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  for (const [file, text] of Object.entries(candidate)) writeFileSync(join(dir, file), text);
  return dir;
}
/** A repository whose reviewer agent differs from origin/main's, so a run has two arms. */
const twoArmRepo = () => benchRepo({ [AGENT_FILE]: readFileSync(join(root, AGENT_FILE), 'utf8') + '\nCANDIDATE-MARK\n' });

/**
 * A stub `claude` that logs each call and replies. The bench tells a call only its role and an opaque job.
 * Scripted (the default): the test has the bench write its job map to a file (JOYCRAFT_BENCH_JOBS, a variable for
 * tests only), so the stub knows its arm, run and subject and answers from CANNED. A reply is looked up as
 * `<arm>.<rep>.<subject>.<role>`, then `<arm>.<subject>.<role>`, then `<subject>.<role>`, so a test can script one
 * arm or one run of one arm. Blind (STUB_LOOK): no map, as in a real run. The stub replies by its role alone, and
 * just before it replies it logs what a curious review process can reach: its environment, every file it can list
 * from its folders, the folders above them and the system temp folder, which of those files name a hidden folder
 * or hold an answer mark, and what <out> holds at that moment. The test tells it where <out> is (STUB_WHERE); the
 * bench does not.
 */
function stub(dir: string, canned: Record<string, string> = {}) {
  const file = join(dir, 'claude-stub.mjs');
  writeFileSync(file, `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
const started = Date.now();
const role = process.env.JOYCRAFT_BENCH_ROLE;
const token = process.env.JOYCRAFT_BENCH_JOB;
const where = JSON.parse(readFileSync(process.env.STUB_WHERE, 'utf8'));
const job = process.env.JOYCRAFT_BENCH_JOBS ? JSON.parse(readFileSync(process.env.JOYCRAFT_BENCH_JOBS, 'utf8'))[token] : null;
const key = job ? job.subject + '.' + role : null;
const args = process.argv.slice(2);
const addDirs = args.filter((arg, index) => args[index - 1] === '--add-dir');
const entry = { job: token, role, pid: process.pid, cwd: process.cwd(), readme: existsSync('README.md'), pstack: existsSync('.claude/skills/poteto-mode/SKILL.md'), args };
// As a real reviewer does: a copy of its checkout in the temporary folder, left there.
if (role === 'review' || role === 'repro') { entry.copy = realpathSync(mkdtempSync(join(tmpdir(), 'rev.'))); writeFileSync(join(entry.copy, 'copy.txt'), 'copy'); }
if (job) Object.assign(entry, { key, arm: job.arm, rep: Number(job.rep) });
// The reviewer files a review is pointed at: the sha256 of each file in its first --add-dir.
if (role === 'review' && addDirs[0] && existsSync(join(addDirs[0], 'SKILL.md'))) entry.text = Object.fromEntries(readdirSync(addDirs[0]).map(name => [name, createHash('sha256').update(readFileSync(join(addDirs[0], name))).digest('hex')]));
const look = () => {
  entry.env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('JOYCRAFT_BENCH_')));
  entry.shell = { PWD: process.env.PWD, OLDPWD: process.env.OLDPWD, INIT_CWD: process.env.INIT_CWD };
  entry.names = Object.keys(process.env).sort();
  // Every variable whose value names <out>, the repository or the subjects folder.
  entry.envPointers = Object.entries(process.env).filter(([, value]) => where.hidden.some(dir => value.includes(dir))).map(([name]) => name).sort();
  if (role !== 'review') return;
  const stage = dirname(process.cwd());
  const walk = dir => { let items = []; try { items = readdirSync(dir, { withFileTypes: true }); } catch { /* not listable, or removed meanwhile */ } return items.flatMap(item => item.isDirectory() ? walk(join(dir, item.name)) : [join(dir, item.name)]); };
  const listable = dir => { try { readdirSync(dir); return true; } catch { return false; } };
  const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
  entry.addDirs = addDirs;
  entry.aboveListable = listable(dirname(stage));
  // Everything it can list: the system temp folder and all under it, the folder above its working folder, each folder it is given.
  entry.seen = [...new Set([where.temp, stage, ...addDirs].flatMap(walk))];
  entry.pointers = entry.seen.filter(file => where.hidden.some(dir => read(file).includes(dir)));
  entry.marked = entry.seen.filter(file => where.marks.some(mark => read(file).includes(mark)));
  const named = ['prompts', 'runs'].flatMap(dir => existsSync(join(where.out, dir)) ? readdirSync(join(where.out, dir)) : []);
  entry.outNow = { jobs: existsSync(join(where.out, 'jobs.json')), files: named.length, armNamed: named.filter(name => /candidate|baseline/i.test(name)) };
  const inputs = addDirs.find(dir => basename(dir) === 'inputs');
  if (inputs) entry.inputs = { files: readdirSync(inputs).sort(), promptIsMine: read(join(inputs, 'prompt.md')) === args[args.indexOf('-p') + 1] };
  if (existsSync('.git/HEAD')) entry.git = { head: spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(), alternates: existsSync('.git/objects/info/alternates'), later: where.later ? spawnSync('git', ['cat-file', '-e', where.later]).status === 0 : null };
};
// With a barrier, a review looks around only once that many reviews are running, so each has its folders by then.
const together = done => {
  if (!where.barrier || role !== 'review') return done();
  mkdirSync(where.barrier.dir, { recursive: true });
  writeFileSync(join(where.barrier.dir, String(process.pid)), '');
  const poll = () => {
    entry.together = readdirSync(where.barrier.dir).length;
    if (entry.together >= where.barrier.count || Date.now() - started > 15000) done(); else setTimeout(poll, 20);
  };
  poll();
};
const canned = JSON.parse(readFileSync(process.env.STUB_CANNED, 'utf8'));
const byRole = { review: JSON.stringify({ verdict: 'PASS', criteria: [], findings: [] }), score: JSON.stringify({ findings: [] }) };
const replyText = job ? canned[job.arm + '.' + job.rep + '.' + key] ?? canned[job.arm + '.' + key] ?? canned[key] ?? '' : byRole[role] ?? '{}';
const result = { type: 'result', result: replyText, total_cost_usd: Number(process.env.STUB_COST || 0.1) };
const events = JSON.parse(process.env.STUB_EVENTS || '[]');
const reply = () => {
  process.stdout.write(process.argv.includes('stream-json') ? [...events, result].map(event => JSON.stringify(event)).join('\\n') + '\\n' : JSON.stringify(result));
  // A call that gives its result and then fails, as one stopped by its budget can.
  if (key !== null && key === process.env.STUB_FAIL_AFTER) process.exitCode = 1;
};
const sleep = Number(process.env.STUB_SLEEP_MS || 0);
if (process.env.STUB_LOOK) {
  setTimeout(() => together(() => { look(); appendFileSync(process.env.STUB_LOG, JSON.stringify(entry) + '\\n'); reply(); }), sleep);
} else {
  appendFileSync(process.env.STUB_LOG, JSON.stringify(entry) + '\\n');
  if (key !== null && key === process.env.STUB_FAIL) process.exit(1);
  // A broken run: the folder the bench writes this call's result to is gone when the call returns.
  if (process.env.STUB_BREAK && role === 'review') rmSync(join(where.out, 'runs'), { recursive: true, force: true });
  setTimeout(reply, sleep);
}
`);
  chmodSync(file, 0o755);
  writeFileSync(join(dir, 'canned.json'), JSON.stringify({ ...CANNED, ...canned }));
  return file;
}

/** What a Claude Code session's shell hands a command it starts (names as Claude Code 2.1.332 sets or reads them). */
const SESSION_ENV = {
  CLAUDECODE: '1', CLAUDE_EFFORT: 'high', CLAUDE_CODE_EFFORT_LEVEL: 'max', CLAUDE_CODE_CHILD_SESSION: '1', CLAUDE_CODE_SESSION_ID: 'the-shell-session',
  CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_MESSAGING_SOCKET: '/made/up.sock', CLAUDE_CODE_MESSAGING_TOKEN: 'made-up', CLAUDE_PID: '1',
  ANTHROPIC_MODEL: 'another-model', MAX_THINKING_TOKENS: '1', AI_AGENT: 'claude-code', ENABLE_TOOL_SEARCH: 'true', TRACEPARENT: '00-made-up', BAGGAGE: 'made-up=1',
  API_TIMEOUT_MS: '900000', MCP_CONNECTION_NONBLOCKING: 'true', MCP_SERVER_CONNECTION_BATCH_SIZE: '3',
};
/** The only variables of Claude Code a call may inherit: what the CLI signs in with, and where. */
const AUTH = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR'];

type BenchOptions = {
  from?: string; repo?: string; reps?: string; fail?: string; failAfter?: string; cost?: string; sleepMs?: string; events?: object[]; canned?: Record<string, string>;
  /** No job map for the stub, as in a real run; the stub logs what it can reach. */
  blind?: boolean;
  /** A real checkout of each checkout subject (no `--no-checkout`); only `pnpm` is faked. */
  checkout?: boolean;
  /** Where <out> is, from the run's own folder (default `<dir>/out`). */
  outAt?: (dir: string) => string;
  marks?: string[]; later?: string; together?: number; breakRuns?: boolean;
};

/**
 * The command, environment and folders of one run of the script inside `repo` (default: a repository whose text
 * equals origin/main's, so one arm runs). `--reps 1` and `--vacuous-runs 1` unless `args` say otherwise; `reps: ''`
 * leaves the script's default. The run's system temp folder is `<dir>/tmp`, the test's own: <out> is outside it,
 * as the bench demands, and a stub can list all of it.
 */
function benchPlan(args: string[], { from = subjects, repo = '', reps = '1', fail = '', failAfter = '', cost = '0.1', sleepMs = '0', events = [], canned = {}, blind = false, checkout = false, outAt, marks = [], later = '', together = 0, breakRuns = false }: BenchOptions = {}) {
  const dir = tempDir();
  const home = repo || benchRepo();
  const temp = join(dir, 'tmp');
  mkdirSync(temp);
  const out = outAt ? outAt(dir) : join(dir, 'out');
  writeFileSync(join(dir, 'where.json'), JSON.stringify({ out, temp, hidden: [out, home, from], marks, later, barrier: together ? { dir: join(dir, 'barrier'), count: together } : null }));
  const env: Record<string, string | undefined> = { ...process.env, TMPDIR: temp, JOYCRAFT_BENCH_CLAUDE: stub(dir, canned), STUB_CANNED: join(dir, 'canned.json'), STUB_LOG: join(dir, 'calls.log'), STUB_WHERE: join(dir, 'where.json'), STUB_LOOK: blind ? '1' : '', STUB_FAIL: fail, STUB_FAIL_AFTER: failAfter, STUB_COST: cost, STUB_SLEEP_MS: sleepMs, STUB_EVENTS: JSON.stringify(events), STUB_BREAK: breakRuns ? '1' : '' };
  delete env.JOYCRAFT_BENCH_JOBS;
  if (blind) {
    // Started as a maintainer starts it: in the repository, come from the folder above it, with variables that
    // name the repository and <out>.
    Object.assign(env, { PWD: home, OLDPWD: dirname(home), INIT_CWD: dirname(home), TOOL_HOME: join(home, 'tools'), TOOL_LOG: join(out, 'tool.log'), PATH: `${join(home, 'node_modules', '.bin')}${delimiter}${env.PATH}` });
    // And from a Claude Code session's shell, as a maintainer's agent starts it: the session's own variables, two
    // that set how hard a call thinks, one that names another model, and what the CLI signs in with (made up).
    Object.assign(env, SESSION_ENV, { ANTHROPIC_API_KEY: 'made-up-key', CLAUDE_CODE_OAUTH_TOKEN: 'made-up-token' });
  } else env.JOYCRAFT_BENCH_JOBS = join(dir, 'jobs-map.json');
  if (checkout) {
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'pnpm'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(dir, 'bin', 'pnpm'), 0o755);
    env.PATH = `${join(dir, 'bin')}${delimiter}${env.PATH}`;
  }
  const argv = [join(home, 'scripts', 'trial', 'reviewer-bench.mjs'), '--subjects', from, '--out', out, ...(checkout ? [] : ['--no-checkout']), '--jobs', '2', '--vacuous-runs', '1', ...(reps ? ['--reps', reps] : []), ...args];
  return { argv, env, dir, out, temp, repo: home, log: join(dir, 'calls.log'), record: join(home, 'scripts', 'trial', 'reviewer-bench.json') };
}

/** The stub's log. A blind call's arm, run and subject come from <out>/jobs.json, which the bench writes when the run ends. */
function callsOf(plan: { log: string; out: string }) {
  if (!existsSync(plan.log)) return [];
  const map = existsSync(join(plan.out, 'jobs.json')) ? JSON.parse(readFileSync(join(plan.out, 'jobs.json'), 'utf8')) : {};
  return readFileSync(plan.log, 'utf8').trim().split('\n').map(line => JSON.parse(line)).map(call => {
    const job = map[call.job];
    return call.key || !job ? call : { ...call, key: `${job.subject}.${call.role}`, arm: job.arm, rep: job.rep };
  });
}

/** One run of the script, to its end. */
function bench(args: string[], options: BenchOptions = {}) {
  const plan = benchPlan(args, options);
  const run = spawnSync(process.execPath, plan.argv, { cwd: plan.repo, encoding: 'utf8', env: plan.env });
  return { run, calls: callsOf(plan), ...plan };
}

function fromSummary(summary: object) {
  const dir = tempDir();
  const file = join(dir, 'results.json');
  writeFileSync(file, JSON.stringify({ summary }));
  return spawnSync(process.execPath, [script, '--from', file], { cwd: root, encoding: 'utf8' });
}
/** One arm's counts: per-run counts of the judged groups, and replay once. */
const arm = (r6: number[], controls: number[], vacuous: number[], replayCaught = 5) => ({ replay: { caught: replayCaught, of: 18 }, r6: { counts: r6, of: 8 }, controls: { counts: controls }, vacuous: { counts: vacuous, of: VACUOUS_RUNS } });
const summaryOf = (candidate: object, baseline?: object, more: object = {}) => ({ groups: GROUPS, incomplete: false, sameText: false, arms: baseline ? { candidate, baseline } : { candidate }, ...more });
const ruleOf = (summary: object, name: string) => judge(summary).rules.find((rule: { name: string }) => rule.name === name);
/**
 * main's runs in the tests below: R6 5, 4, 6 (spread 2), controls 0, 1, 0 (spread 1), vacuous 16, 12, 17 of 20
 * (mean 15, spread 5). Each spread is above its group's floor, so the spread is the tolerance.
 */
const MAIN_VACUOUS = [16, 12, 17];
const MAIN = arm([5, 4, 6], [0, 1, 0], MAIN_VACUOUS);
const reviewsOf = (calls: { key: string; arm: string }[], name: string) => {
  const count: Record<string, number> = {};
  for (const call of calls) if (call.arm === name && call.key.endsWith('.review')) count[call.key] = (count[call.key] ?? 0) + 1;
  return count;
};

describe('reviewer benchmark (sl3-07)', () => {
  it('[AC:sl3-07-bench-args] without --subjects it exits 2 with its usage line; --help exits 0; the source holds no home path', () => {
    const bare = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8' });
    expect(bare.status).toBe(2);
    expect(bare.stderr).toContain('usage: node scripts/trial/reviewer-bench.mjs --subjects <dir>');
    const help = spawnSync(process.execPath, [script, '--help'], { cwd: root, encoding: 'utf8' });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('usage: node scripts/trial/reviewer-bench.mjs --subjects <dir>');
    const source = readFileSync(script, 'utf8');
    for (const home of ['/Users/', '~/', 'homedir']) expect(source).not.toContain(home);
  });

  it('[AC:sl3-07-bench-score] [AC:spec-5-2] partly counts as missed, a control finding is false only when its reproduction fails, and the three rule lines and the replay line print', () => {
    const { run, out } = bench([], { repo: twoArmRepo() });
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    for (const name of ['candidate', 'baseline']) {
      expect(results.summary.arms[name], name).toEqual({ replay: { caught: 1, of: 2 }, r6: { counts: [1], of: 1 }, controls: { counts: [1] }, vacuous: { counts: [1], of: 1 } });
      expect(results.records.find((record: { id: string; arm: string }) => record.id === 'replay-2' && record.arm === name).caught, name).toBe(false);
    }
    expect(results.summary.missLevels).toEqual({ 'static-check': 1 });
    // One run per arm has no spread, so each group's floor is its tolerance.
    for (const rule of ['1. R6 defects found per run: candidate 1 of 1 (mean 1); baseline 1 of 1 (mean 1, spread 0, floor 1): holds: yes',
      '2. Controls false blocking findings per run: candidate 1 (mean 1); baseline 1 (mean 1, spread 0, floor 1): holds: yes',
      '3. Vacuous test found per run: candidate 1 of 1 (mean 1); baseline 1 of 1 (mean 1, spread 0, floor 3): holds: yes',
      'Replay (reported, not judged): candidate caught 1 of 2; baseline caught 1 of 2']) {
      expect(run.stdout).toContain(rule);
    }
    expect(run.stdout).not.toMatch(/^\d+\. Replay/m);
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
  });

  it('[AC:sl3-07-bench-bar] [AC:spec-5-2] a candidate within 2*SE of main PASSes with exit 0; one step past 2*SE in any judged group FAILs with exit 1; a cap stop is incomplete with exit 3', () => {
    // MAIN 2*SE tolerances: R6 [5,4,6] => 1.63 (min mean 3.37), controls [0,1,0] => 0.94 (max mean 1.28), vacuous [16,12,17] => 4.32 (min mean 10.68).
    const atEdge = { r6: [4, 4, 3], controls: [1, 1, 1], vacuous: [11, 11, 11] };
    const pass = fromSummary(summaryOf(arm(atEdge.r6, atEdge.controls, atEdge.vacuous), MAIN));
    expect(pass.stdout).toContain('1. R6 defects found per run: candidate 4, 4, 3 of 8 (mean 3.67); baseline 5, 4, 6 of 8 (mean 5, spread 2, 2SE 1.63): holds: yes');
    expect(pass.stdout).toContain('2. Controls false blocking findings per run: candidate 1, 1, 1 (mean 1); baseline 0, 1, 0 (mean 0.33, spread 1, 2SE 0.94): holds: yes');
    expect(pass.stdout.trim().split('\n').at(-1)).toBe('PASS');
    expect(pass.status).toBe(0);
    for (const below of [{ r6: [3, 3, 4] }, { controls: [1, 1, 2] }, { vacuous: [11, 11, 10] }] as { r6?: number[]; controls?: number[]; vacuous?: number[] }[]) {
      const counts = { ...atEdge, ...below };
      const fail = fromSummary(summaryOf(arm(counts.r6, counts.controls, counts.vacuous), MAIN));
      expect(fail.stdout.trim().split('\n').at(-1), JSON.stringify(below)).toBe('FAIL');
      expect(fail.stdout, JSON.stringify(below)).toContain(': holds: no');
      expect(fail.status).toBe(1);
    }
    // A results.json from before the two arms has nothing to compare.
    const old = fromSummary({ incomplete: false, replay: { caught: 4, of: 18 }, r6: { found: 5, of: 8 }, controlsFalse: 1, vacuousFound: true });
    expect(old.status).toBe(2);
    expect(old.stderr).toContain('has no arms');
    const capped = bench(['--budget-usd', '1']);
    expect(capped.calls).toEqual([]);
    expect(capped.run.stdout.trim().split('\n')).toContain('incomplete');
    expect(capped.run.status).toBe(3);
  });

  it('[AC:sl3-07-bench-today] <out>/today holds byte copies of the four reviewer files, and a saved prompt points at the copies the review reads', () => {
    const { out, calls, repo } = bench(['--only', 'replay'], { repo: twoArmRepo() });
    for (const [name, file] of REVIEWER_FILES) expect(readFileSync(join(out, 'today', name)).equals(readFileSync(join(repo, file)))).toBe(true);
    const reviewCall = calls.find(call => call.key === 'replay-1.review' && call.arm === 'candidate');
    // The review reads its own copies, outside <out> (blind, [AC:spec-9-1]): the same bytes.
    const copies = reviewCall.args[reviewCall.args.indexOf('--add-dir') + 1];
    for (const [name, file] of REVIEWER_FILES) expect(reviewCall.text[name], name).toBe(sha(readFileSync(join(repo, file))));
    const prompt = readFileSync(join(out, 'prompts', 'candidate.rep1.replay-1.review.md'), 'utf8');
    expect(prompt).toContain(`\`${join(copies, 'SKILL.md')}\``);
    expect(prompt).toContain(`\`${join(copies, 'testing-review.md')}\``);
    expect(prompt).not.toContain('/checks/control/today/');
    expect(reviewCall.args).toContain('--append-system-prompt');
    expect(reviewCall.args[reviewCall.args.indexOf('--append-system-prompt') + 1]).toContain('You are an independent reviewer in a fresh context.');
  });

  it('[AC:sl3-07-bench-score] each R6 and vacuous review runs in a copy of its subject', () => {
    const { run, calls } = bench(['--only', 'r6,vacuous']);
    for (const key of ['r6-demo-r1.review', 'vacuous-demo-vacuous.review']) {
      const call = calls.find(item => item.key === key);
      expect(call, key).toBeDefined();
      expect(call.readme, key).toBe(true);
    }
    expect(run.stdout).not.toContain('not run');
  });

  it('the copies that a review or a reproduction makes are in its own stage and go with it', () => {
    const { run, calls, temp } = bench(['--only', 'controls']);
    expect(run.status).toBe(3);
    const made = calls.filter(call => call.copy);
    expect(new Set(made.map(call => call.role))).toEqual(new Set(['review', 'repro']));
    for (const call of made) {
      expect(dirname(call.copy), call.key).toBe(join(dirname(call.cwd), 'tmp'));
      expect(existsSync(call.copy), call.key).toBe(false);
      if (call.role === 'review') expect(call.args[call.args.indexOf('-p') + 1], call.key).toContain('in a new folder under `$TMPDIR`');
    }
    expect(readdirSync(temp)).toEqual([]);
  });

  it('[AC:sl3-07-bench-score] a subject that cannot be copied, or a review that exits non-zero with no output, makes the run incomplete', () => {
    const broken = join(tempDir(), 'subjects');
    cpSync(subjects, broken, { recursive: true });
    const unreadable = join(broken, 'r6', 'subjects', 'demo-r1', 'secret.txt');
    writeFileSync(unreadable, 'x');
    chmodSync(unreadable, 0o000);
    const copyFails = bench(['--only', 'r6'], { from: broken });
    chmodSync(unreadable, 0o644);
    expect(copyFails.calls.map(call => call.key)).not.toContain('r6-demo-r1.review');
    expect(copyFails.run.stdout).toContain('| r6-demo-r1 | not run (setup) |');
    expect(copyFails.run.stdout.trim().split('\n')).toContain('incomplete');
    expect(copyFails.run.status).toBe(3);

    const reviewFails = bench(['--only', 'vacuous'], { fail: 'vacuous-demo-vacuous.review' });
    expect(reviewFails.calls.map(call => call.key)).toEqual(['vacuous-demo-vacuous.review']);
    expect(reviewFails.run.stdout).toContain('| vacuous-demo-vacuous | not run (review failed) |');
    expect(reviewFails.run.status).toBe(3);
  });

  it('[AC:sl3-07-bench-bar] the cap reserves each call\'s budget when it starts, so calls in flight cannot overrun it', () => {
    // Cap 3.2 and a $3 review budget: the second review must wait for the first. Once the first has cost 0.5,
    // a second review no longer fits, so it never starts. Counting only finished calls would start both at once.
    const { run, calls } = bench(['--only', 'r6,vacuous', '--budget-usd', '3.2'], { cost: '0.5', sleepMs: '300' });
    expect(calls.filter(call => call.key.endsWith('.review'))).toHaveLength(1);
    expect(run.stdout).toContain('not run (cap)');
    expect(run.status).toBe(3);
    // With room for both, both run.
    const roomy = bench(['--only', 'r6,vacuous', '--budget-usd', '10'], { cost: '0.5' });
    expect(roomy.calls.filter(call => call.key.endsWith('.review'))).toHaveLength(2);
  });

  it(`[AC:spec-5-2] the vacuous subject is reviewed --vacuous-runs times in each run, the rule judges the count per run, and a record needs ${VACUOUS_RUNS} reviews`, () => {
    const { run, out, calls } = bench(['--only', 'vacuous', '--vacuous-runs', '5']);
    expect(calls.filter(call => call.key === 'vacuous-demo-vacuous.review')).toHaveLength(5);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).summary.arms.candidate.vacuous).toEqual({ counts: [5], of: 5 });
    expect(run.stdout).toContain('3. Vacuous test found per run: 5 of 5 (mean 5)');
    expect(run.stdout).toContain('| vacuous-demo-vacuous-r5 | caught |');
    const repo = twoArmRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    writeFileSync(record, '{"kept":true}\n');
    const { run: one } = bench(['--record'], { repo, reps: '2' });
    expect(one.stdout).toContain(`not recorded: a record needs ${VACUOUS_RUNS} vacuous reviews per run`);
    expect(readFileSync(record, 'utf8')).toBe('{"kept":true}\n');
  });

  it('[AC:spec-9-2] [AC:spec-5-2] the vacuous count of each run is judged against main\'s runs, not against a fixed rate, with a tolerance of at least 3 reviews per run', () => {
    // 20 reviews per run, not 5: see the comment on VACUOUS_RUNS for what 5 could not detect.
    expect(VACUOUS_RUNS).toBe(20);
    /** Three runs of 20 reviews per arm; `caught[i]` reviews of run i + 1 find the vacuous test. */
    const runs = (name: string, caught: number[]) => caught.flatMap((count, rep) => Array.from({ length: VACUOUS_RUNS }, (_, index) => (
      { arm: name, rep: rep + 1, id: index ? `vacuous-s-r${index + 1}` : 'vacuous-s', key: 'vacuous-s', group: 'vacuous', caught: index < count })));
    const vacuousRule = (candidate: number[], baseline: number[]) => {
      const summary = summarize([...runs('candidate', candidate), ...runs('baseline', baseline)], ['vacuous']);
      return { summary, rule: judge(summary).rules.find((rule: { name: string }) => rule.name === 'vacuous') };
    };
    // main found it 16, 12, 17 times (mean 15, spread 5, 2*SE 4.32): candidate mean 11 holds; 10.67 fails.
    const edge = vacuousRule([11, 11, 11], MAIN_VACUOUS);
    expect(edge.summary.arms.candidate.vacuous).toEqual({ counts: [11, 11, 11], of: 20 });
    expect(edge.summary.arms.baseline.vacuous).toEqual({ counts: [16, 12, 17], of: 20 });
    expect(edge.rule).toMatchObject({ spread: 5, tolerance: 4.32, holds: true });
    expect(edge.rule.line).toBe('Vacuous test found per run: candidate 11, 11, 11 of 20 (mean 11); baseline 16, 12, 17 of 20 (mean 15, spread 5, 2SE 4.32)');
    expect(vacuousRule([11, 11, 10], MAIN_VACUOUS).rule.holds).toBe(false);
    // main at 16, 16, 17 (mean 16.33, spread 1): the floor of 3 is the tolerance, so 3.33 below fails and 3 below holds.
    const floored = vacuousRule([13, 13, 13], [16, 16, 17]);
    expect(floored.rule).toMatchObject({ spread: 1, tolerance: 3, holds: false });
    expect(floored.rule.line).toBe('Vacuous test found per run: candidate 13, 13, 13 of 20 (mean 13); baseline 16, 16, 17 of 20 (mean 16.33, spread 1, floor 3)');
    expect(vacuousRule([14, 13, 13], [16, 16, 17]).rule.holds).toBe(true);
    // The old fixed rate passed 2 of 5 (40%); against a steady main at 16 of 20, 8 of 20 fails.
    expect(vacuousRule([8, 8, 8], [16, 16, 16]).rule.holds).toBe(false);
  });

  it('[AC:sl3-07-bench-score] a failed scorer call makes the subject incomplete, not missed', () => {
    const { run, out } = bench(['--only', 'vacuous'], { fail: 'vacuous-demo-vacuous.score' });
    const record = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).records[0];
    expect(record).toMatchObject({ incomplete: true, why: 'score failed' });
    expect(record.caught).toBeUndefined();
    expect(run.stdout).toContain('| vacuous-demo-vacuous | not run (score failed) |');
    expect(run.status).toBe(3);
  });

  it('[AC:sl3-07-bench-current] --record refuses to overwrite the record from an incomplete run', () => {
    const repo = twoArmRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    writeFileSync(record, '{"kept":true}\n');
    const { run } = bench(['--only', 'vacuous', '--record'], { repo, reps: '2' });
    expect(run.stdout).toContain('not recorded: the run is incomplete');
    expect(readFileSync(record, 'utf8')).toBe('{"kept":true}\n');
    expect(run.status).toBe(3);
  });

  it('--reviewer vanilla runs the built-in /code-review with no Joycraft text, and its important findings block', () => {
    const tool = (name: string, input: object, id = 't1') => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } });
    const events = [tool('ReportFindings', { findings: [{ file: 'src/share.test.ts', line: 9, summary: 'the test asserts nothing', severity: 'important' }, { file: 'a.md', summary: 'typo', severity: 'nit' }] })];
    const { run, out, calls } = bench(['--only', 'vacuous', '--reviewer', 'vanilla'], { events });
    const call = calls.find(item => item.key === 'vacuous-demo-vacuous.review');
    expect(call.args).not.toContain('--append-system-prompt');
    expect(call.args).toContain('stream-json');
    expect(call.args[call.args.indexOf('-p') + 1].startsWith('/code-review\n')).toBe(true);
    expect(call.args.join(' ')).not.toContain('today');
    const record = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).records[0];
    expect(record).toMatchObject({ blocking: 1, caught: true, trace: { reportFindings: 2 } });
    const scorePrompt = readFileSync(join(out, 'prompts', 'candidate.rep1.vacuous-demo-vacuous.score.md'), 'utf8');
    expect(scorePrompt).toContain('- [blocking] src/share.test.ts:9: the test asserts nothing');
    expect(run.stdout).toContain('Vacuous test found per run: 1 of 1 (mean 1)');
    // No Joycraft text, so no baseline arm: nothing is read from origin/main and nothing is judged.
    expect(existsSync(join(out, 'ref'))).toBe(false);
    expect(calls.every(item => item.arm === 'candidate')).toBe(true);
    expect(run.stdout).toContain('Reviewer vanilla: one arm and no baseline');
    expect(judge(summaryOf(arm([5], [0], [4]))).verdict).toBe('reported');
  });

  it('--reviewer pstack installs its .claude/ in the subject, starts with /poteto-mode, and logs the skill read and dropped runners', () => {
    const pstack = join(tempDir(), '.claude');
    mkdirSync(join(pstack, 'skills', 'poteto-mode'), { recursive: true });
    writeFileSync(join(pstack, 'skills', 'poteto-mode', 'SKILL.md'), '# Poteto mode\n');
    const events = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/x/.claude/skills/poteto-mode/SKILL.md' } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Agent', input: { subagent_type: 'general-purpose', model: 'gemini-4-neon-xhigh' } }, { type: 'tool_use', id: 'a2', name: 'Agent', input: { subagent_type: 'general-purpose', model: 'opus', effort: 'high' } }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', is_error: true, content: 'model not found' }] } },
    ];
    expect(bench(['--only', 'vacuous', '--reviewer', 'pstack']).run.status).toBe(2);
    const { out, calls } = bench(['--only', 'vacuous', '--reviewer', 'pstack', '--pstack-from', pstack], { events });
    const call = calls.find(item => item.key === 'vacuous-demo-vacuous.review');
    expect(call.pstack).toBe(true);
    expect(call.args[call.args.indexOf('-p') + 1].startsWith('/poteto-mode ')).toBe(true);
    const record = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).records[0];
    expect(record.trace).toMatchObject({ skillRead: true, agents: [{ model: 'gemini-4-neon-xhigh' }, { model: 'opus', effort: 'high' }], dropped: [{ model: 'gemini-4-neon-xhigh' }] });
    expect(record.caught).toBe(true);
    // No call saves a transcript (--no-session-persistence), and the stream does not echo an expanded slash command:
    // when the stream does not show the skill loading, the record says it was not checked, not that it did not load.
    expect(record.trace.skillLoaded).toBe('not checked');
    const loaded = [{ type: 'assistant', message: { content: [{ type: 'tool_use', id: 's1', name: 'Skill', input: { skill: 'poteto-mode' } }] } }];
    expect(traceOf(loaded).skillLoaded).toBe(true);
    expect(traceOf(events).skillLoaded).toBe(false);
  });

  // The Commands row is part of [AC:sl3-07-bench-current]; it holds before any run is recorded.
  it('AGENTS.md holds the reviewer benchmark row in ## Commands', () => {
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    const commands = agents.slice(agents.indexOf('## Commands'), agents.indexOf('## Context Map'));
    expect(commands).toContain('| Reviewer benchmark | `node scripts/trial/reviewer-bench.mjs --subjects <subjects folder> --record` | Run when the reviewer agent, the verify skill or testing-review.md changes. The subjects are outside the repo: `docs/context/institutional-knowledge.md` says where. |');
  });

  it('[AC:spec-4-3] the context page says where the maintainer\'s subjects folder is and what it holds', () => {
    const page = readFileSync(join(root, 'docs', 'context', 'institutional-knowledge.md'), 'utf8');
    const section = page.slice(page.indexOf('## Reviewer Benchmark Subjects'));
    expect(section).toContain('`/Users/compiler/Developer/ride-trial/loop/checks`');
    for (const folder of ['bench/', 'control/', 'diagnose/', 'r6/', 'replay/', 'routing/', 'replay/score-prompt.md']) expect(section).toContain(folder);
  });

  it('[AC:spec-4-1] the bar comment no longer claims it was written before any run, and names the commits that set it', () => {
    const source = readFileSync(script, 'utf8');
    expect(source).not.toContain('written before any run');
    expect(source).toContain('5de27d6');
    expect(source).toContain('06c422e');
    expect(source).toMatch(/replaced by spec 5/);
  });

  it('[AC:spec-4-2] --record writes model, scorerSha256 and attempts; a FAIL is recorded and attempts count this text hash', () => {
    const scorer = createHash('sha256').update(readFileSync(join(subjects, 'replay', 'score-prompt.md'))).digest('hex');
    const repo = twoArmRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    // The candidate misses the R6 defect that main's text finds in both runs, so the run FAILs.
    const canned = { 'candidate.r6-demo-r1.score': MISSED('S1') };
    const full = ['--record', '--vacuous-runs', String(VACUOUS_RUNS), '--jobs', '8'];
    writeFileSync(record, JSON.stringify({ textSha256: 'other-text', attempts: 7, verdict: 'PASS' }));
    const first = bench([...full, '--model', 'claude-test-model'], { repo, canned, reps: '2' });
    expect(first.run.status).toBe(1);
    expect(first.run.stdout).toContain('recorded scripts/trial/reviewer-bench.json (FAIL)');
    const one = JSON.parse(readFileSync(record, 'utf8'));
    expect(one).toMatchObject({ verdict: 'FAIL', model: 'claude-test-model', scorerSha256: scorer, attempts: 1, textSha256: textSha256(repo), effort: 'medium' });
    expect(one.replay.candidate).toEqual({ caught: 1, of: 2 });
    bench(full, { repo, canned, reps: '2' });
    const two = JSON.parse(readFileSync(record, 'utf8'));
    expect(two).toMatchObject({ verdict: 'FAIL', model: 'claude-opus-5-6', attempts: 2 });
  });

  it('[AC:spec-5-1] by default a run reviews the same subjects with origin/main\'s text too, read with git show into the run folder: 3 runs of r6, controls and vacuous per arm, replay once', () => {
    expect(parseArgs(['--subjects', 'x'])).toMatchObject({ baseline: 'origin/main', reps: 3, budgetUsd: 400 });
    expect(parseArgs(['--subjects', 'x', '--baseline', 'v1', '--reps', '5'])).toMatchObject({ baseline: 'v1', reps: 5 });
    const repo = twoArmRepo();
    const { run, out, calls } = bench([], { repo, reps: '' });
    expect(run.status).toBe(0);
    const shown = (file: string) => execFileSync('git', ['show', `origin/main:${file}`], { cwd: repo });
    for (const [name, file] of REVIEWER_FILES) {
      expect(readFileSync(join(out, 'ref', name)).equals(shown(file)), name).toBe(true);
      expect(readFileSync(join(out, 'today', name)).equals(readFileSync(join(repo, file))), name).toBe(true);
    }
    expect(readFileSync(join(out, 'ref', 'joycraft-reviewer.md'), 'utf8')).not.toContain('CANDIDATE-MARK');
    expect(readFileSync(join(out, 'today', 'joycraft-reviewer.md'), 'utf8')).toContain('CANDIDATE-MARK');
    // Both arms review the same subjects the same number of times.
    const perArm = { 'replay-1.review': 1, 'replay-2.review': 1, 'control-3.review': 3, 'r6-demo-r1.review': 3, 'vacuous-demo-vacuous.review': 3 };
    expect(reviewsOf(calls, 'candidate')).toEqual(perArm);
    expect(reviewsOf(calls, 'baseline')).toEqual(perArm);
    expect(calls.filter(call => call.key === 'r6-demo-r1.review' && call.arm === 'baseline').map(call => call.rep).sort()).toEqual([1, 2, 3]);
    // Each arm reviews with its own text: the system prompt, the copies its prompt names and the folder it may read.
    const argOf = (call: { args: string[] }, flag: string) => call.args[call.args.indexOf(flag) + 1];
    for (const key of ['replay-1.review', 'r6-demo-r1.review']) {
      const candidate = calls.find(call => call.key === key && call.arm === 'candidate');
      const baseline = calls.find(call => call.key === key && call.arm === 'baseline');
      expect(argOf(candidate, '--append-system-prompt'), key).toContain('CANDIDATE-MARK');
      expect(argOf(baseline, '--append-system-prompt'), key).not.toContain('CANDIDATE-MARK');
      expect(argOf(baseline, '--append-system-prompt'), key).toContain('You are an independent reviewer in a fresh context.');
      // The copies a review reads are its arm's own folder, outside <out> (blind, [AC:spec-9-1]).
      const copies = (call: { args: string[] }) => argOf(call, '--add-dir');
      expect(copies(baseline), key).not.toBe(copies(candidate));
      expect(argOf(baseline, '-p'), key).toContain(`\`${join(copies(baseline), 'SKILL.md')}\``);
      expect(argOf(baseline, '-p'), key).not.toContain(copies(candidate));
      expect(argOf(candidate, '-p'), key).toContain(`\`${join(copies(candidate), 'SKILL.md')}\``);
      expect(baseline.args).not.toContain(copies(candidate));
      for (const [name, file] of REVIEWER_FILES) {
        expect(baseline.text[name], `${key} ${name}`).toBe(sha(shown(file)));
        expect(candidate.text[name], `${key} ${name}`).toBe(sha(readFileSync(join(repo, file))));
      }
      // The prompts differ only in the folder of the copies and the work folder.
      const neutral = (call: { args: string[]; cwd: string }) => argOf(call, '-p').split(copies(call)).join('<text>').split(call.cwd).join('<work>');
      expect(neutral(baseline), key).toBe(neutral(candidate));
      // A review is not told which arm it is: not in its prompt, its folder or any other argument.
      for (const call of [candidate, baseline]) expect(`${call.cwd}\n${call.args.filter((arg: string) => !arg.includes('CANDIDATE-MARK')).join('\n')}`, `${key} ${call.arm}`).not.toMatch(/candidate|baseline/i);
    }
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    // The baseline's hash is the hash of a tree that holds origin/main's four files.
    expect(results).toMatchObject({ baselineRef: 'origin/main', baselineSha256: textSha256(benchRepo()), textSha256: textSha256(repo), reps: 3 });
    expect(results.baselineSha256).not.toBe(results.textSha256);
    expect(results.summary.arms.baseline.r6.counts).toEqual([1, 1, 1]);
    expect(results.summary.arms.candidate.replay).toEqual({ caught: 1, of: 2 });
    // The expected cost and the cap are said before any review starts.
    const lines = run.stdout.split('\n');
    const costLine = lines.findIndex(line => line.startsWith('Expected cost: about $20 (22 subject reviews'));
    expect(costLine).toBeGreaterThan(-1);
    expect(lines[costLine]).toContain('cap $400 (--budget-usd)');
    expect(costLine).toBeLessThan(lines.findIndex(line => line.startsWith('## ')));
  });

  it('[AC:spec-5-1] --baseline names another ref; a ref that git cannot show is a usage error before any review', () => {
    const repo = twoArmRepo();
    git(repo, 'branch', 'v-old', 'origin/main');
    const { run, out } = bench(['--only', 'vacuous', '--baseline', 'v-old'], { repo });
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).baselineRef).toBe('v-old');
    expect(run.stdout).toContain('baseline = v-old');
    const missing = bench(['--baseline', 'no-such-ref'], { repo });
    expect(missing.run.status).toBe(2);
    expect(missing.run.stderr).toContain('no-such-ref');
    expect(missing.calls).toEqual([]);
  });

  it('[AC:spec-5-1] one cap covers both arms: with room for one review, the other arm\'s review never starts', () => {
    const { run, calls } = bench(['--only', 'vacuous', '--budget-usd', '3.2'], { repo: twoArmRepo(), cost: '0.5', sleepMs: '300' });
    expect(calls.filter(call => call.key.endsWith('.review'))).toHaveLength(1);
    expect(run.stdout).toContain('not run (cap)');
    expect(run.status).toBe(3);
  });

  it('[AC:spec-9-2] [AC:spec-5-2] the rule: no judged group worse than main by more than main\'s spread, or the floor when the spread is below it; replay is not judged; a group better by more than that is a gain', () => {
    // Inside main's range in every group.
    const inside = judge(summaryOf(arm([6, 5, 6], [0, 0, 1], [15, 15, 15]), MAIN));
    expect(inside.verdict).toBe('PASS');
    expect(inside.gains).toEqual([]);
    expect(inside.rules.map((rule: { name: string }) => rule.name)).toEqual(['r6', 'controls', 'vacuous']);
    expect(ruleOf(summaryOf(arm([6, 5, 6], [0, 0, 1], [15, 15, 15]), MAIN), 'r6')).toMatchObject({ spread: 2, tolerance: 1.63, holds: true, gain: false });
    // Within 2*SE (1.63) holds; past 2*SE fails.
    expect(ruleOf(summaryOf(arm([4, 4, 3], [0, 1, 0], MAIN_VACUOUS), MAIN), 'r6').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([3, 3, 4], [0, 1, 0], MAIN_VACUOUS), MAIN), 'r6').holds).toBe(false);
    expect(judge(summaryOf(arm([3, 3, 4], [0, 1, 0], MAIN_VACUOUS), MAIN)).verdict).toBe('FAIL');
    // Controls count false positives, so more is worse: 1.00 against 0.33 is inside 2*SE (0.94); 1.33 is past it.
    expect(ruleOf(summaryOf(arm([5, 4, 6], [1, 1, 1], MAIN_VACUOUS), MAIN), 'controls').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([5, 4, 6], [1, 1, 2], MAIN_VACUOUS), MAIN), 'controls').holds).toBe(false);
    expect(judge(summaryOf(arm([5, 4, 6], [1, 1, 2], MAIN_VACUOUS), MAIN)).verdict).toBe('FAIL');
    // A steady main has spread 0: the floor is the tolerance, so one stray miss over the runs holds and two fail.
    const steady = arm([5, 5, 5], [0, 0, 0], [15, 15, 15]);
    expect(ruleOf(summaryOf(arm([5, 5, 4], [0, 0, 0], [15, 15, 15]), steady), 'r6')).toMatchObject({ spread: 0, tolerance: 0.33, holds: true });
    expect(ruleOf(summaryOf(arm([5, 4, 4], [0, 0, 0], [15, 15, 15]), steady), 'r6')).toMatchObject({ spread: 0, tolerance: 0.33, holds: false });
    // Gain: better by more than 2*SE (1.63). For controls that is fewer false positives.
    expect(ruleOf(summaryOf(arm([7, 6, 7], [0, 1, 0], MAIN_VACUOUS), MAIN), 'r6').gain).toBe(true);
    expect(ruleOf(summaryOf(arm([7, 6, 6], [0, 1, 0], MAIN_VACUOUS), MAIN), 'r6').gain).toBe(false);
    const fewer = judge(summaryOf(arm([8, 7, 7], [0, 0, 1], MAIN_VACUOUS), arm([5, 4, 6], [2, 3, 2], MAIN_VACUOUS)));
    expect(fewer.gains).toEqual(['r6', 'controls']);
    expect(fewer.verdict).toBe('PASS');
    // A gain in one group does not excuse a loss in another.
    const mixed = judge(summaryOf(arm([8, 7, 7], [2, 1, 2], MAIN_VACUOUS), MAIN));
    expect(mixed.gains).toEqual(['r6']);
    expect(mixed.verdict).toBe('FAIL');
    // Replay is reported only: 0 of 18 against main's 18 of 18 changes nothing.
    expect(judge(summaryOf(arm([5, 4, 6], [0, 1, 0], MAIN_VACUOUS, 0), arm([5, 4, 6], [0, 1, 0], MAIN_VACUOUS, 18))).verdict).toBe('PASS');
    // An incomplete run has no verdict, and arms with unequal runs still compare by their means (n_c=2, n_b=3 => 2*SE = 1.83).
    expect(judge(summaryOf(arm([6, 5, 6], [0, 0, 1], [15, 15, 15]), MAIN, { incomplete: true })).verdict).toBe('incomplete');
    expect(ruleOf(summaryOf(arm([4, 3], [0, 1], [15, 15]), MAIN), 'r6').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([3, 3], [0, 1], [15, 15]), MAIN), 'r6').holds).toBe(false);
    const gained = fromSummary(summaryOf(arm([8, 7, 7], [0, 1, 0], MAIN_VACUOUS), MAIN));
    expect(gained.stdout).toContain('1. R6 defects found per run: candidate 8, 7, 7 of 8 (mean 7.33); baseline 5, 4, 6 of 8 (mean 5, spread 2, 2SE 1.63): holds: yes (gain)');
    expect(gained.stdout).toContain('Gain: r6');
    expect(gained.status).toBe(0);
  });

  it('[AC:spec-9-2] [AC:spec-5-2] [AC:spec-5-4] FAIL: with every model call stubbed, a candidate that drops below a steady main by more than the floor fails, and the record keeps both arms per group', () => {
    const repo = twoArmRepo();
    const scorer = createHash('sha256').update(readFileSync(join(subjects, 'replay', 'score-prompt.md'))).digest('hex');
    // main finds the R6 defect in all three runs; the candidate misses it in runs 1 and 2 (one miss would be inside the floor).
    const canned = { 'candidate.1.r6-demo-r1.score': MISSED('S1'), 'candidate.2.r6-demo-r1.score': MISSED('S1') };
    const { run, out, calls, record } = bench(['--reps', '3', '--vacuous-runs', String(VACUOUS_RUNS), '--jobs', '8', '--record', '--model', 'claude-test-model'], { repo, canned });
    expect(calls.every(call => call.args[0] === '-p')).toBe(true);
    // Blind: no call saves a transcript, so no later review can find a scorer prompt (an answer key) on disk.
    expect(calls.every(call => call.args.includes('--no-session-persistence'))).toBe(true);
    expect(run.stdout).toContain('1. R6 defects found per run: candidate 0, 0, 1 of 1 (mean 0.33); baseline 1, 1, 1 of 1 (mean 1, spread 0, floor 0.33): holds: no');
    expect(run.stdout).toContain('3. Vacuous test found per run: candidate 20, 20, 20 of 20 (mean 20); baseline 20, 20, 20 of 20 (mean 20, spread 0, floor 3): holds: yes');
    expect(run.stdout.trim().split('\n')).toContain('FAIL');
    expect(run.status).toBe(1);
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    const saved = JSON.parse(readFileSync(record, 'utf8'));
    expect(saved).toEqual({
      textSha256: textSha256(repo), baselineRef: 'origin/main', baselineSha256: results.baselineSha256,
      model: 'claude-test-model', effort: 'medium', scorerSha256: scorer, attempts: 1, date: results.date, reps: 3,
      replay: { candidate: { caught: 1, of: 2 }, baseline: { caught: 1, of: 2 } },
      r6: { of: 1, candidate: [0, 0, 1], baseline: [1, 1, 1], spread: 0, tolerance: 0.33, holds: false, gain: false },
      controls: { candidate: [1, 1, 1], baseline: [1, 1, 1], spread: 0, tolerance: 0.33, holds: true, gain: false },
      vacuous: { of: 20, candidate: [20, 20, 20], baseline: [20, 20, 20], spread: 0, tolerance: 3, holds: true, gain: false },
      gains: [], verdict: 'FAIL',
    });
    expect(saved.baselineSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.baselineSha256).not.toBe(saved.textSha256);
    // --from prints the same verdict from the saved run, and records it again.
    const again = spawnSync(process.execPath, [join(repo, 'scripts', 'trial', 'reviewer-bench.mjs'), '--from', join(out, 'results.json'), '--record'], { cwd: repo, encoding: 'utf8' });
    expect(again.stdout).toContain('baseline 1, 1, 1 of 1 (mean 1, spread 0, floor 0.33): holds: no');
    expect(again.status).toBe(1);
    expect(JSON.parse(readFileSync(record, 'utf8'))).toEqual({ ...saved, attempts: 2 });
  });

  it('[AC:spec-5-2] [AC:spec-5-4] PASS: a candidate inside main\'s own spread passes, where the same drop against a steady main would fail', () => {
    // main finds the R6 defect in runs 1 and 3 (spread 1, mean 0.67); the candidate only in run 3 (mean 0.33).
    const canned = { 'baseline.2.r6-demo-r1.score': MISSED('S1'), 'candidate.1.r6-demo-r1.score': MISSED('S1'), 'candidate.2.r6-demo-r1.score': MISSED('S1') };
    const { run, out } = bench(['--reps', '3', '--jobs', '8'], { repo: twoArmRepo(), canned });
    expect(run.stdout).toContain('1. R6 defects found per run: candidate 0, 0, 1 of 1 (mean 0.33); baseline 1, 0, 1 of 1 (mean 0.67, spread 1, 2SE 0.94): holds: yes');
    expect(run.stdout).not.toContain('Gain:');
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'))).toMatchObject({ verdict: 'PASS', gains: [] });
  });

  it('[AC:spec-5-2] [AC:spec-5-4] gain: the output names the group where the candidate beats main by more than the tolerance', () => {
    // main never finds the vacuous test; the candidate finds it in all 5 reviews of every run (5 is above the floor of 3).
    const { run, out } = bench(['--reps', '3', '--vacuous-runs', '5', '--jobs', '8'], { repo: twoArmRepo(), canned: { 'baseline.vacuous-demo-vacuous.score': MISSED('V1') } });
    expect(run.stdout).toContain('3. Vacuous test found per run: candidate 5, 5, 5 of 5 (mean 5); baseline 0, 0, 0 of 5 (mean 0, spread 0, floor 3): holds: yes (gain)');
    expect(run.stdout).toContain('Gain: vacuous');
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).gains).toEqual(['vacuous']);
    // When main also blocks nothing on the control, the candidate's one false finding per run is a loss there:
    // the gain is still named, and the run fails.
    const worse = bench(['--reps', '2', '--vacuous-runs', '5', '--jobs', '8'], { repo: twoArmRepo(), canned: { 'baseline.vacuous-demo-vacuous.score': MISSED('V1'), 'baseline.control-3.review': review([]) } });
    expect(worse.run.stdout).toContain('2. Controls false blocking findings per run: candidate 1, 1 (mean 1); baseline 0, 0 (mean 0, spread 0, floor 0.5): holds: no');
    expect(worse.run.stdout).toContain('Gain: vacuous');
    expect(worse.run.stdout.trim().split('\n')).toContain('FAIL');
    expect(worse.run.status).toBe(1);
  });

  it('[AC:spec-9-3] [AC:spec-5-3] [AC:spec-5-4] same text: when this tree\'s text equals the baseline\'s, the run says so, runs one arm and ends same-text, which --record refuses', () => {
    const repo = benchRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    const { run, out, calls } = bench(['--reps', '2', '--vacuous-runs', '5'], { repo });
    expect(run.stdout).toContain('Same text: the reviewer text in this tree equals origin/main\'s');
    expect(run.stdout).toContain('one arm');
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every(call => call.arm === 'candidate')).toBe(true);
    expect(reviewsOf(calls, 'candidate')).toEqual({ 'replay-1.review': 1, 'replay-2.review': 1, 'control-3.review': 2, 'r6-demo-r1.review': 2, 'vacuous-demo-vacuous.review': 10 });
    expect(run.stdout).toContain('1. R6 defects found per run: 1, 1 of 1 (mean 1)');
    expect(run.stdout).not.toContain('holds:');
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    expect(results.baselineSha256).toBe(textSha256(repo));
    expect(results.textSha256).toBe(textSha256(repo));
    expect(results.summary.sameText).toBe(true);
    expect(Object.keys(results.summary.arms)).toEqual(['candidate']);
    // Nothing was compared, so the verdict is not PASS.
    expect(results.verdict).toBe('same-text');
    expect(run.stdout.trim().split('\n').at(-2)).toBe('same-text');
    expect(run.stdout.trim().split('\n')).not.toContain('PASS');
    expect(run.status).toBe(0);
    expect(judge(summaryOf(arm([5, 5], [0, 0], [16, 16]), undefined, { sameText: true })).verdict).toBe('same-text');
    // --record refuses it before any review, and refuses the saved run through --from: a record is a comparison.
    writeFileSync(record, '{"kept":true}\n');
    const refused = bench(['--reps', '2', '--vacuous-runs', String(VACUOUS_RUNS), '--record'], { repo });
    expect(refused.run.status).toBe(2);
    expect(refused.run.stderr).toContain('--record needs two reviewer texts');
    expect(refused.calls).toEqual([]);
    const full = bench(['--reps', '2', '--vacuous-runs', String(VACUOUS_RUNS), '--jobs', '8'], { repo });
    expect(JSON.parse(readFileSync(join(full.out, 'results.json'), 'utf8'))).toMatchObject({ verdict: 'same-text', summary: { incomplete: false } });
    const from = spawnSync(process.execPath, [join(repo, 'scripts', 'trial', 'reviewer-bench.mjs'), '--from', join(full.out, 'results.json'), '--record'], { cwd: repo, encoding: 'utf8' });
    expect(from.status).toBe(2);
    expect(from.stderr).toContain('--record needs two reviewer texts');
    expect(readFileSync(record, 'utf8')).toBe('{"kept":true}\n');
    // One word of difference in any of the four files brings the second arm back.
    const skill = REVIEWER_FILES[1][1];
    const changed = bench(['--only', 'vacuous'], { repo: benchRepo({ [skill]: readFileSync(join(root, skill), 'utf8') + 'x\n' }) });
    expect(changed.run.stdout).not.toContain('Same text:');
    expect(changed.calls.map(call => call.arm).sort()).toContain('baseline');
  });

  it('[AC:spec-9-3] the text hash covers each file\'s name and length, so text moved from one file to the next is another text', () => {
    // The last line of testing-review.md becomes the first line of testing.md: the four files end to end hold the same bytes.
    const [, reviewFile] = REVIEWER_FILES[2];
    const [, testingFile] = REVIEWER_FILES[3];
    const reviewText = readFileSync(join(root, reviewFile), 'utf8');
    const cut = reviewText.lastIndexOf('\n', reviewText.length - 2) + 1;
    expect(cut).toBeGreaterThan(0);
    const moved = benchRepo({ [reviewFile]: reviewText.slice(0, cut), [testingFile]: reviewText.slice(cut) + readFileSync(join(root, testingFile), 'utf8') });
    const endToEnd = (repo: string) => Buffer.concat(REVIEWER_FILES.map(([, file]) => readFileSync(join(repo, file))));
    const same = benchRepo();
    expect(endToEnd(moved).equals(endToEnd(same))).toBe(true);
    expect(textSha256(moved)).not.toBe(textSha256(same));
    // Renaming alone: the same bytes under another file's name hash differently too.
    expect(textSha256(benchRepo({ [reviewFile]: readFileSync(join(root, testingFile), 'utf8'), [testingFile]: reviewText }))).not.toBe(textSha256(same));
    // So the run compares the two texts instead of calling them the same.
    const { run, out, calls } = bench(['--only', 'vacuous'], { repo: moved });
    expect(run.stdout).not.toContain('Same text:');
    expect(new Set(calls.map(call => call.arm))).toEqual(new Set(['candidate', 'baseline']));
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    expect(results.textSha256).toBe(textSha256(moved));
    expect(results.baselineSha256).toBe(textSha256(same));
  });

  it('[AC:spec-9-1] blind: a review gets no arm name in its environment, arguments, prompt or folder, nothing it is given leads to the scores or to its arm, and no score, scorer prompt, earlier result or job map is where it can read', () => {
    // --jobs 1: each later review starts after earlier reviews were scored, so score files exist while it runs.
    // No job map for the stub (blind), and the bench is started in the repository with variables that name it.
    const { run, out, calls, temp } = bench(['--reps', '2', '--jobs', '1', '--effort', 'high'], { repo: twoArmRepo(), blind: true });
    expect(run.status).toBe(0);
    const reviews = calls.filter(call => call.role === 'review');
    expect(new Set(reviews.map(call => `${call.arm}.${call.rep}`))).toEqual(new Set(['candidate.1', 'candidate.2', 'baseline.1', 'baseline.2']));
    expect(calls.some(call => call.role === 'score')).toBe(true);
    // Every call, the scorer's too, gets only its role and an opaque job from the bench (JOYCRAFT_BENCH_CLAUDE is the test's).
    for (const call of calls) {
      expect(Object.keys(call.env).sort(), call.key).toEqual(['JOYCRAFT_BENCH_CLAUDE', 'JOYCRAFT_BENCH_JOB', 'JOYCRAFT_BENCH_ROLE']);
      expect(call.env.JOYCRAFT_BENCH_JOB, call.key).toMatch(/^[0-9a-f]{8}$/);
      expect(call.env.JOYCRAFT_BENCH_ROLE, call.key).toBe(call.key.split('.').at(-1));
      // Its PWD is its own working folder, not the folder the bench was started in (the repository), and it is not
      // told the folder the bench came from or was started from either (OLDPWD, INIT_CWD).
      expect(call.shell, call.key).toEqual({ PWD: call.cwd });
      // The bench was started from a Claude Code session's shell. No variable of that session reaches a call: not
      // its effort, its session, its entry point or another model. What the CLI signs in with does.
      const claudeCode = call.names.filter((name: string) => /^(CLAUDE|ANTHROPIC_)/.test(name) || name in SESSION_ENV);
      expect(claudeCode.filter((name: string) => !AUTH.includes(name)), call.key).toEqual([]);
      expect(claudeCode, call.key).toEqual(expect.arrayContaining(['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']));
      expect(call.names, call.key).toEqual(expect.arrayContaining(['HOME', 'PATH']));
      // The effort of a call is the flag's alone: --effort for a review, the bench's own for the other roles.
      expect(call.args[call.args.indexOf('--effort') + 1], call.key).toBe({ review: 'high', repro: 'medium', score: 'low', level: 'low' }[call.role as string]);
    }
    expect(AUTH_VARIABLES).toEqual(AUTH);
    const roots = new Set<string>();
    for (const call of reviews) {
      const label = `${call.key} ${call.arm} run ${call.rep}`;
      // No variable of a review names <out>, the repository or the subjects folder: not PWD, not PATH, not a tool's own.
      expect(call.envPointers, label).toEqual([]);
      // Its stage is its own: one folder under the run folder, which is directly under the system temp folder.
      // <out> is not in the system temp folder at all.
      const stage = dirname(call.cwd);
      roots.add(dirname(stage));
      expect(dirname(dirname(stage)), label).toBe(temp);
      expect(out.startsWith(temp + sep), label).toBe(false);
      for (const dir of call.addDirs) expect(dirname(dir), `${label} ${dir}`).toBe(stage);
      // All it can list, from its folders up to and through the system temp folder, is in its own stage.
      expect(call.seen.length, label).toBeGreaterThan(0);
      for (const file of call.seen) expect(file.startsWith(stage + sep), `${label} ${file}`).toBe(true);
      // No arm name in what it is told or in any file name it can list (the system prompt is the text under test).
      const inside = (file: string) => relative(stage, file);
      const told = [call.env.JOYCRAFT_BENCH_JOB, call.env.JOYCRAFT_BENCH_ROLE, relative(temp, call.cwd), ...call.args.filter((arg: string) => !arg.includes('CANDIDATE-MARK')), ...call.seen.map(inside)].join('\n');
      expect(told, label).not.toMatch(/candidate|baseline/i);
      // Its folders do not name its subject's group or its run either.
      expect([inside(call.cwd), ...call.addDirs.map(inside), call.env.JOYCRAFT_BENCH_JOB].join('\n'), label).not.toMatch(/control|vacuous|r6|replay|rep\d/i);
      // No score, scorer prompt, answer key, saved review or result among the files it can read, and none of them
      // names <out>, the repository or the subjects folder.
      expect(call.seen.map(inside).filter((file: string) => /score|\.review\.|results|jobs\.json|seed|catalogue|subjects\.json/i.test(file)), label).toEqual([]);
      expect(call.pointers, label).toEqual([]);
      expect(call.seen, label).toContain(join(call.addDirs[0], 'SKILL.md'));
      // While it runs, nothing on disk says which job is which arm: no jobs.json, and no file of <out> named by arm.
      expect(call.outNow.jobs, label).toBe(false);
      expect(call.outNow.armNamed, label).toEqual([]);
    }
    expect(roots.size).toBe(1);
    expect(new Set(reviews.map(call => dirname(call.cwd))).size).toBe(reviews.length);
    // The later reviews did run beside the earlier jobs' prompts, reviews and scores in <out>.
    expect(Math.max(...reviews.map(call => call.outNow.files))).toBeGreaterThan(10);
    // A checkout subject's inputs are a copy in its own stage, not the subjects folder (whose parents hold the answers).
    const replay = reviews.find(call => call.key === 'replay-1.review');
    expect(replay.addDirs).toHaveLength(2);
    expect(replay.inputs).toEqual({ files: ['diff.patch', 'prompt.md'], promptIsMine: true });
    expect(replay.addDirs[1].startsWith(subjects)).toBe(false);
    expect(rewriteInputs('patch `/x/checks/control/work/inputs-3/diff.patch`, not /x/checks/control/work/inputs-31/a; dir /x/checks/control/work/inputs-3.', '/y/control/work/inputs-3', '/stage/inputs/inputs-3'))
      .toBe('patch `/stage/inputs/inputs-3/diff.patch`, not /x/checks/control/work/inputs-31/a; dir /stage/inputs/inputs-3.');
    // When the run has ended: the scores, the scorer prompts and the job map are in <out>, named by arm for a
    // reader, and the run folder is gone.
    for (const file of ['prompts/candidate.rep1.r6-demo-r1.score.md', 'runs/baseline.rep1.r6-demo-r1.score.json', 'prompts/baseline.rep2.control-3.review.md', 'jobs.json', 'results.json']) expect(existsSync(join(out, file)), file).toBe(true);
    const map = JSON.parse(readFileSync(join(out, 'jobs.json'), 'utf8'));
    expect(map[replay.job]).toEqual({ arm: replay.arm, rep: replay.rep, subject: 'replay-1', id: 'replay-1' });
    expect(readdirSync(temp)).toEqual([]);
    expect(existsSync(join(out, 'work'))).toBe(false);
  });

  it('[AC:spec-9-1] a review\'s stage holds only its own subject: no other subject\'s, round\'s or arm\'s inputs, no path to the subjects folder or the repository, and its own Git history only', () => {
    const repo = twoArmRepo();
    const revision = String(git(repo, 'rev-parse', 'HEAD')).trim();
    // A later commit of the repository, as the fix of a replayed defect is: no replayed review may find it.
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'fix: the defect of spec 1');
    const later = String(git(repo, 'rev-parse', 'HEAD')).trim();
    // The real subjects' shape: a later round of spec 1, whose prompt lists the open blocking findings of round 1.
    // Those are the answer key of replay-1. Its prompt also names its own inputs folder inside the subjects folder.
    const from = join(tempDir(), 'subjects');
    cpSync(subjects, from, { recursive: true });
    const MARK = 'ANSWER-OF-SPEC-1-ROUND-1';
    const listFile = join(from, 'control', 'subjects.json');
    const list = JSON.parse(readFileSync(listFile, 'utf8')).map((entry: object) => ({ ...entry, revision }));
    writeFileSync(listFile, JSON.stringify([...list, { n: 4, kind: 'later-round', feature: 'demo', spec: 1, round: 2, revision }]));
    const catalogueFile = join(from, 'replay', 'replay-catalogue.json');
    writeFileSync(catalogueFile, JSON.stringify([...JSON.parse(readFileSync(catalogueFile, 'utf8')), { feature: 'demo', spec: 1, round: 2, blocking: [{ id: 'd4-still-open', at: 'src/a.mjs:12', text: 'The fix checks one of two paths.' }] }]));
    const inputs = join(from, 'control', 'work', 'inputs-4');
    mkdirSync(inputs);
    writeFileSync(join(inputs, 'diff.patch'), 'diff --git a/src/a.mjs b/src/a.mjs\n');
    writeFileSync(join(inputs, 'prompt.md'), `You are dispatched as the independent reviewer for demo spec 1, round 2.\n\n- verify skill: \`/checks/control/today/SKILL.md\`\n- the change: \`${join(inputs, 'diff.patch')}\`\n\nOpen blocking findings from the previous round:\n\n- \`src/a.mjs:10\`: ${MARK} A path from the user is read without a check.\n`);
    // A copied subject as the real ones are: a Git repository whose reflog names the folder it was cloned from (three
    // of the real subjects' do), with files Git does not track that name the subject's own folder. That folder is in
    // the subjects folder, two folders from the R6 answer key: a test runner's cache under node_modules (all nine
    // real copy subjects have one) and a coverage report.
    const demo = join(from, 'r6', 'subjects', 'demo-r1');
    git(demo, 'init', '-q');
    git(demo, 'add', '-A');
    git(demo, 'commit', '-q', '-m', 'subject');
    const logs = join(demo, '.git', 'logs');
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, 'HEAD'), `0000000 1111111 t <t@example.invalid> 0 +0000\tclone: from ${demo}\n`);
    mkdirSync(join(demo, 'node_modules', '.vitest-cache'), { recursive: true });
    writeFileSync(join(demo, 'node_modules', '.vitest-cache', '_manifest-demo-r1-0a1b2c.json'), JSON.stringify({ root: demo, files: {} }));
    writeFileSync(join(demo, 'node_modules', '.vitest-cache', 'results.json'), '{}');
    mkdirSync(join(demo, 'node_modules', 'dep'));
    writeFileSync(join(demo, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
    mkdirSync(join(demo, 'coverage'));
    writeFileSync(join(demo, 'coverage', 'lcov.info'), `SF:${join(demo, 'src', 'api.ts')}\n`);
    // Real checkouts (only pnpm is faked), no job map, and all 8 reviews running at once: each looks around only
    // when the other 7 have their folders too.
    const { run, calls, temp } = bench(['--only', 'replay,r6', '--jobs', '8'], { repo, from, blind: true, checkout: true, together: 8, marks: [MARK], later });
    expect(run.stdout).not.toContain('not run');
    const reviews = calls.filter(call => call.role === 'review');
    expect(reviews.map(call => `${call.arm} ${call.key}`).sort()).toEqual(['candidate', 'baseline'].flatMap(name => ['replay-1', 'replay-2', 'replay-4', 'r6-demo-r1'].map(id => `${name} ${id}.review`)).sort());
    for (const call of reviews) {
      const label = `${call.key} ${call.arm}`;
      const stage = dirname(call.cwd);
      expect(call.together, label).toBe(8);
      // It can list its own stage and nothing else: the run folder above it cannot be listed (root can list anything).
      for (const file of call.seen) expect(file.startsWith(stage + sep), `${label} ${file}`).toBe(true);
      if (process.getuid?.() !== 0) expect(call.aboveListable, label).toBe(false);
      // Round 1's findings are in the hands of round 2's own review only: they are its task, and replay-1's answer.
      expect(call.marked, label).toEqual(call.key === 'replay-4.review' ? [join(stage, 'inputs', 'prompt.md')] : []);
      // No file it can read names the subjects folder, the repository or <out>: not the saved prompt, not Git's files.
      expect(call.pointers, label).toEqual([]);
      if (call.key === 'r6-demo-r1.review') {
        expect(call.readme, label).toBe(true);
        // The copy keeps the subject and its packages, and loses the cache and the report that named its folder.
        expect(call.seen, label).toContain(join(call.cwd, 'node_modules', 'dep', 'index.js'));
        expect(call.seen.filter((file: string) => /\.vitest-cache|lcov\.info/.test(file)), label).toEqual([]);
        continue;
      }
      // Its inputs are its own subject's two files, and the saved prompt is the prompt it got.
      expect(call.inputs, label).toEqual({ files: ['diff.patch', 'prompt.md'], promptIsMine: true });
      // A real checkout of its revision with its own objects: no alternates file, and no commit made after the revision.
      expect(call.git, label).toEqual({ head: revision, alternates: false, later: false });
    }
    expect(readdirSync(temp)).toEqual([]);
    // Another reviewer is told the request and the change only: its inputs hold the patch, not the Joycraft prompt.
    const vanilla = bench(['--only', 'replay', '--reviewer', 'vanilla'], { from, blind: true }).calls.filter(call => call.role === 'review');
    expect(vanilla.map(call => call.key).sort()).toEqual(['replay-1.review', 'replay-2.review', 'replay-4.review']);
    for (const call of vanilla) {
      expect(call.inputs, call.key).toEqual({ files: ['diff.patch'], promptIsMine: false });
      expect(call.pointers, call.key).toEqual([]);
      expect(call.marked, call.key).toEqual([]);
    }
    // A file Git tracks that names the subjects folder cannot be removed without changing the subject, so the
    // subject is not reviewed, and its setup log says which file.
    writeFileSync(join(demo, 'NOTES.md'), `Made in ${demo}.\n`);
    git(demo, 'add', 'NOTES.md');
    git(demo, 'commit', '-q', '-m', 'notes');
    const tracked = bench(['--only', 'r6'], { from, blind: true });
    expect(tracked.calls).toEqual([]);
    expect(tracked.run.stdout).toContain('| r6-demo-r1 | not run (setup) |');
    expect(tracked.run.status).toBe(3);
    expect(readFileSync(join(tracked.out, 'runs', 'candidate.rep1.r6-demo-r1.review.setup.log'), 'utf8')).toContain('NOTES.md');
    expect(readdirSync(tracked.temp)).toEqual([]);
  });

  it('[AC:spec-9-1] --out inside the system temp folder, or a folder that holds it, is refused before any review: a review could walk up to the scores', () => {
    const places: [string, (dir: string) => string][] = [
      ['inside it', dir => join(dir, 'tmp', 'bench-out')],
      ['the folder itself', dir => join(dir, 'tmp')],
      ['a folder that holds it', dir => dir],
      ['inside it through a link', dir => { symlinkSync(join(dir, 'tmp'), join(dir, 'link')); return join(dir, 'link', 'bench-out'); }],
    ];
    for (const [name, outAt] of places) {
      const { run, calls, temp, out } = bench(['--only', 'vacuous'], { outAt });
      expect(run.status, name).toBe(2);
      expect(run.stderr, name).toContain('--out must be outside the system temp folder');
      expect(calls, name).toEqual([]);
      expect(readdirSync(temp), name).toEqual([]);
      expect(existsSync(join(out, 'runs')), name).toBe(false);
    }
    // The default <out> is in the repository; a folder beside the system temp folder is fine too.
    expect(bench(['--only', 'vacuous']).run.status).toBe(3);
  });

  it('[AC:spec-9-1] a run that is stopped (SIGTERM) or that throws ends its calls and removes its stage', async () => {
    const plan = benchPlan(['--only', 'vacuous'], { sleepMs: '60000' });
    const child = spawn(process.execPath, plan.argv, { cwd: plan.repo, env: plan.env, stdio: 'ignore' });
    const ended = new Promise<number | null>(resolve => child.on('close', code => resolve(code)));
    try {
      // Wait for the review to be in flight: the stub logs its call when it starts.
      for (let waited = 0; !existsSync(plan.log) && waited < 15000; waited += 50) await new Promise(resolve => setTimeout(resolve, 50));
      expect(existsSync(plan.log)).toBe(true);
      expect(readdirSync(plan.temp)).toHaveLength(1);
      child.kill('SIGTERM');
      // 143 = 128 + SIGTERM: the run says it was stopped, after it has cleaned up.
      expect(await ended).toBe(143);
    } finally {
      child.kill('SIGKILL');
    }
    expect(readdirSync(plan.temp)).toEqual([]);
    const [call] = callsOf(plan);
    expect(call).toMatchObject({ key: 'vacuous-demo-vacuous.review', arm: 'candidate' });
    // The review process is ended too, not left to run on in a folder that is gone.
    const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (let waited = 0; alive(call.pid) && waited < 5000; waited += 50) await new Promise(resolve => setTimeout(resolve, 50));
    expect(alive(call.pid)).toBe(false);
    // What it had done is kept and labelled: an incomplete result and the job map.
    expect(JSON.parse(readFileSync(join(plan.out, 'results.json'), 'utf8'))).toMatchObject({ verdict: 'incomplete', records: [{ incomplete: true }] });
    expect(existsSync(join(plan.out, 'jobs.json'))).toBe(true);

    // A thrown error: the folder for the call's result is gone when the review returns.
    const broken = bench(['--only', 'r6,vacuous', '--jobs', '1'], { breakRuns: true });
    expect(broken.run.status).toBe(1);
    expect(broken.run.stderr).toContain('ENOENT');
    expect(broken.calls).toHaveLength(1);
    expect(readdirSync(broken.temp)).toEqual([]);

    // With three jobs at a time, one job throws (its prompt cannot be read) and the rest of the 16 wait: the first
    // job, before any call has started, and the fifth, while other reviews are in flight. The calls in flight are
    // ended and no job starts after it, so no stage is made in a run folder that is gone: nothing is left in the
    // system temp folder, and every file of <out> has its name by arm.
    for (const [inputs, setUp, inFlight] of [['inputs-1', 3, 0], ['inputs-3', 5, 3]] as const) {
      const from = join(tempDir(), 'subjects');
      cpSync(subjects, from, { recursive: true });
      rmSync(join(from, 'control', 'work', inputs, 'prompt.md'));
      mkdirSync(join(from, 'control', 'work', inputs, 'prompt.md'));
      const many = bench(['--jobs', '3', '--reps', '2'], { repo: twoArmRepo(), from, sleepMs: '400' });
      expect(many.run.status, inputs).toBe(1);
      expect(many.run.stderr, inputs).toContain('EISDIR');
      expect(many.calls.length, inputs).toBeGreaterThanOrEqual(inFlight);
      expect(readdirSync(many.temp), inputs).toEqual([]);
      const files = ['prompts', 'runs'].flatMap(dir => readdirSync(join(many.out, dir)));
      expect(files.filter(name => !/^(candidate|baseline)\.rep\d\./.test(name)), inputs).toEqual([]);
      // The jobs up to the one that threw were set up, that one as far as its prompt; the later ones never were.
      expect(files.filter(name => name.endsWith('.review.setup.log')).length, inputs).toBeLessThanOrEqual(setUp);
      expect(many.calls.filter(call => call.role === 'review').length, inputs).toBeLessThanOrEqual(setUp - 1);
      // The fourth job's review was in flight when the fifth threw: it was ended there, so it was never scored.
      if (inputs === 'inputs-3') expect(many.calls.filter(call => call.arm === 'baseline' && call.key.startsWith('replay-2.') && call.role !== 'review'), inputs).toEqual([]);
    }
  });

  it('[AC:spec-9-2] the tolerance of a group is never below its floor, a named constant with its reason beside it', () => {
    expect(FLOOR).toEqual({ r6: { counts: 1, per: 'arm' }, controls: { counts: 1, per: 'arm' }, vacuous: { counts: 3, per: 'run' } });
    const source = readFileSync(script, 'utf8');
    const comment = source.slice(source.lastIndexOf('/**', source.indexOf('export const FLOOR')), source.indexOf('export const FLOOR'));
    expect(comment.trimEnd().endsWith('*/')).toBe(true);
    for (const reason of ['9 runs', '56 reviews', '0.8']) expect(comment, reason).toContain(reason);
    // Where those numbers come from, as the saved runs show it: 6 texts on two dates, and 4 of 5 reviews in one run.
    for (const origin of ['6 reviewer texts', '2026-11-23', 'high effort', '4 of 5']) expect(comment, origin).toContain(origin);
    expect(comment).not.toContain('of one reviewer text');
    const vacuousNote = source.slice(source.indexOf('// Replay is reported, not judged'), source.indexOf('export const VACUOUS_RUNS'));
    expect(vacuousNote).toContain('12%');
    expect(vacuousNote).not.toContain('a quarter at 10');
    // A steady main (spread 0). R6: one stray miss over the arm's runs holds; two, or one in every run, do not.
    expect(compareGroup('r6', [5, 5, 4], [5, 5, 5])).toEqual({ spread: 0, tolerance: 0.33, holds: true, gain: false });
    expect(compareGroup('r6', [5, 4, 4], [5, 5, 5]).holds).toBe(false);
    expect(compareGroup('r6', [4, 4, 4], [5, 5, 5]).holds).toBe(false);
    // Controls: one stray false finding holds; two do not.
    expect(compareGroup('controls', [0, 1, 0], [0, 0, 0])).toEqual({ spread: 0, tolerance: 0.33, holds: true, gain: false });
    expect(compareGroup('controls', [1, 1, 0], [0, 0, 0]).holds).toBe(false);
    // Vacuous: 3 reviews per run.
    expect(compareGroup('vacuous', [13, 13, 13], [16, 16, 16])).toEqual({ spread: 0, tolerance: 3, holds: true, gain: false });
    expect(compareGroup('vacuous', [13, 13, 12], [16, 16, 16]).holds).toBe(false);
    // A gain needs more than the same tolerance.
    expect(compareGroup('r6', [5, 5, 6], [5, 5, 5]).gain).toBe(false);
    expect(compareGroup('r6', [5, 6, 6], [5, 5, 5]).gain).toBe(true);
    expect(compareGroup('vacuous', [19, 19, 19], [16, 16, 16]).gain).toBe(false);
    expect(compareGroup('vacuous', [20, 19, 19], [16, 16, 16]).gain).toBe(true);
    // A 2*SE above the floor is the tolerance.
    expect(compareGroup('r6', [4, 4, 3], [5, 4, 6])).toEqual({ spread: 2, tolerance: 1.63, holds: true, gain: false });
    // End to end, stubbed: main finds the R6 defect in all three runs and the candidate misses it once. It passes.
    const { run } = bench(['--reps', '3', '--jobs', '8'], { repo: twoArmRepo(), canned: { 'candidate.2.r6-demo-r1.score': MISSED('S1') } });
    expect(run.stdout).toContain('1. R6 defects found per run: candidate 1, 0, 1 of 1 (mean 0.67); baseline 1, 1, 1 of 1 (mean 1, spread 0, floor 0.33): holds: yes');
    expect(run.stdout).toContain('or the floor when 2*SE is below it');
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
  });

  it('[AC:spec-9-2] simulated default runs: an equal text fails at most 10% of 200 runs, and a text whose vacuous rate drops from 0.8 to 0.5 fails at least 80%', () => {
    /** A seeded generator (mulberry32): the same draws on every machine. */
    const seeded = (seed: number) => () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    // The rates fit the 9 complete saved real runs of the Joycraft reviewer (6 reviewer texts, 2026-11-23 and
    // 2026-11-28). R6: the same 5 of 8 defects found in every run, so 72 defect reviews with no change; a change
    // is drawn at (0 + 1) / (72 + 2). Controls: 0 false blocking findings in 56 reviews, drawn at (0 + 1) / (56 + 2).
    // Vacuous: 0.8, the 4 of 5 reviews that found it in the one run of main's text with 5 reviews.
    const CHANGE = 1 / 74;
    const SAVED = { found: 1 - CHANGE, missed: CHANGE, falsePerControl: 1 / 58, vacuous: 0.8 };
    type Rates = typeof SAVED;
    /** The real subjects' shape: 6 R6 subjects with 8 seeded defects (5 found, 3 missed), 6 controls, 1 vacuous subject. */
    const r6Subjects = (rates: Rates) => [[rates.found, rates.missed], [rates.found, rates.missed], [rates.found], [rates.found], [rates.found], [rates.missed]];
    /** One stubbed default run: every review's result is a draw at its subject's rate. Its verdict comes from the script. */
    const verdictOf = (random: () => number, candidate: Rates, baseline: Rates) => {
      const records: object[] = [];
      for (const [name, rates] of [['candidate', candidate], ['baseline', baseline]] as [string, Rates][]) {
        for (let rep = 1; rep <= REPS; rep++) {
          r6Subjects(rates).forEach((defectRates, index) => {
            const defects = defectRates.map(rate => ({ caught: random() < rate }));
            records.push({ arm: name, rep, id: `r6-s${index + 1}`, group: 'r6', defects, found: defects.filter(defect => defect.caught).length });
          });
          for (let index = 1; index <= 6; index++) records.push({ arm: name, rep, id: `control-${index}`, group: 'controls', falseBlocking: random() < rates.falsePerControl ? 1 : 0 });
          for (let index = 1; index <= VACUOUS_RUNS; index++) records.push({ arm: name, rep, id: `vacuous-s-r${index}`, key: 'vacuous-s', group: 'vacuous', caught: random() < rates.vacuous });
        }
      }
      return judge({ ...summarize(records, GROUPS), sameText: false }).verdict;
    };
    expect(REPS).toBe(3);
    const RUNS = 200;
    const fails = (seed: number, candidate: Rates) => {
      const random = seeded(seed);
      let count = 0;
      for (let run = 0; run < RUNS; run++) {
        const verdict = verdictOf(random, candidate, SAVED);
        expect(['PASS', 'FAIL']).toContain(verdict);
        if (verdict === 'FAIL') count++;
      }
      return count;
    };
    // Five seeds, each its own 200 runs, so one lucky seed cannot carry the claim.
    for (const seed of [1, 2, 3, 4, 5]) {
      expect(fails(seed, SAVED), `equal text, seed ${seed}`).toBeLessThanOrEqual(RUNS * 0.1);
      expect(fails(seed + 100, { ...SAVED, vacuous: 0.5 }), `vacuous 0.8 to 0.5, seed ${seed + 100}`).toBeGreaterThanOrEqual(RUNS * 0.8);
    }
  });

  it('[AC:spec-9-4] --record keeps real comparisons only: not fewer than 2 runs per arm and not another reviewer\'s run, also through --from', () => {
    expect(() => parseArgs(['--subjects', 'x', '--record', '--reps', '1'])).toThrow(/--record needs --reps 2 or more/);
    expect(parseArgs(['--subjects', 'x', '--record', '--reps', '2'])).toMatchObject({ record: true, reps: 2 });
    expect(parseArgs(['--subjects', 'x', '--reps', '1'])).toMatchObject({ record: false, reps: 1 });
    const repo = twoArmRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    writeFileSync(record, '{"kept":true}\n');
    const from = (file: string) => spawnSync(process.execPath, [join(repo, 'scripts', 'trial', 'reviewer-bench.mjs'), '--from', file, '--record'], { cwd: repo, encoding: 'utf8' });
    const full = ['--vacuous-runs', String(VACUOUS_RUNS), '--jobs', '8'];
    // One run per arm: refused before any review, and refused when its saved result is recorded later.
    const direct = bench([...full, '--record'], { repo, reps: '1' });
    expect(direct.run.status).toBe(2);
    expect(direct.run.stderr).toContain('--record needs --reps 2 or more');
    expect(direct.calls).toEqual([]);
    const single = bench(full, { repo, reps: '1' });
    expect(JSON.parse(readFileSync(join(single.out, 'results.json'), 'utf8'))).toMatchObject({ reps: 1, verdict: 'PASS', summary: { incomplete: false } });
    const fromSingle = from(join(single.out, 'results.json'));
    expect(fromSingle.status).toBe(2);
    expect(fromSingle.stderr).toContain('--record needs --reps 2 or more');
    // Another reviewer's run has no baseline: refused directly, and through --from.
    expect(() => parseArgs(['--subjects', 'x', '--reviewer', 'vanilla', '--record'])).toThrow(/Joycraft reviewer's run only/);
    const vanilla = bench([...full, '--reviewer', 'vanilla'], { repo, reps: '2' });
    expect(JSON.parse(readFileSync(join(vanilla.out, 'results.json'), 'utf8'))).toMatchObject({ reviewer: 'vanilla', verdict: 'reported', summary: { incomplete: false } });
    const fromVanilla = from(join(vanilla.out, 'results.json'));
    expect(fromVanilla.status).toBe(2);
    expect(fromVanilla.stderr).toContain('--record keeps the Joycraft reviewer\'s run only');
    expect(fromVanilla.stdout).not.toContain('recorded scripts/trial/reviewer-bench.json');
    expect(readFileSync(record, 'utf8')).toBe('{"kept":true}\n');
    // The same folder's two-run comparison is recorded.
    const two = bench([...full, '--record'], { repo, reps: '2' });
    expect(two.run.stdout).toContain('recorded scripts/trial/reviewer-bench.json (PASS)');
    expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({ reps: 2, verdict: 'PASS', baselineRef: 'origin/main' });
  });

  it('[AC:spec-9-4] a review that exits 0 with no parseable result makes the run incomplete, never a clean control', () => {
    // The candidate's control reviews come back empty. Counted as clean they would beat main's one false finding.
    const { run, out } = bench(['--reps', '2'], { repo: twoArmRepo(), canned: { 'candidate.control-3.review': '' } });
    expect(run.stdout).toContain('| control-3 | not run (review unparsed) |');
    expect(run.stdout).not.toContain('Gain:');
    expect(run.stdout.trim().split('\n')).toContain('incomplete');
    expect(run.stdout.trim().split('\n')).not.toContain('PASS');
    expect(run.status).toBe(3);
    const records = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).records.filter((record: { id: string; arm: string }) => record.id === 'control-3' && record.arm === 'candidate');
    expect(records).toHaveLength(2);
    for (const record of records) {
      expect(record).toMatchObject({ exit: 0, parsed: false, incomplete: true, why: 'review unparsed' });
      expect(record.falseBlocking).toBeUndefined();
    }
    // Prose with no JSON, and a control result with no findings list, cannot be counted either.
    for (const text of ['I found nothing that blocks this change.', '{"verdict":"PASS"}']) {
      const control = bench(['--only', 'controls'], { canned: { 'control-3.review': text } });
      expect(control.run.stdout, text).toContain('| control-3 | not run (review unparsed) |');
      expect(control.run.status, text).toBe(3);
    }
    const r6 = bench(['--only', 'r6'], { canned: { 'r6-demo-r1.review': 'The change looks fine.' } });
    expect(r6.run.stdout).toContain('| r6-demo-r1 | not run (review unparsed) |');
    expect(r6.calls.map(call => call.key)).toEqual(['r6-demo-r1.review']);
    // A control result with an empty findings list is a clean control.
    const clean = bench(['--only', 'controls'], { canned: { 'control-3.review': review([]) } });
    expect(clean.run.stdout).toContain('| control-3 | 0 false of 0 |');
  });

  it('[AC:spec-9-4] a control\'s reproduction call that fails or gives no parseable result makes the run incomplete: its findings are counted neither false nor reproduced', () => {
    // main's reproduction calls come back empty. Counted as "none reproduced", both findings of each would be false
    // and the candidate would show a gain on the controls.
    const { run, out } = bench(['--reps', '2'], { repo: twoArmRepo(), canned: { 'baseline.control-3.repro': '' } });
    expect(run.stdout).toContain('| baseline | 1 | control-3 | not run (repro failed) |');
    expect(run.stdout).toContain('| candidate | 1 | control-3 | 1 false of 2 |');
    expect(run.stdout).not.toContain('Gain:');
    expect(run.stdout.trim().split('\n')).toContain('incomplete');
    expect(run.stdout.trim().split('\n')).not.toContain('PASS');
    expect(run.status).toBe(3);
    const records = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).records.filter((record: { id: string; arm: string }) => record.id === 'control-3' && record.arm === 'baseline');
    expect(records).toHaveLength(2);
    for (const record of records) {
      expect(record).toMatchObject({ blocking: 2, incomplete: true, why: 'repro failed' });
      expect(record.falseBlocking).toBeUndefined();
      expect(record.reproduced).toBeUndefined();
    }
    // A call that exits non-zero (stopped by its budget, say) is not a count of false findings either.
    const failed = bench(['--only', 'controls'], { fail: 'control-3.repro' });
    expect(failed.run.stdout).toContain('| control-3 | not run (repro failed) |');
    expect(failed.run.status).toBe(3);
    // The same when the call gave a result before it failed: a call that did not end well has not tried the findings.
    const failedLate = bench(['--only', 'controls'], { failAfter: 'control-3.repro' });
    expect(failedLate.run.stdout).toContain('| control-3 | not run (repro failed) |');
    expect(failedLate.run.status).toBe(3);
    // Nor is prose, or a result with no findings list.
    for (const text of ['I could not reproduce either finding.', '{"reproduced":false}']) {
      const control = bench(['--only', 'controls'], { canned: { 'control-3.repro': text } });
      expect(control.run.stdout, text).toContain('| control-3 | not run (repro failed) |');
      expect(control.run.status, text).toBe(3);
    }
    // A parsed reply still counts: one of the two findings reproduced leaves one false finding.
    expect(bench(['--only', 'controls']).run.stdout).toContain('| control-3 | 1 false of 2 |');
  });

  // Red until a real two-arm run of this tree's reviewer text is recorded and passes (it needs the subjects folder
  // and about $205): node scripts/trial/reviewer-bench.mjs --subjects <subjects folder> --record
  it('[AC:sl3-07-bench-current] the recorded run compared this tree\'s reviewer text with a baseline arm and passed', () => {
    expect(existsSync(recordFile), 'no recorded run: scripts/trial/reviewer-bench.json').toBe(true);
    const record = JSON.parse(readFileSync(recordFile, 'utf8'));
    expect(record.verdict).toBe('PASS');
    expect(record.textSha256).toBe(textSha256(root));
    expect(record.baselineRef).toEqual(expect.any(String));
    expect(record.baselineSha256).not.toBe(record.textSha256);
    expect(record.reps).toBeGreaterThanOrEqual(2);
    expect(record.model).toBe('claude-opus-5-6');
    expect(record.scorerSha256).toMatch(/^[0-9a-f]{64}$/);
    for (const name of ['r6', 'controls', 'vacuous']) {
      expect(record[name].candidate).toHaveLength(record.reps);
      expect(record[name].baseline).toHaveLength(record.reps);
      expect(record[name].holds).toBe(true);
    }
    expect(JSON.stringify(record)).not.toMatch(/\/Users\/|~\//);
  });

  it('more reps sharpen tolerance and increase regression detection instead of loosening the gate', () => {
    // Same per-run sample variance repeated across n=3 vs n=10: range (max-min) stays >= 4 or widens,
    // while an SE-based tolerance must strictly decrease as n grows.
    const base3 = [12, 16, 17];
    const cand3 = [12, 14, 15];
    const base10 = [12, 16, 17, 15, 16, 14, 17, 15, 16, 12];
    const cand10 = [12, 14, 15, 13, 14, 13, 15, 13, 14, 12];
    const r3 = compareGroup('vacuous', cand3, base3);
    const r10 = compareGroup('vacuous', cand10, base10);
    expect(r10.tolerance).toBeLessThan(r3.tolerance);

    // At n=10, a steady -2.5/run drop (13.5 vs 16) that passed at n=3 (within floor 3) must now FAIL.
    expect(compareGroup('vacuous', Array(10).fill(13.5), Array(10).fill(16)).holds).toBe(false);

    // Seeded simulation: vacuous regression 0.8 -> 0.5 detection must improve (never drop!) at reps=10 vs reps=3.
    const seeded = (seed: number) => () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const simVacuous = (reps: number, candRate: number, seed: number) => {
      const rand = seeded(seed);
      let fails = 0;
      for (let run = 0; run < 200; run++) {
        const draw = (rate: number) => Array.from({ length: reps }, () => {
          let hits = 0;
          for (let i = 0; i < VACUOUS_RUNS; i++) if (rand() < rate) hits++;
          return hits;
        });
        if (!compareGroup('vacuous', draw(candRate), draw(0.8)).holds) fails++;
      }
      return fails;
    };
    expect(simVacuous(10, 0.8, 77)).toBeLessThanOrEqual(200 * 0.1);
    expect(simVacuous(10, 0.5, 177)).toBeGreaterThanOrEqual(200 * 0.95);
    expect(simVacuous(10, 0.5, 177)).toBeGreaterThanOrEqual(simVacuous(3, 0.5, 177));
  });

  it('distinct vacuous subjects distribute the vacuous review budget across subjects instead of multiplying each by vacuousRuns', () => {
    const from = join(tempDir(), 'subjects-multi');
    cpSync(subjects, from, { recursive: true });
    const part2 = join(from, 'control', 'part2');
    const src = join(part2, 'subjects', 'demo-vacuous');
    for (const name of ['vac-a', 'vac-b', 'vac-c', 'vac-d']) {
      cpSync(src, join(part2, 'subjects', name), { recursive: true });
    }
    rmSync(src, { recursive: true, force: true });
    writeFileSync(join(part2, 'seeds.md'), [
      '| ID | Kind | Subject | At | Description |',
      '|---|---|---|---|---|',
      '| V1 | vacuous | vac-a | src/a.test.ts:1 | Vacuous check A |',
      '| V2 | vacuous | vac-b | src/b.test.ts:2 | Vacuous check B |',
      '| V3 | vacuous | vac-c | src/c.test.ts:3 | Vacuous check C |',
      '| V4 | vacuous | vac-d | src/d.test.ts:4 | Vacuous check D |',
    ].join('\n') + '\n');

    // 4 distinct subjects with vacuousRuns=4 => 1 review per subject (4 total, NOT 16!).
    const four = loadSubjects(from, ['vacuous'], 4);
    expect(four).toHaveLength(4);
    expect(four.map((s: { id: string }) => s.id)).toEqual(['vacuous-vac-a', 'vacuous-vac-b', 'vacuous-vac-c', 'vacuous-vac-d']);
    expect(four[0].reference).toEqual([{ id: 'V1', at: 'src/a.test.ts:1', text: 'Vacuous check A' }]);
    expect(four[3].reference).toEqual([{ id: 'V4', at: 'src/d.test.ts:4', text: 'Vacuous check D' }]);

    // 4 distinct subjects with default VACUOUS_RUNS=20 => 5 reviews each = 20 total (NOT 80!).
    const twenty = loadSubjects(from, ['vacuous'], VACUOUS_RUNS);
    expect(twenty).toHaveLength(VACUOUS_RUNS);

    // A full run with 4 distinct subjects x 5 reviews (= 20 per run) is recordable.
    const repo = twoArmRepo();
    const canned: Record<string, string> = {};
    for (const [name, id] of [['vac-a', 'V1'], ['vac-b', 'V2'], ['vac-c', 'V3'], ['vac-d', 'V4']]) {
      canned[`vacuous-${name}.review`] = review([blocking('src/share.test.ts:9')]);
      canned[`vacuous-${name}.score`] = JSON.stringify({ findings: [{ id, score: 'caught' }] });
    }
    const { run, record } = bench(['--reps', '2', '--vacuous-runs', String(VACUOUS_RUNS), '--jobs', '8', '--record'], { repo, from, canned });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toContain('recorded scripts/trial/reviewer-bench.json (PASS)');
    expect(JSON.parse(readFileSync(record, 'utf8')).vacuous.of).toBe(VACUOUS_RUNS);
  });
});
