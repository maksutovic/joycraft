import { isMainModule } from './main.mjs';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireWritable } from './config.mjs';
import { briefDecisionRecords, isObject, localPath, nonempty, parseJson, readLocal, sameDigest } from './identity.mjs';

// A feature's follow-ups.json records how each follow-up of an accepted report
// was handled: fixed by a spec of the same queue, decided by a brief decision,
// dismissed with a reason, or deferred: kept for later with the assumption the
// queue took, so it never holds the queue or edits the brief. Reports never
// change; status reads this file, stops asking about a handled follow-up and
// lists the deferred ones.
export const ledgerName = 'follow-ups.json';
const outcomes = ['fixed', 'decided', 'dismissed', 'deferred'];
// The agent names the risk of each finding it puts off or dismisses. Harmless ones can go;
// security or data-loss findings can be dismissed only as an explicit owner false positive with a substantive reason.
const risks = ['none', 'security', 'data-loss'];
const refusal = message => Object.assign(new Error(message), { refusal: true });
const substantiveReason = value => {
  if (!nonempty(value)) return false;
  const trimmed = value.trim();
  const words = trimmed.split(/\s+/).filter(Boolean);
  const nonSpaceChars = trimmed.replace(/\s+/g, '').length;
  return words.length >= 3 && nonSpaceChars >= 15;
};
const normalizeReason = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
const bundledDismissalReason = value => /\b(?:same (?:logic|reason|rationale|argument|as)|by the same|as above|see (?:above|finding|f\d+)|covered by|per (?:earlier|previous|other) dismissal|same as f\d+)\b/i.test(String(value ?? ''));

/** The feature folder of a queue at <folder>/specs/.joycraft-spec-queue.json. */
export const featureFolderOf = queuePath => path.posix.dirname(path.posix.dirname(queuePath));
export const ledgerPathOf = queuePath => `${featureFolderOf(queuePath)}/${ledgerName}`;

function validEntry(entry) {
  if (!isObject(entry) || !['string', 'number'].includes(typeof entry.spec) || !nonempty(entry.finding) || !outcomes.includes(entry.outcome)) return false;
  if (entry.outcome === 'dismissed') return typeof entry.reason === 'string';
  if (entry.outcome === 'deferred') return typeof entry.assumption === 'string';
  return ['string', 'number'].includes(typeof entry.by) && String(entry.by).trim() !== '';
}

/** The ledger of a queue's feature: { path, entries } (entries empty when the file is absent), or { path, entries: [], problem } when malformed. */
export function readLedger(root, queuePath) {
  const file = ledgerPathOf(queuePath);
  if (!existsSync(localPath(root, file, true))) return { path: file, entries: [] };
  try {
    const ledger = parseJson(readLocal(root, file), file);
    if (!isObject(ledger) || ledger.schemaVersion !== 1 || !Array.isArray(ledger.entries)) throw new Error(`${file} needs { "schemaVersion": 1, "entries": [...] }`);
    const bad = ledger.entries.findIndex(entry => !validEntry(entry));
    if (bad !== -1) throw new Error(`${file} entries[${bad}] needs spec, finding, an outcome of ${outcomes.join(', ')}, and by (or reason when dismissed, assumption when deferred)`);
    return { path: file, entries: ledger.entries };
  } catch (error) {
    return { path: file, entries: [], problem: `${error.message}. Every follow-up stays a question until it is fixed.` };
  }
}

function briefDecisions(root, queuePath) {
  const brief = `${featureFolderOf(queuePath)}/brief.md`;
  try { return existsSync(localPath(root, brief, true)) ? briefDecisionRecords(readLocal(root, brief), brief).filter(isObject) : []; }
  catch { return []; }
}

/** A decision holds the user's answer: shelved or discarded without a word is no answer to a finding. */
const answered = decision => Boolean(decision) && nonempty(decision.status) && !['open', 'assigned'].includes(decision.status) && nonempty(String(decision.answer ?? ''));

/** The brief decision that a finding's latest entry names, or null: { id, answer }, answer null while the user has not answered. */
export function decisionOf(root, queuePath, queue, entries) {
  const decisions = briefDecisions(root, queuePath);
  return (specId, findingId) => {
    const entry = entries.findLast(item => String(item.spec) === String(specId) && item.finding === findingId && answersReport(queue, item));
    if (entry?.outcome !== 'decided') return null;
    const decision = decisions.find(record => record.id === entry.by);
    return { id: entry.by, answer: answered(decision) ? String(decision.answer) + (nonempty(decision.note) ? ` (${decision.note.trim()})` : '') : null };
  };
}

/** A predicate: is this spec's finding handled? Fixed needs a done spec, decided a brief decision
 * that was answered before the entry was written (a later answer can ask for a change), dismissed a nonempty reason, deferred a nonempty assumption. */
export function handledBy(root, queuePath, queue, entries) {
  if (!entries.length) return () => false;
  const decisions = briefDecisions(root, queuePath);
  const ok = entry => {
    if (entry.outcome === 'dismissed') {
      if (entry.risk === 'security' || entry.risk === 'data-loss') {
        return entry.classification === 'false-positive' && entry.dismissedBy === 'owner' && substantiveReason(entry.reason);
      }
      return nonempty(entry.reason);
    }
    if (entry.outcome === 'deferred') return nonempty(entry.assumption);
    if (entry.outcome === 'fixed') return queue.specs.some(spec => String(spec.id) === String(entry.by) && spec.status === 'done');
    const decision = decisions.find(record => record.id === entry.by);
    return entry.waiting !== true && answered(decision);
  };
  const latest = new Map(entries.filter(entry => answersReport(queue, entry)).map(entry => [`${entry.spec}\u0000${entry.finding}`, entry]));
  return (specId, findingId) => {
    const entry = latest.get(`${specId}\u0000${findingId}`);
    return Boolean(entry) && ok(entry);
  };
}

/** An entry answers a finding of one report. An entry that names no report counts until its spec is reopened. */
function answersReport(queue, entry) {
  const spec = queue.specs.find(item => String(item.id) === String(entry.spec));
  return entry.report === undefined ? !spec?.reopened?.length : entry.report === spec?.acceptedReport?.sha256;
}

/** The deferred follow-ups of a ledger, latest entry per finding: { specId, finding, summary, assumption }, with `reopened` for a finding of a report from before a reopen. An entry from before 2.0 has no summary. */
export function deferredFollowUps(entries, queue) {
  const latest = new Map(entries.map(entry => [`${entry.spec}\u0000${entry.finding}\u0000${entry.report ?? ''}`, entry]));
  return [...latest.values()].filter(entry => entry.outcome === 'deferred' && nonempty(entry.assumption))
    .map(entry => ({ specId: entry.spec, finding: entry.finding, ...(nonempty(entry.summary) ? { summary: entry.summary.trim() } : {}), assumption: entry.assumption.trim(), ...(answersReport(queue, entry) ? {} : { reopened: true }) }));
}

/** The follow-up findings of a done spec's accepted report. */
function acceptedFollowUps(root, spec) {
  if (spec.status !== 'done' || !isObject(spec.acceptedReport)) throw refusal(`Spec ${spec.id} has no accepted report; only follow-ups of an accepted report are recorded here.`);
  const receipt = spec.acceptedReport;
  const bytes = readLocal(root, receipt.path);
  if (!sameDigest(bytes, receipt.sha256)) throw refusal(`The accepted report of spec ${spec.id} (${receipt.path}) changed; nothing was recorded.`);
  const report = parseJson(bytes, receipt.path);
  return (Array.isArray(report?.findings) ? report.findings : []).filter(finding => isObject(finding) && finding.class === 'follow-up');
}

/** Add (or replace) one entry. Returns the entry written. */
export function recordFollowUp({ root = process.cwd(), queuePath, spec: specId, finding, fixed, decided, dismissed, deferred, risk, ownerFalsePositive = false }) {
  const given = [['fixed', fixed], ['decided', decided], ['dismissed', dismissed], ['deferred', deferred]].filter(([, value]) => value !== undefined);
  if (given.length !== 1) throw refusal('Give exactly one of --fixed <spec>, --decided <decision>, --dismissed <reason> or --deferred <assumption>.');
  if (!nonempty(queuePath) || !nonempty(String(specId ?? '')) || !nonempty(finding)) throw refusal('Give --queue, --spec and --finding.');
  const queue = parseJson(readLocal(root, queuePath), queuePath);
  if (!isObject(queue) || !Array.isArray(queue.specs)) throw refusal(`${queuePath} has no specs list.`);
  const spec = queue.specs.find(item => String(item.id) === String(specId));
  if (!spec) throw refusal(`Spec ${specId} is not in ${queuePath}.`);
  const findings = acceptedFollowUps(root, spec);
  const reported = findings.find(item => item.id === finding);
  if (!reported) throw refusal(`The accepted report of spec ${spec.id} has no follow-up ${finding}.`);
  const [outcome, value] = given[0];
  if (ownerFalsePositive && outcome !== 'dismissed') {
    throw refusal('--owner-false-positive can only be used with --dismissed.');
  }
  // What was found stays with the answer, so the close can tell the user both.
  const entry = { spec: spec.id, finding, outcome, report: spec.acceptedReport.sha256, ...(nonempty(reported.summary) ? { summary: reported.summary.trim() } : {}) };
  if (outcome === 'fixed') {
    const by = queue.specs.find(item => String(item.id) === String(value));
    if (!by) throw refusal(`--fixed ${value}: no spec ${value} in ${queuePath}.`);
    if (by === spec) throw refusal(`--fixed ${value}: the accepted review of spec ${value} still names this finding, so spec ${value} did not fix it. Name the spec that did.`);
    entry.by = by.id;
  } else if (outcome === 'decided') {
    const decision = briefDecisions(root, queuePath).find(record => record.id === value);
    if (!decision) throw refusal(`--decided ${value}: the brief has no decision ${value}.`);
    entry.by = value;
    if (!answered(decision)) entry.waiting = true;
  } else if (outcome === 'deferred') {
    if (!nonempty(value)) throw refusal('--deferred needs the assumption the queue took, such as "Assumed: keep the requested output".');
    if (!risks.includes(risk)) throw refusal(`--deferred needs --risk ${risks.join('|')}: what can go wrong for a user while this finding stays.`);
    if (risk !== 'none') throw refusal(`A ${risk} finding is not put off, wherever it came from. Append a fix spec to this queue, complete it, then record --fixed <spec>. If no fix is safe without the user, ask with an open brief decision, then record --decided <decision>.`);
    entry.risk = risk;
    entry.assumption = value.trim();
  } else {
    if (!nonempty(value)) throw refusal('--dismissed needs a nonempty reason.');
    if (!risks.includes(risk)) throw refusal(`--dismissed needs --risk ${risks.join('|')}: what the finding says can go wrong for a user.`);
    if (risk !== 'none') {
      if (!ownerFalsePositive) {
        throw refusal(`A ${risk} finding is not dismissed, wherever it came from. Append a fix spec to this queue, complete it, then record --fixed <spec>. When you believe that no fix is needed, that is the user's choice: ask with an open brief decision, then record --decided <decision>, or record an explicit owner false-positive dismissal with --owner-false-positive and a substantive reason.`);
      }
      if (!substantiveReason(value)) {
        throw refusal('--owner-false-positive requires a substantive reason (at least 3 words and 15 non-whitespace characters) explaining why the finding is a false positive.');
      }
      if (bundledDismissalReason(value)) {
        throw refusal('Each security or data-loss finding needs its own finding-specific owner false-positive reason; never reuse or bundle a dismissal from another finding.');
      }
      entry.risk = risk;
      entry.classification = 'false-positive';
      entry.dismissedBy = 'owner';
      entry.reason = value.trim();
    } else {
      entry.risk = risk;
      if (ownerFalsePositive) {
        entry.classification = 'false-positive';
        entry.dismissedBy = 'owner';
      }
      entry.reason = value.trim();
    }
  }
  const current = readLedger(root, queuePath);
  if (current.problem) throw refusal(current.problem);
  if (outcome === 'dismissed' && risk !== 'none') {
    const normalized = normalizeReason(value);
    const duplicate = current.entries.find(item =>
      String(item.spec) === String(entry.spec)
      && item.finding !== entry.finding
      && answersReport(queue, item)
      && item.outcome === 'dismissed'
      && normalizeReason(item.reason) === normalized);
    if (duplicate) {
      throw refusal(`Each security or data-loss finding needs its own finding-specific owner false-positive reason; "${duplicate.finding}" already used that reason.`);
    }
  }
  // A second review can use the same ID for another finding: replace only the entry of this report, or of the same finding.
  const same = item => String(item.spec) === String(entry.spec) && item.finding === entry.finding
    && (answersReport(queue, item) || (nonempty(item.summary) && item.summary === reported.summary?.trim()));
  const entries = [...current.entries.filter(item => !same(item)), entry];
  requireWritable(root, current.path);
  const target = localPath(root, current.path, true);
  mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify({ schemaVersion: 1, entries }, null, 2)}\n`);
  renameSync(temporary, target);
  return { path: current.path, entry, ...(entry.waiting ? { next: `Commit the brief with only this decision added; other new text there needs an amendment record. After the answer: a fix spec and --fixed when it asks for a change, or --decided ${entry.by} again when it asks for none.` } : {}) };
}

const usage = 'Usage: follow-ups.mjs --queue <queue> --spec <id> --finding <id> (--fixed <spec> | --decided <decision> | (--dismissed <reason> [--owner-false-positive] | --deferred <assumption>) --risk <none|security|data-loss>) [--root <project>]';

export function main(argv = process.argv.slice(2)) {
  const flags = {};
  const valueFlags = ['--queue', '--spec', '--finding', '--fixed', '--decided', '--dismissed', '--deferred', '--risk', '--root'];
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (name === '--owner-false-positive') {
      if (flags[name] !== undefined) { process.stderr.write(`${name} is given twice. ${usage}\n`); process.exitCode = 2; return null; }
      flags[name] = true;
      continue;
    }
    if (!valueFlags.includes(name) || argv[index + 1] === undefined) {
      process.stderr.write(`${usage}\n`); process.exitCode = 2; return null;
    }
    if (flags[name] !== undefined) { process.stderr.write(`${name} is given twice. ${usage}\n`); process.exitCode = 2; return null; }
    flags[name] = argv[index + 1];
    index += 1;
  }
  try {
    const result = recordFollowUp({ root: path.resolve(flags['--root'] ?? '.'), queuePath: flags['--queue'], spec: flags['--spec'], finding: flags['--finding'],
      fixed: flags['--fixed'], decided: flags['--decided'], dismissed: flags['--dismissed'], deferred: flags['--deferred'], risk: flags['--risk'],
      ownerFalsePositive: Boolean(flags['--owner-false-positive']) });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result;
  } catch (error) {
    process.stderr.write(`Follow-up not recorded: ${error.message}\n`);
    process.exitCode = error.refusal ? 2 : 1;
    return null;
  }
}

if (isMainModule(import.meta.url)) main();
