import { isMainModule } from './main.mjs';
import { existsSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { journalPath, readAcceptedReport, validateOwnerAcceptance, visibleReports } from './completion.mjs';
import { defaults, legacyPaths, readConfig, readOnlyRoot, workPaths } from './config.mjs';
import { nextCommand, stillBroken } from './coordinator.mjs';
import { readFooter } from './evidence.mjs';
import { decisionOf, deferredFollowUps, handledBy, readLedger } from './follow-ups.mjs';
import { reviewRoundKey } from './dispatch-start.mjs';
import { briefDecisionRecords, isObject, isSha256, localPath, nonempty, parseJson, readLocal, sameInput, sha256, snapshot, specStatus, subjectIdentity, validateQueue } from './identity.mjs';
import { decide, listWorktrees } from './worktrees.mjs';

// The queue is the status authority; spec frontmatter mirrors it. This report
// shows where the mirror or the working folders have drifted, so a session can
// close them before they read as current knowledge.
const queueName = 'specs/.joycraft-spec-queue.json';

/** A plain file at that name is the project's own business. */
export const isFolder = place => statSync(place, { throwIfNoEntry: false })?.isDirectory() === true;

function queuePaths(root) {
  // A branch cut before the folder move brings its feature back to docs/features: a queue there still counts.
  const homes = new Map();
  for (const featuresHome of [workPaths(root).features, legacyPaths.features]) {
    const home = path.join(root, featuresHome);
    if (isFolder(home) && !homes.has(realpathSync.native(home))) homes.set(realpathSync.native(home), featuresHome);
  }
  return [...homes].flatMap(([home, featuresHome]) => readdirSync(home, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && existsSync(path.join(home, entry.name, queueName)))
    .map(entry => `${featuresHome}/${entry.name}/${queueName}`)).sort();
}

/** Briefs under the features folder with no queue: small jobs not yet closed. Report only; they never change the exit code. */
function openBriefs(root) {
  const featuresHome = workPaths(root).features;
  const home = path.join(root, featuresHome);
  if (!isFolder(home)) return [];
  return readdirSync(home, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !existsSync(path.join(home, entry.name, queueName)))
    .map(entry => ({ folder: `${featuresHome}/${entry.name}`, brief: `${featuresHome}/${entry.name}/brief.md` }))
    .filter(({ brief }) => {
      try { localPath(root, brief); return true; }
      catch { return false; }
    })
    .sort((left, right) => left.folder.localeCompare(right.folder));
}

// A legacy acceptance has no review behind it, so its decision file must still hold the owner's words.
function legacyIntact(root, queuePath, spec) {
  try {
    const bytes = readLocal(root, spec.ownerAcceptance.path);
    if (sha256(bytes) !== spec.ownerAcceptance.sha256) return false;
    validateOwnerAcceptance({ decision: parseJson(bytes, spec.ownerAcceptance.path), decisionPath: spec.ownerAcceptance.path, state: { spec, queuePath }, legacy: true });
    return true;
  } catch { return false; }
}

export const accepted = spec => spec.status === 'done' && (isObject(spec.acceptedReport) || isObject(spec.ownerAcceptance) || isObject(spec.waiver));

function openDecisions(root, brief) {
  const text = readLocal(root, brief).toString('utf8');
  // The shared parser returns [] without complete frontmatter. A truncated header cannot rule out open decisions.
  if (/^\uFEFF?---\r?\n/.test(text) && !/\n---(?:\r?\n|$)/.test(text)) throw new Error('Unclosed brief frontmatter');
  const records = briefDecisionRecords(text, brief);
  if (records.some(record => !nonempty(record?.id) || !nonempty(record?.status))) throw new Error('Missing decision ID or status');
  return records.filter(record => record.status === 'open').map(record => record.id);
}

const findingsOf = (report, cls) => (Array.isArray(report?.findings) ? report.findings : []).filter(finding => isObject(finding) && finding.class === cls);

function question(feature, spec, finding, report) {
  const optional = ['criterion', 'at', ...(finding.class === 'follow-up' ? ['assumption'] : [])].filter(key => nonempty(finding[key]));
  return { feature, specId: spec.id, class: finding.class, id: finding.id, summary: finding.summary, ...Object.fromEntries(optional.map(key => [key, finding[key]])), report };
}

// This is a file comparison, not a new verdict. Preserve accepted follow-ups
// even when an old report has no supported input binding.
function acceptedEvidence({ root, queue, queuePath, spec, unread, handled, linked, recheck }) {
  const { feature } = queue;
  const receipt = spec.acceptedReport;
  const paths = [], unavailable = [];
  // The same reader as submit, reopen and the gate.
  const read = readAcceptedReport({ root, spec });
  const report = read.state === 'ok' ? read.report : undefined;
  if (read.state === 'missing' || read.state === 'changed') {
    unread.push({ feature, specId: spec.id, path: receipt.path, state: read.state, reason: read.state === 'missing'
      ? 'The accepted report is missing or unreadable here, so its follow-ups cannot be listed.'
      : 'The accepted report changed since its acceptance, so its follow-ups cannot be listed.' });
  }
  const subject = report?.subject;
  if (subject?.specId !== spec.id || subject.queuePath !== queuePath || subject.identity !== subjectIdentity(subject)
    || !Array.isArray(subject.inputs) || !subject.inputs.length || !subject.inputs.every(input => nonempty(input?.path) && isSha256(input.sha256))) {
    unavailable.push(receipt.path);
  } else {
    for (const input of subject.inputs) {
      try {
        if (input.normalization === 'absent' && existsSync(localPath(root, input.path, true))) paths.push(input.path);
        else if (!sameInput({ root, queue, specId: spec.id, input })) paths.push(input.path);
      } catch { unavailable.push(input.path); }
    }
  }
  if (paths.length || unavailable.length) {
    recheck.push({ feature, specId: spec.id, paths, unavailable,
      next: 'Inspect the affected claims. Restore missing evidence or rerun their focused checks before relying on the result.' });
  }
  return findingsOf(report, 'follow-up').filter(finding => !handled(spec.id, finding.id)).map(finding => {
    const decision = linked(spec.id, finding.id);
    return { ...question(feature, spec, finding, receipt.path), ...(decision ? { decision } : {}) };
  });
}

/** The decision-needed findings of an in-review spec's current report: the latest
 * visible report whose reviewed inputs (reviewRoundKey) match the current ones. */
function heldDecisions(root, feature, queuePath, spec) {
  const reports = visibleReports({ root, queuePath, specId: spec.id });
  if (!reports.some(item => findingsOf(item.report, 'decision-needed').length)) return [];
  let current;
  try {
    const receipts = reports.flatMap(item => (item.report.flows ?? []).flatMap(flow => (flow?.observations ?? []).flatMap(observation => (observation?.receipts ?? []).map(receipt => receipt?.path))));
    current = reviewRoundKey(snapshot({ root, queuePath, specId: spec.id, artifactPaths: [journalPath(queuePath), ...reports.map(item => item.path), ...receipts.filter(nonempty)] }));
  } catch { return []; }
  const time = item => Date.parse(item.report.createdAt) || 0;
  const latest = reports.filter(item => reviewRoundKey(item.report.subject) === current).sort((left, right) => time(left) - time(right)).at(-1);
  return latest ? findingsOf(latest.report, 'decision-needed').map(finding => question(feature, spec, finding, latest.path)) : [];
}

function worktreeCounts(root) {
  try {
    const { trees } = listWorktrees({ root, sizes: false });
    return {
      owned: trees.filter(tree => tree.owner === 'joycraft' && !tree.missing).length,
      prunable: trees.filter(tree => decide(tree).action === 'remove').length,
      unknown: trees.filter(tree => tree.owner !== 'joycraft' && !tree.kept).length,
    };
  } catch { return null; }
}

/** The `.log` receipts in a feature folder and the receipts its reports cite, each counted once. */
function receiptPaths(root, folder, queuePath, specs) {
  const paths = new Set();
  // A recursive name listing can follow directory symlinks before localPath checks the receipts.
  const collect = relative => {
    let entries;
    try { entries = readdirSync(path.join(root, relative), { withFileTypes: true }); }
    catch { return; } // An inaccessible subfolder cannot contribute load data.
    for (const entry of entries) {
      const child = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) collect(child);
      else if (entry.isFile() && entry.name.endsWith('.log')) paths.add(child);
    }
  };
  collect(folder);
  for (const spec of specs) {
    let reports = [];
    try { reports = visibleReports({ root, queuePath, specId: spec.id }); } catch { /* unreadable reports cite nothing */ }
    for (const { report } of reports) {
      for (const flow of Array.isArray(report.flows) ? report.flows : []) for (const observation of Array.isArray(flow?.observations) ? flow.observations : []) {
        for (const receipt of Array.isArray(observation?.receipts) ? observation.receipts : []) if (nonempty(receipt?.path)) paths.add(path.posix.normalize(receipt.path));
      }
    }
  }
  return [...paths];
}

/** One line when any receipt's footer says its run started above the core count; null otherwise. */
function loadLine(root, receipts) {
  const footers = receipts.map(receipt => { try { return readFooter(localPath(root, receipt)); } catch { return null; } }).filter(Boolean);
  const loaded = footers.filter(footer => footer.loaded === true);
  if (!loaded.length) return null;
  const counts = [...new Set(loaded.map(footer => footer.cores).filter(cores => Number.isInteger(cores) && cores > 0))].sort((a, b) => a - b);
  const list = counts.length < 2 ? counts.join('') : `${counts.slice(0, -1).join(', ')} and ${counts.at(-1)}`;
  return `${loaded.length} of ${footers.length} test runs started above the core count${counts.length ? ` (${list} cores)` : ''}. An overloaded machine makes slow, flaky runs that agents rerun. Cap workers per run with the runner's own flag; see setup.`;
}

/** Report every queue's specs (in paths.features and the 1.x docs/features, or only `queue` when given), drift between queue and frontmatter, features ready to archive,
 * a feature's `load` line when its test runs started loaded, and the questions for the user: follow-ups of accepted reports that follow-ups.json
 * does not record as handled, and decision-needed findings of current reports. `deferred` lists the follow-ups kept for later, each with
 * the assumption the queue took: they are reported, never asked or held. `worktrees: false` skips the worktree listing. */
export function projectStatus({ root = process.cwd(), fix = false, queue: only = null, worktrees = true } = {}) {
  const features = [];
  const drift = [];
  const fixed = [];
  const readyToArchive = [];
  const notReadyToArchive = [];
  const problems = [];
  const questions = [];
  const unreadReports = [];
  const unreadDecisions = [];
  const recheck = [];
  const legacyDecisions = [];
  const deferred = [];
  const named = only === null ? null : path.posix.normalize((path.isAbsolute(only) ? path.relative(root, only) : only).split(path.sep).join('/'));
  for (const queuePath of named === null ? queuePaths(root) : [named]) {
    const folder = path.posix.dirname(path.posix.dirname(queuePath));
    let queue;
    try { queue = parseJson(readLocal(root, queuePath), queuePath); validateQueue(queue, { select: () => false }); }
    catch (error) { problems.push({ queuePath, problem: error.message }); continue; }
    const pendingJournal = existsSync(localPath(root, journalPath(queuePath), true));
    const ledger = readLedger(root, queuePath);
    if (ledger.problem) problems.push({ path: ledger.path, problem: ledger.problem });
    const handled = handledBy(root, queuePath, queue, ledger.entries);
    const linked = decisionOf(root, queuePath, queue, ledger.entries);
    deferred.push(...deferredFollowUps(ledger.entries, queue).map(item => ({ feature: queue.feature, ...item })));
    const specs = queue.specs.map(spec => {
      const specPath = path.posix.join(path.posix.dirname(queuePath), spec.file);
      let frontmatter = null;
      let mirror = null;
      try { mirror = specStatus(readLocal(root, specPath)); frontmatter = mirror.status; }
      catch (error) { problems.push({ specPath, problem: error.message }); }
      const row = { id: spec.id, file: specPath, queue: spec.status, frontmatter };
      if (frontmatter !== null && frontmatter !== spec.status) {
        const readOnly = readOnlyRoot(readConfig(root).paths, specPath, root);
        const fixable = accepted(spec) && !pendingJournal && !readOnly;
        const reason = pendingJournal ? `A completion journal is pending; run node .joycraft/runtime/completion.mjs recover --queue ${queuePath}`
          : readOnly ? `The spec is in ${readOnly}/, a read-only folder (paths.readOnly): only the owner edits it.`
          : fixable ? 'The queue records an accepted completion; the frontmatter lags.'
            : 'Only an accepted done spec is repaired automatically; reconcile this one by hand.';
        if (fix && fixable) {
          writeFileSync(localPath(root, specPath), mirror.replace(spec.status));
          fixed.push({ feature: queue.feature, specId: spec.id, file: specPath, from: frontmatter, to: spec.status });
          row.frontmatter = spec.status;
        } else drift.push({ feature: queue.feature, specId: spec.id, file: specPath, queue: spec.status, frontmatter, fixable, ...(readOnly ? { readOnly } : {}), reason });
      }
      if (spec.status === 'done' && isObject(spec.acceptedReport)) questions.push(...acceptedEvidence({ root, queue, queuePath, spec, unread: unreadReports, handled, linked, recheck }));
      if (spec.status === 'done' && spec.ownerAcceptance?.legacy === true && !legacyIntact(root, queuePath, spec)) {
        legacyDecisions.push({ feature: queue.feature, specId: spec.id, file: specPath, path: spec.ownerAcceptance.path, reason: 'The legacy decision file is missing or changed.' });
      }
      if (spec.status === 'in-review') questions.push(...heldDecisions(root, queue.feature, queuePath, spec));
      return row;
    });
    const load = loadLine(root, receiptPaths(root, folder, queuePath, queue.specs));
    let next = null;
    // Work on a queue that a branch brought back to the old folder stops later on; the move explains the way out.
    if (workPaths(root).features === defaults.paths.features && queuePath.startsWith(`${legacyPaths.features}/`)) next = 'node .joycraft/runtime/layout.mjs move';
    else try { next = nextCommand({ root, queuePath }); } catch { /* an unreadable lease leaves next empty */ }
    const broken = stillBroken(root, queue.feature);
    features.push({ feature: queue.feature, queuePath, pendingJournal, specs, next, ...(load ? { load } : {}), ...(broken.length ? { broken } : {}) });
    if (queue.specs.every(spec => spec.status === 'done')) {
      const brief = `${folder}/brief.md`;
      try {
        const open = openDecisions(root, brief);
        const entry = { feature: queue.feature, folder, openDecisions: open };
        // Ready means the close can archive it: nothing it would stop on is open. Drift that --fix repairs is the close's first step.
        const blockers = [
          ...open.map(id => `open decision ${id}`),
          ...(pendingJournal ? ['a pending completion journal'] : []),
          ...drift.filter(item => item.feature === queue.feature && !item.fixable).map(item => `spec ${item.specId} drift (queue ${item.queue}, frontmatter ${item.frontmatter})`),
          ...unreadReports.filter(item => item.feature === queue.feature).map(item => `spec ${item.specId}'s accepted report ${item.path} is ${item.state === 'changed' ? 'changed' : 'missing or unreadable'}`),
          ...legacyDecisions.filter(item => item.feature === queue.feature).map(item => `spec ${item.specId}'s legacy decision ${item.path} is missing or changed`),
          ...questions.filter(item => item.feature === queue.feature).map(item => `spec ${item.specId} ${item.class} ${item.id} needs the user's answer`),
        ];
        if (blockers.length) notReadyToArchive.push({ ...entry, blockers }); else readyToArchive.push(entry);
      } catch (error) {
        unreadDecisions.push({ feature: queue.feature, path: brief, reason: `Cannot check open decisions: ${error.code ?? error.message}` });
      }
    }
  }
  return { features, drift, fixed, readyToArchive, ...(notReadyToArchive.length ? { notReadyToArchive } : {}), ...(unreadDecisions.length ? { unreadDecisions } : {}), ...(recheck.length ? { recheck } : {}),
    worktrees: worktrees ? worktreeCounts(root) : null, problems, questions, ...(deferred.length ? { deferred } : {}), unreadReports, legacyDecisions, openBriefs: openBriefs(root) };
}

export async function main(argv = process.argv.slice(2)) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--fix') { flags['--fix'] = true; continue; }
    if (['--root', '--queue'].includes(argv[index]) && argv[index + 1] !== undefined && !argv[index + 1].startsWith('--')) { flags[argv[index]] = argv[index + 1]; index += 1; continue; }
    throw new Error('Usage: status.mjs [--root <project>] [--queue <queue-path>] [--fix]');
  }
  const result = projectStatus({ root: path.resolve(flags['--root'] ?? '.'), fix: flags['--fix'] === true, queue: flags['--queue'] ?? null });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.drift.length || result.problems.length || result.legacyDecisions.length) process.exitCode = 2;
  return result;
}

if (isMainModule(import.meta.url)) {
  main().catch(error => { process.stderr.write(`Status stopped: ${error.message}\n`); process.exitCode = 1; });
}
