import { isMainModule } from './main.mjs';
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { commandArgv, ignoreRule, measuredCount, receiptFooter } from './evidence.mjs';
import { readConfig, requireWritable, workPaths } from './config.mjs';
import { changedSinceBase, nextCommand } from './coordinator.mjs';
import { gitState, noGitCommit } from './kickoff.mjs';
import { briefDecisionRecords, canonical, isObject, isSha256, localPath, nonempty, parseJson, readLocal, readQueue, relativePath, requireValue, sameDigest, sha256, snapshot, subjectIdentity, validateIndependentReview, validateNativeActor } from './identity.mjs';

export { snapshot } from './identity.mjs';

export function journalPath(queuePath) {
  return path.posix.join(path.posix.dirname(relativePath(queuePath)), '.joycraft-completion.pending.json');
}

function recoveryHint(queuePath) {
  return `Recovery required: inspect ${journalPath(queuePath)}, then run node .joycraft/runtime/completion.mjs recover --queue ${JSON.stringify(queuePath)} to restore the two saved pre-completion files. Recovery refuses edits made after the interruption.`;
}

function assertNoJournal(root, queuePath) {
  requireValue(!existsSync(localPath(root, journalPath(queuePath), true)), recoveryHint(queuePath));
}

function saveExclusive(file, bytes) {
  const fd = openSync(file, 'wx', 0o600);
  try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
}

function replaceFile(root, relative, bytes) {
  requireWritable(root, relative);
  const file = localPath(root, relative);
  const temporary = `${file}.joycraft-${randomUUID()}.tmp`;
  try {
    saveExclusive(temporary, bytes);
    renameSync(temporary, file);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

/**
 * Validate the parts of an independent review that remain meaningful even when
 * its verdict is not acceptable for ordinary completion. This is a current
 * subject check; archival separately validates historical requirement bindings
 * without renewing the review's implementation evidence.
 */
export function validateReview({ root = process.cwd(), report, state, reportPath, artifactPaths = [], agentAtFinish = false }) {
  reportPath = relativePath(reportPath);
  requireValue(isObject(report) && report.schemaVersion === 1, 'Unsupported or missing report schemaVersion');
  requireValue(isObject(report.subject) && report.subject.schemaVersion === 1, 'Unsupported or missing subject schemaVersion');
  validateIndependentReview(report, { agentAtFinish });
  requireValue(['PASS', 'FAIL', 'UNVERIFIED'].includes(report.verdict), 'Report verdict must be PASS, FAIL or UNVERIFIED');
  requireValue(Array.isArray(report.unresolved) && report.unresolved.every(nonempty), 'Report unresolved findings must be an array of nonempty strings');
  const receiptPaths = Array.isArray(report.flows) ? report.flows.flatMap(flow => Array.isArray(flow?.observations) ? flow.observations.flatMap(observation => Array.isArray(observation?.receipts) ? observation.receipts.map(receipt => receipt?.path).filter(nonempty) : []) : []) : [];
  validateFindings(report, state.spec.verification.criteria, { root, receiptPaths });
  requireValue(nonempty(report.createdAt) && Number.isFinite(Date.parse(report.createdAt)), 'Report needs a valid createdAt timestamp');
  requireValue(Array.isArray(report.flows) && report.flows.length > 0, 'Report needs flow evidence');
  const subject = report.subject;
  requireValue(subject.queuePath === state.queuePath && subject.specId === state.spec.id && subject.specPath === state.specPath, 'Report subject does not match this queue/spec');
  requireValue(isSha256(subject.identity) && subjectIdentity(subject) === subject.identity, 'Invalid subject identity');
  const current = snapshot({ root, queuePath: state.queuePath, specId: state.spec.id, implementationRevision: subject.implementationRevision, bindingVersion: subject.binding === undefined ? 0 : 1, artifactPaths: [reportPath, journalPath(state.queuePath), ...artifactPaths, ...receiptPaths] });
  requireValue(canonical(subject) === canonical(current), 'Stale report: current code, requirements, checks, fixtures or verification scope differ from the reviewed subject');
  requireValue(!subject.inputs.some(input => input.path === reportPath), 'Report cannot be a bound verification input');
  // A report accepted before stays valid as it was accepted; a new claim follows today's rules.
  const fresh = state.spec.status !== 'done';
  const cited = [];
  for (const flow of report.flows) {
    requireValue(isObject(flow) && flow.subjectIdentity === subject.identity && Array.isArray(flow.observations), 'Flow evidence must match the reviewed subject');
    for (const observation of flow.observations) {
      requireValue(isObject(observation) && Array.isArray(observation.receipts), 'Observation needs receipt references');
      const footers = [];
      for (const receipt of observation.receipts) {
        requireValue(isObject(receipt) && isSha256(receipt.sha256), 'Invalid receipt digest');
        const receiptPath = relativePath(receipt.path);
        requireValue(receiptPath !== state.queuePath && receiptPath !== state.specPath && receiptPath !== reportPath, 'Receipt must be separate from report and completion metadata');
        if (subject.binding !== undefined) requireValue(!subject.inputs.some(input => input.path === receiptPath), `Receipt must be an independent captured output, not a mutable verification input: ${receiptPath}`);
        const bytes = readLocal(root, receiptPath);
        requireValue(sha256(bytes) === receipt.sha256, `Receipt is missing or changed: ${receiptPath}`);
        if (observation.result === 'PASS') {
          const footer = receiptFooter(bytes);
          if (footer !== null) footers.push({ run: footer, bytes, receiptPath });
        }
      }
      // Extra red fault receipts are useful, but at least one captured run must back the claim.
      if (observation.result !== 'PASS') continue;
      const argv = observation.command?.argv;
      // A test or command claim stands only on a run that evidence.mjs captured: its footer is the receipt's last line.
      const ran = observation.method === 'test' || observation.method === 'command' || observation.command !== undefined;
      if (ran && !footers.some(({ run }) => run)) throw refused(new Error(`Flow ${flow.id} needs a receipt that ends with its joycraft-evidence footer: capture the run with node .joycraft/runtime/evidence.mjs run --receipt <path>.log -- <command>.`));
      // Every log a captured claim cites must be a captured run at the reviewed commit or later; a render image carries no footer.
      for (const receipt of ran ? observation.receipts : []) {
        const receiptPath = relativePath(receipt.path);
        if (/\.(png|jpe?g|webp|gif)$/i.test(receiptPath)) continue;
        const run = footers.find(item => item.receiptPath === receiptPath)?.run;
        if (!run) throw refused(new Error(`Flow ${flow.id} cites ${receiptPath}, which does not end with a joycraft-evidence footer. Capture it with node .joycraft/runtime/evidence.mjs run --receipt <path>.log -- <command>, or take it out of the observation.`));
        if (run.revision === undefined && fresh) throw refused(new Error(`Flow ${flow.id} cites ${receiptPath}, whose footer names no revision, so it cannot show which code ran. Capture the run again with node .joycraft/runtime/evidence.mjs run --receipt <path>.log -- <command>.`));
        cited.push({ run, receiptPath });
        if (run.revision !== undefined && !reviewedRevision(root, subject.implementationRevision, run.revision)) {
          throw refused(new Error(`Flow ${flow.id} cites ${receiptPath}, which was run before the reviewed revision ${subject.implementationRevision}; rerun the command.`));
        }
      }
      const green = footers.filter(({ run }) => run && run.exitCode === 0 && run.timedOut === false
        && run.patch === undefined && canonical(run.argv) === canonical(argv));
      const matches = green.filter(({ run }) => run.revision === undefined || reviewedRevision(root, subject.implementationRevision, run.revision));
      if (footers.length) {
        if (!commandArgv(argv)) throw refused(new Error(`Flow ${flow.id} needs the executed command argv.`));
        if (!green.length) throw refused(new Error(`Flow ${flow.id} needs a successful unpatched receipt for the reported argv. Check for a timeout, failed run or mismatched command.`));
        if (!matches.length) throw refused(new Error(`Flow ${flow.id} needs a receipt run at the reviewed revision ${subject.implementationRevision} or a later commit; rerun the command.`));
      }
      for (const criterion of subject.criteria) {
        if (!Array.isArray(flow.criteria) || !flow.criteria.includes(criterion.id)) continue;
        if (observation.kind !== 'runtime' || !criterion.minExecutions) continue;
        const minimum = criterion.minExecutions;
        if (flow.criteria.length !== 1 || !Number.isSafeInteger(observation.executions) || observation.executions < minimum
          || matches.length !== 1 || measuredCount(matches[0].bytes, criterion.id) !== observation.executions) {
          throw refused(new Error(`${criterion.id} needs executions >= ${minimum} matching one captured joycraft-count line for that path.`));
        }
      }
    }
  }
  if (fresh && report.verdict === 'PASS') refuseContradiction(cited);
}

/** One command that failed and passed on the same code proves nothing. A timeout is not a failure (it is run once more). */
function refuseContradiction(cited) {
  const plain = cited.filter(({ run }) => run.patch === undefined && run.timedOut !== true);
  const sameRun = (red, green) => canonical(red.argv) === canonical(green.argv) && red.revision === green.revision
    // A reverted line in a scratch copy is other code: `changes` differs. A footer without it (1.x) can say only `dirty`.
    && (red.changes && green.changes ? red.changes === green.changes : red.dirty !== true);
  for (const red of plain.filter(({ run }) => run.exitCode !== 0)) {
    const green = plain.find(({ run }) => run.exitCode === 0 && sameRun(red.run, run));
    if (green) throw refused(new Error(`The report cites a failing run (${red.receiptPath}) and a passing run (${green.receiptPath}) of the same command on the same code: ${red.run.argv.join(' ')}. A pass after a failure is FLAKY, not PASS: find the cause, or report the check as UNVERIFIED. If the failure was a deliberate fault, capture that run again with evidence.mjs run --patch <fault>.diff.`));
  }
}

const refused = error => Object.assign(error, { exitCode: 2 });

/** Whether a footer's revision is the reviewed commit or a later one: an older, unknown or missing commit is stale. */
function reviewedRevision(root, reviewed, revision) {
  if (typeof revision !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) return false;
  if (revision === reviewed) return true;
  try { execFileSync('git', ['merge-base', '--is-ancestor', reviewed, revision], { cwd: root, stdio: 'ignore' }); return true; } catch { return false; }
}
const findingClasses = ['blocking', 'decision-needed', 'follow-up', 'note'];
const findingOrigins = ['new', 'pre-existing', 'unknown'];
const findingFields = ['id', 'class', 'origin', 'criterion', 'at', 'summary', 'assumption'];

/**
 * A blocking finding's `at` must anchor to a valid project-relative file path
 * (with optional `:line` or `:line-line`) or a declared receipt path, never arbitrary prose.
 */
export function isValidBlockingAt(value, receiptPaths = new Set(), root = null) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value || /\s/.test(trimmed) || /[\x00-\x1f\x7f]/.test(trimmed)) return false;
  const match = /^([^:]+?)(?::([1-9]\d*)(?:-([1-9]\d*))?)?$/.exec(trimmed);
  if (!match) return false;
  const [, rawPath, startStr, endStr] = match;
  if (endStr !== undefined && Number(endStr) < Number(startStr)) return false;
  let normalized;
  try { normalized = relativePath(rawPath); } catch { return false; }
  if (receiptPaths.has(normalized)) return true;
  if (normalized.includes('/') || /^[^/]+\.[^/]+$/.test(normalized)) return true;
  return Boolean(root && existsSync(path.join(root, normalized)));
}

/**
 * The optional `findings` list keeps the report at schemaVersion 1; a report
 * without it is read as before. A malformed finding is refused with exit 2 and
 * the field named, so the reviewer can correct the report.
 */
function validateFindings(report, criteria, { root = null, receiptPaths = [] } = {}) {
  if (report.findings === undefined) return;
  const check = (condition, field, message) => { if (!condition) throw refused(new Error(`Report ${field} ${message}; correct the report and run check-report again`)); };
  check(Array.isArray(report.findings), 'findings', 'must be an array');
  const normalizedReceipts = new Set();
  for (const item of receiptPaths) { try { normalizedReceipts.add(relativePath(item)); } catch { /* validated later */ } }
  const ids = new Set();
  report.findings.forEach((finding, index) => {
    const at = `findings[${index}]`;
    check(isObject(finding), at, 'must be an object');
    for (const key of Object.keys(finding)) check(findingFields.includes(key), `${at}.${key}`, `is not a finding field (${findingFields.join(', ')})`);
    check(nonempty(finding.id) && !ids.has(finding.id), `${at}.id`, 'must be a nonempty id, unique in the report');
    ids.add(finding.id);
    check(findingClasses.includes(finding.class), `${at}.class`, `must be ${findingClasses.join(', ')}`);
    check(findingOrigins.includes(finding.origin), `${at}.origin`, `must be ${findingOrigins.join(', ')}`);
    check(nonempty(finding.summary), `${at}.summary`, 'must be a nonempty string');
    for (const key of ['criterion', 'at', 'assumption']) check(finding[key] === undefined || nonempty(finding[key]), `${at}.${key}`, 'must be a nonempty string when given');
    check(finding.criterion === undefined || criteria.some(item => item.id === finding.criterion), `${at}.criterion`, `names no criterion of this spec: ${finding.criterion}`);
    check(finding.class === 'follow-up' || finding.class === 'note' || finding.criterion !== undefined || finding.at !== undefined, `${at}.criterion`, `or .at is required for a ${finding.class} finding`);
    if (finding.class === 'blocking' && finding.at !== undefined) {
      check(isValidBlockingAt(finding.at, normalizedReceipts, root), `${at}.at`, 'must be a project-relative file path (with optional :line or :line-line) or a declared receipt path for a blocking finding');
    }
  });
}

const findingPlace = finding => [finding.criterion && `criterion ${finding.criterion}`, finding.at].filter(Boolean).join(', ');

/** A blocking or decision-needed finding refuses completion with exit 2; a follow-up or note never does. */
function refuseHeldFindings(report, specId) {
  const named = cls => (report.findings ?? []).filter(finding => finding.class === cls).map(finding => `${finding.id} (${findingPlace(finding)})`);
  const blocking = named('blocking');
  const decisions = named('decision-needed');
  const reasons = [
    ...(blocking.length ? [`blocking finding ${blocking.join(', ')}: fix it and get a fresh review`] : []),
    ...(decisions.length ? [`decision-needed finding ${decisions.join(', ')}: spec ${specId} stays in-review and only its dependents wait; continue independent specs, ask the user, then get a fresh review`] : []),
  ];
  if (reasons.length) throw refused(new Error(`Report has ${reasons.join('; ')}`));
}

const normalizeCommand = text => String(text).replace(/\s+/g, ' ').trim();
const shellNames = new Set(['sh', 'bash', 'zsh', 'dash']);
/**
 * The command an observation ran, as one line. Wrappers are unwrapped: a leading
 * `env` with its NAME=value settings (`env CI=1 pnpm verify`, `/usr/bin/env bash -c ...`),
 * and a shell given the command after a flag group that ends in `c` (`sh -c`, `bash -lc`,
 * `zsh -c`, `dash -c`), also with more arguments after the command (`sh -c <command> sh`).
 */
function ranCommand(argv) {
  let rest = [...argv];
  for (;;) {
    const program = path.posix.basename(String(rest[0] ?? '').replaceAll('\\', '/'));
    if (program === 'env') {
      rest = rest.slice(1);
      while (rest.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0]) || rest[0] === '-i' || rest[0] === '--')) rest = rest.slice(1);
      continue;
    }
    if (shellNames.has(program) && /^-[a-z]*c$/.test(rest[1] ?? '') && rest.length >= 3) return normalizeCommand(rest[2]);
    return normalizeCommand(rest.join(' '));
  }
}

/**
 * One spelling for a runner alias, so a gate matches however it was launched:
 * a leading `npx`, `pnpm exec` or `npm exec` is dropped, and so is the `run`
 * word of a leading `pnpm run`, `npm run` or `yarn run`.
 */
function runnerCommand(text) {
  const line = normalizeCommand(text);
  const alias = /^(?:npx|(?:pnpm|npm) exec) (.+)$/.exec(line);
  if (alias) return alias[1];
  const run = /^(pnpm|npm|yarn) run (.+)$/.exec(line);
  return run ? `${run[1]} ${run[2]}` : line;
}

/**
 * The parts of a chained command (`a && b`, `a || b`, `a; b`), split outside quotes
 * and parentheses. A subshell or a pipeline part is kept as written.
 */
function commandParts(text) {
  const parts = [];
  let part = '', quote = '', depth = 0;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote) { if (char === quote) quote = ''; part += char; continue; }
    if (char === '"' || char === "'") { quote = char; part += char; continue; }
    if (char === '(') depth += 1;
    if (char === ')' && depth) depth -= 1;
    const pair = text.slice(i, i + 2);
    if (!depth && (pair === '&&' || pair === '||' || char === ';')) {
      parts.push(part); part = '';
      if (char !== ';') i += 1;
      continue;
    }
    part += char;
  }
  parts.push(part);
  return parts.map(normalizeCommand).filter(Boolean);
}

/** A spec review runs the spec's own tests; the recorded gate and full commands
 * run at the review boundary or wave end. A report that ran one, or one part of a
 * chained one, is refused (exit 2). */
export function refuseGateRuns(root, report) {
  let tests;
  // A joycraft.yaml that does not parse never passes: the gate it records is unknown.
  try { tests = readConfig(root).tests; } catch (error) { throw refused(new Error(`joycraft.yaml does not parse, so the recorded tests.gate is unknown; fix joycraft.yaml and check the report again (${error.message})`)); }
  const gates = [['tests.gate', tests.gate], ['tests.full', tests.full]].filter(([, command]) => command).map(([key, command]) => [key, normalizeCommand(command), runnerCommand(command)]);
  if (!gates.length) return;
  const parts = gates.flatMap(([key, whole]) => {
    const split = commandParts(whole);
    return split.length > 1 ? split.map(part => [key, part, runnerCommand(part)]) : [];
  });
  report.flows.forEach((flow, flowIndex) => (Array.isArray(flow?.observations) ? flow.observations : []).forEach((observation, index) => {
    const argv = observation?.command?.argv;
    if (!Array.isArray(argv) || !argv.every(item => typeof item === 'string')) return;
    const ran = runnerCommand(ranCommand(argv));
    const match = gates.find(([, , command]) => command === ran);
    if (match) throw refused(new Error(`Report flows[${flowIndex}].observations[${index}] ran the recorded ${match[0]} command \`${match[1]}\`; a spec review runs the spec's own focused tests, so rerun with those and correct the report`));
    const part = parts.find(([, , command]) => command === ran);
    if (part) throw refused(new Error(`Report flows[${flowIndex}].observations[${index}] ran \`${part[1]}\`, a part of the recorded ${part[0]} command; a spec review runs the spec's own focused tests, so rerun with those and correct the report`));
  }));
}

function validatePassingReport(root, report, state, reportPath, { gateRuns = true, agentAtFinish = false } = {}) {
  validateReview({ root, report, state, reportPath, agentAtFinish });
  refuseHeldFindings(report, state.spec.id);
  requireValue(report.verdict === 'PASS', 'Report verdict must be PASS; FAIL or UNVERIFIED cannot complete a spec');
  requireValue(report.unresolved.length === 0, 'Report has unresolved review findings');
  if (gateRuns) refuseGateRuns(root, report);
}

/**
 * Validate a completed reviewer report without changing either completion status
 * surface. Dispatch adapters use this before returning a report to the same
 * reviewer for correction; only complete() is allowed to accept it. With
 * agentAtFinish, a same-session reviewer with no agentId passes the identity
 * check; complete() binds its ID and checks it in full.
 */
export async function checkReport({ root = process.cwd(), queuePath, specId, reportPath, gateRuns = true, agentAtFinish = false, reportBytes }) {
  queuePath = relativePath(queuePath);
  reportPath = relativePath(reportPath);
  const state = readQueue({ root, queuePath, specId });
  // complete() passes the bytes it bound in memory; they reach disk only after every check passes.
  reportBytes ??= readLocal(root, reportPath);
  const report = parseJson(reportBytes, reportPath);
  validatePassingReport(root, report, state, reportPath, { gateRuns, agentAtFinish });
  // Missing or broken peer validation is an error, never a passing fallback.
  const { validateEvidence } = await import('./evidence.mjs');
  requireValue(typeof validateEvidence === 'function', 'Evidence validator is unavailable');
  const evidence = validateEvidence(report, state.spec.verification.criteria);
  requireValue(isObject(evidence) && evidence.ok === true && Array.isArray(evidence.errors) && evidence.errors.length === 0, `Evidence rejected: ${Array.isArray(evidence?.errors) ? evidence.errors.join('; ') : 'invalid validator response'}`);
  return { report, reportBytes, state, acceptedReport: { path: reportPath, sha256: sha256(reportBytes) } };
}

function restore(root, journal) {
  // Preflight both surfaces before restoring either one; never erase a later edit.
  for (const file of journal.files) {
    const digest = sha256(readLocal(root, file.path));
    requireValue(digest === file.before.sha256 || digest === file.after.sha256, `Recovery conflict: ${file.path} has subsequent edits; preserve them and reconcile with the journal before retrying`);
  }
  for (const file of journal.files) {
    if (sha256(readLocal(root, file.path)) !== file.before.sha256) replaceFile(root, file.path, Buffer.from(file.before.base64, 'base64'));
  }
}

export function recover({ root = process.cwd(), queuePath }) {
  queuePath = relativePath(queuePath);
  const pendingPath = journalPath(queuePath);
  const pendingFile = localPath(root, pendingPath);
  const journal = parseJson(readFileSync(pendingFile), pendingPath);
  requireValue(isObject(journal) && journal.schemaVersion === 1 && journal.queuePath === queuePath && Number.isSafeInteger(journal.specId) && Array.isArray(journal.files) && journal.files.length === 2, 'Invalid completion journal; preserve it for manual recovery');
  for (const file of journal.files) {
    requireValue(isObject(file) && nonempty(file.path), 'Invalid journal file');
    relativePath(file.path);
    for (const version of [file.before, file.after]) {
      requireValue(isObject(version) && typeof version.base64 === 'string' && isSha256(version.sha256) && sha256(Buffer.from(version.base64, 'base64')) === version.sha256, 'Invalid journal backup digest; preserve it for manual recovery');
    }
  }
  requireValue(journal.files[1].path === queuePath, 'Journal queue path mismatch');
  const beforeQueue = parseJson(Buffer.from(journal.files[1].before.base64, 'base64'), 'journal queue backup');
  const beforeSpec = beforeQueue.specs?.find(spec => spec.id === journal.specId);
  requireValue(beforeSpec && journal.files[0].path === path.posix.join(path.posix.dirname(queuePath), relativePath(beforeSpec.file)), 'Journal spec path mismatch');
  restore(root, journal);
  unlinkSync(pendingFile);
  return { status: 'restored', queuePath, specId: journal.specId };
}

async function writeCompletion({ root, queuePath, specId, state, status = 'done', metadataKey, metadata, validate, stableFiles, specIds = [specId], criteria = true, remove = [] }) {
  const updatedQueue = structuredClone(state.queue);
  for (const id of specIds) {
    const entry = updatedQueue.specs.find(spec => spec.id === id);
    for (const key of remove) delete entry[key];
    Object.assign(entry, { status, [metadataKey]: metadata });
  }
  const journal = {
    schemaVersion: 1, queuePath, specId,
    files: [
      { path: state.specPath, before: state.specBytes, after: Buffer.from(state.status.replace(status)) },
      { path: queuePath, before: state.queueBytes, after: Buffer.from(`${JSON.stringify(updatedQueue, null, 2)}\n`) },
    ].map(file => ({ path: file.path, before: { sha256: sha256(file.before), base64: file.before.toString('base64') }, after: { sha256: sha256(file.after), base64: file.after.toString('base64') } })),
  };
  // An explicit --queue can name any folder.
  for (const file of journal.files) requireWritable(root, file.path, 'Nothing was changed. ');
  const pendingFile = localPath(root, journalPath(queuePath), true);
  try { saveExclusive(pendingFile, `${JSON.stringify(journal, null, 2)}\n`); } catch (error) {
    throw new Error(`${error.message}. ${recoveryHint(queuePath)}`);
  }
  let written = 0;
  try {
    for (const stable of stableFiles) requireValue(sha256(readLocal(root, stable.path)) === stable.sha256, `${stable.label} changed during completion`);
    for (const file of journal.files) requireValue(sha256(readLocal(root, file.path)) === file.before.sha256, `Completion conflict: ${file.path} changed during validation`);
    validate(state);
    for (const file of journal.files) {
      requireValue(sha256(readLocal(root, file.path)) === file.before.sha256, `Completion conflict: ${file.path} changed before write`);
      written += 1;
      replaceFile(root, file.path, Buffer.from(file.after.base64, 'base64'));
    }
    // Catch overlapping worker edits during the two writes before accepting them.
    for (const file of journal.files) requireValue(sha256(readLocal(root, file.path)) === file.after.sha256, `Completion conflict: ${file.path} changed after write`);
    for (const stable of stableFiles) requireValue(sha256(readLocal(root, stable.path)) === stable.sha256, `${stable.label} changed during completion`);
    validate(readQueue({ root, queuePath, specId, criteria }));
    unlinkSync(pendingFile);
  } catch (error) {
    // Before the first write there is nothing to restore; a kept journal would
    // only block the queue, or fail recovery over another writer's edit.
    if (written === 0) {
      unlinkSync(pendingFile);
      throw new Error(`${error.message}. Neither status file was written.`);
    }
    let restoration = 'The original statuses were restored.';
    try { restore(root, journal); } catch (restoreError) { restoration = restoreError.message; }
    throw new Error(`${error.message}. ${restoration} ${recoveryHint(queuePath)}`);
  }
}

/**
 * The report bytes with the coordinator's host-issued reviewer agent ID in
 * reviewer.actor. Nothing is written. A Claude Code child cannot see its own ID;
 * the launch result gives it to the coordinator. The report must carry
 * reviewer.actor. An agentId already there must match; then the bytes return as they are.
 */
function withReviewerAgent(reportBytes, reportPath, agentId) {
  const report = parseJson(reportBytes, reportPath);
  requireValue(isObject(report?.reviewer) && isObject(report.reviewer.actor), `--reviewer-agent needs a report with reviewer.actor: ${reportPath}`);
  const actor = report.reviewer.actor;
  if (actor.agentId === agentId) return reportBytes;
  requireValue(actor.agentId === undefined, `Report reviewer.actor.agentId ${JSON.stringify(actor.agentId)} differs from --reviewer-agent ${JSON.stringify(agentId)}`);
  report.reviewer.actor = validateNativeActor({ ...actor, agentId }, 'Reviewer actor');
  return Buffer.from(`${JSON.stringify(report, null, 2)}\n`);
}

/** Write bound report bytes over the original, unless another writer changed the file first. */
function writeBound(root, reportPath, original, bound) {
  requireValue(sha256(readLocal(root, reportPath)) === sha256(original), `Report ${reportPath} changed while its reviewer ID was checked`);
  replaceFile(root, reportPath, bound);
}

/**
 * Bind the reviewer agent ID into an in-review spec's report of any verdict. The
 * coordinator runs it when the report returns, before it writes an owner
 * decision or waiver call, whose receipt hashes the report. The ID is checked in
 * memory with the full review check (independence, distinct actors, freshness)
 * and written only when that passes; a refusal leaves the report bytes as they were.
 */
export function bindReviewer({ root = process.cwd(), queuePath, specId, reportPath, agentId }) {
  queuePath = relativePath(queuePath);
  reportPath = relativePath(reportPath);
  assertNoJournal(root, queuePath);
  const state = readQueue({ root, queuePath, specId });
  requireValue(state.spec.status === 'in-review', `Spec ${specId} is ${state.spec.status}; only an in-review spec's report takes a reviewer ID`);
  const original = readLocal(root, reportPath);
  const bound = withReviewerAgent(original, reportPath, agentId);
  validateReview({ root, report: parseJson(bound, reportPath), state, reportPath, artifactPaths: [featureWaiverPath(queuePath)] });
  if (bound !== original) writeBound(root, reportPath, original, bound);
  return { status: 'bound', unchanged: bound === original, report: { path: reportPath, sha256: sha256(bound) } };
}

export async function complete({ root = process.cwd(), queuePath, specId, reportPath, reviewerAgent }) {
  queuePath = relativePath(queuePath);
  reportPath = relativePath(reportPath);
  assertNoJournal(root, queuePath);
  const state = readQueue({ root, queuePath, specId });
  requireValue(state.spec.status === 'in-review' || state.spec.status === 'done', 'Only an in-review spec can move to done');
  // The ID goes into the bytes before the checks, so the accepted hash covers it.
  // They reach disk only after the checks pass. A done spec's report is never rewritten.
  const original = readLocal(root, reportPath);
  const bound = reviewerAgent !== undefined && state.spec.status === 'in-review' ? withReviewerAgent(original, reportPath, reviewerAgent) : original;
  // A done spec's re-check skips the gate-run check: its report was accepted
  // under the gate recorded then, and the accepted-report hash below still binds it.
  const checked = await checkReport({ root, queuePath, specId, reportPath, gateRuns: state.spec.status !== 'done', reportBytes: bound });
  const { report, acceptedReport } = checked;
  if (state.spec.status === 'done') {
    requireValue(state.spec.ownerAcceptance === undefined && state.spec.waiver === undefined, 'Done spec has an owner acceptance or waiver; ordinary completion cannot relabel it as PASS');
    requireValue(canonical(state.spec.acceptedReport) === canonical(acceptedReport), 'Done spec already has a different accepted report; it cannot be silently replaced');
    return { status: 'done', unchanged: true, acceptedReport, implementationRevision: report.subject.implementationRevision };
  }
  requireValue(state.spec.acceptedReport === undefined && state.spec.ownerAcceptance === undefined && state.spec.waiver === undefined, 'In-review spec already has completion metadata; reconcile its status before retrying');
  if (bound !== original) writeBound(root, reportPath, original, bound);
  try {
    await writeCompletion({
      root, queuePath, specId, state, metadataKey: 'acceptedReport', metadata: acceptedReport,
      stableFiles: [{ path: reportPath, sha256: acceptedReport.sha256, label: 'Report' }],
      validate: currentState => validatePassingReport(root, report, currentState, reportPath),
    });
  } catch (error) {
    // With no journal left, both status files are as they were, so the report goes back too.
    if (bound !== original && !existsSync(localPath(root, journalPath(queuePath), true)) && sha256(readLocal(root, reportPath)) === acceptedReport.sha256) replaceFile(root, reportPath, original);
    throw error;
  }
  return { status: 'done', unchanged: false, acceptedReport, implementationRevision: report.subject.implementationRevision };
}

/**
 * Move a todo spec whose dependencies are done to in-review: both status
 * surfaces in one journaled write, plus a `submitted` record that subject
 * bindings leave out, like status. An in-review spec is left unchanged. A
 * criterion with no [AC:id] test is returned as a warning, never a refusal.
 * Every refusal carries exitCode 2. A folder with no Git commit stops first,
 * with exitCode 1 and the spec left as it is: review needs a commit.
 */
export async function submit({ root = process.cwd(), queuePath, specId }) {
  if (!gitState(root).commit) throw new Error(noGitCommit('submit'));
  try {
    queuePath = relativePath(queuePath);
    assertNoJournal(root, queuePath);
    const state = readQueue({ root, queuePath, specId });
    // A repeated submit still names every accepted spec that needs repair, so an interrupted agent sees it again.
    if (state.spec.status === 'in-review') return { status: 'in-review', unchanged: true, untraced: [], acceptedInputsChanged: acceptedInputsChanged({ root, queuePath, queue: state.queue, except: specId }) };
    requireValue(state.spec.status === 'todo', `Spec ${specId} is done; submit moves only a todo spec to in-review`);
    const requireDependencies = current => {
      const unmet = current.spec.depends_on.filter(id => current.queue.specs.find(spec => spec.id === id).status !== 'done');
      requireValue(unmet.length === 0, `Spec ${specId} depends on spec ${unmet.join(', spec ')}, which is not done`);
    };
    requireDependencies(state);
    const { traceSpec } = await import('./trace.mjs');
    const { untraced } = traceSpec({ root, queuePath, specId });
    await writeCompletion({
      root, queuePath, specId, state, status: 'in-review', metadataKey: 'submitted', metadata: { at: new Date().toISOString() },
      stableFiles: [], validate: requireDependencies,
    });
    // A report, not a refusal: what changed since the claim's base that no accepted spec owns.
    const changed = changedSinceBase(root, state.queue.feature);
    const owned = new Set(state.queue.specs.filter(spec => spec.status === 'done').flatMap(spec => spec.verification.inputs.map(input => relativePath(input.path))));
    return { status: 'in-review', unchanged: false, untraced, acceptedInputsChanged: acceptedInputsChanged({ root, queuePath, queue: state.queue, except: specId }),
      ...(changed ? { changed: changed.filter(file => !owned.has(file)) } : {}) };
  } catch (error) { throw refused(error); }
}

/** What to tell the user when Git ignores this feature's test receipts (a common `*.log` rule), or null. */
function ignoredReceipts(root, queuePath) {
  const folder = path.posix.dirname(path.posix.dirname(relativePath(queuePath)));
  const found = ignoreRule(root, `${folder}/receipts/spec.log`);
  if (!found) return null;
  const start = `Git ignores this feature's test receipts (${found.rule}), so a commit leaves them out and the close stops later.`;
  // A rule for the whole folder cannot be undone file by file.
  if (ignoreRule(root, `${folder}/receipts/spec`)) return `${start} Change that rule so Git keeps ${folder}/.`;
  const { features, archive } = workPaths(root);
  return `${start} Add these two lines at the end of the project's .gitignore, then commit the receipts with the spec:\n!${features}/**/*.log\n!${archive}/**/*.log`;
}

/**
 * The one reader of a done spec's accepted report, for submit, reopen, status and the gate.
 * `state` is `none` (no accepted report), `missing` (absent or not JSON), `changed` (its
 * bytes differ from the digest recorded at acceptance) or `ok` with the parsed `report`.
 */
export function readAcceptedReport({ root, spec }) {
  if (!isObject(spec.acceptedReport)) return { state: 'none' };
  const file = spec.acceptedReport.path;
  let bytes, report;
  try { bytes = readLocal(root, relativePath(file)); report = parseJson(bytes, file); } catch { return { state: 'missing', path: file }; }
  if (isSha256(spec.acceptedReport.sha256) && !sameDigest(bytes, spec.acceptedReport.sha256)) return { state: 'changed', path: file };
  return { state: 'ok', path: file, report };
}

/** The accepted report path of a done PASS spec when that file is missing or unreadable, else null. */
export function missingAcceptedReport({ root, spec }) {
  if (spec.status !== 'done') return null;
  return readAcceptedReport({ root, spec }).state === 'missing' ? spec.acceptedReport.path : null;
}

/** The code, check and fixture inputs of a done spec's accepted report whose
 * bytes differ now. Requirements are left out: archive and review own them. */
export function changedAcceptedInputs({ root, spec }) {
  if (spec.status !== 'done') return [];
  const { state, report } = readAcceptedReport({ root, spec });
  if (state !== 'ok') return [];
  const inputs = Array.isArray(report?.subject?.inputs) ? report.subject.inputs : [];
  return inputs.filter(input => isObject(input) && ['code', 'check', 'fixture'].includes(input.kind) && isSha256(input.sha256)).filter(input => {
    const file = localPath(root, relativePath(input.path), true);
    if (input.normalization === 'absent') return existsSync(file);
    if (input.normalization !== undefined && input.normalization !== 'none') return false;
    return !existsSync(file) || !sameDigest(readFileSync(file), input.sha256);
  }).map(input => input.path);
}

/** Every other done spec whose accepted code, check or fixture input changed, or whose accepted report is missing or changed. */
export function acceptedInputsChanged({ root, queuePath, queue, except }) {
  return queue.specs.filter(spec => spec.id !== except).flatMap(spec => {
    const missing = missingAcceptedReport({ root, spec });
    if (missing !== null) return [{ specId: spec.id, paths: [], reportMissing: missing, next: `git checkout HEAD -- ${missing}` }];
    const read = spec.status === 'done' ? readAcceptedReport({ root, spec }) : { state: 'none' };
    // An edited report is not restored blindly: compare it with Git first, then restore the accepted bytes or ask the user.
    if (read.state === 'changed') return [{ specId: spec.id, paths: [], reportChanged: read.path, next: `git diff HEAD -- ${read.path}` }];
    const paths = changedAcceptedInputs({ root, spec });
    return paths.length ? [{ specId: spec.id, paths, next: `node .joycraft/runtime/completion.mjs reopen --queue ${queuePath} --spec ${spec.id} --reason <why it changed>` }] : [];
  });
}

/**
 * Move a done spec back to in-review when a bound code, check or fixture input
 * changed after its PASS acceptance. The accepted report stays on record in
 * `reopened`; the next review starts a fresh round count and is accepted with
 * finalize-review as usual. Every refusal carries exitCode 2.
 */
export async function reopen({ root = process.cwd(), queuePath, specId, reason }) {
  try {
    queuePath = relativePath(queuePath);
    assertNoJournal(root, queuePath);
    requireValue(nonempty(reason), 'Reopen needs --reason: what changed and why');
    const state = readQueue({ root, queuePath, specId });
    requireValue(state.spec.status === 'done', `Spec ${specId} is ${state.spec.status}; reopen moves only a done spec back to in-review`);
    requireValue(isObject(state.spec.acceptedReport), `Spec ${specId} was accepted by an owner acceptance or waiver, not a PASS review; reopen does not apply`);
    const missing = missingAcceptedReport({ root, spec: state.spec });
    requireValue(missing === null, `Accepted report ${missing} of spec ${specId} is missing or unreadable, so its inputs cannot be compared; restore it from Git (git checkout HEAD -- ${missing}) before reopen`);
    const read = readAcceptedReport({ root, spec: state.spec });
    requireValue(read.state !== 'changed', `Accepted report ${read.path} of spec ${specId} changed since its acceptance, so its inputs cannot be trusted; compare it with Git (git diff HEAD -- ${read.path}), restore the accepted bytes if the edit was not meant, or stop and tell the user, before reopen`);
    const changed = changedAcceptedInputs({ root, spec: state.spec });
    requireValue(changed.length > 0, `No code, check or fixture input of spec ${specId} changed since its acceptance; nothing to review again`);
    const entry = { at: new Date().toISOString(), reason, report: state.spec.acceptedReport, changed };
    await writeCompletion({
      root, queuePath, specId, state, status: 'in-review', metadataKey: 'reopened', metadata: [...(state.spec.reopened ?? []), entry],
      remove: ['acceptedReport'], stableFiles: [], validate: () => {},
    });
    return { status: 'in-review', reopened: entry };
  } catch (error) { throw refused(error); }
}

/**
 * The native host attests the instruction text before this helper runs.  Local
 * JSON cannot authenticate that a human said it, so this validates only the
 * scoped binding and deliberately never treats the text as cryptographic proof.
 */
export function validateOwnerAcceptance({ decision, decisionPath, state, report, reportPath, reportBytes, legacy = false }) {
  if (legacy) {
    // A record marked legacy reads only a legacy decision that names this spec; it has no review.
    validateLegacyDecision(decision, Array.isArray(decision?.specs) ? decision.specs : [], state.queuePath);
    requireValue(decision.specs.includes(state.spec.id), `Legacy acceptance ${decisionPath} does not name spec ${state.spec.id}`);
    return;
  }
  decisionPath = relativePath(decisionPath);
  reportPath = relativePath(reportPath);
  requireValue(isObject(decision) && decision.schemaVersion === 1 && decision.kind === 'owner-acceptance', 'Owner acceptance needs schemaVersion 1 and kind owner-acceptance');
  requireValue(Object.keys(decision).every(key => ['schemaVersion', 'kind', 'queuePath', 'specId', 'subjectIdentity', 'review', 'instruction', 'limitations', 'createdAt'].includes(key)), 'Owner acceptance has unknown fields');
  requireValue(decision.queuePath === state.queuePath && decision.specId === state.spec.id, 'Owner acceptance does not match this queue/spec');
  requireValue(isObject(decision.review) && relativePath(decision.review.path) === reportPath && isSha256(decision.review.sha256), 'Owner acceptance review receipt must name this report and have a SHA-256 digest');
  requireValue(decisionPath !== state.queuePath && decisionPath !== state.specPath && decisionPath !== reportPath, 'Owner acceptance decision must be separate from queue, spec and review report');
  requireValue(!report.subject.inputs.some(input => input.path === decisionPath), 'Owner acceptance decision cannot be a verification input');
  requireValue(nonempty(decision.instruction), 'Owner acceptance needs the exact nonempty human instruction');
  requireValue(Array.isArray(decision.limitations) && decision.limitations.length > 0 && decision.limitations.every(nonempty), 'Owner acceptance needs one or more nonempty limitations');
  requireValue(nonempty(decision.createdAt) && Number.isFinite(Date.parse(decision.createdAt)), 'Owner acceptance needs a valid createdAt timestamp');
  requireValue(decision.subjectIdentity === report.subject.identity, 'Owner acceptance subject identity does not match the review');
  requireValue(sha256(reportBytes) === decision.review.sha256, 'Owner acceptance references a missing or changed review report');
  requireValue(report.verdict === 'FAIL' || report.verdict === 'UNVERIFIED', 'Owner acceptance is only for a FAIL or UNVERIFIED review; PASS must use ordinary completion');
}

async function ownerEvidenceErrors(report, criteria) {
  // Evidence remains diagnostic here. An owner exception must make the failed
  // checks visible, but cannot convert their result into a passing condition.
  try {
    const { validateEvidence } = await import('./evidence.mjs');
    if (typeof validateEvidence !== 'function') return ['Evidence validator is unavailable'];
    const result = validateEvidence(report, criteria);
    return Array.isArray(result?.errors) ? result.errors : ['Evidence validator returned an invalid result'];
  } catch (error) {
    return [`Evidence validator is unavailable: ${error.message}`];
  }
}

export async function acceptOwner({ root = process.cwd(), queuePath, specId, decisionPath }) {
  queuePath = relativePath(queuePath);
  decisionPath = relativePath(decisionPath);
  assertNoJournal(root, queuePath);
  const state = readQueue({ root, queuePath, specId });
  requireValue(state.spec.status === 'in-review' || state.spec.status === 'done', 'Only an in-review spec can move to done');
  const decisionBytes = readLocal(root, decisionPath);
  const decision = parseJson(decisionBytes, decisionPath);
  requireValue(isObject(decision.review) && nonempty(decision.review.path), 'Owner acceptance needs a review receipt');
  const reportPath = relativePath(decision.review.path);
  const reportBytes = readLocal(root, reportPath);
  const report = parseJson(reportBytes, reportPath);
  validateReview({ root, report, state, reportPath, artifactPaths: [decisionPath] });
  validateOwnerAcceptance({ root, decision, decisionPath, state, report, reportPath, reportBytes });
  const evidenceErrors = await ownerEvidenceErrors(report, state.spec.verification.criteria);
  const ownerAcceptance = { path: decisionPath, sha256: sha256(decisionBytes) };
  if (state.spec.status === 'done') {
    requireValue(state.spec.acceptedReport === undefined && state.spec.waiver === undefined, 'Done spec has an accepted PASS report or waiver; owner acceptance cannot replace it');
    requireValue(canonical(state.spec.ownerAcceptance) === canonical(ownerAcceptance), 'Done spec already has a different owner acceptance; it cannot be silently replaced');
    return { status: 'done', unchanged: true, ownerAcceptance, verdict: report.verdict, unresolved: report.unresolved, evidenceErrors, limitations: decision.limitations, implementationRevision: report.subject.implementationRevision };
  }
  requireValue(state.spec.acceptedReport === undefined && state.spec.ownerAcceptance === undefined && state.spec.waiver === undefined, 'In-review spec already has completion metadata; reconcile its status before retrying');
  await writeCompletion({
    root, queuePath, specId, state, metadataKey: 'ownerAcceptance', metadata: ownerAcceptance,
    stableFiles: [
      { path: reportPath, sha256: decision.review.sha256, label: 'Review report' },
      { path: decisionPath, sha256: ownerAcceptance.sha256, label: 'Owner acceptance decision' },
    ],
    validate: currentState => {
      validateReview({ root, report, state: currentState, reportPath, artifactPaths: [decisionPath] });
      validateOwnerAcceptance({ root, decision, decisionPath, state: currentState, report, reportPath, reportBytes });
    },
  });
  return { status: 'done', unchanged: false, ownerAcceptance, verdict: report.verdict, unresolved: report.unresolved, evidenceErrors, limitations: decision.limitations, implementationRevision: report.subject.implementationRevision };
}

const legacyFields = ['schemaVersion', 'kind', 'queuePath', 'statement', 'statedAt', 'specs', 'reason'];
const idList = ids => [...ids].sort((left, right) => left - right).join(',');

/**
 * A legacy decision holds the owner's own words accepting specs that were done
 * before the gates, as they are. It names no review. Like owner acceptance,
 * local JSON cannot prove a human said them; this validates only the record.
 */
export function validateLegacyDecision(decision, specIds, queuePath) {
  requireValue(isObject(decision) && decision.schemaVersion === 1 && decision.kind === 'legacy', 'Legacy acceptance needs schemaVersion 1 and kind legacy');
  requireValue(decision.review === undefined, 'A legacy acceptance has no review field; a reviewed spec uses accept-owner without --legacy');
  requireValue(Object.keys(decision).every(key => legacyFields.includes(key)), `Legacy acceptance has unknown fields; it has only ${legacyFields.join(', ')}`);
  requireValue(nonempty(decision.queuePath) && relativePath(decision.queuePath) === relativePath(queuePath), `Legacy acceptance is for another queue (${decision.queuePath}); it must name ${queuePath}`);
  requireValue(nonempty(decision.statement), "Legacy acceptance needs the owner's own words in statement");
  requireValue(nonempty(decision.statedAt) && Number.isFinite(Date.parse(decision.statedAt)), 'Legacy acceptance needs a valid statedAt date');
  requireValue(nonempty(decision.reason), 'Legacy acceptance needs a reason');
  requireValue(Array.isArray(decision.specs) && decision.specs.length > 0 && decision.specs.every(Number.isSafeInteger) && new Set(decision.specs).size === decision.specs.length, 'Legacy acceptance specs must be distinct spec ids');
  requireValue(idList(decision.specs) === idList(specIds), `Legacy acceptance specs (${idList(decision.specs)}) must equal the --spec ids (${idList(specIds)})`);
}

/**
 * Accept specs that are done in queue and frontmatter with no acceptance, as
 * they are, on the owner's own words. All or nothing: any other spec refuses
 * with exit 2 before a write. The same decision again changes nothing.
 */
export async function acceptLegacy({ root = process.cwd(), queuePath, specIds, decisionPath }) {
  try {
    queuePath = relativePath(queuePath);
    decisionPath = relativePath(decisionPath);
    requireValue(specIds.length > 0 && new Set(specIds).size === specIds.length, 'Name each spec once');
    assertNoJournal(root, queuePath);
    const decisionBytes = readLocal(root, decisionPath);
    validateLegacyDecision(parseJson(decisionBytes, decisionPath), specIds, queuePath);
    const { gitIgnored } = await import('./evidence.mjs');
    requireValue(!gitIgnored(root, decisionPath), `Git ignores the legacy decision ${decisionPath}; put it in the feature folder beside the queue and commit it`);
    const ownerAcceptance = { path: decisionPath, sha256: sha256(decisionBytes), legacy: true };
    // Returns the ids that still need the record; refuses any spec that cannot take it.
    const pending = () => specIds.filter(id => {
      const { spec, specPath, queue } = readQueue({ root, queuePath, specId: id, criteria: false });
      requireValue(spec.status === 'done', `Spec ${id} is ${spec.status}; legacy acceptance is only for a spec that is done with no acceptance`);
      requireValue(spec.submitted === undefined && visibleReports({ root, queuePath, specId: id }).length === 0, `Spec ${id} went through review; complete it with finalize-review or the normal owner acceptance`);
      requireValue(decisionPath !== queuePath && !queue.specs.some(item => path.posix.join(path.posix.dirname(queuePath), item.file) === decisionPath) && !spec.verification.inputs.some(input => relativePath(input.path) === decisionPath), 'The legacy decision must be its own file, not a queue, spec or verification input');
      if (canonical(spec.ownerAcceptance) === canonical(ownerAcceptance)) return false;
      requireValue(spec.acceptedReport === undefined && spec.ownerAcceptance === undefined && spec.waiver === undefined, `Spec ${id} (${specPath}) already has an accepted report, owner acceptance or waiver; legacy acceptance cannot replace it`);
      return true;
    });
    const todo = pending();
    if (todo.length) {
      await writeCompletion({
        root, queuePath, specId: todo[0], specIds: todo, criteria: false, state: readQueue({ root, queuePath, specId: todo[0], criteria: false }),
        metadataKey: 'ownerAcceptance', metadata: ownerAcceptance,
        stableFiles: [{ path: decisionPath, sha256: ownerAcceptance.sha256, label: 'Legacy decision' }],
        validate: () => { pending(); },
      });
    }
    return { status: 'done', legacy: true, unchanged: todo.length === 0, specs: specIds, ownerAcceptance };
  } catch (error) { throw refused(error); }
}

const waiverCovers = ['no-review', 'tool-break'];

/** The feature folder holds the brief that quotes a waiver and the one waiver file itself. */
function featureBriefPath(queuePath) {
  return path.posix.join(path.posix.dirname(path.posix.dirname(queuePath)), 'brief.md');
}

/** A feature has at most one waiver, at a fixed path beside its brief, so dispatch can find it. */
export function featureWaiverPath(queuePath) {
  return path.posix.join(path.posix.dirname(path.posix.dirname(relativePath(queuePath))), 'waiver.json');
}

/**
 * The feature's waiver file, or null when the feature has none. Dispatch and
 * accept-waiver share this lookup. An unreadable waiver throws, so a broken
 * file never silently allows review or completion.
 */
export function readFeatureWaiver({ root = process.cwd(), queuePath }) {
  const waiverPath = featureWaiverPath(queuePath);
  if (!existsSync(path.join(root, waiverPath))) return null;
  const bytes = readLocal(root, waiverPath);
  return { path: waiverPath, bytes, waiver: parseJson(bytes, waiverPath) };
}

/**
 * Decision block-review-dispatch: "skip review" means review never runs. A
 * reviewer cannot be dispatched for a spec whose feature waiver covers
 * no-review, so no FAIL review can exist for a spec that no-review completes.
 */
export function assertReviewAllowed({ root = process.cwd(), queuePath }) {
  let found;
  try { found = readFeatureWaiver({ root, queuePath }); }
  catch (error) { throw new Error(`Reviewer dispatch refused: the feature waiver ${featureWaiverPath(queuePath)} is unreadable (${error.message}); fix or remove it first`); }
  if (found === null) return;
  const covers = found.waiver?.covers;
  requireValue(Array.isArray(covers), `Reviewer dispatch refused: the feature waiver ${found.path} has no covers list; fix or remove it first`);
  requireValue(!covers.includes('no-review'), `Reviewer dispatch refused: the feature waiver ${found.path} covers no-review, so review never runs for this queue. Complete with accept-waiver, or remove no-review from the waiver before any review`);
}

/**
 * A FeatureWaiver is the user's own words, given in one feature's interview and
 * recorded in a clarified brief decision. Like owner acceptance, local JSON
 * cannot prove a human said them; this validates only the record and its
 * bindings. `checkSource: false` skips the brief checks for historical
 * (archive) reads.
 */
export function validateWaiver({ root = process.cwd(), waiver, waiverPath, state, checkSource = true }) {
  waiverPath = relativePath(waiverPath);
  requireValue(isObject(waiver) && waiver.schemaVersion === 1 && waiver.kind === 'feature-waiver', 'Feature waiver needs schemaVersion 1 and kind feature-waiver');
  requireValue(Object.keys(waiver).every(key => ['schemaVersion', 'kind', 'queuePath', 'covers', 'instruction', 'decision', 'source', 'createdAt'].includes(key)), 'Feature waiver has unknown fields');
  requireValue(nonempty(waiver.queuePath) && relativePath(waiver.queuePath) === state.queuePath, `Feature waiver is for another queue (${waiver.queuePath}); a waiver covers only its own feature's queue`);
  requireValue(waiverPath === featureWaiverPath(state.queuePath), `Feature waiver must be the feature's one waiver file: ${featureWaiverPath(state.queuePath)}`);
  requireValue(Array.isArray(waiver.covers) && waiver.covers.length > 0 && waiver.covers.every(item => waiverCovers.includes(item)) && new Set(waiver.covers).size === waiver.covers.length, `Feature waiver covers must be a nonempty subset of ${waiverCovers.join(', ')}`);
  requireValue(nonempty(waiver.instruction), "Feature waiver needs the user's exact nonempty instruction");
  requireValue(nonempty(waiver.decision) && /^[A-Za-z0-9_-]{1,100}$/.test(waiver.decision), 'Feature waiver needs the id of the brief decision that holds the user\'s words');
  requireValue(nonempty(waiver.createdAt) && Number.isFinite(Date.parse(waiver.createdAt)), 'Feature waiver needs a valid createdAt timestamp');
  requireValue(isObject(waiver.source) && nonempty(waiver.source.path) && isSha256(waiver.source.sha256), 'Feature waiver source must be a receipt of the brief with a SHA-256 digest');
  const sourcePath = relativePath(waiver.source.path);
  requireValue(sourcePath === featureBriefPath(state.queuePath), `Feature waiver source must be this feature's brief: ${featureBriefPath(state.queuePath)}`);
  requireValue(waiverPath !== state.queuePath && waiverPath !== state.specPath && waiverPath !== sourcePath, 'Feature waiver must be separate from queue, spec and brief');
  requireValue(!state.spec.verification.inputs.some(input => relativePath(input.path) === waiverPath), 'Feature waiver cannot be a verification input');
  if (checkSource) {
    const briefBytes = readLocal(root, sourcePath);
    requireValue(sha256(briefBytes) === waiver.source.sha256, `Feature waiver source hash does not match ${sourcePath}`);
    assertDecisionQuotes(briefBytes, sourcePath, waiver);
  }
}

const words = text => text.trim().split(/\s+/).filter(Boolean);

/**
 * The named decision must exist once in the brief, be settled (clarified or
 * assigned, with an answer), and hold the instruction as a run of whole words
 * of its note or answer. Whitespace, including line wraps, is normalized.
 */
function assertDecisionQuotes(briefBytes, sourcePath, waiver) {
  const records = briefDecisionRecords(briefBytes, sourcePath).filter(record => isObject(record) && record.id === waiver.decision);
  requireValue(records.length === 1, `Feature waiver decision ${waiver.decision} is missing or ambiguous in ${sourcePath}`);
  const [decision] = records;
  const answered = typeof decision.answer === 'string' ? nonempty(decision.answer) : decision.answer !== null && decision.answer !== undefined;
  requireValue(['clarified', 'assigned'].includes(decision.status) && answered, `Feature waiver decision ${waiver.decision} is not answered in ${sourcePath}`);
  const quote = words(waiver.instruction);
  requireValue(quote.length >= 3, 'Feature waiver instruction must be at least three of the user\'s words');
  const holds = text => {
    if (typeof text !== 'string') return false;
    const spoken = words(text);
    for (let start = 0; start + quote.length <= spoken.length; start++) if (quote.every((word, index) => spoken[start + index] === word)) return true;
    return false;
  };
  requireValue(holds(decision.note) || holds(decision.answer), `Feature waiver instruction must appear as whole words in the note or answer of decision ${waiver.decision} in ${sourcePath}`);
}

const isFailing = report => report.verdict === 'FAIL' || (Array.isArray(report.flows) && report.flows.some(flow => Array.isArray(flow?.observations) && flow.observations.some(observation => observation?.result === 'FAIL')));

/**
 * Every review report the runtime can see for this queue/spec: the dispatch
 * report destination beside the queue, the rest of the feature folder, and
 * local packets. Matching is by subject.queuePath and subject.specId.
 */
export function visibleReports({ root = process.cwd(), queuePath, specId }) {
  queuePath = relativePath(queuePath);
  const found = [];
  const scan = relative => {
    const directory = path.join(root, relativePath(relative));
    if (!existsSync(directory) || !lstatSync(directory).isDirectory()) return;
    for (const name of readdirSync(directory).sort()) {
      const child = path.posix.join(relative, name);
      const stat = lstatSync(path.join(directory, name));
      if (stat.isDirectory()) scan(child);
      else if (stat.isFile() && name.endsWith('.json') && child !== queuePath) {
        let value;
        try { value = JSON.parse(readFileSync(path.join(directory, name), 'utf8')); } catch { continue; }
        if (isObject(value) && 'verdict' in value && isObject(value.subject) && value.subject.queuePath === queuePath && value.subject.specId === specId) found.push({ path: child, report: value });
      }
    }
  };
  scan(path.posix.dirname(path.posix.dirname(queuePath)));
  scan('.joycraft/local/packets');
  return found;
}

/**
 * Extra guard only. The enforcement is reviewer dispatch refusing a no-review
 * queue (assertReviewAllowed), so no review should exist. A report found in the
 * usual folders still refuses: no-review needs none, and a FAIL never passes.
 */
function assertNoReviewBypass({ root, queuePath, specId, report }) {
  const seen = visibleReports({ root, queuePath, specId });
  const failing = seen.filter(item => isFailing(item.report) && (report === undefined || item.report.subject.identity === report.subject.identity));
  requireValue(failing.length === 0, `A waiver never covers a FAIL: a FAIL review exists for this spec (${failing.map(item => item.path).join(', ')})`);
  if (report === undefined) requireValue(seen.length === 0, `A review report exists for this spec (${seen.map(item => item.path).join(', ')}); no-review cannot skip it. Pass --report so the tool-break and FAIL rules apply`);
}

/** Fail closed on any FAIL, then allow only an UNVERIFIED report whose gaps are all tool breaks. */
export function validateWaivedReport({ waiver, report }) {
  const observations = report.flows.flatMap(flow => flow.observations);
  const failed = observations.filter(observation => observation.result === 'FAIL').length;
  requireValue(report.verdict !== 'FAIL' && failed === 0, `A waiver never covers a FAIL: the report ${report.verdict === 'FAIL' ? 'verdict is FAIL' : `has ${failed} FAIL observation(s)`}`);
  requireValue(report.verdict === 'UNVERIFIED', 'A waived report must be UNVERIFIED; a PASS report uses ordinary completion');
  requireValue(waiver.covers.includes('tool-break'), 'Feature waiver does not cover tool-break, so it cannot complete a reviewed UNVERIFIED spec');
  const uncaused = observations.filter(observation => observation.result !== 'PASS' && observation.cause !== 'tool-break').length;
  requireValue(uncaused === 0, `Feature waiver covers only tool breaks: ${uncaused} non-PASS observation(s) lack cause: 'tool-break'`);
}

/**
 * Complete an in-review spec under its feature's waiver. Without a report the
 * waiver must cover no-review. With a report it must be current, independent,
 * UNVERIFIED and gap-free except for tool breaks; it keeps its real verdict.
 */
export async function acceptWaiver({ root = process.cwd(), queuePath, specId, waiverPath, reportPath }) {
  queuePath = relativePath(queuePath);
  waiverPath = relativePath(waiverPath);
  assertNoJournal(root, queuePath);
  const state = readQueue({ root, queuePath, specId });
  requireValue(state.spec.status === 'in-review' || state.spec.status === 'done', 'Only an in-review spec can move to done');
  requireValue(waiverPath === featureWaiverPath(queuePath), `Feature waiver must be the feature's one waiver file: ${featureWaiverPath(queuePath)}`);
  const found = readFeatureWaiver({ root, queuePath });
  requireValue(found !== null, `Feature waiver not found: ${waiverPath}`);
  const { bytes: waiverBytes, waiver } = found;
  validateWaiver({ root, waiver, waiverPath, state });
  let report, reportBytes, evidenceErrors = [];
  if (reportPath !== undefined) {
    reportPath = relativePath(reportPath);
    requireValue(reportPath !== waiverPath, 'Review report must be separate from the waiver');
    reportBytes = readLocal(root, reportPath);
    report = parseJson(reportBytes, reportPath);
    validateReview({ root, report, state, reportPath, artifactPaths: [waiverPath] });
    validateWaivedReport({ waiver, report });
    evidenceErrors = await ownerEvidenceErrors(report, state.spec.verification.criteria);
  } else requireValue(waiver.covers.includes('no-review'), 'Feature waiver does not cover no-review; supply the current UNVERIFIED report for a tool-break waiver');
  assertNoReviewBypass({ root, queuePath, specId, report });
  const receipt = { path: waiverPath, sha256: sha256(waiverBytes), ...(report ? { review: { path: reportPath, sha256: sha256(reportBytes) } } : {}) };
  const result = { status: 'done', waiver: receipt, covers: waiver.covers, instruction: waiver.instruction, ...(report ? { verdict: report.verdict, unresolved: report.unresolved, evidenceErrors, implementationRevision: report.subject.implementationRevision } : { verdict: null }) };
  if (state.spec.status === 'done') {
    requireValue(state.spec.acceptedReport === undefined && state.spec.ownerAcceptance === undefined, 'Done spec has an accepted report or owner acceptance; a waiver cannot replace it');
    requireValue(canonical(state.spec.waiver) === canonical(receipt), 'Done spec already has a different waiver; it cannot be silently replaced');
    return { ...result, unchanged: true };
  }
  requireValue(state.spec.acceptedReport === undefined && state.spec.ownerAcceptance === undefined && state.spec.waiver === undefined, 'In-review spec already has completion metadata; reconcile its status before retrying');
  await writeCompletion({
    root, queuePath, specId, state, metadataKey: 'waiver', metadata: receipt,
    stableFiles: [
      { path: waiverPath, sha256: receipt.sha256, label: 'Feature waiver' },
      { path: relativePath(waiver.source.path), sha256: waiver.source.sha256, label: 'Waiver source brief' },
      ...(report ? [{ path: reportPath, sha256: sha256(reportBytes), label: 'Review report' }] : []),
    ],
    validate: currentState => {
      validateWaiver({ root, waiver, waiverPath, state: currentState });
      assertNoReviewBypass({ root, queuePath, specId, report });
      if (report) {
        validateReview({ root, report, state: currentState, reportPath, artifactPaths: [waiverPath] });
        validateWaivedReport({ waiver, report });
      }
    },
  });
  return { ...result, unchanged: false };
}

function argumentsFor(argv) {
  const [command, ...all] = argv;
  const json = all.includes('--json');
  const rest = all.filter(arg => arg !== '--json');
  const legacy = command === 'accept-owner' && rest.includes('--legacy');
  const args = legacy ? rest.filter(arg => arg !== '--legacy') : rest;
  requireValue(args.length === rest.length - (legacy ? 1 : 0), 'Invalid or duplicate argument: --legacy');
  requireValue(['snapshot', 'scope', 'submit', 'reopen', 'complete', 'finalize-review', 'bind-reviewer', 'accept-owner', 'accept-waiver', 'recover'].includes(command), 'Usage: completion.mjs scope|submit --queue <path> --spec <id> [--json] | reopen --queue <path> --spec <id> --reason <text> | snapshot --queue <path> --spec <id> --out <subject.json> | complete|finalize-review --queue <path> --spec <id> --report <report.json> [--reviewer-agent <id>] [--json] | bind-reviewer --queue <path> --spec <id> --report <report.json> --reviewer-agent <id> | accept-owner --queue <path> --spec <id> --decision <decision.json> | accept-owner --legacy --queue <path> --spec <id>[,<id>...] --decision <decision.json> | accept-waiver --queue <path> --spec <id> --waiver <waiver.json> [--report <report.json>] | recover --queue <path>');
  const flags = {};
  for (let i = 0; i < args.length; i += 2) {
    requireValue(['--queue', '--spec', '--out', '--report', '--decision', '--waiver', '--reason', '--reviewer-agent'].includes(args[i]) && nonempty(args[i + 1]) && flags[args[i]] === undefined, `Invalid or duplicate argument: ${args[i]}`);
    flags[args[i]] = args[i + 1];
  }
  const expected = command === 'recover' ? ['--queue'] : command === 'scope' || command === 'submit' ? ['--queue', '--spec'] : ['--queue', '--spec', command === 'snapshot' ? '--out' : command === 'reopen' ? '--reason' : command === 'accept-owner' ? '--decision' : command === 'accept-waiver' ? '--waiver' : '--report', ...(command === 'bind-reviewer' ? ['--reviewer-agent'] : [])];
  const optional = command === 'accept-waiver' ? ['--report'] : command === 'complete' || command === 'finalize-review' ? ['--reviewer-agent'] : [];
  requireValue(expected.every(flag => flags[flag] !== undefined) && Object.keys(flags).every(flag => expected.includes(flag) || optional.includes(flag)), `Missing or unexpected arguments for ${command}`);
  const id = /^(?:0|[1-9]\d*)$/;
  if (legacy) { if (!flags['--spec'].split(',').every(item => id.test(item) && Number.isSafeInteger(Number(item)))) throw refused(new Error('Spec IDs must be nonnegative integers separated by commas')); }
  else if (command !== 'recover') requireValue(id.test(flags['--spec']) && Number.isSafeInteger(Number(flags['--spec'])), 'Spec ID must be a nonnegative integer');
  return { command, flags, legacy, json };
}

export async function main(argv = process.argv.slice(2)) {
  const { command, flags, legacy, json } = argumentsFor(argv);
  const root = process.cwd();
  const queuePath = flags['--queue'];
  let result;
  if (command === 'snapshot') {
    assertNoJournal(root, queuePath);
    result = snapshot({ root, queuePath, specId: Number(flags['--spec']) });
    const outPath = relativePath(flags['--out']);
    requireWritable(root, outPath, 'Use another --out path. ');
    requireValue(!result.inputs.some(input => input.path === outPath), 'Snapshot output cannot replace a verification input');
    const out = localPath(root, outPath, true);
    mkdirSync(path.dirname(out), { recursive: true });
    saveExclusive(out, `${JSON.stringify(result, null, 2)}\n`);
  } else if (command === 'scope') {
    assertNoJournal(root, queuePath);
    const current = snapshot({ root, queuePath, specId: Number(flags['--spec']) });
    result = { queuePath: current.queuePath, specId: current.specId, changeScope: current.binding?.changeScope ?? null };
  } else if (command === 'submit') {
    result = await submit({ root, queuePath, specId: Number(flags['--spec']) });
    const receipts = ignoredReceipts(root, queuePath);
    if (receipts) process.stderr.write(`Warning: ${receipts}\n`);
    for (const id of result.untraced) process.stderr.write(`Warning: criterion ${id} has no [AC:${id}] test in the spec's check inputs\n`);
    for (const item of result.acceptedInputsChanged ?? []) if (item.reportMissing) process.stderr.write(`Warning: done spec ${item.specId}'s accepted report ${item.reportMissing} is missing or unreadable; restore it from Git: ${item.next}\n`);
    else if (item.reportChanged) process.stderr.write(`Warning: done spec ${item.specId}'s accepted report ${item.reportChanged} changed since its acceptance; compare it with Git (${item.next}), restore the accepted bytes if the edit was not meant, or stop and tell the user. Do this before any other step.\n`);
    else process.stderr.write(`Warning: done spec ${item.specId}'s accepted input changed: ${item.paths.join(', ')}; its acceptance no longer covers these bytes. Reopen it for a fresh review: ${item.next}\n`);
  } else if (command === 'reopen') {
    result = await reopen({ root, queuePath, specId: Number(flags['--spec']), reason: flags['--reason'] });
  } else if (command === 'recover') result = recover({ root, queuePath });
  else if (command === 'bind-reviewer') result = bindReviewer({ root, queuePath, specId: Number(flags['--spec']), reportPath: flags['--report'], agentId: flags['--reviewer-agent'] });
  else if (command === 'accept-waiver') result = await acceptWaiver({ root, queuePath, specId: Number(flags['--spec']), waiverPath: flags['--waiver'], reportPath: flags['--report'] });
  else if (legacy) result = await acceptLegacy({ root, queuePath, specIds: flags['--spec'].split(',').map(Number), decisionPath: flags['--decision'] });
  else if (command === 'accept-owner') result = await acceptOwner({ root, queuePath, specId: Number(flags['--spec']), decisionPath: flags['--decision'] });
  else result = await complete({ root, queuePath, specId: Number(flags['--spec']), reportPath: flags['--report'], reviewerAgent: flags['--reviewer-agent'] });
  // submit, complete and finalize-review print the short form with the next command; --json prints all of it.
  if (['submit', 'complete', 'finalize-review'].includes(command)) {
    // An accepted spec that needs repair comes before new work.
    const repair = (result.acceptedInputsChanged ?? []).find(item => item.reportMissing || item.reportChanged)?.next;
    const next = repair ?? nextCommand({ root, queuePath, prefer: Number(flags['--spec']) });
    result = { ...result, ready: true, next };
    if (!json) {
      const { status, unchanged, changed, acceptedInputsChanged: reopen, ready } = result;
      process.stdout.write(`${JSON.stringify({ ready, status, unchanged, ...(changed ? { changed } : {}), ...(reopen?.length ? { acceptedInputsChanged: reopen } : {}), next }, null, 2)}\n`);
      return result;
    }
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Completion stopped: ${error.message}\n`); process.exitCode = error.exitCode ?? 1; });
}
