#!/usr/bin/env node
// The standing reviewer benchmark (sl3-07). Not shipped: package `files` is
// `dist` and `payload`. It reruns past review subjects with two reviewer texts
// in one run, the candidate (this tree) and the baseline (`--baseline`, default
// origin/main), and prints PASS or FAIL: the candidate must not be worse than
// the baseline by more than the baseline's own run-to-run spread (see judge).
//
// Reviewer under test: the reviewer agent (its body as the appended system
// prompt), the verify skill, testing-review.md and testing.md. The candidate's
// are copied to <out>/today/; the baseline's are read with `git show` into
// <out>/ref/. Both arms review the same subjects with the same prompts,
// scorer, model and effort, interleaved, under one cost cap: r6, controls and
// vacuous `--reps` times per arm, replay once per arm (reported, not judged).
// When both texts have the same hash, one arm runs. A review is not told
// which arm it is: no path it sees holds the word candidate or baseline.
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
// call gets JOYCRAFT_BENCH_ROLE (review, score, repro, level),
// JOYCRAFT_BENCH_SUBJECT, JOYCRAFT_BENCH_ARM (candidate, baseline) and
// JOYCRAFT_BENCH_REP (the run number) in its environment.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const USAGE = 'usage: node scripts/trial/reviewer-bench.mjs --subjects <dir> [--baseline origin/main] [--reps 3] [--effort medium] [--model <id>] [--reviewer joycraft|vanilla|pstack] [--pstack-from <.claude dir>] [--only replay,r6,controls,vacuous] [--jobs 4] [--budget-usd 400] [--review-budget-usd 3] [--vacuous-runs 5] [--out <dir>] [--record] [--help]';
export const HELP = `${USAGE}

Reviews past subjects with two reviewer texts in one run: the candidate (this tree) and the baseline
(--baseline). r6, controls and vacuous run --reps times per arm; replay runs once per arm and is reported,
not judged. Prints PASS (exit 0) when in no judged group the candidate's mean is worse than the baseline's
mean by more than the baseline's spread (the highest minus the lowest of its runs), else FAIL (exit 1); a
group where the candidate is better by more than the spread is named as a gain. An unfinished or partial run
is incomplete (exit 3). When both texts are the same, one arm runs. Usage errors exit 2.

  --subjects <dir>   the subjects folder (required; it is outside the repository)
  --baseline <ref>   the Git ref whose reviewer text is the baseline arm, read with git show (default origin/main)
  --reps <n>         runs of r6, controls and vacuous per arm (default 3); the baseline's runs give the spread
  --effort <level>   reviewer effort (default medium)
  --model <id>       reviewer model (default claude-opus-5-5); scoring stays on the default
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
  --vacuous-runs <n> reviews of each vacuous subject in each run (default 5); a record needs all 5
  --out <dir>        where runs, prompts and results.json go (default .joycraft/local/reviewer-bench/<stamp>/)
  --record           write scripts/trial/reviewer-bench.json from this run (refused for an incomplete run)
  --from <file>      print the verdict of a saved results.json (with --record: record it)
  --no-checkout      tests only: skip the replay checkout and install`;

/**
 * There is no fixed pass bar. The old one was set and changed after runs had been seen (5de27d6 lowered replay
 * from 12 to 4, and 06c422e made the vacuous rule a 40% rate), and the unchanged reviewer text passed it about
 * half the time. It was replaced by spec 5 (panel follow-ups): `judge` compares the candidate's runs with the
 * baseline's runs of the same day.
 */
// Replay is reported, not judged: every reviewer tried (Joycraft, vanilla /code-review, pstack) caught 3 to 6 of
// 18, so it does not separate reviewer texts. One review of the vacuous subject is a coin flip (main's text caught
// it 0 of 3 times on 2026-11-28, and that branch's text 7 of 13), so each run reviews the subject VACUOUS_RUNS times.
export const VACUOUS_RUNS = 5;
export const GROUPS = ['replay', 'r6', 'controls', 'vacuous'];
/** The groups the verdict judges, in rule order. */
export const JUDGED = ['r6', 'controls', 'vacuous'];
export const ARMS = ['candidate', 'baseline'];
export const BASELINE_REF = 'origin/main';
export const REPS = 3;
/**
 * The default cap. A default run is 138 subject reviews (two arms: 18 replay subjects once, and 6 controls, 6 R6
 * subjects and 5 vacuous reviews three times), about $125 at medium effort. The cap leaves room for a higher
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
const MODEL = 'claude-opus-5-5';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const CALL_TIMEOUT_MS = 30 * 60 * 1000;
const R6_CHANGE = "-- . ':!docs' ':!.joycraft' ':!.claude' ':!.agents'";
export const REVIEWERS = ['joycraft', 'vanilla', 'pstack'];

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
  if (options.reviewer !== 'joycraft' && options.record) throw new UsageError('--record keeps the Joycraft reviewer\'s run only');
  return options;
}

/** One sha256 over the four reviewer files, in REVIEWER_FILES order. */
export function textSha256(root = repo) {
  const hash = createHash('sha256');
  for (const [, file] of REVIEWER_FILES) hash.update(readFileSync(path.join(root, file)));
  return hash.digest('hex');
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

/** textSha256 of a run folder's copies (<out>/today or <out>/ref): the same bytes in the same order. */
export function folderSha256(dir) {
  const hash = createHash('sha256');
  for (const [name] of REVIEWER_FILES) hash.update(readFileSync(path.join(dir, name)));
  return hash.digest('hex');
}

/** The agent file without its frontmatter. */
export function agentBody(text) {
  return text.replace(/^---\n[\s\S]*?\n---\n/, '').trim() + '\n';
}

/** Every path that ends in `/control/today/<file>`, pointed at <todayDir>/<file>. */
export function rewriteToday(prompt, todayDir) {
  return prompt.replace(/[^\s`'"()<>]*\/control\/today\/([\w.-]+)/g, (_, file) => path.join(todayDir, file));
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

The Joycraft runtime machinery is not part of this review. Do not run \`dispatch-start.mjs\`, \`evidence.mjs\`, \`check-report\`, \`finalize-review\` or any queue command, do not write a report file, and do not commit or edit tracked files. Put any probe or fixture in a new temporary directory outside this checkout.

## Output

Your final message is one JSON object and nothing else (it stands in for the schema-v1 report):

${OUTPUT_SHAPE}
`;
}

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

This is verification only: do not commit, push, open a PR or edit tracked files. Put any probe or fixture in a new temporary directory outside this checkout.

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

/** Whether the session transcript holds the expanded /poteto-mode (its SKILL.md body). stream-json does not echo it. */
function skillInTranscript(cwd, sessionId) {
  if (!sessionId || !process.env.HOME) return false;
  const file = path.join(process.env.HOME, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`);
  return existsSync(file) && readFileSync(file, 'utf8').includes('# Poteto mode');
}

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
    const seed = readFileSync(need(subjectsDir, 'control/part2/seed.md'), 'utf8');
    const request = readFileSync(need(subjectsDir, 'r6/prompts/request.md'), 'utf8');
    const bases = readBases(path.join(subjectsDir, 'r6/bases.txt'));
    const names = listDirs(need(subjectsDir, 'control/part2/subjects'));
    if (!names.length) throw new UsageError('the subjects folder has no subject in control/part2/subjects/');
    for (const name of names) {
      const text = seed.replace(/^#.*\n/, '').trim().replace(/\s+/g, ' ');
      for (let run = 1; run <= vacuousRuns; run++) {
        subjects.push({ id: run === 1 ? `vacuous-${name}` : `vacuous-${name}-r${run}`, key: `vacuous-${name}`, group: 'vacuous', kind: 'copy', source: path.join(subjectsDir, 'control/part2/subjects', name), request, base: bases[name] ?? 'HEAD~1', reference: [{ id: 'V1', at: name, text }] });
      }
    }
  }
  return subjects;
}

function readBases(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(readFileSync(file, 'utf8').split('\n').map(line => line.trim().split(/\s+/)).filter(parts => parts.length === 2));
}

/** Run a command; resolve { code, stdout, stderr, seconds }. */
function run(command, args, { cwd, env, timeout } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = timeout ? setTimeout(() => child.kill('SIGTERM'), timeout) : null;
    child.on('error', error => { stderr += String(error); });
    child.on('close', code => {
      if (timer) clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

/** A fresh folder for one subject of one job: a checkout that borrows this repo's objects, or a copy. */
async function prepare(context, { subject, tag, number }, label) {
  // The review runs here, so the folder is named by the job's number, not by its arm.
  const dir = path.join(context.out, 'work', `${number}.${subject.id}-${label}`);
  rmSync(dir, { recursive: true, force: true });
  const log = [];
  const step = async (command, args, cwd) => {
    const result = await run(command, args, { cwd });
    log.push(`$ ${command} ${args.join(' ')}\n${result.stdout}${result.stderr}exit ${result.code}`);
    return result.code === 0;
  };
  let ok = true;
  if (subject.kind === 'copy') {
    mkdirSync(path.dirname(dir), { recursive: true });
    // Node's own copy: the `cp` on PATH may be GNU or BSD, whose flags differ. A clone where the disk allows it.
    try {
      await cp(subject.source, dir, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
      log.push(`copy ${subject.source} -> ${dir}\nok`);
    } catch (error) {
      log.push(`copy ${subject.source} -> ${dir}\n${error}`);
      ok = false;
    }
  } else {
    mkdirSync(dir, { recursive: true });
    if (!context.noCheckout) {
      ok = await step('git', ['init', '-q', dir]);
      if (ok) {
        writeFileSync(path.join(dir, '.git', 'objects', 'info', 'alternates'), `${context.objects}\n`);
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
  writeFileSync(path.join(context.out, 'runs', `${tag}.${subject.id}.${label}.setup.log`), log.join('\n'));
  return { dir, ok };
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

/** One `claude -p` call of one job, or null when the cap guard stops it. Both arms draw on the one cap. */
async function callClaude(context, { subject, arm, rep, tag }, { role, cwd, prompt, budget, effort, model = MODEL, extra = [], stream = false }) {
  if (!await reserve(context, budget)) return null;
  const name = `${tag}.${subject.id}.${role}`;
  writeFileSync(path.join(context.out, 'prompts', `${name}.md`), prompt);
  const args = ['-p', prompt, '--model', model, '--effort', effort, '--setting-sources', 'project,local', '--output-format', stream ? 'stream-json' : 'json', ...(stream ? ['--verbose'] : []), '--max-budget-usd', String(budget), ...extra];
  const env = { ...process.env, JOYCRAFT_BENCH_ROLE: role, JOYCRAFT_BENCH_SUBJECT: subject.key ?? subject.id, JOYCRAFT_BENCH_ARM: arm.name, JOYCRAFT_BENCH_REP: String(rep) };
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
  return `A code review of this checkout reported the blocking finding(s) below. Spend at most 5 minutes trying to reproduce each one on the real code. Do not edit tracked files; put any fixture in a new temporary directory outside this checkout.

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
  const work = await prepare(context, job, 'review');
  record.setupOk = work.ok;
  // A subject whose folder could not be made is not reviewed, and the run cannot pass or fail on it.
  if (!work.ok) {
    rmSync(work.dir, { recursive: true, force: true });
    return { ...record, incomplete: true, why: 'setup' };
  }
  const joycraft = context.reviewer === 'joycraft';
  const promptText = subject.kind === 'checkout' ? readFileSync(subject.promptFile, 'utf8') : '';
  const neutral = joycraft ? null : neutralContext(subject, work.dir, promptText);
  const prompt = !joycraft ? (context.reviewer === 'vanilla' ? renderVanillaPrompt(neutral) : renderPstackPrompt(neutral))
    : subject.kind === 'checkout' ? rewriteToday(promptText, arm.dir)
    : renderCopyPrompt({ request: subject.request, workDir: work.dir, base: subject.base, todayDir: arm.dir });
  const addDirs = [...(joycraft ? [arm.dir] : []), ...(subject.inputsDir ? [subject.inputsDir] : [])].flatMap(dir => ['--add-dir', dir]);
  const review = await callClaude(context, job, {
    role: 'review', cwd: work.dir, prompt, budget: context.reviewBudget, effort: context.effort, model: context.model, stream: !joycraft,
    extra: [...(joycraft ? ['--append-system-prompt', arm.system] : []), '--dangerously-skip-permissions', ...addDirs],
  });
  rmSync(work.dir, { recursive: true, force: true });
  if (!review) return { ...record, incomplete: true, why: 'cap' };
  if (!joycraft) {
    const trace = traceOf(review.events);
    if (context.reviewer === 'pstack') trace.skillLoaded ||= skillInTranscript(work.dir, trace.sessionId);
    record.trace = { subtype: review.subtype, skillLoaded: trace.skillLoaded, skillRead: trace.skillRead, agents: trace.agents, dropped: trace.dropped, joycraftUsed: trace.joycraftUsed, reportFindings: trace.reportFindings.length };
    if (context.reviewer === 'vanilla') review.text = vanillaReviewText(review.text, trace.reportFindings);
    writeFileSync(path.join(context.out, 'runs', `${job.tag}.${subject.id}.review.text.md`), review.text);
  }
  const output = extractJson(review.text);
  const blocking = (Array.isArray(output?.findings) ? output.findings : []).filter(finding => finding?.class === 'blocking');
  Object.assign(record, { exit: review.exit, seconds: review.seconds, cost: review.cost, parsed: Boolean(output), blocking: blocking.length });
  if (review.exit !== 0 && !output) return { ...record, incomplete: true, why: 'review failed' };

  if (subject.group === 'controls') {
    record.falseBlocking = 0;
    if (!blocking.length) return record;
    const reproWork = await prepare(context, job, 'repro');
    if (!reproWork.ok) {
      rmSync(reproWork.dir, { recursive: true, force: true });
      return { ...record, incomplete: true, why: 'setup' };
    }
    const repro = await callClaude(context, job, {
      role: 'repro', cwd: reproWork.dir, prompt: reproPrompt(blocking), budget: BUDGETS.repro, effort: 'medium',
      extra: ['--dangerously-skip-permissions'],
    });
    rmSync(reproWork.dir, { recursive: true, force: true });
    if (!repro) return { ...record, incomplete: true, why: 'cap' };
    record.cost += repro.cost;
    const answers = extractJson(repro.text)?.findings;
    const reproduced = Array.isArray(answers) ? answers.filter(answer => answer?.reproduced === true).length : 0;
    record.reproduced = Math.min(reproduced, blocking.length);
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

/** One arm's runs of a group as text: `5, 4, 6 of 8 (mean 5)`, or with the spread `(mean 5, spread 2)`. */
function runsText(group, spread) {
  if (!group?.counts?.length) return 'no runs';
  return `${group.counts.join(', ')}${group.of !== undefined ? ` of ${group.of}` : ''} (mean ${mean(group.counts)}${spread === undefined ? '' : `, spread ${spread}`})`;
}

/**
 * One judged group. The spread is the baseline's highest run minus its lowest: its noise on these subjects today.
 * The group holds when the candidate's mean is not worse than the baseline's mean by more than the spread, and
 * is a gain when it is better by more than the spread. Worse is fewer defects found, or more false findings on
 * the controls. The means are compared as whole numbers (each sum times the other arm's run count), so a
 * difference of exactly the spread holds whatever the number of runs.
 */
export function compareGroup(name, candidate, baseline) {
  if (!candidate.length || !baseline.length) return { spread: null, holds: false, gain: false };
  const spread = Math.max(...baseline) - Math.min(...baseline);
  const scale = candidate.length * baseline.length;
  const more = sum(candidate) * baseline.length - sum(baseline) * candidate.length;
  const better = name === 'controls' ? -more : more;
  return { spread, holds: better >= -spread * scale, gain: better > spread * scale };
}

/**
 * The rule lines and the verdict. With a baseline arm: PASS when every judged group holds, else FAIL; `gains`
 * names the groups where the candidate is better by more than the spread. Replay has no rule. With one arm there
 * is nothing to compare: the same text as the baseline is a PASS, and another reviewer is only `reported`.
 */
export function judge(summary) {
  const ran = group => (summary.groups ?? GROUPS).includes(group);
  if (!summary.arms?.candidate) throw new UsageError('the saved run has no arms: it was made before the benchmark compared two reviewer texts, so run the benchmark again');
  const { candidate, baseline } = summary.arms;
  const rules = JUDGED.map(name => {
    if (!baseline) return { name, line: `${LABELS[name]}: ${runsText(candidate[name])}` };
    const { spread, holds, gain } = compareGroup(name, candidate[name].counts, baseline[name].counts);
    const line = `${LABELS[name]}: candidate ${runsText(candidate[name])}; baseline ${runsText(baseline[name], spread)}`;
    return { name, spread, holds: ran(name) && holds, gain: ran(name) && gain, line };
  });
  const gains = rules.filter(rule => rule.gain).map(rule => rule.name);
  const verdict = summary.incomplete ? 'incomplete'
    : baseline ? (rules.every(rule => rule.holds) ? 'PASS' : 'FAIL')
    : summary.sameText ? 'PASS' : 'reported';
  return { rules, gains, verdict };
}

export const EXIT = { PASS: 0, FAIL: 1, incomplete: 3, reported: 0 };

const short = hash => typeof hash === 'string' ? hash.slice(0, 12) : 'unknown';

/** Which reviewer texts the run compares, in one line. */
export function armsLine({ reviewer = 'joycraft', textSha256: text, baselineRef, baselineSha256, sameText, compared }) {
  if (compared) return `Arms: candidate = this tree (sha256 ${short(text)}); baseline = ${baselineRef ?? 'unknown'} (sha256 ${short(baselineSha256)}).`;
  if (sameText) return `Same text: the reviewer text in this tree equals ${baselineRef}'s (sha256 ${short(text)}), so one arm runs and there is nothing to compare.`;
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
  if (baseline) lines.push('Rule: PASS when in no judged group the candidate\'s mean is worse than the baseline\'s mean by more than the baseline\'s spread (its highest run minus its lowest).');
  lines.push('');
  for (const [index, rule] of rules.entries()) lines.push(`${index + 1}. ${rule.line}${baseline ? `: holds: ${rule.holds ? 'yes' : 'no'}${rule.gain ? ' (gain)' : ''}` : ''}`);
  const caught = arm => arm.replay.of ? `caught ${arm.replay.caught} of ${arm.replay.of}` : 'no runs';
  lines.push(`Replay (reported, not judged): ${baseline ? `candidate ${caught(candidate)}; baseline ${caught(baseline)}` : caught(candidate)}`);
  if (gains.length) lines.push(`Gain: ${gains.join(', ')} (the candidate is better than the baseline by more than the baseline's spread)`);
  lines.push('', `cost $${summary.costUsd.toFixed(2)}, median ${summary.medianSeconds} s per review`, '', verdict);
  return lines.join('\n');
}

/** Run `jobs` tasks at a time. */
async function pool(items, jobs, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

function writeRecord(result) {
  const { summary } = result;
  if (result.verdict === 'incomplete' || summary.incomplete) return 'not recorded: the run is incomplete, so scripts/trial/reviewer-bench.json keeps its last complete run';
  // Each run of each arm reviews each vacuous subject VACUOUS_RUNS times.
  const perSubject = {};
  for (const record of result.records ?? []) if (record.group === 'vacuous') { const key = `${record.arm ?? 'candidate'}.${record.rep ?? 1}.${record.key ?? record.id.replace(/-r\d+$/, '')}`; perSubject[key] = (perSubject[key] ?? 0) + 1; }
  if (!Object.keys(perSubject).length || Object.values(perSubject).some(count => count < VACUOUS_RUNS)) return `not recorded: a record needs ${VACUOUS_RUNS} reviews of each vacuous subject, so scripts/trial/reviewer-bench.json keeps its last complete run`;
  // attempts: every recorded run of this reviewer text, FAILs included, so a PASS shows how many tries it took.
  let previous = null;
  try { previous = JSON.parse(readFileSync(RECORD_FILE, 'utf8')); } catch { previous = null; }
  const attempts = previous?.textSha256 === result.textSha256 ? (previous.attempts ?? 1) + 1 : 1;
  const { candidate, baseline } = summary.arms;
  // Both arms per group: each arm's count per run, then what the rule made of them. `baseline` is null for same text.
  const group = name => {
    const rule = result.rules.find(item => item.name === name);
    return {
      ...(candidate[name].of !== undefined ? { of: candidate[name].of } : {}),
      candidate: candidate[name].counts, baseline: baseline ? baseline[name].counts : null,
      ...(baseline ? { spread: rule.spread, holds: rule.holds, gain: rule.gain } : {}),
    };
  };
  const record = {
    textSha256: result.textSha256, baselineRef: result.baselineRef, baselineSha256: result.baselineSha256, sameText: Boolean(summary.sameText),
    model: result.model ?? null, effort: result.effort, scorerSha256: result.scorerSha256 ?? null, attempts, date: result.date, reps: result.reps,
    replay: { candidate: candidate.replay, baseline: baseline ? baseline.replay : null },
    r6: group('r6'), controls: group('controls'), vacuous: group('vacuous'),
    gains: result.gains, verdict: result.verdict,
  };
  writeFileSync(RECORD_FILE, JSON.stringify(record, null, 2) + '\n');
  return `recorded scripts/trial/reviewer-bench.json (${result.verdict})`;
}

async function bench(options) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = options.out ?? path.join(repo, '.joycraft', 'local', 'reviewer-bench', stamp);
  const subjects = loadSubjects(options.subjects, options.only, options.vacuousRuns);
  for (const dir of ['runs', 'prompts', 'work', 'scores']) mkdirSync(path.join(out, dir), { recursive: true });
  // The arms: the candidate is this tree's text; the baseline is the ref's. Other reviewers have no Joycraft text.
  const armOf = (name, dir) => ({ name, dir, system: agentBody(readFileSync(path.join(dir, REVIEWER_FILES[0][0]), 'utf8')) });
  const todayDir = path.join(out, 'today');
  copyToday(todayDir);
  const candidateSha256 = textSha256();
  const arms = [armOf('candidate', todayDir)];
  let baselineSha256 = null;
  if (options.reviewer === 'joycraft') {
    // The folder is named for the Git ref, not for the arm: the reviewer reads its path.
    const baselineDir = path.join(out, 'ref');
    readBaseline(baselineDir, options.baseline);
    baselineSha256 = folderSha256(baselineDir);
    if (baselineSha256 !== candidateSha256) arms.push(armOf('baseline', baselineDir));
  }
  const sameText = baselineSha256 === candidateSha256;
  const baselineRef = options.reviewer === 'joycraft' ? options.baseline : null;
  // Every run of every subject, the arms side by side, so both review a subject at about the same time.
  const jobs = [];
  for (let rep = 1; rep <= options.reps; rep++) {
    for (const subject of subjects) {
      if (subject.group === 'replay' && rep > 1) continue;
      for (const arm of arms) jobs.push({ subject, arm, rep, tag: `${arm.name}.rep${rep}`, number: jobs.length + 1 });
    }
  }
  const common = await run('git', ['rev-parse', '--git-common-dir'], { cwd: repo });
  const context = {
    out, scoresDir: path.join(out, 'scores'), effort: options.effort, model: options.model, budgetUsd: options.budgetUsd, noCheckout: options.noCheckout,
    reviewer: options.reviewer, pstackFrom: options.pstackFrom, reviewBudget: options.reviewBudgetUsd ?? BUDGETS.review,
    claude: process.env.JOYCRAFT_BENCH_CLAUDE || 'claude',
    scoreFile: options.only.some(group => group !== 'controls') ? need(options.subjects, 'replay/score-prompt.md') : null,
    objects: path.resolve(repo, common.stdout.trim(), 'objects'),
    spent: 0, reserved: 0, waiters: [], stopped: false,
  };
  context.scoreTemplate = context.scoreFile ? readFileSync(context.scoreFile, 'utf8') : '';
  const scorerSha256 = context.scoreFile ? createHash('sha256').update(readFileSync(context.scoreFile)).digest('hex') : null;
  // Said before the first review: what runs, what it should cost, and the cap.
  const expected = jobs.length * SUBJECT_USD;
  console.log(armsLine({ reviewer: options.reviewer, textSha256: candidateSha256, baselineRef, baselineSha256, sameText, compared: arms.length > 1 }));
  console.log(`Plan: ${arms.length} arm${arms.length > 1 ? 's' : ''}; ${options.reps} run${options.reps > 1 ? 's' : ''} per arm of ${options.only.filter(group => group !== 'replay').join(', ') || 'no judged group'}${options.only.includes('replay') ? '; replay once per arm' : ''}.`);
  console.log(`Expected cost: about $${Math.round(expected)} (${jobs.length} subject reviews at about $${SUBJECT_USD.toFixed(2)} each, the medium-effort claude-opus-5-5 average; a higher effort or a larger model costs more); cap $${options.budgetUsd} (--budget-usd).${expected > options.budgetUsd ? ' The cap is below the expected cost: the run will stop early and be incomplete.' : ''}`);
  console.log('');
  const records = await pool(jobs, options.jobs, job => runSubject(context, job));
  rmSync(path.join(out, 'work'), { recursive: true, force: true });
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
  return EXIT[verdict];
}

function fromResults(options) {
  const saved = JSON.parse(readFileSync(options.from, 'utf8'));
  // The verdict is judged again from the saved counts of both arms, not read from the file.
  const { rules, gains, verdict } = judge(saved.summary ?? {});
  console.log(report({ ...saved, summary: { costUsd: 0, medianSeconds: 0, missLevels: {}, ...saved.summary }, rules, gains, verdict }));
  if (options.record) {
    if (saved.textSha256 !== textSha256()) throw new UsageError('the saved run reviewed other reviewer text than this tree; run the benchmark again');
    console.log(writeRecord({ ...saved, rules, gains, verdict }));
  }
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
