import { isMainModule } from './main.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveFeature, archivedPaths } from './archive.mjs';
import { promiseChecks, tidyVerify } from './cleanup.mjs';
import { configFile, legacyPaths, readConfig, readOnlyChange, readOnlyRefusal, workPaths } from './config.mjs';
import { oldVersionNote, readLease, release, shellQuote, stillBroken } from './coordinator.mjs';
import { visibleReports } from './completion.mjs';
import { templateArgv } from './dispatch-start.mjs';
import { commandSpawn, evidenceEnv } from './evidence.mjs';
import { auditRepoHazards, computeWorktreeHash, loadReceipt } from './finish.mjs';
import { readLedger } from './follow-ups.mjs';
import { checkGates } from './gate.mjs';
import { briefDecisionRecords, parseJson, readLocal, sha256 } from './identity.mjs';
import { gitState } from './kickoff.mjs';
import { reviewLoopRange } from './review-tools.mjs';
import { endOfWork } from './scratch.mjs';
import { isFolder, projectStatus } from './status.mjs';
import { pruneWorktrees } from './worktrees.mjs';
import { managedClose, managedOpen, proseLines } from './wiring.mjs';

// The small-job close as one command. It reads the brief's "Done when" lines,
// refuses once (exit 2) and names every problem, or it moves the brief folder to
// the archive, commits what is staged with the move, and prints one line.
// Before any change it runs the recorded focused test command on the `test:`
// files, so a red run refuses like any other soft problem.
// With --feature it ends the session of a queue whose specs are all done: the
// session-end steps (records, tidy, promises, prune, lease, archive) as one
// command. A broken promise not named by --accept-promise stops it before the
// prune and the archive and exits 3. It never amends and never pushes.
const usage = 'Usage: close.mjs <slug> -m "<message>" [--accept] [--root <project>] | close.mjs --feature <slug> --session <id> --context <page>[,<page>] [--accept-promise <page>:<line>]... [--root <project>]';
const queueName = 'specs/.joycraft-spec-queue.json';
const logFile = '.joycraft/local/small-jobs.jsonl';

class Refusal extends Error {}
// A broken promise: close stops before the archive and exits 3.
class Hold extends Error {}

export function parseArgs(argv) {
  const options = { accept: false, root: '.', slug: null, message: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--accept') options.accept = true;
    else if (arg === '--root' || arg === '-m') {
      const value = argv[index += 1];
      if (value === undefined) throw new Error(usage);
      if (arg === '--root') options.root = value; else options.message = value;
    } else if (!arg.startsWith('-') && options.slug === null) options.slug = arg;
    else throw new Error(usage);
  }
  if (!options.slug || !options.message?.trim()) throw new Error(usage);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(options.slug)) throw new Error(`The slug must be one folder name: ${options.slug}`);
  return options;
}

const itemStart = /^\s*(?:[-*+]|\d+[.)])\s+/;
const doneWhenText = /^(?:\*\*)?done when\b/i;
const lookLine = /^\s*(?:[-*+]\s+|#{1,6}\s+)?(?:\*\*)?Look\b(?:\s*\([^)\n]*\))?(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*)$/i;

/** For each `<mark>:` in a line, the paths after it, joined by commas or `and`. */
const markedPaths = (text, mark) => [...text.matchAll(new RegExp(`\\b${mark}:\\s*(\`?[^\\s\`;,]+\`?(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)\`?[^\\s\`;,]+\`?)*)`, 'gi'))]
  .map(match => match[1].split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map(token => token.trim().replace(/^`|`$/g, '').replace(/[.)]+$/, '')));

const isPath = token => token.includes('/') || /\.[A-Za-z0-9]{2,5}$/.test(token);

/** What a person can look at: an image, a PDF or an HTML page. A log or a source file is no look. */
const isRender = file => /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic|pdf|html?)$/i.test(file);

/** The "Done when" lines: the items under a "Done when" heading, and any line that starts with "Done when". */
export function doneWhenLines(brief) {
  const lines = [];
  let inSection = false;
  let sectionLevel = 0;
  let afterBlank = false;
  let current = null;
  for (const raw of proseLines(brief)) {
    const heading = /^\s*(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) {
      // A deeper heading inside "Done when" is one goal's group: its lines stay in the section.
      const level = heading[1].length;
      if (!(inSection && level > sectionLevel)) {
        inSection = /^done when\b/i.test(heading[2].trim());
        sectionLevel = level;
      }
      afterBlank = false;
      current = null;
      continue;
    }
    if (!raw.trim()) { if (!inSection) current = null; afterBlank = true; continue; }
    if (lookLine.test(raw)) { current = null; afterBlank = false; continue; }
    const body = raw.replace(itemStart, '').trim();
    const isItem = itemStart.test(raw);
    if ((inSection && isItem) || doneWhenText.test(body)) {
      current = { text: body };
      lines.push(current);
    } else if (current && ((inSection && !afterBlank) || /^\s/.test(raw))) current.text += ` ${raw.trim()}`;
    else current = null;
    afterBlank = false;
  }
  return lines.map(({ text }, index) => {
    const number = index + 1;
    const mark = /\bnot checked:/i.test(text) ? 'not checked' : /\b(?:test|seen):/i.test(text) ? 'checked' : 'unmarked';
    const tests = markedPaths(text, 'test').flatMap(([first, ...more]) => [first, ...more.filter(file => isPath(file) && (path.extname(file) === path.extname(first) || /(?:^|[._/-])(?:tests?|specs?)(?:[._/-]|$)/i.test(file)))]);
    // A render named by a file path must exist; `seen: the page in Safari` names no file.
    const renders = markedPaths(text, 'seen').flat().filter(isPath);
    return { number, text, mark, tests, renders };
  });
}

/** The look result from the brief's `Look:` line, or null. */
export function lookResult(brief) {
  for (const raw of proseLines(brief)) {
    const match = lookLine.exec(raw);
    if (match) {
      const result = match[1].replace(/\*\*/g, '').trim().replace(/\.$/, '');
      if (result) return result;
    }
  }
  return null;
}

/**
 * Lines of AGENTS.md that still say "not established": prose outside the managed
 * block and outside Joycraft's recorded `## Review loop` range. A code fence is an
 * example, and the Review loop rows are Joycraft's own record, not the owner's facts.
 */
export function notEstablished(root) {
  let text;
  try { text = readFileSync(path.join(root, 'AGENTS.md'), 'utf8'); } catch { return []; }
  const found = [];
  const prose = proseLines(text);
  const loop = reviewLoopRange(text);
  const inLoop = index => loop.state === 'owned' && index >= loop.start && index <= loop.end;
  let managed = false;
  text.split('\n').forEach((line, index) => {
    if (line.includes(managedOpen)) managed = true;
    if (!managed && !inLoop(index) && /not established/i.test(prose[index] ?? '')) found.push(index + 1);
    if (line.includes(managedClose)) managed = false;
  });
  return found;
}

/**
 * The paths Git would leave out of a commit because an ignore rule matches them, each
 * with the rule (`.gitignore:3: *.log`). A path a negation (`!`) keeps is not ignored.
 */
export function ignoredPaths(root, paths) {
  if (!paths.length) return [];
  const result = spawnSync('git', ['check-ignore', '-z', '-v', '--stdin'], { cwd: root, input: paths.join('\0'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.status === 1) return [];
  if (result.status !== 0) throw new Error(`git check-ignore failed: ${String(result.stderr).trim()}`);
  const fields = result.stdout.split('\0');
  const out = [];
  for (let index = 0; index + 3 < fields.length; index += 4) {
    const [source, line, pattern, file] = fields.slice(index, index + 4);
    if (pattern && !pattern.startsWith('!')) out.push({ path: file, rule: `${source}:${line}: ${pattern}` });
  }
  return out;
}

/** A file macOS writes by itself: the archive loses nothing when Git leaves it out. */
const systemFile = file => path.posix.basename(file) === '.DS_Store';

/** The ignore problem for a commit that must hold `paths`, or null. */
export function ignoreProblem(root, paths) {
  const ignored = ignoredPaths(root, paths).filter(item => !systemFile(item.path));
  if (!ignored.length) return null;
  const shown = ignored.slice(0, 10).map(item => `${item.path} (${item.rule})`).join(', ');
  const more = ignored.length > 10 ? ` and ${ignored.length - 10} more` : '';
  return `Git ignores ${ignored.length === 1 ? 'this archive path' : 'these archive paths'}, so the commit would delete the files and leave the archive out: ${shown}${more}. `
    + 'Nothing was moved. Change the ignore rule so Git keeps the archive (or ask the user), then close again.';
}

/** Every file under a folder, as project-relative paths. */
function filesUnder(root, folder) {
  const out = [];
  const walk = relative => {
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child); else out.push(child);
    }
  };
  if (existsSync(path.join(root, folder))) walk(folder);
  return out.sort();
}

/** After a commit: the archive's files on disk that HEAD does not hold as they are (ignored, untracked or changed). */
export function uncommittedArchive(root, folder) {
  // Not trimmed: the first status letter can be a space.
  const status = output(root, ['status', '--porcelain', '-z', '--ignored', '--untracked-files=all', '--', folder]).split('\0').filter(Boolean).map(entry => entry.slice(3)).filter(file => !systemFile(file));
  const held = run(root, ['ls-tree', '-r', '--name-only', 'HEAD', '--', folder]);
  return held ? status : [folder, ...status];
}

const output = (root, args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
const run = (root, args) => output(root, args).trim();
const tryRun = (root, args) => { try { return run(root, args); } catch { return null; } };

/** Git refuses to guess an identity here, so a commit by the runtime never carries a made-up author. */
const hasIdentity = root => ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT'].every(name => tryRun(root, ['-c', 'user.useConfigOnly=true', 'var', name]) !== null);

function briefCreated(root, briefPath, git) {
  const added = git ? tryRun(root, ['log', '--diff-filter=A', '--format=%aI', '--', briefPath]) : null;
  if (added) return new Date(added.split('\n').at(-1)).toISOString();
  const stat = statSync(path.join(root, briefPath));
  return (stat.birthtimeMs > 0 ? stat.birthtime : stat.mtime).toISOString();
}

function otherOpenBriefs(root, featuresHome, slug) {
  const home = path.join(root, featuresHome);
  if (!isFolder(home)) return [];
  return readdirSync(home, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== slug && existsSync(path.join(home, entry.name, 'brief.md')) && !existsSync(path.join(home, entry.name, queueName)))
    .map(entry => `${featuresHome}/${entry.name}/brief.md`).sort();
}

function logRow(root, row) {
  const local = path.join(root, '.joycraft/local');
  if (!existsSync(local)) {
    mkdirSync(local, { recursive: true });
    writeFileSync(path.join(local, '.gitignore'), '*\n');
  }
  appendFileSync(path.join(root, logFile), `${JSON.stringify(row)}\n`);
}

function refusedRuns(root, slug) {
  try {
    return readFileSync(path.join(root, logFile), 'utf8').split('\n').filter(Boolean)
      .map(line => { try { return JSON.parse(line); } catch { return null; } })
      .filter(row => row?.event === 'refused' && row.slug === slug).length;
  } catch { return 0; }
}

/** Run `tests.focused` once on the brief's existing `test:` files. */
function runTests(root, lines) {
  const files = [...new Set(lines.flatMap(line => line.tests))].filter(file => existsSync(path.join(root, file)));
  const template = readConfig(root).tests?.focused;
  if (!template) return { tests: 'not-run', files: 0, segment: 'Tests not run: no test command is recorded.' };
  if (!files.length) return { tests: 'not-run', files: 0, segment: 'Tests not run: this command runs only test files that a "Done when" line names.' };
  const argv = templateArgv(template, files);
  let env;
  // The same environment as evidence.mjs: JOYCRAFT_EVIDENCE=1 and the machine-local worker caps.
  try { env = evidenceEnv(root); } catch (error) {
    return { tests: 'failed', files: files.length, segment: 'Tests failed, closed with --accept.', problem: `The tests could not start: ${error.message}` };
  }
  try {
    const start = commandSpawn(argv, { cwd: root });
    execFileSync(start.command, start.args, { ...start.options, cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
    return { tests: 'passed', files: files.length, segment: `Tests: ${files.length} ${files.length === 1 ? 'file' : 'files'} passed.` };
  } catch (error) {
    if (error.code === 'ENOENT') return { tests: 'failed', files: files.length, segment: 'Tests failed, closed with --accept.',
      problem: `Could not start ${argv[0]}: ${error.message}. Check the recorded focused test command: ${argv.join(' ')}` };
    const status = error.code === 'ETIMEDOUT' ? 'timed out after 10 minutes' : error.status ?? error.signal ?? error.code ?? 'unknown';
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trimEnd().split('\n').slice(-20).map(line => `  ${line}`).join('\n');
    return { tests: 'failed', files: files.length, segment: 'Tests failed, closed with --accept.',
      problem: `The tests failed (exit ${status}): ${argv.join(' ')}${output.trim() ? `\n${output}` : ''}` };
  }
}

// A queue can be staged, deleted or created by a focused check. A missing
// working copy must not turn queued work back into a recorded small job.
function hasQueue(root, file, git, born) {
  if (lstatSync(path.join(root, file), { throwIfNoEntry: false })) return true;
  if (!git) return false;
  const literal = `:(literal)${file}`;
  return Boolean(run(root, ['ls-files', '--cached', '--', literal])
    || (born && run(root, ['ls-tree', '--name-only', 'HEAD', '--', literal])));
}

/** File names from a Git command with -z, relative to the project also when it is a subfolder of the repository. */
const names = (root, args) => output(root, args).split('\0').filter(Boolean);
const shortList = list => `${list.slice(0, 10).join(', ')}${list.length > 10 ? ` and ${list.length - 10} more` : ''}`;

/**
 * A staged change in a read-only folder (paths.readOnly) stops a close: Joycraft never commits
 * an edit there. An unstaged one is not in the commit, so it is not looked at. The printed
 * command only unstages: the file itself can hold the owner's unsaved text.
 */
function readOnlyChanges(root, paths) {
  if (!paths.readOnly?.length) return [];
  return names(root, ['diff', '--cached', '--relative', '--no-renames', '--name-only', '-z']).flatMap(file => {
    const folder = readOnlyChange(paths, file, root);
    return folder ? [`${readOnlyRefusal(file, folder)} Take it out of the commit with git restore --staged -- ${shellQuote(file)} (this leaves the file as it is), then close again. A change you did not make is the owner's: leave it alone. If you made it, tell the owner and ask before you undo it.`] : [];
  });
}

/** One note per commit since the queue was added that changed a read-only folder, or none. A lease can be missing or start late, so it is not the base. */
function readOnlyCommits(root, paths, queuePath) {
  const added = paths.readOnly?.length ? tryRun(root, ['log', '--diff-filter=A', '--format=%H', '--', queuePath])?.split('\n').at(-1) : null;
  const base = added && (tryRun(root, ['rev-parse', '-q', '--verify', `${added}^`]) ?? added);
  if (!base) return [];
  const log = tryRun(root, ['log', '--relative', '--no-renames', '--name-only', '-z', '--format=%x01%h', `${base}..HEAD`, '--', '.']) ?? '';
  return log.split('\x01').filter(Boolean).flatMap(entry => {
    const [hash, ...files] = entry.split('\0').map(item => item.trim()).filter(Boolean);
    const changed = files.filter(file => readOnlyChange(paths, file, root));
    return changed.length ? [`Note: commit ${hash} changed ${changed.join(', ')} in a read-only folder (paths.readOnly in joycraft.yaml). Joycraft must not edit it. If the owner did not make this commit, show it to the owner before the push and ask if it stays.`] : [];
  });
}

/** Every reason to stop, found before any change. `hard` problems stop even with --accept. */
function problems(root, { slug, accept }, paths, git, born) {
  const briefPath = `${paths.features}/${slug}/brief.md`;
  const target = `${paths.archive}/${slug}`;
  const hard = [];
  const queued = () => hasQueue(root, `${paths.features}/${slug}/${queueName}`, git, born);
  const promote = `${slug} has a spec queue. Close it with --feature ${slug}.`;
  if (queued()) hard.push(promote);
  const soft = [];
  let lines = [];
  let look = null;
  let missingTest = false;
  let unstaged = [];
  if (!existsSync(path.join(root, briefPath))) hard.push(`There is no brief at ${briefPath}.`);
  else {
    const brief = readFileSync(path.join(root, briefPath), 'utf8');
    lines = doneWhenLines(brief);
    look = lookResult(brief);
    if (!lines.length) soft.push('The brief has no "Done when" line.');
    for (const line of lines) {
      if (line.mark === 'unmarked') soft.push(`Line ${line.number} has no mark. Add \`test: <file>\`, \`seen: <render>\` or \`not checked: <why>\`.`);
      for (const file of line.tests) {
        if (!existsSync(path.join(root, file))) { missingTest = true; soft.push(`Line ${line.number} names the test file ${file}, which does not exist.`); }
      }
      line.rendersOk = true;
      for (const file of line.renders) {
        if (!existsSync(path.join(root, file))) { line.rendersOk = false; soft.push(`Line ${line.number} names the render ${file}, which does not exist.`); }
      }
    }
    if (!look) soft.push('The brief has no `Look:` line with the look result.');
    // A job that changes no output a person reads skips the look, and says why.
    else if (/^not needed\s*:?\s*$/i.test(look)) soft.push('The `Look: not needed` line gives no reason. Write `Look: not needed: <why>`.');
    // Two quotes that disagree block the close: fix, then look again.
    else if (/^(?:fail(?:ed)?|block(?:ed)?)\b/i.test(look)) soft.push(`The look failed: ${look}. Fix what it found and look again.`);
  }
  if (existsSync(path.join(root, target))) hard.push(`${target}/ already exists.`);
  if (git) hard.push(...readOnlyChanges(root, paths));
  if (git && !hard.length) {
    const source = `${paths.features}/${slug}`;
    const inFolder = file => file === source || file.startsWith(`${source}/`);
    // The tests run on the working tree; the commit takes the index. They must be the same files.
    // Joycraft cannot know who changed a file, so this stops once and --accept goes on: the user's own work never blocks a close.
    unstaged = names(root, ['diff', '--relative', '--no-renames', '--name-only', '-z']).filter(file => !inFolder(file));
    if (unstaged.length) soft.push(`These tracked files have changes that are not staged, so the commit would differ from what was checked: ${unstaged.join(', ')}. If you made a change for this job, stage it (git add). Any other change is the user's work: do not stage, stash or undo it. When only the user's changes are left, close again with --accept.`);
    const tests = [...new Set(lines.flatMap(line => line.tests))].filter(file => !inFolder(file) && existsSync(path.join(root, file)));
    const staged = new Set(tests.length ? run(root, ['ls-files', '-z', '--cached', '--', ...tests.map(file => `:(literal)${file}`)]).split('\0').filter(Boolean) : []);
    const loose = tests.filter(file => !staged.has(file));
    if (loose.length) hard.push(`The test ${loose.length === 1 ? 'file' : 'files'} ${loose.join(', ')} ${loose.length === 1 ? 'is' : 'are'} not staged, so the commit would leave ${loose.length === 1 ? 'it' : 'them'} out. Stage ${loose.length === 1 ? 'it' : 'them'} (git add), then close again.`);
    const moved = filesUnder(root, source).map(file => `${target}${file.slice(source.length)}`);
    const ignored = ignoreProblem(root, moved);
    if (ignored) hard.push(ignored);
  }
  if (git && !hasIdentity(root)) hard.push('Git has no user name and email. Set them with `git config user.name` and `git config user.email`.');
  for (const number of notEstablished(root)) soft.push(`AGENTS.md line ${number} says "not established" outside the managed block. Update it.`);
  const receipt = loadReceipt(root);
  const currentTree = computeWorktreeHash(root).treeSha256;
  const acks = receipt?.acks || {};
  for (const hazard of auditRepoHazards(root)) {
    if (!acks[hazard.id]) soft.push(`Finish diff hazard (${hazard.id}): ${hazard.detail}. Fix it or acknowledge with \`node .joycraft/runtime/finish.mjs check --ack ${hazard.id}="<reason>"\`.`);
  }
  if (receipt && receipt.command && receipt.command.treeSha256 !== currentTree) {
    soft.push('The recorded finish receipt is stale (files changed after the last check). Re-run `node .joycraft/runtime/finish.mjs check --cmd "<test-cmd>"`.');
  }
  // The tests run last, and only when nothing hard stops the close and every named file exists.
  const tests = hard.length ? null
    : missingTest ? { tests: 'not-run', files: 0, segment: 'Tests not run: a named test file does not exist.' }
    : runTests(root, lines);
  if (tests?.problem) soft.push(tests.problem);
  if (!hard.length && tests?.files && queued()) hard.push(promote);
  return { hard, soft: accept ? [] : soft, accepted: accept ? soft : [], unstaged, lines, look, tests, briefPath, target };
}

export function close(argv) {
  if (argv.includes('--feature')) return closeFeature(argv);
  const options = parseArgs(argv);
  const root = path.resolve(options.root);
  const paths = workPaths(root);
  const { git, commit: born } = gitState(root);
  const found = problems(root, options, paths, git, born);
  const stops = [...found.hard, ...found.soft];
  if (stops.length) {
    if (existsSync(path.join(root, found.briefPath))) logRow(root, { event: 'refused', slug: options.slug, at: new Date().toISOString(), problems: stops });
    const hint = found.hard.length ? '' : '\nFix these, or run again with --accept to close anyway.';
    throw new Refusal(`Close stopped: nothing was moved or committed.\n${stops.map(problem => `- ${problem}`).join('\n')}${hint}`);
  }

  const created = briefCreated(root, found.briefPath, git);
  const source = `${paths.features}/${options.slug}`;
  // The brief's own staged entries, so a failed commit puts them back and the close can run again.
  // Every other entry stays: another session or the user may have staged or committed while the hooks ran.
  const staged = git ? run(root, ['ls-files', '-s', '-z', '--full-name', '--', source]) : '';
  mkdirSync(path.dirname(path.join(root, found.target)), { recursive: true });
  renameSync(path.join(root, source), path.join(root, found.target));
  if (existsSync(path.join(root, source)) || !existsSync(path.join(root, found.target, 'brief.md'))) {
    throw new Error(`the move of ${source} to ${found.target} did not complete. Check both folders.`);
  }

  let hash = null;
  let left = [], fresh = [], taken = [];
  if (git) {
    try {
      run(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', source]);
      run(root, ['add', '-A', '--', found.target]);
      run(root, ['commit', '-q', '-m', options.message]);
    } catch (error) {
      let back = false, unstaged = false;
      try { renameSync(path.join(root, found.target), path.join(root, source)); back = true; } catch { /* named below */ }
      if (back) {
        try {
          run(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', found.target]);
          if (staged) execFileSync('git', ['update-index', '-z', '--index-info'], { cwd: root, input: staged, stdio: ['pipe', 'ignore', 'pipe'] });
        } catch { unstaged = true; }
      }
      const where = back ? `Nothing was committed: the brief is back in ${source}/${unstaged ? ', but Git could not put its staging back: check git status' : ' and its staging is as it was'}. Fix the cause, then close again.`
        : `The brief is in ${found.target}/ and could not be moved back. Move it to ${source}/, check git status, then close again.`;
      throw new Error(`git commit failed. ${where}\n${String(error.stderr ?? error.message).trim()}`);
    }
    hash = run(root, ['rev-parse', '--short', 'HEAD']);
    const missing = uncommittedArchive(root, found.target);
    if (missing.length) throw new Error(`commit ${hash} does not hold the archive as it is on disk: ${missing.join(', ')}. Commit these files in a new commit; never leave the brief only on this machine.`);
    left = run(root, ['status', '--porcelain', '--untracked-files=all', '--', '.']).split('\n').filter(Boolean);
    fresh = names(root, ['ls-files', '-z', '--others', '--exclude-standard']);
    taken = names(root, ['show', '--relative', '--no-renames', '--name-only', '-z', '--format=', 'HEAD']).filter(file => ![source, found.target].some(folder => file.startsWith(`${folder}/`)));
  }

  const lines = found.lines;
  // A line counts as checked only with its evidence: its tests ran and passed, and each named render exists.
  // `seen: ok` and `seen: src/a.ts` name neither a test nor a render, so they are not checked.
  const notChecked = lines.filter(line => line.mark !== 'checked' || line.rendersOk === false || !(line.tests.length || line.renders.some(isRender))).map(line => line.number);
  const testLines = lines.filter(line => !notChecked.includes(line.number) && line.tests.length);
  const testNotRun = found.tests.tests === 'not-run' ? testLines.map(line => line.number) : [];
  const testFailed = found.tests.tests === 'failed' ? testLines.map(line => line.number) : [];
  const checked = lines.length - notChecked.length - testNotRun.length - testFailed.length;
  const look = found.look ?? 'none';
  const gaps = [['not checked', notChecked], ['test not run', testNotRun], ['test failed', testFailed]].filter(([, list]) => list.length).map(([name, list]) => `${name}: ${list.join(', ')}`);
  const counts = `${checked} of ${lines.length} lines checked${gaps.length ? ` (${gaps.join('; ')})` : ''}.`;
  const committed = git ? `Commit ${hash}.` : 'No Git: not committed.';
  const out = [`Path: small job. ${counts} Look: ${look}. ${found.tests.segment} No code review ran. ${committed} Brief: ${found.target}/brief.md.`];
  if (taken.length) out.push(`Note: beside the brief, the commit holds every staged file: ${shortList(taken)}. If the user staged one of them before this job, tell the user.`);
  if (left.length) out.push(`Note: ${left.length} ${left.length === 1 ? 'file is' : 'files are'} not staged and not in this commit.${fresh.length ? ` New: ${shortList(fresh)}. If this job made one, commit it too.` : ''}`);
  const open = otherOpenBriefs(root, paths.features, options.slug);
  if (open.length) out.push(`Note: other open briefs: ${open.join(', ')}.`);
  if (found.unstaged.length) out.push(`Note: the checks ran with changes that are not in this commit: ${found.unstaged.join(', ')}. They are as they were. Tell the user.`);
  if (found.accepted.length) out.push(`Note: --accept closed past ${found.accepted.length} ${found.accepted.length === 1 ? 'problem' : 'problems'}.`);

  logRow(root, { event: 'closed', slug: options.slug, briefCreated: created, closedAt: new Date().toISOString(), lines: lines.length, checked, notChecked: notChecked.length, notCheckedLines: notChecked,
    look, tests: found.tests.tests, testFiles: found.tests.files, testNotRunLines: testNotRun, testFailedLines: testFailed, refused: refusedRuns(root, options.slug), accepted: options.accept, commit: hash, firstCommit: git && !born });
  out.push(...oldVersionNote(root), ...endOfWork(root, options.slug));
  return out.join('\n');
}

export function parseFeatureArgs(argv) {
  const options = { root: '.', feature: null, session: null, context: null, acceptPromise: [] };
  const names = { '--feature': 'feature', '--session': 'session', '--context': 'context', '--root': 'root', '--accept-promise': 'acceptPromise' };
  for (let index = 0; index < argv.length; index += 1) {
    const key = names[argv[index]];
    const value = argv[index += 1];
    if (!key || value === undefined || value.startsWith('--')) throw new Error(usage);
    if (key === 'acceptPromise') options.acceptPromise.push(value); else options[key] = value;
  }
  if (!options.feature || !options.session?.trim() || !options.context) throw new Error(usage);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(options.feature)) throw new Error(`The slug must be one folder name: ${options.feature}`);
  options.context = options.context.split(',').map(page => page.trim()).filter(Boolean);
  return options;
}

/** The feature folder: the slug itself, or one dated YYYY-MM-DD-<slug> folder. */
function featureFolder(root, features, slug) {
  if (existsSync(path.join(root, features, slug, queueName))) return `${features}/${slug}`;
  const home = path.join(root, features);
  const dated = isFolder(home) ? readdirSync(home).filter(name => new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${slug.replace(/[.]/g, '\\.')}$`).test(name) && existsSync(path.join(home, name, queueName))) : [];
  return dated.length === 1 ? `${features}/${dated[0]}` : null;
}

/** What only the user can answer: the brief's open decisions, and findings that wait for one. */
function openQuestions(root, folder, questions) {
  let records = [];
  try { records = briefDecisionRecords(readLocal(root, `${folder}/brief.md`), `${folder}/brief.md`); } catch { /* the archive check names an unreadable brief */ }
  const lines = records.filter(record => record?.status === 'open').map(record => {
    const options = (Array.isArray(record.options) ? record.options : []).map(option => option?.label ?? option?.value ?? option).filter(option => typeof option === 'string');
    return `- ${record.question ?? record.id}${record.context ? ` ${record.context}` : ''}${options.length ? ` Options: ${options.join('; ')}.` : ''}`;
  });
  // A follow-up is the agent's own work first, unless it waits for one of the decisions above.
  const named = item => `- ${item.summary} (${item.class} ${item.id} on spec ${item.specId})`;
  const user = [...lines, ...questions.filter(item => item.class !== 'follow-up').map(named)];
  const own = questions.filter(item => item.class === 'follow-up' && (!item.decision || item.decision.answer !== null)).map(named);
  return [...(user.length ? ['Only the user can answer the following. When you stop here, end your final message with each question and its options, in plain words, also when you asked it earlier:', ...user] : []),
    ...(lines.length ? ['Say also: answer before this branch is merged. A squash merge drops the reviewed brief from the history, and the feature then closes only as unverified.'] : []),
    ...(own.length ? ['Handle these yourself first. If you stop with one left, say so in your final message:', ...own] : [])];
}

/** Every reason to stop a feature close, found before any change. */
function featureProblems(root, options, paths, git) {
  const found = [];
  const folder = featureFolder(root, paths.features, options.feature);
  const attestation = { schemaVersion: 1, phase: 'session-end', host: { sessionId: options.session, quiescent: true, activeWorkers: [], dependentWork: [] },
    durableContext: { carried: true, references: [] } };
  let clean = false;
  if (!git) found.push('This folder is not a Git repository; the feature close commits.');
  else {
    const dirty = run(root, ['status', '--porcelain', '--untracked-files=all', '--', '.']).split('\n').filter(Boolean);
    found.push(...readOnlyChanges(root, paths));
    clean = !dirty.length;
    if (dirty.length) found.push(`The tree has ${dirty.length} uncommitted ${dirty.length === 1 ? 'change' : 'changes'} (git status --porcelain). The approved queue covers local commits of its own files: commit them by file name on the feature branch, with no question. Any other change is the user's work: do not commit, stash or undo it. Tell the user which files, and close again when the user has saved them.`);
    if (!hasIdentity(root)) found.push('Git has no user name and email. Set them with `git config user.name` and `git config user.email`.');
  }
  for (const page of options.context) {
    const inFeatures = [paths.features, paths.archive].some(home => page === home || page.startsWith(`${home}/`));
    if (!page.endsWith('.md') || inFeatures) found.push(`Context page ${page} must be a Markdown page outside ${paths.features}/ and ${paths.archive}/.`);
    else if (!existsSync(path.join(root, page))) found.push(`Context page ${page} does not exist.`);
    else attestation.durableContext.references.push(page);
  }
  if (!folder) {
    const old = featureFolder(root, legacyPaths.features, options.feature);
    return { problems: [...found, old ? `${old} was brought back by a branch from before the folder move: ${configFile} says ${paths.features}. Its queue records the old paths. Archive it on that branch as it was before the merge, then merge again.`
      : `There is no queue at ${paths.features}/${options.feature}/${queueName}.`], attestation };
  }
  const queuePath = `${folder}/${queueName}`;
  let queue;
  try { queue = parseJson(readLocal(root, queuePath), queuePath); } catch (error) { return { problems: [...found, error.message], attestation }; }
  const specs = Array.isArray(queue.specs) ? queue.specs : [];
  for (const spec of specs) if (spec.status !== 'done') found.push(`Spec ${spec.id} (${spec.file}) is ${spec.status}, not done.`);
  // Drift that status --fix repairs is the first step of the close, not a stop.
  const status = projectStatus({ root, queue: queuePath });
  const repairs = new Set(status.drift.filter(item => item.fixable).map(item => item.file));
  const elsewhere = [];
  for (const failure of checkGates(root).failures) {
    if (failure.kind === 'drift' && repairs.has(failure.file)) continue;
    // Another feature's report is that feature's own problem: say it, and close this one.
    if (failure.kind === 'accepted-report' && failure.feature !== queue.feature) elsewhere.push(`Note: another feature needs a look. ${failure.message}`);
    else found.push(failure.message);
  }
  for (const item of status.questions) {
    const answer = item.decision ? item.decision.answer === null ? `It waits for the user's answer to ${item.decision.id}.`
      : `The user answered ${item.decision.id}: ${item.decision.answer}. When that asks for a change, append a fix spec, complete it and record it with node .joycraft/runtime/follow-ups.mjs --queue ${queuePath} --spec ${item.specId} --finding ${item.id} --fixed <spec>. When it asks for none, record --decided ${item.decision.id} again.`
      : item.class === 'follow-up'
      ? `Record it with node .joycraft/runtime/follow-ups.mjs --queue ${queuePath} --spec ${item.specId} --finding ${item.id} and one of: --fixed <spec> after a fix spec, always for a security or data-loss problem; --deferred <assumption> --risk none when it is outside the spec or its recommended answer keeps the user's request (no question); --dismissed <reason> --risk none when it is not a defect; or, only for a security or data-loss problem with no safe fix, ask the user and give --decided <decision>.`
      : 'Ask the user, then follow the session-end steps.';
    found.push(`Status question on spec ${item.specId} (${item.class} ${item.id}): ${item.summary} ${answer}`);
  }
  for (const item of status.unreadDecisions ?? []) found.push(`${item.path}: ${item.reason}. Repair it, so its open decisions can be read.`);
  const ask = openQuestions(root, folder, status.questions);
  try {
    const lease = readLease(root, queue.feature);
    if (lease && lease.sessionId !== options.session) found.push(`Queue ${queue.feature} is coordinated by session ${lease.sessionId}, not ${options.session}.`);
  } catch (error) { found.push(error.message); }
  let preview = null;
  if (specs.length && specs.every(spec => spec.status === 'done') && attestation.durableContext.references.length) {
    try { preview = archiveFeature({ root, feature: path.posix.basename(folder), phase: 'session-end', attestation }).plan; }
    catch (error) {
      // A lagging frontmatter that the first step repairs stops this preview only; apply checks again after the repair.
      const lag = /status disagreement for spec (\d+);/.exec(error.message);
      const repaired = lag && specs.some(spec => String(spec.id) === lag[1] && repairs.has(path.posix.join(path.posix.dirname(queuePath), spec.file)));
      if (!repaired) found.push(`The archive preview stopped: ${error.message}`);
      // git checkout skips a file it thinks is current, so the command removes them first; git rm refuses a file with an edit.
      const eol = !repaired && clean ? run(root, ['ls-files', '--eol', '--', folder]).split('\n').some(line => /^i\/lf\s+w\/crlf/.test(line)) : false;
      if (eol) found.push(`Git checked ${folder} out with Windows line endings, so its bytes differ from the accepted ones. Run git rm -r -q -- ${shellQuote(folder)} && git -c core.autocrlf=false -c core.eol=lf checkout HEAD -- ${shellQuote(folder)}, then close again.`);
    }
  }
  // Before any change: Git must keep every archived path, or the archive commit would hold only deletions.
  // Without a preview (a lagging frontmatter stops it until the first step), the feature's own files stand in.
  const destination = `${paths.archive}/${path.posix.basename(folder)}`;
  const archived = preview ? archivedPaths(preview)
    : [...filesUnder(root, folder).map(file => `${destination}/feature${file.slice(folder.length)}`), `${destination}/archive-replay.json`, `${destination}/archive-recovery.json`];
  const ignored = git ? ignoreProblem(root, archived) : null;
  if (ignored) found.push(ignored);
  return { problems: found, ask, elsewhere, attestation, folder, queuePath, queue, specs, recheck: status.recheck ?? [], deferred: status.deferred ?? [], namedTests: (preview?.namedFiles ?? []).filter(file => file.test) };
}

/** The findings of a review that did not pass, for a spec that the user accepted anyway. Nothing records whether a later spec fixed one. */
function acceptedFindings(root, spec) {
  try {
    const read = file => parseJson(readLocal(root, file), file);
    const review = spec.waiver?.review ?? (spec.ownerAcceptance && !spec.ownerAcceptance.legacy ? read(spec.ownerAcceptance.path).review : null);
    return (review ? read(review.path).findings ?? [] : []).filter(item => item?.class !== 'note' && item?.summary)
      .map(item => `Open at review: spec ${spec.id} ${item.id}: ${item.summary} | accepted by the user with the spec`);
  } catch { return []; }
}

/** What became of each follow-up that was not deferred: the agent chose each outcome, so the close names it. A finding
 * of an earlier review that the accepted one leaves out is named too: nothing records whether it was fixed. */
function settledFindings(root, queuePath, folder, specs) {
  const { entries } = readLedger(root, queuePath);
  let decisions = [];
  try { decisions = briefDecisionRecords(readLocal(root, `${folder}/brief.md`), `${folder}/brief.md`); } catch { /* the archive check names an unreadable brief */ }
  return specs.filter(spec => spec.acceptedReport).flatMap(spec => {
    const reports = visibleReports({ root, queuePath, specId: spec.id });
    const current = reports.filter(item => item.path === spec.acceptedReport.path).flatMap(item => item.report.findings ?? []).map(item => item?.summary);
    const seen = new Set();
    return reports.flatMap(({ path: file, report }) => (report.findings ?? []).filter(item => item?.class === 'follow-up' && item.summary).flatMap(item => {
      const own = file === spec.acceptedReport.path, digest = sha256(readLocal(root, file));
      const entry = entries.findLast(each => String(each.spec) === String(spec.id) && each.finding === item.id && (each.report === undefined ? own : each.report === digest));
      if (entry?.outcome === 'deferred' || (!own && !entry && (current.includes(item.summary) || seen.has(item.summary)))) return [];
      seen.add(item.summary);
      const answer = entry?.outcome === 'decided' ? decisions.find(record => record?.id === entry.by)?.answer : null;
      const [word, why] = entry?.outcome === 'dismissed' ? ['Dismissed', entry.reason] : entry?.outcome === 'decided' ? ['Decided', `${entry.by}: ${answer}`]
        : entry?.outcome === 'fixed' ? ['Fixed', `by spec ${entry.by}`] : ['Open at review', 'from an earlier review; the accepted one does not name it'];
      return [`${word}: spec ${spec.id} ${item.id}: ${item.summary} | ${why}`];
    }));
  });
}

/** Commit everything changed in the tree, when anything is. Returns the short hash or null. */
function commitAll(root, message, refused) {
  if (!run(root, ['status', '--porcelain', '--untracked-files=all', '--', '.'])) return null;
  let added = false;
  try { run(root, ['add', '-A', '--', '.']); added = true; run(root, ['commit', '-q', '-m', message]); }
  catch (error) {
    // Git can refuse before anything is staged too: another Git process holds the index, or the agent's sandbox keeps .git read-only.
    throw new Error(`${String(error.stderr ?? error.message).trim()}\n${added ? refused : refused.replace(/ and staged|, and the records are staged/, '')} Fix what ${added ? 'the commit reports, stage any file you change' : 'Git reports, stage the changes (git add -A)'}, then run git commit -m ${shellQuote(message)}`);
  }
  return run(root, ['rev-parse', '--short', 'HEAD']);
}

export function closeFeature(argv) {
  const options = parseFeatureArgs(argv);
  const root = realpathSync(path.resolve(options.root));
  const paths = workPaths(root);
  const found = featureProblems(root, options, paths, gitState(root).git);
  if (found.problems.length) throw new Refusal(`Close stopped: nothing was changed.\n${found.problems.map(problem => `- ${problem}`).join('\n')}\nFix these, or use the session-end steps.${[found.ask ?? [], stillBroken(root, options.feature)].filter(lines => lines.length).map(lines => `\n\n${lines.join('\n')}`).join('')}`);
  const { folder, queuePath, queue, specs, attestation, namedTests } = found;
  const commits = [];
  const notes = found.recheck.map(item => {
    const changed = item.paths.length ? `changed ${item.paths.join(', ')}` : '';
    const missing = item.unavailable.length ? `unavailable ${item.unavailable.join(', ')}` : '';
    return `Recheck accepted spec ${item.specId} (${[changed, missing].filter(Boolean).join(', ')}). ${item.next}`;
  });
  notes.push(...readOnlyCommits(root, paths, queuePath));
  notes.push(...found.elsewhere);
  // A deferred follow-up never stops the close, so it comes first and says what was found, not only what was assumed.
  // The ledger cannot say that a finding from before a reopen was fixed since, so that line claims only the review.
  const open = found.deferred.map(item => `${item.reopened ? 'Open at review' : 'Not fixed'}: spec ${item.specId} ${item.finding}: ${item.summary ?? 'its accepted report says what was found'} | ${item.assumption}`);
  open.push(...specs.flatMap(spec => acceptedFindings(root, spec)));
  const settled = settledFindings(root, queuePath, folder, specs);
  open.push(...settled.filter(line => line.startsWith('Open at review')));
  const handled = settled.filter(line => !line.startsWith('Open at review'));
  if (handled.length) notes.push(...handled, 'Tell the user each "Fixed", "Decided" or "Dismissed" line that names a security or data-loss problem, with its danger.');
  if (open.length) notes.unshift(...open, 'Tell the user each "Not fixed" line, and each "Open at review" line that no later spec fixed. Ask before the push if one is a security or data-loss risk.');
  const step = (name, action) => {
    try { return action(); } catch (error) {
      throw new Error(`the ${name} step failed after ${commits.length ? `commits ${commits.join(', ')}` : 'no commit'}: ${String(error.stderr ?? error.message).trim()}`);
    }
  };
  step('records', () => {
    projectStatus({ root, fix: true, queue: queuePath });
    const hash = commitAll(root, 'docs: session-end records', 'Nothing was moved, and the records are staged. After the commit, close again.');
    if (hash) commits.push(hash);
  });
  step('tidy', () => {
    const tidy = tidyVerify({ root });
    if (tidy.status === 'pass' && tidy.message) { run(root, ['commit', '-q', '-a', '-m', tidy.message]); commits.push(run(root, ['rev-parse', '--short', 'HEAD'])); }
  });
  // A broken promise holds the push before the archive: session end asks the person, then closes again.
  const held = [];
  step('promises', () => {
    for (const item of promiseChecks(root, paths.context)) {
      const row = `${item.path}:${item.line}`;
      if (options.acceptPromise.includes(row)) notes.push(`Note: promise accepted: ${row}: ${item.detail}`);
      else held.push(`Hold the push: ${row}: ${item.detail}. Ask the person: fix it in one more spec, change or remove the promise, or open the PR anyway (close again with --accept-promise ${row}).`);
    }
  });
  const gaps = [[specs.filter(spec => spec.ownerAcceptance), 'accepted by the user without a PASS review'], [specs.filter(spec => spec.waiver), 'done under the user\'s waiver without a PASS review']]
    .filter(([list]) => list.length).map(([list, how]) => `spec ${list.map(spec => spec.id).join(', ')} ${how}`);
  const kept = found.deferred.filter(item => !item.reopened).length;
  if (kept) gaps.push(`${kept} ${kept === 1 ? 'follow-up' : 'follow-ups'} not fixed`);
  const count = `${specs.length} of ${specs.length} specs done${gaps.length ? ` (${gaps.join('; ')})` : ''}.`;
  if (held.length) throw new Hold([`Path: feature. ${count} Commits: ${commits.join(', ') || 'none'}. Held: nothing archived.`, ...held, ...notes].join('\n'));
  // The checks can take minutes: a file saved or written meanwhile is not Joycraft's, so the archive commit must not take it.
  const meanwhile = [...new Set([...names(root, ['diff', 'HEAD', '--relative', '--no-renames', '--name-only', '-z']), ...names(root, ['ls-files', '-z', '--others', '--exclude-standard'])])];
  if (meanwhile.length) throw new Refusal(`Close stopped before the archive: nothing was moved. These files changed while the checks ran: ${shortList(meanwhile)}. A check wrote them, or the user did: do not commit, stash or undo the user's work. Tell the user, and close again on a clean tree. If a promise's check writes a file on each run, let Git ignore that file or change the check.`);
  // The archive plan after the records step: copied evidence (receipts) is known only now. Refuse before the move.
  const late = step('archive check', () => ignoreProblem(root, archivedPaths(archiveFeature({ root, feature: path.posix.basename(folder), phase: 'session-end', attestation }).plan)));
  if (late) throw new Refusal(`Close stopped before the archive: nothing was moved${commits.length ? ` (commits ${commits.join(', ')} hold only the session-end records)` : ''}.\n- ${late}`);
  step('prune', () => {
    for (const item of pruneWorktrees({ root, apply: true }).plan) if (item.action === 'keep') notes.push(`Note: kept worktree ${item.path}: ${item.reason}`);
  });
  step('lease', () => { if (readLease(root, queue.feature)) release({ root, queuePath, session: options.session }); });
  const archived = step('archive', () => archiveFeature({ root, feature: path.posix.basename(folder), phase: 'session-end', attestation, apply: true }));
  try { step('archive commit', () => {
    const hash = commitAll(root, `docs: archive ${path.posix.basename(folder)}`, `The feature is already moved to ${archived.destination} and staged: do not close again.`);
    if (hash) commits.push(hash);
    // The commit must hold the archive's bytes, not only the deletion of the feature folder.
    const missing = uncommittedArchive(root, archived.destination);
    if (missing.length) throw new Error(`commit ${hash ?? 'HEAD'} does not hold the archive as it is on disk: ${missing.slice(0, 10).join(', ')}${missing.length > 10 ? ` and ${missing.length - 10} more` : ''}. Commit them in a new commit before anyone pulls`);
  }); } catch (error) { throw new Error([error.message, ...notes].join('\n')); }
  notes.push(...oldVersionNote(root), ...(archived.scratch ?? []));
  notes.push(...stillBroken(root, queue.feature, 'Git'));
  for (const file of namedTests) notes.push(`Note: ${file.path}:${file.line} names ${folder}; if the test reads the folder, change the path to ${archived.destination}/feature, run it, and commit.`);
  if (archived.afterArchive && !archived.afterArchive.ok) notes.push(`Note: the after-archive hook failed (exit ${archived.afterArchive.exitCode}): ${archived.afterArchive.command}`);
  return [`Path: feature. ${count} Commits: ${commits.join(', ')}. Archive: ${archived.destination}.`, ...notes].join('\n');
}

export function main(argv = process.argv.slice(2)) {
  try {
    process.stdout.write(`${close(argv)}\n`);
  } catch (error) {
    if (error instanceof Hold) { process.stdout.write(`${error.message}\n`); process.exitCode = 3; return; }
    if (error instanceof Refusal) { process.stderr.write(`${error.message}\n`); process.exitCode = 2; return; }
    process.stderr.write(`Close stopped: ${error.message}\n`);
    process.exitCode = 1;
  }
}

if (isMainModule(import.meta.url)) main();
