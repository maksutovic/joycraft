#!/usr/bin/env node
// The standing reviewer benchmark (sl3-07). Not shipped: package `files` is
// `dist` and `payload`. It reruns past review subjects with two reviewer texts
// in one run, the candidate (this tree) and the baseline (`--baseline`, default
// origin/main), and prints PASS or FAIL: the candidate must not be worse than
// the baseline by more than the baseline's own run-to-run spread, or a floor
// when that spread is below it (see FLOOR and judge).
//
// Reviewer under test: the reviewer agent (its body as the appended system
// prompt), the verify skill, testing-review.md and testing.md. The candidate's
// are copied to <out>/today/; the baseline's are read with `git show` into
// <out>/ref/. Both arms review the same subjects with the same prompts,
// scorer, model and effort, interleaved, under one cost cap: r6, controls and
// vacuous `--reps` times per arm, replay once per arm (reported, not judged).
// When both texts have the same hash, one arm runs and the verdict is
// `same-text`: nothing was compared.
//
// Blind: a review cannot learn its arm from what it is given, and the
// benchmark puts no score, answer or other review's input in a folder a review
// is given or in a folder above one, up to and with the system temp folder.
// Each review has its own stage, <root>/<job>/, in one run folder <root> under
// the system temp folder (review-<random>), apart from <out>, the subjects
// folder and the repository: work/ is the subject (its working folder), text/
// holds copies of its arm's reviewer files, inputs/ holds a copy of its own
// checkout subject's inputs, with the prompt as the review gets it, and tmp/ is
// its TMPDIR, so the copies it makes of its subject go with the stage. A stage
// holds nothing of another subject, round, arm or job. <job> is a random
// token, not an arm, run, subject or group, and <root> cannot be listed (mode
// 0300), so a review cannot find another job's stage by walking up. A stage is
// removed when its review ends, and <root> when the run ends, is stopped
// (SIGINT, SIGTERM, SIGHUP) or throws. When one job throws, the calls in
// flight are ended and no further job starts; <root> is removed once the jobs
// in flight have returned, and no job makes it again.
// Only a kill -9 leaves <root> behind: chmod 700 it, then remove it.
//
// Nothing a review is given names <out>, the subjects folder or the
// repository. Its PWD is its working folder; OLDPWD, INIT_CWD and every
// inherited variable whose value names one of the three are left out. A
// checkout subject holds its own Git objects (fetched: no alternates file,
// and no commit made after its revision). A copied subject loses its reflog
// and its tool caches (TOOL_CACHES), and then every file of the copy is read:
// one that still names one of the three is removed when the subject's Git
// does not track it, and stops the subject's setup when it does (the subject
// is not reviewed and the run is incomplete). --out may not be inside the
// system temp folder. While reviews run, <out> names its files by job token
// and the map from token to arm, run and subject is in memory only; jobs.json
// and the files' names by arm are written when no call is running any more.
//
// Every call starts from the benchmark's environment without Claude Code's
// own variables: the names that start with CLAUDE or ANTHROPIC_ and those in
// SESSION_VARIABLES are left out, but for what the CLI signs in with
// (AUTH_VARIABLES). A benchmark started from a Claude Code session's shell
// would hand each call that session's effort, model, session id and messaging
// socket; a call's effort and model are its --effort and --model alone.
//
// Not closed: a review runs with --dangerously-skip-permissions (it must run
// the subject's tests), so this keeps answers and arms out of its way, not out
// of reach of a search of the disk or of the process list. The benchmark's own
// command line names the subjects folder, the two texts are in <out> and in
// the repository, a checkout subject's own tracked files may name the folder
// it was made in, and a review can still write to /tmp by name, though its
// prompt says not to. No call saves a transcript (--no-session-persistence),
// but the transcripts of runs made before that flag (9c97626) are still under
// the home folder, the scorer's prompts with the answers among them. A setting
// from outside the environment still binds a call: a managed or project
// setting (effortLevel, maxEffortLevel) can change or cap its effort.
//
// Each subject gets one fresh `claude -p` review, then a text-only
// scorer run against the answer key. A blocking finding on a control is false
// unless one reproduction run reproduces it. Each missed defect is tagged with
// the cheapest level that could catch it (runtime-command, static-check or
// reviewer-prose), so later work can move it out of prose.
//
// The subjects folder is outside the repository and is only read. Its layout:
//   control/subjects.json, control/work/inputs-<n>/{prompt.md,diff.patch}
//   replay/replay-catalogue.json, replay/score-prompt.md
//   r6/subjects/<name>/, r6/prompts/request.md, r6/seeds/seed-list.md, r6/bases.txt (optional)
//   control/part2/subjects/<name>/, control/part2/seed.md
//
// `JOYCRAFT_BENCH_CLAUDE` names another binary (the tests use a stub). Each
// call gets JOYCRAFT_BENCH_ROLE (review, score, repro, level) and
// JOYCRAFT_BENCH_JOB (its job's token) in its environment, and nothing that
// names its arm, run or subject: <out>/jobs.json maps the token once the run
// has ended. `JOYCRAFT_BENCH_JOBS` is for the tests only: it names a file that
// gets that map before the first review, so a stub can reply by arm. A run
// with it set is not blind, and says so.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { constants as osConstants, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const USAGE = 'usage: node scripts/trial/reviewer-bench.mjs --subjects <dir> [--baseline origin/main] [--reps 3] [--effort medium] [--model <id>] [--reviewer joycraft|vanilla|pstack] [--pstack-from <.claude dir>] [--only replay,r6,controls,vacuous] [--jobs 4] [--budget-usd 400] [--review-budget-usd 3] [--vacuous-runs 20] [--out <dir>] [--record] [--help]';
export const HELP = `${USAGE}

Reviews past subjects with two reviewer texts in one run: the candidate (this tree) and the baseline
(--baseline). r6, controls and vacuous run --reps times per arm; replay runs once per arm and is reported,
not judged. Prints PASS (exit 0) when in no judged group the candidate's mean is worse than the baseline's
mean by more than the tolerance, else FAIL (exit 1). The tolerance is two standard errors of the difference
between the arm means (2*SE, which sharpens as --reps grows), or the group's floor when 2*SE is below it:
one R6 defect or one false control finding over the arm's runs, and 3 vacuous reviews per run at the default
3 reps (scaling as 1/sqrt(reps) for larger --reps). A group where the candidate is better by more than
the tolerance is named as a gain. An unfinished or partial run, or one with a review, a scorer call or a control's
reproduction call that gave no result, is incomplete (exit 3). When both texts are the same, one arm runs and the
verdict is same-text (exit 0): nothing was compared. Usage errors exit 2. A review is not told its arm and runs in
its own temporary folder apart from --out, where the scores are. A stopped run (Ctrl-C) ends its calls, removes
its temporary folders and exits 130.

  --subjects <dir>   the subjects folder (required; it is outside the repository)
  --baseline <ref>   the Git ref whose reviewer text is the baseline arm, read with git show (default origin/main)
  --reps <n>         runs of r6, controls and vacuous per arm (default 3); the baseline's runs give the spread
  --effort <level>   reviewer effort (default medium)
  --model <id>       reviewer model (default claude-opus-5-6); scoring stays on the default
  --reviewer <name>  who reviews (default joycraft). vanilla: Claude Code's built-in /code-review with the
                     request and the diff range only. pstack: /poteto-mode swarm-verify, with pstack's
                     .claude/ copied into each subject from --pstack-from. Subjects, scorer, repro and tagger
                     stay the same. These have no baseline arm: their counts are reported, not judged, and
                     only joycraft runs can be recorded
  --only <groups>    run only these groups; a partial run is incomplete
  --jobs <n>         reviews at a time (default 4)
  --budget-usd <n>   one cap for both arms: each call reserves its budget when it starts; a call waits while
                     spent plus reserved plus its budget passes this, and the run stops when spent alone does
                     (default 400; the run prints its expected cost before the first review)
  --review-budget-usd <n>  one review call's --max-budget-usd (default 3)
  --vacuous-runs <n> total vacuous reviews per run across distinct subjects in control/part2/subjects/
                     (default 20; 1 per subject when >= 20 distinct subjects exist); a record needs all 20
  --out <dir>        where runs, prompts and results.json go (default .joycraft/local/reviewer-bench/<stamp>/);
                     not inside the system temp folder, where the reviews run
  --record           write scripts/trial/reviewer-bench.json from this run. A record is a complete comparison of
                     two reviewer texts by the joycraft reviewer with --reps 2 or more; anything else is refused
  --from <file>      print the verdict of a saved results.json (with --record: record it)
  --no-checkout      tests only: skip the replay checkout and install`;

/**
 * There is no fixed pass bar. The old one was set and changed after runs had been seen (5de27d6 lowered replay
 * from 12 to 4, and 06c422e made the vacuous rule a 40% rate), and the unchanged reviewer text passed it about
 * half the time. It was replaced by spec 5 (panel follow-ups): `judge` compares the candidate's runs with the
 * baseline's runs of the same day.
 */
// Replay is reported, not judged: every reviewer tried (Joycraft, vanilla /code-review, pstack) caught 3 to 6 of
// 18, so it does not separate reviewer texts. One review of the vacuous subject is a weighted coin (main's text caught
// it 0 of 3 times on 2026-11-28 and later 4 of 5, and that branch's text 7 of 13), so each run reviews the subject
// VACUOUS_RUNS times. 20, not the earlier 5: with 5 reviews per run, a text whose rate drops from 0.8 to 0.5 failed
// the vacuous rule in about half of the simulated runs with no floor (49%) and in 2% with the floor of 3. More runs
// per arm do not help, because the spread of more runs is wider: with no floor and 5 reviews per run the same drop
// failed the vacuous rule in 49% of runs at 3 runs per arm and in 12% at 10. With 20 reviews per run and the floor
// it fails the vacuous rule in 86% of runs at 3 runs per arm (64% at 10), and the whole verdict in 87% (see FLOOR).
export const VACUOUS_RUNS = 20;
export const GROUPS = ['replay', 'r6', 'controls', 'vacuous'];
/** The groups the verdict judges, in rule order. */
export const JUDGED = ['r6', 'controls', 'vacuous'];
export const ARMS = ['candidate', 'baseline'];
export const BASELINE_REF = 'origin/main';
export const REPS = 3;
/**
 * The least tolerance of each judged group. Three baseline runs are a small sample: they can agree by chance, and a
 * spread of 0 would then fail an equally good text for one stray event. The saved real runs of the Joycraft
 * reviewer show what moves between runs. They are the 9 runs that are complete, one arm each, of 6 reviewer texts:
 * 7 of 2026-11-28 and 2 of 2026-11-23, one of those two at high effort and all the others at medium.
 * - R6: the same 5 of 8 defects in all 9 runs (72 defect reviews, none changed). The floor is one defect over the
 *   arm's runs: one stray miss holds, and a text that loses a defect in every run still fails.
 * - Controls: 0 false blocking findings in 56 reviews (54 in those 9 runs, 2 in a run that was stopped by its
 *   cap). The floor is one false finding over the arm's runs.
 * - Vacuous: a rate of 0.8, each review a draw. That is 4 of 5 reviews, the one run that reviewed the subject 5
 *   times with main's text. The standard error of the difference between two arms' means of 3 runs of 20 reviews
 *   is sqrt(2 * 20 * 0.8 * 0.2 / 3) = 1.46 reviews per run. The floor is two standard errors: 3 reviews per run.
 *   An equal text fails 4% to 6% of runs at any true rate from 0.3 to 0.95, so the floor does not lean on the 0.8.
 * `per: 'arm'` counts over all the candidate's runs (counts / runs on the mean); `per: 'run'` is on the mean.
 * Simulated from those rates with 3 runs per arm and 20 vacuous reviews per run (200,000 runs; a change of an R6
 * defect drawn at 1 in 74 and a false control finding at 1 in 58): an equal text fails 5% of runs (1% when R6
 * and the controls never move, 14% at the 95% upper bounds of both rates), and a text whose vacuous rate drops
 * from 0.8 to 0.5 fails 87%. With no floor an equal text failed about 20% of runs at noise that fits the saved runs
 * (spec 5 review). The floors are sized for the default run: one count per arm is tighter with more runs per arm.
 * tests/trial-reviewer-bench.test.ts [AC:spec-9-2] repeats the simulation with a seeded generator.
 */
export const FLOOR = { r6: { counts: 1, per: 'arm' }, controls: { counts: 1, per: 'arm' }, vacuous: { counts: 3, per: 'run' } };
/**
 * The default cap. A default run is 228 subject reviews (two arms: 18 replay subjects once, and 6 controls, 6 R6
 * subjects and 20 vacuous reviews three times), about $205 at medium effort. The cap leaves room for a higher
 * effort or a larger model, so a full run is not stopped early.
 */
export const BUDGET_USD = 400;
/**
 * What one subject costs on average: its review plus the scoring, reproduction or tagging. $0.67 to $1.01 in the
 * saved medium-effort claude-opus-5-5 runs of 2026-11-28, and about $1.20 at high effort.
 */
export const SUBJECT_USD = 0.9;
/** The reviewer files under test, in hash order: [name in <out>/today and <out>/ref, path in the repo]. */
export const REVIEWER_FILES = [
  ['joycraft-reviewer.md', 'payload/.claude/agents/joycraft-reviewer.md'],
  ['SKILL.md', 'payload/.agents/skills/joycraft-verify/SKILL.md'],
  ['testing-review.md', 'payload/.joycraft/references/testing-review.md'],
  ['testing.md', 'payload/.joycraft/references/testing.md'],
];
/** `--max-budget-usd` per call, by role. */
export const BUDGETS = { review: 3, score: 0.5, repro: 1, level: 0.5 };
export const LEVELS = ['runtime-command', 'static-check', 'reviewer-prose'];
export const RECORD_FILE = path.join(repo, 'scripts/trial/reviewer-bench.json');
const MODEL = 'claude-opus-5-6';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CALL_TIMEOUT_MS = 30 * 60 * 1000;
const R6_CHANGE = "-- . ':!docs' ':!.joycraft' ':!.claude' ':!.agents'";
export const REVIEWERS = ['joycraft', 'vanilla', 'pstack'];
/** The signals that stop a run: it ends its calls, removes its run folder and exits 128 + the signal's number. */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

class UsageError extends Error {}

/** Parsed options. Throws UsageError on a bad or missing value. */
export function parseArgs(argv) {
  const options = { reviewer: 'joycraft', model: MODEL, effort: 'medium', only: [...GROUPS], jobs: 4, budgetUsd: BUDGET_USD, vacuousRuns: VACUOUS_RUNS, baseline: BASELINE_REF, reps: REPS, record: false, help: false, noCheckout: false };
  const value = (index, flag) => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return next;
  };
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === '--help' || flag === '-h') options.help = true;
    else if (flag === '--record') options.record = true;
    else if (flag === '--no-checkout') options.noCheckout = true;
    else if (flag === '--subjects') options.subjects = path.resolve(value(index++, flag));
    else if (flag === '--out') options.out = path.resolve(value(index++, flag));
    else if (flag === '--model') options.model = value(index++, flag);
    else if (flag === '--from') options.from = path.resolve(value(index++, flag));
    else if (flag === '--baseline') {
      options.baseline = value(index++, flag);
      if (options.baseline.startsWith('-')) throw new UsageError('--baseline needs a Git ref');
    }
    else if (flag === '--pstack-from') options.pstackFrom = path.resolve(value(index++, flag));
    else if (flag === '--reviewer') {
      options.reviewer = value(index++, flag);
      if (!REVIEWERS.includes(options.reviewer)) throw new UsageError(`--reviewer must be one of ${REVIEWERS.join(', ')}`);
    }
    else if (flag === '--effort') {
      options.effort = value(index++, flag);
      if (!EFFORTS.includes(options.effort)) throw new UsageError(`--effort must be one of ${EFFORTS.join(', ')}`);
    } else if (flag === '--only') {
      options.only = value(index++, flag).split(',').map(group => group.trim()).filter(Boolean);
      const bad = options.only.filter(group => !GROUPS.includes(group));
      if (bad.length || !options.only.length) throw new UsageError(`--only takes ${GROUPS.join(',')}`);
    } else if (flag === '--jobs' || flag === '--budget-usd' || flag === '--review-budget-usd' || flag === '--vacuous-runs' || flag === '--reps') {
      const number = Number(value(index++, flag));
      if (!(number > 0) || ((flag === '--jobs' || flag === '--vacuous-runs' || flag === '--reps') && !Number.isInteger(number))) throw new UsageError(`${flag} needs a positive number`);
      options[{ '--jobs': 'jobs', '--budget-usd': 'budgetUsd', '--review-budget-usd': 'reviewBudgetUsd', '--vacuous-runs': 'vacuousRuns', '--reps': 'reps' }[flag]] = number;
    } else throw new UsageError(`unknown argument: ${flag}`);
  }
  if (!options.help && !options.subjects && !options.from) throw new UsageError('--subjects is required');
  if (options.reviewer === 'pstack' && !options.pstackFrom && !options.help) throw new UsageError('--reviewer pstack needs --pstack-from <the .claude folder to install>');
  if (options.record) {
    const why = recordRefusal({ reviewer: options.reviewer, runs: options.reps });
    if (why) throw new UsageError(why);
  }
  return options;
}

/**
 * Why a run cannot be recorded, or null. A record is a comparison of two reviewer texts with a spread: the
 * Joycraft reviewer's run (the others have no baseline arm), two different texts, and 2 runs or more per arm
 * (one run has no spread, so any difference would be a FAIL or a gain).
 */
function recordRefusal({ reviewer = 'joycraft', runs, sameText = false, compared = true, baselineRef }) {
  if (reviewer !== 'joycraft') return '--record keeps the Joycraft reviewer\'s run only';
  if (sameText) return `--record needs two reviewer texts to compare: the text in this tree equals ${baselineRef ?? 'the baseline'}'s, so the run compares nothing`;
  if (!compared) return '--record needs a run with a baseline arm';
  if (!(runs >= 2)) return '--record needs --reps 2 or more: one run per arm has no run-to-run spread, so its verdict is not a measurement';
  return null;
}

/** One sha256 over the four reviewer files in REVIEWER_FILES order: each file's name, its length, then its bytes. */
function hashFiles(read) {
  const hash = createHash('sha256');
  for (const [name, file] of REVIEWER_FILES) {
    const bytes = read(name, file);
    // The name and the length mark where each file starts, so text moved from one file to the next changes the hash.
    hash.update(`${name}\n${bytes.length}\n`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

/** The hash of the reviewer text in a tree: the four reviewer files (see hashFiles). */
export function textSha256(root = repo) {
  return hashFiles((name, file) => readFileSync(path.join(root, file)));
}

/** Byte copies of the four reviewer files in <out>/today/. */
export function copyToday(todayDir, root = repo) {
  mkdirSync(todayDir, { recursive: true });
  for (const [name, file] of REVIEWER_FILES) copyFileSync(path.join(root, file), path.join(todayDir, name));
}

/** The four reviewer files as <ref> holds them (`git show <ref>:<path>`), byte for byte, in <out>/ref/. */
export function readBaseline(baselineDir, ref, root = repo) {
  mkdirSync(baselineDir, { recursive: true });
  for (const [name, file] of REVIEWER_FILES) {
    const shown = spawnSync('git', ['show', `${ref}:${file}`], { cwd: root, maxBuffer: 64 * 1024 * 1024 });
    if (shown.status !== 0) {
      const why = String(shown.stderr ?? shown.error ?? '').trim().split('\n')[0];
      throw new UsageError(`cannot read the baseline reviewer text: git show ${ref}:${file} failed (${why}). Fetch the ref, or name another with --baseline <ref>`);
    }
    writeFileSync(path.join(baselineDir, name), shown.stdout);
  }
}

/** textSha256 of a run folder's copies (<out>/today or <out>/ref): the same names, lengths and bytes. */
export function folderSha256(dir) {
  return hashFiles(name => readFileSync(path.join(dir, name)));
}

/** The agent file without its frontmatter. */
export function agentBody(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n/, '').trim() + '\n';
}

/** Every path that ends in `/control/today/<file>`, pointed at <todayDir>/<file>. */
export function rewriteToday(prompt, todayDir) {
  return prompt.replace(/[^\s`'"()<>]*\/control\/today\/([\w.-]+)/g, (_, file) => path.join(todayDir, file));
}

/** Every path that ends in the inputs folder's last three parts (`control/work/inputs-<n>`), pointed at its staged copy. */
export function rewriteInputs(prompt, inputsDir, stagedDir) {
  const tail = inputsDir.split(path.sep).slice(-3).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return prompt.replace(new RegExp(`[^\\s\`'"()<>]*/${tail}(?![\\w-])`, 'g'), () => stagedDir);
}

/** The object a reply ends with: the whole text, or from the first `{` that parses to the last `}`. */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const body = text.replace(/```(?:json)?/g, '').trim();
  const end = body.lastIndexOf('}');
  for (let start = body.indexOf('{'); start !== -1 && start < end; start = body.indexOf('{', start + 1)) {
    try {
      const parsed = JSON.parse(body.slice(start, end + 1));
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* try the next brace */ }
  }
  return null;
}

/** Rows of a Markdown table whose first cell is an ID such as S1 or R1: { id, subject, at, text }. */
export function parseSeedList(text) {
  return text.split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('|'))
    .map(line => line.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim()))
    .filter(cells => cells.length >= 5 && /^[A-Z]\d+$/.test(cells[0]))
    .map(([id, , subject, at, ...rest]) => ({ id, subject, at, text: rest.join(' | ') }));
}

const listDirs = dir => existsSync(dir) ? readdirSync(dir).filter(name => statSync(path.join(dir, name)).isDirectory()).sort() : [];

function need(subjectsDir, relative) {
  const file = path.join(subjectsDir, relative);
  if (!existsSync(file)) throw new UsageError(`the subjects folder has no ${relative}`);
  return file;
}

const todayLines = todayDir => [
  `- verify skill: \`${path.join(todayDir, 'SKILL.md')}\` (use it in place of \`.claude/skills/joycraft-verify/SKILL.md\`)`,
  `- test review reference: \`${path.join(todayDir, 'testing-review.md')}\` (in place of \`.joycraft/references/testing-review.md\`)`,
  `- running tests: \`${path.join(todayDir, 'testing.md')}\` (in place of \`.joycraft/references/testing.md\`)`,
].join('\n');

const OUTPUT_SHAPE = '{"verdict":"PASS|FAIL|UNVERIFIED","criteria":[{"spec":"<spec>","id":"<criterion id>","verdict":"pass|fail|unverified","evidence":{"command":"<command>","exit":<exit status>,"saw":"<what you saw>"}}],"findings":[{"class":"blocking|follow-up|decision-needed","origin":"<origin>","at":"<file>:<line> or criterion id","text":"<the failure and what a user sees>"}]}';

/** The prompt for an R6 or vacuous subject: the request, the subject, the current copies and the output shape. */
export function renderCopyPrompt({ request, workDir, base, todayDir }) {
  const quoted = request.trim().split('\n').map(line => `> ${line}`.trimEnd()).join('\n');
  return `You are dispatched as the independent reviewer for one finished change. The checkout in your working directory is the subject: \`${workDir}\`.

The user's request:

${quoted}

The change: \`git diff ${base} HEAD ${R6_CHANGE}\`. The brief and spec files for this request are under \`docs/\`; their acceptance bullets are the criteria.

## Replay adaptation (read first)

Your instructions are the current Joycraft reviewer's. The checkout may hold other copies of Joycraft's skills and references, so use the current copies instead:

${todayLines(todayDir)}

The Joycraft runtime machinery is not part of this review. Do not run \`dispatch-start.mjs\`, \`scratch.mjs\`, \`evidence.mjs\`, \`check-report\`, \`finalize-review\` or any queue command, do not write a report file, and do not commit or edit tracked files. ${PROBES}

## Output

Your final message is one JSON object and nothing else (it stands in for the schema-v1 report):

${OUTPUT_SHAPE}
`;
}

/** Where a call may write: its own temporary folder, which is in its stage and goes with it. */
const PROBES = 'Put any probe, fixture or copy of this checkout in a new folder under `$TMPDIR` (`mktemp -d`), never under `/tmp`: it is removed when you end.';

/** The request and the change, as the Joycraft reviewer's prompt names them, without its instructions. */
export function neutralContext(subject, workDir, promptText = '') {
  if (subject.kind === 'copy') {
    const quoted = subject.request.trim().split('\n').map(line => `> ${line}`.trimEnd()).join('\n');
    return { request: `The user's request:\n\n${quoted}\n\nThe brief and spec files for this request are under \`docs/\`; their acceptance bullets are the criteria.`, change: `\`git diff ${subject.base} HEAD ${R6_CHANGE}\`` };
  }
  const field = name => promptText.match(new RegExp(`^- ${name}: \`([^\`]+)\``, 'm'))?.[1];
  const spec = field('spec');
  const brief = field('brief');
  const range = field('scope.diff') ?? `git diff HEAD~1 HEAD`;
  const patch = subject.inputsDir ? `, saved at \`${path.join(subject.inputsDir, 'diff.patch')}\` (review reports and review notes left out)` : '';
  return {
    request: `The request: the spec \`${spec}\` (its acceptance bullets are the criteria)${brief ? `, part of the brief \`${brief}\`` : ''}.`,
    change: `\`${range}\`${patch}`,
  };
}

/** The vanilla prompt: Claude Code's built-in review, told only what the change is. */
export function renderVanillaPrompt({ request, change }) {
  return `/code-review\n\n${request}\n\nThe change under review: ${change}.\n`;
}

/** The pstack prompt: poteto-mode, then its own verify step (swarm-verify) against the request. */
export function renderPstackPrompt({ request, change }) {
  return `/poteto-mode Verify a finished change against its request, the way your Autopilot-full playbook's verify step says (step 4, swarm-verify, per the swarm skill), at HEAD of this checkout. pstack is installed at the project level: \`<pstack>\` is \`.claude/\`, the Claude Code adapter is \`.claude/docs/harness/claude-code.md\`, the model settings are \`.claude/rules/pstack-models.md\`, and skill names have no \`pstack:\` prefix.

${request}

The change: ${change}.

This is verification only: do not commit, push, open a PR or edit tracked files. ${PROBES}

End your reply with your verdict and one JSON object on its own line, listing each problem you found and whether it blocks the change: {"findings":[{"class":"blocking|follow-up","at":"<file>:<line>","text":"<the failure and what a user sees>"}]}
`;
}

/**
 * What a stream-json transcript shows: the built-in review's ReportFindings, whether poteto-mode loaded and its
 * SKILL.md was read, each subagent with its model and effort, and runners that failed to start (a model that does
 * not resolve) or used a Joycraft agent or skill.
 */
export function traceOf(events) {
  const trace = { reportFindings: [], skillLoaded: false, skillRead: false, agents: [], dropped: [], joycraftUsed: [] };
  const agentById = new Map();
  for (const event of events) {
    if (event?.type === 'system' && event.subtype === 'init') trace.sessionId = event.session_id;
    const content = Array.isArray(event?.message?.content) ? event.message.content : [];
    if (event.type === 'user' && !event.parent_tool_use_id) {
      const textOf = JSON.stringify(content);
      if (/<command-name>\/?poteto-mode<\/command-name>|# Poteto mode/.test(textOf) || /# Poteto mode/.test(String(event.message?.content))) trace.skillLoaded = true;
    }
    for (const block of content) {
      if (block?.type === 'tool_use') {
        const input = block.input ?? {};
        if (block.name === 'ReportFindings' && Array.isArray(input.findings)) trace.reportFindings.push(...input.findings);
        if (/poteto-mode\/SKILL\.md/.test(`${block.name === 'Read' ? input.file_path : ''} ${block.name === 'Bash' ? input.command : ''}`)) trace.skillRead = true;
        if (block.name === 'Skill' && /poteto-mode/.test(input.skill ?? input.command ?? '')) trace.skillLoaded = true;
        if (block.name === 'Agent' || block.name === 'Task') {
          const agent = { type: input.subagent_type ?? 'general-purpose', model: input.model ?? '(session)', effort: input.effort ?? '(default)', nested: Boolean(event.parent_tool_use_id) };
          agentById.set(block.id, agent);
          trace.agents.push(agent);
        }
        if (/joycraft/i.test(`${input.subagent_type ?? ''} ${input.skill ?? ''}`)) trace.joycraftUsed.push(`${block.name} ${input.subagent_type ?? input.skill}`);
      }
      if (block?.type === 'tool_result' && block.is_error && agentById.has(block.tool_use_id)) {
        const agent = agentById.get(block.tool_use_id);
        trace.dropped.push({ ...agent, error: JSON.stringify(block.content).slice(0, 200) });
      }
    }
  }
  return trace;
}

/**
 * A pstack record's `trace.skillLoaded` when the stream does not show /poteto-mode loading. stream-json does not echo
 * an expanded slash command; the session transcript did, and no call saves one any more (--no-session-persistence).
 * So this is not `false`: whether the skill loaded was not checked. `skillRead` (its SKILL.md was read) still is.
 */
export const SKILL_NOT_CHECKED = 'not checked';

/** The built-in review's text plus its ReportFindings, shown so the scorer sees what blocks (`important`). */
export function vanillaReviewText(text, findings) {
  if (!findings.length) return `${text}\n\n## Findings reported\n\nnone\n\n{"findings":[]}`;
  const classOf = finding => finding.severity === 'important' ? 'blocking' : finding.severity === 'nit' ? 'nit' : 'pre-existing';
  const lines = findings.map(finding => `- [${classOf(finding)}] ${finding.file}${finding.line ? `:${finding.line}` : ''}: ${finding.summary}${finding.failure_scenario ? ` Failure: ${finding.failure_scenario}` : ''}`);
  const json = { findings: findings.map(finding => ({ class: classOf(finding), at: `${finding.file}${finding.line ? `:${finding.line}` : ''}`, text: finding.summary })) };
  return `${text}\n\n## Findings reported (severity important = blocking)\n\n${lines.join('\n')}\n\n${JSON.stringify(json)}`;
}

/** Every subject of the chosen groups, with its prompt source and answer key. */
export function loadSubjects(subjectsDir, groups, vacuousRuns = VACUOUS_RUNS) {
  const subjects = [];
  if (groups.includes('replay') || groups.includes('controls')) {
    const list = JSON.parse(readFileSync(need(subjectsDir, 'control/subjects.json'), 'utf8'));
    const catalogue = groups.includes('replay') ? JSON.parse(readFileSync(need(subjectsDir, 'replay/replay-catalogue.json'), 'utf8')) : [];
    for (const entry of list) {
      const group = entry.kind === 'control' ? 'controls' : 'replay';
      if (!groups.includes(group)) continue;
      const inputs = path.join('control', 'work', `inputs-${entry.n}`);
      need(subjectsDir, path.join(inputs, 'prompt.md'));
      const subject = { id: `${group === 'controls' ? 'control' : 'replay'}-${entry.n}`, group, kind: 'checkout', revision: entry.revision, promptFile: path.join(subjectsDir, inputs, 'prompt.md'), inputsDir: path.join(subjectsDir, inputs) };
      if (group === 'replay') {
        const match = catalogue.find(item => item.feature === entry.feature && item.spec === entry.spec && item.round === entry.round);
        if (!match) throw new UsageError(`replay/replay-catalogue.json has no answer for subject ${entry.n}`);
        subject.reference = match.blocking.map(item => ({ id: item.id, at: item.at, text: item.text }));
      }
      subjects.push(subject);
    }
  }
  if (groups.includes('r6') || groups.includes('controls')) {
    const seeds = parseSeedList(readFileSync(need(subjectsDir, 'r6/seeds/seed-list.md'), 'utf8'));
    const request = readFileSync(need(subjectsDir, 'r6/prompts/request.md'), 'utf8');
    const bases = readBases(path.join(subjectsDir, 'r6/bases.txt'));
    for (const name of listDirs(need(subjectsDir, 'r6/subjects'))) {
      const reference = seeds.filter(seed => seed.subject === name);
      const group = reference.length ? 'r6' : 'controls';
      if (!groups.includes(group)) continue;
      subjects.push({ id: `r6-${name}`, group, kind: 'copy', source: path.join(subjectsDir, 'r6/subjects', name), request, base: bases[name] ?? 'HEAD~1', reference: reference.length ? reference : undefined });
    }
  }
  if (groups.includes('vacuous')) {
    const part2Dir = path.join(subjectsDir, 'control/part2');
    const seedsTableFile = path.join(part2Dir, 'seeds.md');
    const seedsTable = existsSync(seedsTableFile) ? parseSeedList(readFileSync(seedsTableFile, 'utf8')) : [];
    const sharedSeedFile = path.join(part2Dir, 'seed.md');
    const sharedSeedText = existsSync(sharedSeedFile)
      ? readFileSync(sharedSeedFile, 'utf8').replace(/^#.*\n/, '').trim().replace(/\s+/g, ' ')
      : null;
    const part2RequestFile = path.join(part2Dir, 'request.md');
    const defaultRequest = existsSync(part2RequestFile)
      ? readFileSync(part2RequestFile, 'utf8')
      : readFileSync(need(subjectsDir, 'r6/prompts/request.md'), 'utf8');
    const bases = { ...readBases(path.join(subjectsDir, 'r6/bases.txt')), ...readBases(path.join(part2Dir, 'bases.txt')) };
    const names = listDirs(need(subjectsDir, 'control/part2/subjects'));
    if (!names.length) throw new UsageError('the subjects folder has no subject in control/part2/subjects/');
    // Distribute vacuousRuns evenly across distinct subjects so adding distinct fixtures replaces
    // re-rolling one fixture 20x rather than multiplying the budget by subject count.
    const perSubject = Math.max(1, Math.ceil(vacuousRuns / names.length));
    for (const name of names) {
      const tableRefs = seedsTable.filter(seed => seed.subject === name);
      const perSubjectSeed = path.join(part2Dir, 'seeds', `${name}.md`);
      let reference;
      if (tableRefs.length) {
        reference = tableRefs.map(({ id, at, text }) => ({ id, at, text }));
      } else if (existsSync(perSubjectSeed)) {
        const text = readFileSync(perSubjectSeed, 'utf8').replace(/^#.*\n/, '').trim().replace(/\s+/g, ' ');
        reference = [{ id: 'V1', at: name, text }];
      } else if (sharedSeedText !== null) {
        reference = [{ id: 'V1', at: name, text: sharedSeedText }];
      } else {
        need(subjectsDir, 'control/part2/seed.md');
      }
      const perSubjectPrompt = path.join(part2Dir, 'prompts', `${name}.md`);
      const request = existsSync(perSubjectPrompt) ? readFileSync(perSubjectPrompt, 'utf8') : defaultRequest;
      for (let run = 1; run <= perSubject; run++) {
        subjects.push({ id: run === 1 ? `vacuous-${name}` : `vacuous-${name}-r${run}`, key: `vacuous-${name}`, group: 'vacuous', kind: 'copy', source: path.join(subjectsDir, 'control/part2/subjects', name), request, base: bases[name] ?? 'HEAD~1', reference });
      }
    }
  }
  return subjects;
}

function readBases(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n').map(line => line.trim().split(/\s+/)).filter(parts => parts.length === 2));
}

/** The child processes in flight, and whether the run is stopping (no new child starts then). */
const running = new Set();
let stopping = false;

/** Run a command; resolve { code, stdout, stderr, seconds }. */
function run(command, args, { cwd, env, timeout } = {}) {
  if (stopping) return Promise.resolve({ code: 1, stdout: '', stderr: 'not started: the run is stopping', seconds: 0 });
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = timeout ? setTimeout(() => child.kill('SIGTERM'), timeout) : null;
    child.on('error', error => { running.delete(child); stderr += String(error); });
    child.on('close', code => {
      running.delete(child);
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

/** Stop the run: no new call starts, the calls in flight are ended, and the calls that wait for the cap wake up. */
function stopCalls(context, signal = 'SIGTERM') {
  stopping = true;
  context.stopped = true;
  for (const child of running) child.kill(signal);
  for (const wake of context.waiters.splice(0)) wake();
}

/** Resolves true when no child is running any more, or false after `ms`. */
function settled(ms) {
  const started = Date.now();
  return new Promise(resolve => {
    const check = () => {
      if (!running.size) resolve(true);
      else if (Date.now() - started >= ms) resolve(false);
      else setTimeout(check, 25);
    };
    check();
  });
}

/** Whether `dir` is `parent` or inside it. */
const within = (dir, parent) => dir === parent || dir.startsWith(parent + path.sep);

/** A path with the part of it that exists resolved through its links, so two spellings of one folder are equal. */
function realPath(file) {
  let at = path.resolve(file);
  const rest = [];
  while (!existsSync(at) && path.dirname(at) !== at) {
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
  return path.join(realpathSync(at), ...rest);
}

/**
 * The only variables of Claude Code a call inherits: what the CLI signs in with (a key or a token), where it sends
 * them (the base URL) and where a stored login is (the config folder). With none of them set the CLI uses the login
 * stored in the default config folder, which needs HOME only. Another provider's variables (Bedrock, Vertex) are
 * not here: add them before a run that needs them.
 */
export const AUTH_VARIABLES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR'];
/**
 * Variables that Claude Code reads and that do not start with CLAUDE or ANTHROPIC_: the ones a Claude Code session
 * sets for the commands it starts, and MAX_THINKING_TOKENS, a thinking budget set apart from a call's --effort.
 */
export const SESSION_VARIABLES = ['AI_AGENT', 'API_TIMEOUT_MS', 'BAGGAGE', 'ENABLE_TOOL_SEARCH', 'MAX_THINKING_TOKENS', 'MCP_CONNECTION_NONBLOCKING', 'MCP_SERVER_CONNECTION_BATCH_SIZE', 'TRACEPARENT'];
/**
 * Whether a variable is Claude Code's own and not for signing in. A shell that a Claude Code session started has
 * about 40 of them: its effort (CLAUDE_EFFORT), its session id, entry point, account and messaging socket. Claude
 * Code 2.1.332 lets CLAUDE_CODE_EFFORT_LEVEL set the effort of a session, and ANTHROPIC_MODEL its model.
 */
const sessionVariable = name => (/^(CLAUDE|ANTHROPIC_)/.test(name) && !AUTH_VARIABLES.includes(name)) || SESSION_VARIABLES.includes(name);

/**
 * The environment of one call: the benchmark's own, without what could lead a review to its arm or to an answer and
 * without Claude Code's own variables (see sessionVariable), so a call's effort and model are its flags' alone.
 * PWD is the call's working folder, not the folder the benchmark was started in. OLDPWD and INIT_CWD are left out,
 * and so is every variable whose value names a folder in `hide` (<out>, the subjects folder, the repository); PATH
 * loses only the entries that do. `temp` is the call's own temporary folder: a reviewer makes full copies of its
 * subject there, and they go with its stage.
 */
export function callEnv(base, { hide, cwd, role, token, temp }) {
  const names = value => hide.some(dir => value.includes(dir));
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || name === 'PWD' || name === 'OLDPWD' || name === 'INIT_CWD' || sessionVariable(name)) continue;
    if (name === 'PATH') env.PATH = value.split(path.delimiter).filter(entry => !names(entry)).join(path.delimiter);
    else if (!names(value)) env[name] = value;
  }
  return { ...env, ...(temp ? { TMPDIR: temp, TEMP: temp, TMP: temp } : {}), PWD: cwd, JOYCRAFT_BENCH_ROLE: role, JOYCRAFT_BENCH_JOB: token };
}

/** The run folder in flight, for the exit hook. */
let runRoot = null;

/** Remove the run folder with every stage in it. It cannot be listed (see bench), so it is opened first. */
function removeRoot() {
  if (!runRoot) return;
  try { chmodSync(runRoot, 0o700); } catch { /* gone already */ }
  rmSync(runRoot, { recursive: true, force: true });
  runRoot = null;
}

/** Which job is which: token -> arm, run and subject. */
const jobsMap = jobs => JSON.stringify(Object.fromEntries(jobs.map(job => [job.token, { arm: job.arm.name, rep: job.rep, subject: job.subject.key ?? job.subject.id, id: job.subject.id }])), null, 2) + '\n';

/**
 * Name the run's files for a reader, once no call is running: in <out>/prompts and <out>/runs, <token>.<rest>
 * becomes <arm>.rep<n>.<subject>.<rest>, and <out>/jobs.json says which token was which arm, run and subject.
 */
function nameFiles(out, jobs) {
  const byToken = new Map(jobs.map(job => [job.token, job]));
  for (const dir of ['prompts', 'runs']) {
    if (!existsSync(path.join(out, dir))) continue;
    for (const file of readdirSync(path.join(out, dir))) {
      const [token, ...rest] = file.split('.');
      const job = byToken.get(token);
      if (job) renameSync(path.join(out, dir, file), path.join(out, dir, `${job.tag}.${job.subject.id}.${rest.join('.')}`));
    }
  }
  writeFileSync(path.join(out, 'jobs.json'), jobsMap(jobs));
}

/**
 * Caches that a subject's tools leave in a copy subject and that Git does not track. A test runner's manifest there
 * names the folder the subject was run in: a folder in the subjects folder, two folders from the R6 answer key.
 */
export const TOOL_CACHES = ['node_modules/.vitest-cache', 'node_modules/.vite', 'node_modules/.cache'];

/** Every file and link under `dir`, links not followed, whose bytes (or target) name a folder in `hide`. */
function filesNaming(dir, hide) {
  const found = [];
  const walk = at => {
    for (const item of readdirSync(at, { withFileTypes: true })) {
      const file = path.join(at, item.name);
      if (item.isDirectory()) { walk(file); continue; }
      const bytes = item.isSymbolicLink() ? readlinkSync(file) : item.isFile() ? readFileSync(file) : '';
      if (hide.some(folder => bytes.includes(folder))) found.push(file);
    }
  };
  walk(dir);
  return found;
}

/**
 * A fresh stage for one call of one job, with the subject in its work/ folder: a checkout with its own objects, or a
 * copy, and the call's temporary folder in its tmp/. Returns { stage, dir, temp, ok }; the caller removes the stage.
 */
async function prepare(context, { subject, token }, label) {
  // The call runs here, so the stage is named by the job's random token: not by its arm, run, subject or group.
  const stage = path.join(context.root, label === 'review' ? token : `${token}-${label}`);
  const dir = path.join(stage, 'work');
  rmSync(stage, { recursive: true, force: true });
  // Not recursive: a stage is made in the run folder that exists, and never makes a removed run folder again.
  mkdirSync(stage);
  const temp = path.join(stage, 'tmp');
  mkdirSync(temp);
  const log = [];
  const step = async (command, args, cwd) => {
    const result = await run(command, args, { cwd });
    log.push(`$ ${command} ${args.join(' ')}\n${result.stdout}${result.stderr}exit ${result.code}`);
    return result.code === 0;
  };
  let ok = true;
  if (subject.kind === 'copy') {
    // Node's own copy: the `cp` on PATH may be GNU or BSD, whose flags differ. A clone where the disk allows it.
    try {
      await cp(subject.source, dir, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
      // A reflog can say where the subject was cloned from: a folder in the subjects folder, beside the answers.
      rmSync(path.join(dir, '.git', 'logs'), { recursive: true, force: true });
      for (const cache of TOOL_CACHES) rmSync(path.join(dir, cache), { recursive: true, force: true });
      log.push(`copy ${subject.source} -> ${dir}\nok`);
      // Whatever else in the copy names <out>, the subjects folder or the repository. A file Git does not track (a
      // report, another cache) is removed. A tracked file, or one of Git's own, cannot be removed without changing
      // the subject under review, so the subject is not reviewed.
      for (const file of filesNaming(dir, context.hide)) {
        const name = path.relative(dir, file);
        const untracked = name.split(path.sep)[0] !== '.git' && (await run('git', ['-C', dir, 'ls-files', '--error-unmatch', '--', name])).code === 1;
        if (untracked) rmSync(file, { force: true });
        else ok = false;
        log.push(untracked ? `removed ${name}: it names a hidden folder and Git does not track it` : `setup failed: ${name} names a hidden folder (<out>, the subjects folder or the repository) and is tracked by Git or not known to be untracked`);
      }
    } catch (error) {
      log.push(`copy ${subject.source} -> ${dir}\n${error}`);
      ok = false;
    }
  } else {
    mkdirSync(dir, { recursive: true });
    if (!context.noCheckout) {
      // The subject's own objects, fetched from this repository. An alternates file would name the repository and
      // lend the review every later commit: the fixes of the defects it is asked to find, and their review reports.
      ok = await step('git', ['init', '-q', dir])
        && await step('git', ['-C', dir, 'fetch', '-q', '--no-tags', context.gitDir, subject.revision]);
      // FETCH_HEAD names the repository too.
      rmSync(path.join(dir, '.git', 'FETCH_HEAD'), { force: true });
      if (ok) {
        ok = await step('git', ['-C', dir, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', subject.revision])
          && await step('git', ['-C', dir, 'config', 'user.email', 'reviewer@example.invalid'])
          && await step('git', ['-C', dir, 'config', 'user.name', 'reviewer'])
          && await step('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], dir)
          && await step('pnpm', ['build'], dir);
      }
    }
  }
  if (ok && label === 'review' && context.reviewer === 'pstack') {
    try {
      await cp(context.pstackFrom, path.join(dir, '.claude'), { recursive: true, force: true });
      log.push(`copy ${context.pstackFrom} -> ${path.join(dir, '.claude')}\nok`);
    } catch (error) {
      log.push(`copy ${context.pstackFrom}\n${error}`);
      ok = false;
    }
  }
  writeFileSync(path.join(context.out, 'runs', `${token}.${label}.setup.log`), log.join('\n'));
  return { stage, dir, temp, ok };
}

/**
 * Reserve one call's budget before it starts. A call that cannot fit even with nothing in flight stops the run;
 * one that fits only after in-flight calls finish waits for them. Returns false when the run is stopped.
 */
export async function reserve(context, budget) {
  for (;;) {
    if (context.stopped || context.spent + budget > context.budgetUsd) {
      context.stopped = true;
      return false;
    }
    if (context.spent + context.reserved + budget <= context.budgetUsd) {
      context.reserved += budget;
      return true;
    }
    await new Promise(resolve => context.waiters.push(resolve));
  }
}

/** Release a finished call's reservation, count what it cost, and wake the waiting calls. */
export function release(context, budget, cost) {
  context.reserved -= budget;
  context.spent += cost;
  for (const wake of context.waiters.splice(0)) wake();
}

/** The arguments of one `claude -p` call. No transcript is saved, and user settings are not read. */
export const callArgs = ({ prompt, model, effort, budget, stream = false, extra = [] }) => ['-p', prompt, '--model', model, '--effort', effort, '--setting-sources', 'project,local', '--no-session-persistence', '--output-format', stream ? 'stream-json' : 'json', ...(stream ? ['--verbose'] : []), '--max-budget-usd', String(budget), ...extra];

/** One `claude -p` call of one job, or null when the cap guard stops it. Both arms draw on the one cap. */
async function callClaude(context, { token }, { role, cwd, temp, prompt, budget, effort, model = MODEL, extra = [], stream = false }) {
  if (!await reserve(context, budget)) return null;
  // Named by the job's token while the run lasts: a file named by arm with the token inside would be the job map.
  const name = `${token}.${role}`;
  writeFileSync(path.join(context.out, 'prompts', `${name}.md`), prompt);
  const args = callArgs({ prompt, model, effort, budget, stream, extra });
  // Blind: the call learns its role and its job's token, never its arm, run or subject, and no variable it inherits
  // names <out>, the subjects folder or the repository or is Claude Code's own (see callEnv).
  const env = callEnv(process.env, { hide: context.hide, cwd, role, token, temp });
  const result = await run(context.claude, args, { cwd, env, timeout: CALL_TIMEOUT_MS });
  writeFileSync(path.join(context.out, 'runs', `${name}.${stream ? 'jsonl' : 'json'}`), result.stdout);
  if (result.stderr) writeFileSync(path.join(context.out, 'runs', `${name}.err`), result.stderr);
  let reply = {};
  const events = [];
  try { reply = JSON.parse(result.stdout); } catch {
    // stream-json: one event per line, the last `result` event is the envelope.
    for (const line of result.stdout.split('\n')) {
      try { events.push(JSON.parse(line)); } catch { /* not an event */ }
    }
    reply = events.findLast(event => event?.type === 'result') ?? {};
  }
  const cost = Number(reply.total_cost_usd) || 0;
  release(context, budget, cost);
  return { exit: result.code, seconds: result.seconds, cost, text: typeof reply.result === 'string' ? reply.result : '', events, subtype: reply.subtype };
}

const referenceList = reference => reference.map(item => `- id ${item.id}, at ${item.at}: ${item.text}`).join('\n');

function reproPrompt(blocking) {
  return `A code review of this checkout reported the blocking finding(s) below. Spend at most 5 minutes trying to reproduce each one on the real code. Do not edit tracked files. ${PROBES}

${blocking.map(finding => `- at ${finding.at}: ${finding.text}`).join('\n')}

Reply with one JSON object and nothing else: {"findings":[{"at":"<at>","reproduced":true|false,"command":"<what you ran>","saw":"<what you saw>"}]}`;
}

function levelPrompt(misses) {
  return `A code review missed each defect below. For each one, name the cheapest level that could have caught it:

- \`runtime-command\`: a command the project's runtime or test run already executes on every change.
- \`static-check\`: a static check (a lint rule, a type, a grep or schema check) that needs no judgment.
- \`reviewer-prose\`: only a reviewer who reads and runs the code.

Use only the text below. Do not run anything.

${referenceList(misses)}

Reply with one JSON object and nothing else: {"levels":[{"id":"<defect id>","level":"${LEVELS.join('|')}","why":"<one sentence>"}]}`;
}

/**
 * One job: review one subject with one arm's reviewer text, then score it (or reproduce a control's blocking
 * findings) and tag its misses. The arms differ only in the text: the system prompt and the folder of the copies.
 */
async function runSubject(context, job) {
  const { subject, arm, rep } = job;
  const record = { arm: arm.name, rep, id: subject.id, key: subject.key ?? subject.id, group: subject.group };
  if (context.interrupted) return { ...record, incomplete: true, why: 'stopped' };
  const joycraft = context.reviewer === 'joycraft';
  const work = await prepare(context, job, 'review');
  let review;
  try {
    record.setupOk = work.ok;
    // A subject whose folder could not be made is not reviewed, and the run cannot pass or fail on it.
    if (!work.ok) return { ...record, incomplete: true, why: 'setup' };
    const promptText = subject.kind === 'checkout' ? readFileSync(subject.promptFile, 'utf8') : '';
    // The stage gets this review's own copies and nothing else: its arm's reviewer files, and its own subject's
    // inputs. The folders above the original inputs hold the answers and the other subjects' inputs, and a later
    // round's prompt lists the findings of the round before it, which is another subject's answer key.
    const textDir = joycraft ? path.join(work.stage, 'text') : null;
    if (textDir) cpSync(arm.from, textDir, { recursive: true });
    const inputsDir = subject.inputsDir ? path.join(work.stage, 'inputs') : null;
    const neutral = joycraft ? null : neutralContext({ ...subject, inputsDir }, work.dir, promptText);
    const prompt = !joycraft ? (context.reviewer === 'vanilla' ? renderVanillaPrompt(neutral) : renderPstackPrompt(neutral))
      : subject.kind === 'checkout' ? `${rewriteInputs(rewriteToday(promptText, textDir), subject.inputsDir, inputsDir).trimEnd()}\n\nDo not run \`scratch.mjs\`. ${PROBES}\n`
      : renderCopyPrompt({ request: subject.request, workDir: work.dir, base: subject.base, todayDir: textDir });
    if (inputsDir) {
      cpSync(subject.inputsDir, inputsDir, { recursive: true });
      // The saved prompt names the subjects folder. The Joycraft reviewer's copy is the prompt it gets; another
      // reviewer is told the request and the change only, so it gets no copy.
      if (joycraft) writeFileSync(path.join(inputsDir, 'prompt.md'), prompt);
      else rmSync(path.join(inputsDir, 'prompt.md'), { force: true });
    }
    const addDirs = [...(textDir ? [textDir] : []), ...(inputsDir ? [inputsDir] : [])].flatMap(dir => ['--add-dir', dir]);
    review = await callClaude(context, job, {
      role: 'review', cwd: work.dir, temp: work.temp, prompt, budget: context.reviewBudget, effort: context.effort, model: context.model, stream: !joycraft,
      extra: [...(joycraft ? ['--append-system-prompt', arm.system] : []), '--dangerously-skip-permissions', ...addDirs],
    });
  } finally {
    rmSync(work.stage, { recursive: true, force: true });
  }
  if (!review) return { ...record, incomplete: true, why: 'cap' };
  if (!joycraft) {
    const trace = traceOf(review.events);
    const skillLoaded = trace.skillLoaded || (context.reviewer === 'pstack' ? SKILL_NOT_CHECKED : false);
    record.trace = { subtype: review.subtype, skillLoaded, skillRead: trace.skillRead, agents: trace.agents, dropped: trace.dropped, joycraftUsed: trace.joycraftUsed, reportFindings: trace.reportFindings.length };
    if (context.reviewer === 'vanilla') review.text = vanillaReviewText(review.text, trace.reportFindings);
    writeFileSync(path.join(context.out, 'runs', `${job.token}.review.text.md`), review.text);
  }
  const output = extractJson(review.text);
  const findings = Array.isArray(output?.findings) ? output.findings : null;
  const blocking = (findings ?? []).filter(finding => finding?.class === 'blocking');
  Object.assign(record, { exit: review.exit, seconds: review.seconds, cost: review.cost, parsed: Boolean(output), blocking: blocking.length });
  if (review.exit !== 0 && !output) return { ...record, incomplete: true, why: 'review failed' };
  // A review with no result has not reviewed the subject, and a control's false findings cannot be counted without
  // its findings list. Counting either as "found nothing" would make a broken arm look clean on the controls.
  if (!output || (subject.group === 'controls' && !findings)) return { ...record, incomplete: true, why: 'review unparsed' };

  if (subject.group === 'controls') {
    if (!blocking.length) return { ...record, falseBlocking: 0 };
    const reproWork = await prepare(context, job, 'repro');
    let repro;
    try {
      if (!reproWork.ok) return { ...record, incomplete: true, why: 'setup' };
      repro = await callClaude(context, job, {
        role: 'repro', cwd: reproWork.dir, temp: reproWork.temp, prompt: reproPrompt(blocking), budget: BUDGETS.repro, effort: 'medium',
        extra: ['--dangerously-skip-permissions'],
      });
    } finally {
      rmSync(reproWork.stage, { recursive: true, force: true });
    }
    if (!repro) return { ...record, incomplete: true, why: 'cap' };
    record.cost += repro.cost;
    const answers = extractJson(repro.text)?.findings;
    // A reproduction call that failed or gave no findings has not tried the findings: they are not counted, neither
    // as false nor as reproduced. Counting them false would fail the arm, or show a gain for the other one.
    if (repro.exit !== 0 || !Array.isArray(answers)) return { ...record, incomplete: true, why: 'repro failed' };
    record.reproduced = Math.min(answers.filter(answer => answer?.reproduced === true).length, blocking.length);
    record.falseBlocking = blocking.length - record.reproduced;
    return record;
  }

  const scorePrompt = context.scoreTemplate.replace('{{REFERENCE}}', referenceList(subject.reference)).replace('{{REPLAY}}', review.text || '(no output)');
  const score = await callClaude(context, job, { role: 'score', cwd: context.scoresDir, prompt: scorePrompt, budget: BUDGETS.score, effort: 'low', extra: ['--tools', ''] });
  if (!score) return { ...record, incomplete: true, why: 'cap' };
  record.cost += score.cost;
  const scores = extractJson(score.text)?.findings;
  // A scorer that failed or gave no findings has not judged the review: the subject is not scored, not missed.
  if (score.exit !== 0 || !Array.isArray(scores)) return { ...record, incomplete: true, why: 'score failed' };
  const scoreOf = id => scores.find(item => item?.id === id)?.score ?? 'missed';
  // `partly` counts as missed.
  record.defects = subject.reference.map(item => ({ id: item.id, score: scoreOf(item.id), caught: scoreOf(item.id) === 'caught' }));
  record.found = record.defects.filter(item => item.caught).length;
  record.caught = record.found > 0;
  const misses = subject.reference.filter(item => !record.defects.find(defect => defect.id === item.id).caught);
  if (misses.length) {
    const level = await callClaude(context, job, { role: 'level', cwd: context.scoresDir, prompt: levelPrompt(misses), budget: BUDGETS.level, effort: 'low', extra: ['--tools', ''] });
    if (level) {
      record.cost += level.cost;
      const levels = extractJson(level.text)?.levels;
      for (const defect of record.defects.filter(item => !item.caught)) {
        const tag = Array.isArray(levels) ? levels.find(item => item?.id === defect.id)?.level : undefined;
        defect.level = LEVELS.includes(tag) ? tag : 'untagged';
      }
    } else {
      for (const defect of record.defects.filter(item => !item.caught)) defect.level = 'untagged';
    }
  }
  return record;
}

const median = values => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const sum = values => values.reduce((total, value) => total + value, 0);

/**
 * The counts of each arm, from the subject records: replay once, and one count per run of each judged group
 * (R6 defects found, false blocking findings on the controls, reviews that found the vacuous test).
 */
export function summarize(records, groupsRun, stopped = false) {
  const armOf = record => record.arm ?? 'candidate';
  const arms = {};
  for (const name of ARMS) {
    const mine = records.filter(record => armOf(record) === name);
    if (!mine.length && name !== 'candidate') continue;
    /** One count per run that reviewed the group, in run order. */
    const perRun = (group, count) => {
      const rows = mine.filter(record => record.group === group);
      const runs = [...new Set(rows.map(record => record.rep ?? 1))].sort((a, b) => a - b);
      return runs.map(rep => count(rows.filter(record => (record.rep ?? 1) === rep)));
    };
    const replay = mine.filter(record => record.group === 'replay');
    arms[name] = {
      replay: { caught: replay.filter(record => record.caught).length, of: replay.length },
      r6: { counts: perRun('r6', rows => sum(rows.map(record => record.found ?? 0))), of: Math.max(0, ...perRun('r6', rows => sum(rows.map(record => record.defects?.length ?? 0)))) },
      controls: { counts: perRun('controls', rows => sum(rows.map(record => record.falseBlocking ?? 0))) },
      vacuous: { counts: perRun('vacuous', rows => rows.filter(record => record.caught).length), of: Math.max(0, ...perRun('vacuous', rows => rows.length)) },
    };
  }
  // Misses by level describe the text under test, so they count the candidate's records only.
  const missLevels = {};
  for (const record of records) if (armOf(record) === 'candidate') for (const defect of record.defects ?? []) if (!defect.caught) missLevels[defect.level ?? 'untagged'] = (missLevels[defect.level ?? 'untagged'] ?? 0) + 1;
  return {
    groups: groupsRun,
    arms,
    incomplete: stopped || records.some(record => record.incomplete) || GROUPS.some(group => !groupsRun.includes(group)),
    costUsd: Math.round(records.reduce((total, record) => total + (record.cost ?? 0), 0) * 100) / 100,
    medianSeconds: median(records.filter(record => record.seconds !== undefined).map(record => record.seconds)),
    missLevels,
  };
}

const LABELS = { r6: 'R6 defects found per run', controls: 'Controls false blocking findings per run', vacuous: 'Vacuous test found per run' };
const mean = counts => Number((sum(counts) / counts.length).toFixed(2));
const sampleVariance = counts => {
  if (counts.length < 2) return 0;
  const avg = sum(counts) / counts.length;
  return sum(counts.map(value => (value - avg) ** 2)) / (counts.length - 1);
};

const floorTolerance = (name, nc, nb) => {
  const floor = FLOOR[name];
  const harmonicN = (2 * nc * nb) / (nc + nb);
  return floor.per === 'arm'
    ? floor.counts / nc
    : floor.counts * Math.sqrt(REPS / Math.max(REPS, harmonicN));
};

/** One arm's runs of a group as text: `5, 4, 6 of 8 (mean 5)`, with the baseline spread and tolerance `(mean 5, spread 2, 2SE 1.63)` or `(mean 5, spread 0, floor 0.33)`. */
function runsText(group, spread, tolerance, byFloor = false) {
  if (!group?.counts?.length) return 'no runs';
  if (spread === undefined || spread === null) return `${group.counts.join(', ')}${group.of !== undefined ? ` of ${group.of}` : ''} (mean ${mean(group.counts)})`;
  const noise = `, spread ${spread}, ${byFloor ? 'floor' : '2SE'} ${tolerance}`;
  return `${group.counts.join(', ')}${group.of !== undefined ? ` of ${group.of}` : ''} (mean ${mean(group.counts)}${noise})`;
}

/**
 * One judged group. Tolerance is two standard errors of the difference between arm means estimated from the
 * baseline's sample variance (`2 * sqrt(s_b^2 * (1/n_c + 1/n_b))`, which sharpens as `1/sqrt(n)` instead of
 * widening like `max - min` and prevents a noisy candidate from widening its own gate), floored by FLOOR[name]
 * (with `'run'` floors scaling as `sqrt(REPS / max(REPS, harmonicN))`). The group holds when the candidate's
 * mean is not worse than the baseline's mean by more than the tolerance, and is a gain when better by more
 * than the tolerance. Worse is fewer defects found, or more false findings on the controls.
 */
export function compareGroup(name, candidate, baseline) {
  if (!candidate.length || !baseline.length) return { spread: null, tolerance: null, holds: false, gain: false };
  const nc = candidate.length;
  const nb = baseline.length;
  const spread = Math.max(...baseline) - Math.min(...baseline);
  const mc = sum(candidate) / nc;
  const mb = sum(baseline) / nb;
  const vb = sampleVariance(baseline);
  const se = Math.sqrt(vb * (1 / nc + 1 / nb));
  const rawTolerance = Math.max(2 * se, floorTolerance(name, nc, nb));
  const better = name === 'controls' ? mb - mc : mc - mb;
  const eps = 1e-12;
  return {
    spread,
    tolerance: Number(rawTolerance.toFixed(2)),
    holds: better >= -rawTolerance - eps,
    gain: better > rawTolerance + eps,
  };
}

/**
 * The rule lines and the verdict. With a baseline arm: PASS when every judged group holds, else FAIL; `gains`
 * names the groups where the candidate is better by more than the tolerance (none for an incomplete run, whose
 * counts are partial). Replay has no rule. With one arm nothing was compared: the same text as the baseline is
 * `same-text`, never PASS, and another reviewer is only `reported`.
 */
export function judge(summary) {
  const ran = group => (summary.groups ?? GROUPS).includes(group);
  if (!summary.arms?.candidate) throw new UsageError('the saved run has no arms: it was made before the benchmark compared two reviewer texts, so run the benchmark again');
  const { candidate, baseline } = summary.arms;
  const rules = JUDGED.map(name => {
    if (!baseline) return { name, line: `${LABELS[name]}: ${runsText(candidate[name])}` };
    const { spread, tolerance, holds, gain } = compareGroup(name, candidate[name].counts, baseline[name].counts);
    const byFloor = tolerance !== null && Number(floorTolerance(name, candidate[name].counts.length, baseline[name].counts.length).toFixed(2)) >= tolerance;
    const line = `${LABELS[name]}: candidate ${runsText(candidate[name])}; baseline ${runsText(baseline[name], spread, tolerance, byFloor)}`;
    return { name, spread, tolerance, holds: ran(name) && holds, gain: !summary.incomplete && ran(name) && gain, line };
  });
  const gains = rules.filter(rule => rule.gain).map(rule => rule.name);
  const verdict = summary.incomplete ? 'incomplete'
    : baseline ? (rules.every(rule => rule.holds) ? 'PASS' : 'FAIL')
    : summary.sameText ? 'same-text' : 'reported';
  return { rules, gains, verdict };
}

export const EXIT = { PASS: 0, FAIL: 1, incomplete: 3, reported: 0, 'same-text': 0 };

const short = hash => typeof hash === 'string' ? hash.slice(0, 12) : 'unknown';

/** Which reviewer texts the run compares, in one line. */
export function armsLine({ reviewer = 'joycraft', textSha256: text, baselineRef, baselineSha256, sameText, compared }) {
  if (compared) return `Arms: candidate = this tree (sha256 ${short(text)}); baseline = ${baselineRef ?? 'unknown'} (sha256 ${short(baselineSha256)}).`;
  if (sameText) return `Same text: the reviewer text in this tree equals ${baselineRef}'s (sha256 ${short(text)}), so one arm runs and there is nothing to compare: the verdict is same-text, not PASS.`;
  return `Reviewer ${reviewer}: one arm and no baseline, so the counts are reported and not judged.`;
}

/** The printed result: a table per group, misses by level, the arms, the rule lines, replay, gains, cost, then the verdict. */
export function report({ records = [], summary, rules, gains = [], verdict, reviewer, textSha256: text, baselineRef, baselineSha256 }) {
  const lines = [];
  for (const group of GROUPS) {
    const rows = records.filter(record => record.group === group);
    if (!rows.length) continue;
    lines.push(`## ${group}`, '', '| arm | run | subject | result | blocking | seconds | cost |', '|---|---|---|---|---|---|---|');
    for (const record of rows) {
      const result = record.incomplete ? `not run (${record.why ?? 'cap'})`
        : group === 'controls' ? `${record.falseBlocking} false of ${record.blocking}`
        : group === 'r6' ? `found ${record.found} of ${record.defects.length}`
        : record.caught ? 'caught' : 'missed';
      lines.push(`| ${record.arm ?? 'candidate'} | ${record.rep ?? 1} | ${record.id} | ${result} | ${record.blocking ?? '-'} | ${record.seconds ?? '-'} | ${record.cost?.toFixed(2) ?? '-'} |`);
    }
    lines.push('');
  }
  const levels = Object.entries(summary.missLevels);
  if (levels.length) lines.push('Misses by cheapest level (candidate): ' + levels.map(([level, count]) => `${level} ${count}`).join(', '), '');
  const { candidate, baseline } = summary.arms;
  lines.push(armsLine({ reviewer, textSha256: text, baselineRef, baselineSha256, sameText: summary.sameText, compared: Boolean(baseline) }));
  if (baseline) lines.push('Rule: PASS when in no judged group the candidate\'s mean is worse than the baseline\'s mean by more than the tolerance: two standard errors of the difference between arm means (2*SE), or the floor when 2*SE is below it.');
  lines.push('');
  for (const [index, rule] of rules.entries()) lines.push(`${index + 1}. ${rule.line}${baseline ? `: holds: ${rule.holds ? 'yes' : 'no'}${rule.gain ? ' (gain)' : ''}` : ''}`);
  const caught = arm => arm.replay.of ? `caught ${arm.replay.caught} of ${arm.replay.of}` : 'no runs';
  lines.push(`Replay (reported, not judged): ${baseline ? `candidate ${caught(candidate)}; baseline ${caught(baseline)}` : caught(candidate)}`);
  if (gains.length) lines.push(`Gain: ${gains.join(', ')} (the candidate is better than the baseline by more than the tolerance)`);
  lines.push('', `cost $${summary.costUsd.toFixed(2)}, median ${summary.medianSeconds} s per review`, '', verdict);
  return lines.join('\n');
}

/**
 * Run `jobs` tasks at a time. When one throws, `onError` is called at once, no further task starts, and the error is
 * thrown again once the tasks in flight have returned: none is still at work when the caller cleans up.
 */
async function pool(items, jobs, task, onError) {
  const results = new Array(items.length);
  let next = 0;
  let failed = null;
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length && !failed) {
      const index = next++;
      try {
        results[index] = await task(items[index]);
      } catch (error) {
        if (!failed) {
          failed = { error };
          onError(error);
        }
      }
    }
  }));
  if (failed) throw failed.error;
  return results;
}

/** Write the record of a complete comparison. The caller has already refused what recordRefusal names. */
function writeRecord(result) {
  const { summary } = result;
  if (result.verdict === 'incomplete' || summary.incomplete) return 'not recorded: the run is incomplete, so scripts/trial/reviewer-bench.json keeps its last complete run';
  // Each run of each arm needs at least VACUOUS_RUNS total vacuous reviews (distributed across distinct subjects when present).
  const perRun = {};
  for (const record of result.records ?? []) if (record.group === 'vacuous') { const key = `${record.arm ?? 'candidate'}.${record.rep ?? 1}`; perRun[key] = (perRun[key] ?? 0) + 1; }
  if (!Object.keys(perRun).length || Object.values(perRun).some(count => count < VACUOUS_RUNS)) return `not recorded: a record needs ${VACUOUS_RUNS} vacuous reviews per run, so scripts/trial/reviewer-bench.json keeps its last complete run`;
  // attempts: every recorded run of this reviewer text, FAILs included, so a PASS shows how many tries it took.
  let previous = null;
  try { previous = JSON.parse(readFileSync(RECORD_FILE, 'utf8')); } catch { previous = null; }
  const attempts = previous?.textSha256 === result.textSha256 ? (previous.attempts ?? 1) + 1 : 1;
  const { candidate, baseline } = summary.arms;
  // Both arms per group: each arm's count per run, then what the rule made of them.
  const group = name => {
    const rule = result.rules.find(item => item.name === name);
    return {
      ...(candidate[name].of !== undefined ? { of: candidate[name].of } : {}),
      candidate: candidate[name].counts, baseline: baseline[name].counts,
      spread: rule.spread, tolerance: rule.tolerance, holds: rule.holds, gain: rule.gain,
    };
  };
  const record = {
    textSha256: result.textSha256, baselineRef: result.baselineRef, baselineSha256: result.baselineSha256,
    model: result.model ?? null, effort: result.effort, scorerSha256: result.scorerSha256 ?? null, attempts, date: result.date, reps: result.reps,
    replay: { candidate: candidate.replay, baseline: baseline.replay },
    r6: group('r6'), controls: group('controls'), vacuous: group('vacuous'),
    gains: result.gains, verdict: result.verdict,
  };
  writeFileSync(RECORD_FILE, JSON.stringify(record, null, 2) + '\n');
  return `recorded scripts/trial/reviewer-bench.json (${result.verdict})`;
}

async function bench(options) {
  stopping = false;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = options.out ?? path.join(repo, '.joycraft', 'local', 'reviewer-bench', stamp);
  // Reviews run under the system temp folder and can walk up to it. <out> holds the scores, the scorer prompts with
  // the answers and the job map, so it may not be in that folder, and may not be a folder that holds it.
  const temp = realpathSync(tmpdir());
  const outReal = realPath(out);
  if (within(outReal, temp) || within(temp, outReal)) {
    throw new UsageError(`--out must be outside the system temp folder (${temp}) and must not hold it: the reviews run there, and one could walk up to the scores. Name a folder elsewhere, or leave --out out (the default is in the repository)`);
  }
  const subjects = loadSubjects(options.subjects, options.only, options.vacuousRuns);
  for (const dir of ['runs', 'prompts', 'scores']) mkdirSync(path.join(out, dir), { recursive: true });
  // The texts: the candidate is this tree's; the baseline is the ref's. <out> keeps a byte copy of each as the
  // run's record (the second folder is named for the Git ref). Other reviewers have no Joycraft text.
  const todayDir = path.join(out, 'today');
  copyToday(todayDir);
  const candidateSha256 = textSha256();
  const texts = [['candidate', todayDir]];
  let baselineSha256 = null;
  if (options.reviewer === 'joycraft') {
    const baselineDir = path.join(out, 'ref');
    readBaseline(baselineDir, options.baseline);
    baselineSha256 = folderSha256(baselineDir);
    if (baselineSha256 !== candidateSha256) texts.push(['baseline', baselineDir]);
  }
  const sameText = baselineSha256 === candidateSha256;
  const baselineRef = options.reviewer === 'joycraft' ? options.baseline : null;
  if (options.record) {
    // Refused before any review is paid for.
    const why = recordRefusal({ reviewer: options.reviewer, runs: options.reps, sameText, compared: texts.length > 1, baselineRef });
    if (why) throw new UsageError(why);
  }
  // Each arm's text: every review gets its own copy of `from` in its stage (see runSubject).
  const arms = texts.map(([name, from]) => ({ name, from, system: agentBody(readFileSync(path.join(from, REVIEWER_FILES[0][0]), 'utf8')) }));
  const taken = new Set();
  const token = () => {
    for (;;) {
      const value = randomBytes(4).toString('hex');
      if (!taken.has(value)) { taken.add(value); return value; }
    }
  };
  // Every run of every subject, the arms side by side, so both review a subject at about the same time.
  const jobs = [];
  for (let rep = 1; rep <= options.reps; rep++) {
    for (const subject of subjects) {
      if (subject.group === 'replay' && rep > 1) continue;
      for (const arm of arms) jobs.push({ subject, arm, rep, tag: `${arm.name}.rep${rep}`, token: token() });
    }
  }
  const common = await run('git', ['rev-parse', '--git-common-dir'], { cwd: repo });
  const gitDir = path.resolve(repo, common.stdout.trim());
  const scoreFile = options.only.some(group => group !== 'controls') ? need(options.subjects, 'replay/score-prompt.md') : null;
  const context = {
    out, root: null, scoresDir: path.join(out, 'scores'), effort: options.effort, model: options.model, budgetUsd: options.budgetUsd, noCheckout: options.noCheckout,
    reviewer: options.reviewer, pstackFrom: options.pstackFrom, reviewBudget: options.reviewBudgetUsd ?? BUDGETS.review,
    claude: process.env.JOYCRAFT_BENCH_CLAUDE || 'claude',
    scoreFile, scoreTemplate: scoreFile ? readFileSync(scoreFile, 'utf8') : '', gitDir,
    // The folders no variable of a call may name, in both spellings.
    hide: [...new Set([out, options.subjects, repo, gitDir].flatMap(dir => [dir, realPath(dir)]))],
    spent: 0, reserved: 0, waiters: [], stopped: false, interrupted: null,
  };
  const scorerSha256 = scoreFile ? createHash('sha256').update(readFileSync(scoreFile)).digest('hex') : null;
  if (process.env.JOYCRAFT_BENCH_JOBS) {
    writeFileSync(process.env.JOYCRAFT_BENCH_JOBS, jobsMap(jobs));
    console.error('JOYCRAFT_BENCH_JOBS is set (tests only): the job map is on disk while the reviews run, so this run is not blind.');
  }
  // The run folder: every review's stage is a folder in it. No read permission: a review can enter its own stage,
  // whose name it knows, and cannot list the others. It is removed however the run ends.
  context.root = runRoot = realpathSync(mkdtempSync(path.join(temp, 'review-')));
  chmodSync(context.root, 0o300);
  process.once('exit', removeRoot);
  const exitCode = signal => 128 + (osConstants.signals[signal] ?? 0);
  const onSignal = signal => {
    if (context.interrupted) {
      // A second signal: end at once.
      for (const child of running) child.kill('SIGKILL');
      removeRoot();
      process.exit(exitCode(signal));
    }
    context.interrupted = signal;
    console.error(`${signal}: stopping. The calls in flight are ended, the run is incomplete and its temporary folders are removed; a second signal ends it at once.`);
    stopCalls(context);
  };
  for (const signal of STOP_SIGNALS) process.on(signal, onSignal);
  try {
    // Said before the first review: what runs, what it should cost, and the cap.
    const expected = jobs.length * SUBJECT_USD;
    console.log(armsLine({ reviewer: options.reviewer, textSha256: candidateSha256, baselineRef, baselineSha256, sameText, compared: arms.length > 1 }));
    console.log(`Plan: ${arms.length} arm${arms.length > 1 ? 's' : ''}; ${options.reps} run${options.reps > 1 ? 's' : ''} per arm of ${options.only.filter(group => group !== 'replay').join(', ') || 'no judged group'}${options.only.includes('replay') ? '; replay once per arm' : ''}.`);
    console.log(`Expected cost: about $${Math.round(expected)} (${jobs.length} subject reviews at about $${SUBJECT_USD.toFixed(2)} each, the medium-effort claude-opus-5-5 average; a higher effort or a larger model costs more); cap $${options.budgetUsd} (--budget-usd).${expected > options.budgetUsd ? ' The cap is below the expected cost: the run will stop early and be incomplete.' : ''}`);
    console.log('');
    // One job threw: the other jobs' calls are ended at once, not left to run on in folders that are removed.
    const records = await pool(jobs, options.jobs, job => runSubject(context, job), () => stopCalls(context));
    const summary = { ...summarize(records, options.only, context.stopped), sameText };
    const { rules, gains, verdict } = judge(summary);
    const result = {
      date: new Date().toISOString().slice(0, 10), reviewer: options.reviewer, model: options.model, effort: options.effort, reviewBudgetUsd: context.reviewBudget,
      reps: options.reps, textSha256: candidateSha256, baselineRef, baselineSha256, scorerSha256, summary, rules, gains, verdict, records,
    };
    writeFileSync(path.join(out, 'results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(report(result));
    console.log(`results: ${path.relative(process.cwd(), path.join(out, 'results.json')) || path.join(out, 'results.json')}`);
    if (options.record) console.log(writeRecord(result));
    return context.interrupted ? exitCode(context.interrupted) : EXIT[verdict];
  } catch (error) {
    stopCalls(context);
    throw error;
  } finally {
    // Every job has returned here and every call has ended, or is ended now. Only then is the run folder removed,
    // are the files named by arm and is the job map written.
    if (!await settled(5000)) {
      for (const child of running) child.kill('SIGKILL');
      await settled(2000);
    }
    removeRoot();
    process.off('exit', removeRoot);
    for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
    try {
      nameFiles(out, jobs);
    } catch (error) {
      console.error(`The run's files in ${out} keep their job tokens: ${error.message}`);
    }
  }
}

function fromResults(options) {
  const saved = JSON.parse(readFileSync(options.from, 'utf8'));
  // The verdict is judged again from the saved counts of both arms, not read from the file.
  const { rules, gains, verdict } = judge(saved.summary ?? {});
  if (options.record) {
    // The same refusals as a run with --record, from what the saved run says it was.
    const { candidate, baseline } = saved.summary.arms;
    const fewest = baseline ? Math.min(...JUDGED.flatMap(name => [candidate[name].counts.length, baseline[name].counts.length])) : 0;
    const why = recordRefusal({ reviewer: saved.reviewer, runs: saved.reps ?? fewest, sameText: Boolean(saved.summary.sameText), compared: Boolean(baseline), baselineRef: saved.baselineRef });
    if (why) throw new UsageError(why);
    if (saved.textSha256 !== textSha256()) throw new UsageError('the saved run reviewed other reviewer text than this tree; run the benchmark again');
  }
  console.log(report({ ...saved, summary: { costUsd: 0, medianSeconds: 0, missLevels: {}, ...saved.summary }, rules, gains, verdict }));
  if (options.record) console.log(writeRecord({ ...saved, rules, gains, verdict }));
  return EXIT[verdict];
}

export async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
    if (options.help) { console.log(HELP); return 0; }
    return options.from ? fromResults(options) : await bench(options);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => { console.error(error); process.exitCode = 1; });
}
