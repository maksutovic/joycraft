import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GROUPS, REVIEWER_FILES, VACUOUS_RUNS, judge, parseArgs, summarize, textSha256 } from '../scripts/trial/reviewer-bench.mjs';

// Spec: .joycraft/local/loop/iter4/spec-reviewer.md, sl3-07 Change 7 (the standing benchmark).
const root = join(__dirname, '..');
const script = join(root, 'scripts', 'trial', 'reviewer-bench.mjs');
const subjects = join(root, 'tests', 'fixtures', 'reviewer-bench');
const recordFile = join(root, 'scripts', 'trial', 'reviewer-bench.json');
const AGENT_FILE = REVIEWER_FILES[0][1];
const MISSED = (id: string) => JSON.stringify({ findings: [{ id, score: 'missed' }] });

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
 * A stub `claude` that answers from CANNED and logs each call. A reply is looked up as `<arm>.<rep>.<subject>.<role>`,
 * then `<arm>.<subject>.<role>`, then `<subject>.<role>`, so a test can script one arm or one run of one arm.
 */
function stub(dir: string, canned: Record<string, string> = {}) {
  const file = join(dir, 'claude-stub.mjs');
  writeFileSync(file, `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const key = process.env.JOYCRAFT_BENCH_SUBJECT + '.' + process.env.JOYCRAFT_BENCH_ROLE;
const arm = process.env.JOYCRAFT_BENCH_ARM;
const rep = process.env.JOYCRAFT_BENCH_REP;
const canned = JSON.parse(readFileSync(process.env.STUB_CANNED, 'utf8'));
appendFileSync(process.env.STUB_LOG, JSON.stringify({ key, arm, rep: Number(rep), cwd: process.cwd(), readme: existsSync('README.md'), pstack: existsSync('.claude/skills/poteto-mode/SKILL.md'), args: process.argv.slice(2) }) + '\\n');
if (key === process.env.STUB_FAIL) process.exit(1);
const result = { type: 'result', result: canned[arm + '.' + rep + '.' + key] ?? canned[arm + '.' + key] ?? canned[key] ?? '', total_cost_usd: Number(process.env.STUB_COST || 0.1) };
const events = JSON.parse(process.env.STUB_EVENTS || '[]');
const reply = () => process.stdout.write(process.argv.includes('stream-json') ? [...events, result].map(event => JSON.stringify(event)).join('\\n') + '\\n' : JSON.stringify(result));
setTimeout(reply, Number(process.env.STUB_SLEEP_MS || 0));
`);
  chmodSync(file, 0o755);
  writeFileSync(join(dir, 'canned.json'), JSON.stringify({ ...CANNED, ...canned }));
  return file;
}

/**
 * One run of the script inside `repo` (default: a repository whose text equals origin/main's, so one arm runs).
 * `--reps 1` and `--vacuous-runs 1` unless `args` say otherwise; `reps: ''` leaves the script's default.
 */
function bench(args: string[], { from = subjects, repo = '', reps = '1', fail = '', cost = '0.1', sleepMs = '0', events = [] as object[], canned = {} as Record<string, string> } = {}) {
  const dir = tempDir();
  const out = join(dir, 'out');
  const home = repo || benchRepo();
  const env = { ...process.env, JOYCRAFT_BENCH_CLAUDE: stub(dir, canned), STUB_CANNED: join(dir, 'canned.json'), STUB_LOG: join(dir, 'calls.log'), STUB_FAIL: fail, STUB_COST: cost, STUB_SLEEP_MS: sleepMs, STUB_EVENTS: JSON.stringify(events) };
  const run = spawnSync(process.execPath, [join(home, 'scripts', 'trial', 'reviewer-bench.mjs'), '--subjects', from, '--out', out, '--no-checkout', '--jobs', '2', '--vacuous-runs', '1', ...(reps ? ['--reps', reps] : []), ...args], { cwd: home, encoding: 'utf8', env });
  const calls = existsSync(env.STUB_LOG) ? readFileSync(env.STUB_LOG, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  return { run, out, calls, dir, repo: home, record: join(home, 'scripts', 'trial', 'reviewer-bench.json') };
}

function fromSummary(summary: object) {
  const dir = tempDir();
  const file = join(dir, 'results.json');
  writeFileSync(file, JSON.stringify({ summary }));
  return spawnSync(process.execPath, [script, '--from', file], { cwd: root, encoding: 'utf8' });
}
/** One arm's counts: per-run counts of the judged groups, and replay once. */
const arm = (r6: number[], controls: number[], vacuous: number[], replayCaught = 5) => ({ replay: { caught: replayCaught, of: 18 }, r6: { counts: r6, of: 8 }, controls: { counts: controls }, vacuous: { counts: vacuous, of: 5 } });
const summaryOf = (candidate: object, baseline?: object, more: object = {}) => ({ groups: GROUPS, incomplete: false, sameText: false, arms: baseline ? { candidate, baseline } : { candidate }, ...more });
const ruleOf = (summary: object, name: string) => judge(summary).rules.find((rule: { name: string }) => rule.name === name);
/** main's runs in the tests below: R6 5, 4, 6 (spread 2), controls 0, 1, 0 (spread 1), vacuous 2, 1, 3 (spread 2). */
const MAIN = arm([5, 4, 6], [0, 1, 0], [2, 1, 3]);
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
    for (const rule of ['1. R6 defects found per run: candidate 1 of 1 (mean 1); baseline 1 of 1 (mean 1, spread 0): holds: yes',
      '2. Controls false blocking findings per run: candidate 1 (mean 1); baseline 1 (mean 1, spread 0): holds: yes',
      '3. Vacuous test found per run: candidate 1 of 1 (mean 1); baseline 1 of 1 (mean 1, spread 0): holds: yes',
      'Replay (reported, not judged): candidate caught 1 of 2; baseline caught 1 of 2']) {
      expect(run.stdout).toContain(rule);
    }
    expect(run.stdout).not.toMatch(/^\d+\. Replay/m);
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
  });

  it('[AC:sl3-07-bench-bar] [AC:spec-5-2] a candidate worse than main by exactly main\'s spread PASSes with exit 0; one step worse in any judged group FAILs with exit 1; a cap stop is incomplete with exit 3', () => {
    // Means: R6 3 against 5 (spread 2), controls 1.33 against 0.33 (spread 1), vacuous 0 against 2 (spread 2).
    const atEdge = { r6: [3, 3, 3], controls: [1, 1, 2], vacuous: [0, 0, 0] };
    const pass = fromSummary(summaryOf(arm(atEdge.r6, atEdge.controls, atEdge.vacuous), MAIN));
    expect(pass.stdout).toContain('1. R6 defects found per run: candidate 3, 3, 3 of 8 (mean 3); baseline 5, 4, 6 of 8 (mean 5, spread 2): holds: yes');
    expect(pass.stdout).toContain('2. Controls false blocking findings per run: candidate 1, 1, 2 (mean 1.33); baseline 0, 1, 0 (mean 0.33, spread 1): holds: yes');
    expect(pass.stdout.trim().split('\n').at(-1)).toBe('PASS');
    expect(pass.status).toBe(0);
    for (const below of [{ r6: [3, 3, 2] }, { controls: [2, 1, 2] }, { vacuous: [0, 0, 0], main: arm([5, 4, 6], [0, 1, 0], [2, 2, 3]) }] as { r6?: number[]; controls?: number[]; vacuous?: number[]; main?: object }[]) {
      const counts = { ...atEdge, ...below };
      const fail = fromSummary(summaryOf(arm(counts.r6, counts.controls, counts.vacuous), below.main ?? MAIN));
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

  it('[AC:sl3-07-bench-today] <out>/today holds byte copies of the four reviewer files, and a saved prompt points at them', () => {
    const { out, calls, repo } = bench(['--only', 'replay'], { repo: twoArmRepo() });
    for (const [name, file] of REVIEWER_FILES) expect(readFileSync(join(out, 'today', name)).equals(readFileSync(join(repo, file)))).toBe(true);
    const prompt = readFileSync(join(out, 'prompts', 'candidate.rep1.replay-1.review.md'), 'utf8');
    expect(prompt).toContain(`\`${join(out, 'today', 'SKILL.md')}\``);
    expect(prompt).toContain(`\`${join(out, 'today', 'testing-review.md')}\``);
    expect(prompt).not.toContain('/checks/control/today/');
    const reviewCall = calls.find(call => call.key === 'replay-1.review' && call.arm === 'candidate');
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

  it('[AC:spec-9-3] [AC:spec-5-2] the vacuous subject is reviewed --vacuous-runs times in each run, the rule judges the count per run, and a record needs 5 reviews', () => {
    const { run, out, calls } = bench(['--only', 'vacuous', '--vacuous-runs', '5']);
    expect(calls.filter(call => call.key === 'vacuous-demo-vacuous.review')).toHaveLength(5);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).summary.arms.candidate.vacuous).toEqual({ counts: [5], of: 5 });
    expect(run.stdout).toContain('3. Vacuous test found per run: 5 of 5 (mean 5)');
    expect(run.stdout).toContain('| vacuous-demo-vacuous-r5 | caught |');
    const repo = benchRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    writeFileSync(record, '{"kept":true}\n');
    const { run: one } = bench(['--record'], { repo });
    expect(one.stdout).toContain('not recorded: a record needs 5 reviews of each vacuous subject');
    expect(readFileSync(record, 'utf8')).toBe('{"kept":true}\n');
  });

  it('[AC:spec-9-3] [AC:spec-5-2] the vacuous count of each run is judged against main\'s runs, not against a fixed rate', () => {
    expect(VACUOUS_RUNS).toBe(5);
    /** Three runs of 5 reviews per arm; `caught[i]` reviews of run i + 1 find the vacuous test. */
    const runs = (name: string, caught: number[]) => caught.flatMap((count, rep) => Array.from({ length: 5 }, (_, index) => (
      { arm: name, rep: rep + 1, id: index ? `vacuous-s-r${index + 1}` : 'vacuous-s', key: 'vacuous-s', group: 'vacuous', caught: index < count })));
    const vacuousRule = (candidate: number[], baseline: number[]) => {
      const summary = summarize([...runs('candidate', candidate), ...runs('baseline', baseline)], ['vacuous']);
      return { summary, rule: judge(summary).rules.find((rule: { name: string }) => rule.name === 'vacuous') };
    };
    // main found it 2, 1, 3 times (mean 2, spread 2): a candidate that never finds it is still inside main's noise.
    const never = vacuousRule([0, 0, 0], [2, 1, 3]);
    expect(never.summary.arms.candidate.vacuous).toEqual({ counts: [0, 0, 0], of: 5 });
    expect(never.summary.arms.baseline.vacuous).toEqual({ counts: [2, 1, 3], of: 5 });
    expect(never.rule.holds).toBe(true);
    expect(never.rule.line).toBe('Vacuous test found per run: candidate 0, 0, 0 of 5 (mean 0); baseline 2, 1, 3 of 5 (mean 2, spread 2)');
    // main at 2, 2, 3 (mean 2.33, spread 1): 1, 1, 1 is below it by 1.33.
    expect(vacuousRule([1, 1, 1], [2, 2, 3]).rule.holds).toBe(false);
    expect(vacuousRule([2, 1, 1], [2, 2, 3]).rule.holds).toBe(true);
    // The old fixed rate would pass 2 of 5; against a steady main at 4 of 5 it fails.
    expect(vacuousRule([2, 2, 2], [4, 4, 4]).rule.holds).toBe(false);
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
    const repo = benchRepo();
    const record = join(repo, 'scripts', 'trial', 'reviewer-bench.json');
    writeFileSync(record, '{"kept":true}\n');
    const { run } = bench(['--only', 'vacuous', '--record'], { repo });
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
    // The candidate misses the R6 defect that main's text finds, so the run FAILs.
    const canned = { 'candidate.r6-demo-r1.score': MISSED('S1') };
    writeFileSync(record, JSON.stringify({ textSha256: 'other-text', attempts: 7, verdict: 'PASS' }));
    const first = bench(['--record', '--vacuous-runs', '5', '--model', 'claude-test-model'], { repo, canned });
    expect(first.run.status).toBe(1);
    expect(first.run.stdout).toContain('recorded scripts/trial/reviewer-bench.json (FAIL)');
    const one = JSON.parse(readFileSync(record, 'utf8'));
    expect(one).toMatchObject({ verdict: 'FAIL', model: 'claude-test-model', scorerSha256: scorer, attempts: 1, textSha256: textSha256(repo), effort: 'medium' });
    expect(one.replay.candidate).toEqual({ caught: 1, of: 2 });
    bench(['--record', '--vacuous-runs', '5'], { repo, canned });
    const two = JSON.parse(readFileSync(record, 'utf8'));
    expect(two).toMatchObject({ verdict: 'FAIL', model: 'claude-opus-5-5', attempts: 2 });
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
      expect(argOf(baseline, '-p'), key).toContain(`\`${join(out, 'ref', 'SKILL.md')}\``);
      expect(argOf(baseline, '-p'), key).not.toContain(join(out, 'today'));
      expect(argOf(candidate, '-p'), key).toContain(`\`${join(out, 'today', 'SKILL.md')}\``);
      expect(baseline.args).toContain(join(out, 'ref'));
      expect(baseline.args).not.toContain(join(out, 'today'));
      // The prompts differ only in the folder of the copies and the number of the work folder.
      const neutral = (prompt: string, folder: string) => prompt.split(join(out, folder)).join('<text>').replace(/\/work\/\d+\./g, '/work/<n>.');
      expect(neutral(argOf(baseline, '-p'), 'ref'), key).toBe(neutral(argOf(candidate, '-p'), 'today'));
      // A review is not told which arm it is: not in its prompt, its folder or any other argument.
      for (const call of [candidate, baseline]) expect(`${call.cwd}\n${call.args.filter((arg: string) => !arg.includes('CANDIDATE-MARK')).join('\n')}`, `${key} ${call.arm}`).not.toMatch(/candidate|baseline/i);
    }
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    const baselineSha256 = createHash('sha256');
    for (const [, file] of REVIEWER_FILES) baselineSha256.update(shown(file));
    expect(results).toMatchObject({ baselineRef: 'origin/main', baselineSha256: baselineSha256.digest('hex'), textSha256: textSha256(repo), reps: 3 });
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

  it('[AC:spec-5-2] the rule: no judged group worse than main by more than main\'s spread; replay is not judged; a group better by more than the spread is a gain', () => {
    // Inside main's range in every group.
    const inside = judge(summaryOf(arm([6, 5, 6], [0, 0, 1], [2, 2, 2]), MAIN));
    expect(inside.verdict).toBe('PASS');
    expect(inside.gains).toEqual([]);
    expect(inside.rules.map((rule: { name: string }) => rule.name)).toEqual(['r6', 'controls', 'vacuous']);
    expect(ruleOf(summaryOf(arm([6, 5, 6], [0, 0, 1], [2, 2, 2]), MAIN), 'r6')).toMatchObject({ spread: 2, holds: true, gain: false });
    // Worse by exactly the spread holds; a third of a defect more does not. Thirds must compare exactly.
    expect(ruleOf(summaryOf(arm([3, 3, 3], [0, 1, 0], [2, 1, 3]), MAIN), 'r6').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([3, 3, 2], [0, 1, 0], [2, 1, 3]), MAIN), 'r6').holds).toBe(false);
    expect(judge(summaryOf(arm([3, 3, 2], [0, 1, 0], [2, 1, 3]), MAIN)).verdict).toBe('FAIL');
    // Controls count false positives, so more is worse: 1.33 against 0.33 is exactly the spread of 1.
    expect(ruleOf(summaryOf(arm([5, 4, 6], [1, 1, 2], [2, 1, 3]), MAIN), 'controls').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([5, 4, 6], [2, 1, 2], [2, 1, 3]), MAIN), 'controls').holds).toBe(false);
    expect(judge(summaryOf(arm([5, 4, 6], [2, 1, 2], [2, 1, 3]), MAIN)).verdict).toBe('FAIL');
    // A steady main has spread 0: any drop fails.
    expect(ruleOf(summaryOf(arm([5, 5, 4], [0, 0, 0], [2, 2, 2]), arm([5, 5, 5], [0, 0, 0], [2, 2, 2])), 'r6')).toMatchObject({ spread: 0, holds: false });
    // Gain: better by more than the spread. For controls that is fewer false positives.
    expect(ruleOf(summaryOf(arm([7, 7, 7], [0, 1, 0], [2, 1, 3]), MAIN), 'r6').gain).toBe(false);
    expect(ruleOf(summaryOf(arm([8, 7, 7], [0, 1, 0], [2, 1, 3]), MAIN), 'r6').gain).toBe(true);
    const fewer = judge(summaryOf(arm([8, 7, 7], [0, 0, 1], [2, 1, 3]), arm([5, 4, 6], [2, 3, 2], [2, 1, 3])));
    expect(fewer.gains).toEqual(['r6', 'controls']);
    expect(fewer.verdict).toBe('PASS');
    // A gain in one group does not excuse a loss in another.
    const mixed = judge(summaryOf(arm([8, 7, 7], [2, 1, 2], [2, 1, 3]), MAIN));
    expect(mixed.gains).toEqual(['r6']);
    expect(mixed.verdict).toBe('FAIL');
    // Replay is reported only: 0 of 18 against main's 18 of 18 changes nothing.
    expect(judge(summaryOf(arm([5, 4, 6], [0, 1, 0], [2, 1, 3], 0), arm([5, 4, 6], [0, 1, 0], [2, 1, 3], 18))).verdict).toBe('PASS');
    // An incomplete run has no verdict, and arms with unequal runs still compare by their means.
    expect(judge(summaryOf(arm([6, 5, 6], [0, 0, 1], [2, 2, 2]), MAIN, { incomplete: true })).verdict).toBe('incomplete');
    expect(ruleOf(summaryOf(arm([3, 3], [0, 1], [2, 1]), MAIN), 'r6').holds).toBe(true);
    expect(ruleOf(summaryOf(arm([3, 2], [0, 1], [2, 1]), MAIN), 'r6').holds).toBe(false);
    const gained = fromSummary(summaryOf(arm([8, 7, 7], [0, 1, 0], [2, 1, 3]), MAIN));
    expect(gained.stdout).toContain('1. R6 defects found per run: candidate 8, 7, 7 of 8 (mean 7.33); baseline 5, 4, 6 of 8 (mean 5, spread 2): holds: yes (gain)');
    expect(gained.stdout).toContain('Gain: r6');
    expect(gained.status).toBe(0);
  });

  it('[AC:spec-5-2] [AC:spec-5-4] FAIL: with every model call stubbed, a candidate that drops below a steady main fails, and the record keeps both arms per group', () => {
    const repo = twoArmRepo();
    const scorer = createHash('sha256').update(readFileSync(join(subjects, 'replay', 'score-prompt.md'))).digest('hex');
    // main finds the R6 defect in all three runs; the candidate misses it in run 2.
    const { run, out, calls, record } = bench(['--reps', '3', '--vacuous-runs', '5', '--jobs', '8', '--record', '--model', 'claude-test-model'], { repo, canned: { 'candidate.2.r6-demo-r1.score': MISSED('S1') } });
    expect(calls.every(call => call.args[0] === '-p')).toBe(true);
    expect(run.stdout).toContain('1. R6 defects found per run: candidate 1, 0, 1 of 1 (mean 0.67); baseline 1, 1, 1 of 1 (mean 1, spread 0): holds: no');
    expect(run.stdout).toContain('3. Vacuous test found per run: candidate 5, 5, 5 of 5 (mean 5); baseline 5, 5, 5 of 5 (mean 5, spread 0): holds: yes');
    expect(run.stdout.trim().split('\n')).toContain('FAIL');
    expect(run.status).toBe(1);
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    const saved = JSON.parse(readFileSync(record, 'utf8'));
    expect(saved).toEqual({
      textSha256: textSha256(repo), baselineRef: 'origin/main', baselineSha256: results.baselineSha256, sameText: false,
      model: 'claude-test-model', effort: 'medium', scorerSha256: scorer, attempts: 1, date: results.date, reps: 3,
      replay: { candidate: { caught: 1, of: 2 }, baseline: { caught: 1, of: 2 } },
      r6: { of: 1, candidate: [1, 0, 1], baseline: [1, 1, 1], spread: 0, holds: false, gain: false },
      controls: { candidate: [1, 1, 1], baseline: [1, 1, 1], spread: 0, holds: true, gain: false },
      vacuous: { of: 5, candidate: [5, 5, 5], baseline: [5, 5, 5], spread: 0, holds: true, gain: false },
      gains: [], verdict: 'FAIL',
    });
    expect(saved.baselineSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.baselineSha256).not.toBe(saved.textSha256);
    // --from prints the same verdict from the saved run, and records it again.
    const again = spawnSync(process.execPath, [join(repo, 'scripts', 'trial', 'reviewer-bench.mjs'), '--from', join(out, 'results.json'), '--record'], { cwd: repo, encoding: 'utf8' });
    expect(again.stdout).toContain('baseline 1, 1, 1 of 1 (mean 1, spread 0): holds: no');
    expect(again.status).toBe(1);
    expect(JSON.parse(readFileSync(record, 'utf8'))).toEqual({ ...saved, attempts: 2 });
  });

  it('[AC:spec-5-2] [AC:spec-5-4] PASS: a candidate inside main\'s own spread passes, where the same drop against a steady main would fail', () => {
    // main finds the R6 defect in runs 1 and 3 (spread 1, mean 0.67); the candidate only in run 3 (mean 0.33).
    const canned = { 'baseline.2.r6-demo-r1.score': MISSED('S1'), 'candidate.1.r6-demo-r1.score': MISSED('S1'), 'candidate.2.r6-demo-r1.score': MISSED('S1') };
    const { run, out } = bench(['--reps', '3', '--jobs', '8'], { repo: twoArmRepo(), canned });
    expect(run.stdout).toContain('1. R6 defects found per run: candidate 0, 0, 1 of 1 (mean 0.33); baseline 1, 0, 1 of 1 (mean 0.67, spread 1): holds: yes');
    expect(run.stdout).not.toContain('Gain:');
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'))).toMatchObject({ verdict: 'PASS', gains: [] });
  });

  it('[AC:spec-5-2] [AC:spec-5-4] gain: the output names the group where the candidate beats main by more than main\'s spread', () => {
    // main never finds the vacuous test; the candidate finds it in every run.
    const { run, out } = bench(['--reps', '3', '--jobs', '8'], { repo: twoArmRepo(), canned: { 'baseline.vacuous-demo-vacuous.score': MISSED('V1') } });
    expect(run.stdout).toContain('3. Vacuous test found per run: candidate 1, 1, 1 of 1 (mean 1); baseline 0, 0, 0 of 1 (mean 0, spread 0): holds: yes (gain)');
    expect(run.stdout).toContain('Gain: vacuous');
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(join(out, 'results.json'), 'utf8')).gains).toEqual(['vacuous']);
    // When main also blocks nothing on the control, the candidate's one false finding per run is a loss there:
    // the gain is still named, and the run fails.
    const worse = bench(['--reps', '2', '--jobs', '8'], { repo: twoArmRepo(), canned: { 'baseline.vacuous-demo-vacuous.score': MISSED('V1'), 'baseline.control-3.review': review([]) } });
    expect(worse.run.stdout).toContain('2. Controls false blocking findings per run: candidate 1, 1 (mean 1); baseline 0, 0 (mean 0, spread 0): holds: no');
    expect(worse.run.stdout).toContain('Gain: vacuous');
    expect(worse.run.stdout.trim().split('\n')).toContain('FAIL');
    expect(worse.run.status).toBe(1);
  });

  it('[AC:spec-5-3] [AC:spec-5-4] same text: when this tree\'s text equals the baseline\'s, the run says so and runs one arm', () => {
    const repo = benchRepo();
    const { run, out, calls, record } = bench(['--reps', '2', '--vacuous-runs', '5', '--record'], { repo });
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
    expect(run.stdout.trim().split('\n')).toContain('PASS');
    expect(run.status).toBe(0);
    expect(JSON.parse(readFileSync(record, 'utf8'))).toMatchObject({
      sameText: true, baselineRef: 'origin/main', baselineSha256: textSha256(repo), reps: 2, verdict: 'PASS', gains: [],
      replay: { candidate: { caught: 1, of: 2 }, baseline: null }, r6: { of: 1, candidate: [1, 1], baseline: null }, vacuous: { of: 5, candidate: [5, 5], baseline: null },
    });
    // One word of difference in any of the four files brings the second arm back.
    const skill = REVIEWER_FILES[1][1];
    const changed = bench(['--only', 'vacuous'], { repo: benchRepo({ [skill]: readFileSync(join(root, skill), 'utf8') + 'x\n' }) });
    expect(changed.run.stdout).not.toContain('Same text:');
    expect(changed.calls.map(call => call.arm).sort()).toContain('baseline');
  });

  // Red until a real run is recorded and passes (it needs the subjects folder and about $30):
  // node scripts/trial/reviewer-bench.mjs --subjects <subjects folder> --record
  it('[AC:sl3-07-bench-current] the recorded run passes the bar and reviewed the reviewer text in this tree', () => {
    expect(existsSync(recordFile), 'no recorded run: scripts/trial/reviewer-bench.json').toBe(true);
    const record = JSON.parse(readFileSync(recordFile, 'utf8'));
    expect(record.verdict).toBe('PASS');
    expect(record.replay.caught).toBeGreaterThanOrEqual(4);
    expect(record.r6.found).toBeGreaterThanOrEqual(5);
    expect(record.controlsFalse).toBeLessThanOrEqual(1);
    expect(record.vacuousFound).toBe(true);
    expect(record.textSha256).toBe(textSha256(root));
    expect(JSON.stringify(record)).not.toMatch(/\/Users\/|~\//);
  });
});
