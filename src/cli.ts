import { Command, Option } from 'commander';
import { existsSync, readFileSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { createInterface } from 'node:readline/promises';
import { applyInstall, CHANGED, checkWiring, doctor, formatManagedBlock, formatPlan, formatWiring, forTarget, heldStop, INTERRUPTED, interrupted, MANIFEST_PATH, oldFileLines, planManagedBlock, WIRING_SENTENCE, planInstall, planStop, readManifest, recordedHosts, recoverInstall, samePlan, staleRecord, type Plan, type PlanStop, type UserWrite } from './install-v1.js';
import { detectLegacy, formatLegacyPlan, legacyStop, migrateLegacy, planLegacy, recoverLegacy, recoveryPaths } from './legacy-07.js';
import { GUARD_FLAG_HINT, guardQuestion, type GuardAnswer, type LegacyGuard } from './legacy-guard.js';
import { betaProjects, formatLeave, formatReport, formatStatus, leaveBeta, newer, newestFor, npmTags, planLeave, trackBeta } from './beta.js';
import { cliName, detectHost, HOST_LABELS, HOSTS, isBeta, parseHosts, type Host } from './payload.js';
import { openQueueLines, openQueues } from './open-queues.js';
import { askMove, checkConfig, formatPaths, moveOffer, neverHadJoycraft, planPaths, quoted, runtimeCommand, type PathsPlan } from './layout.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

interface InstallOptions {
  harness?: string;
  yes?: boolean;
  plan?: boolean;
  json?: boolean;
  migrate?: boolean;
  keepCustom?: boolean;
  archiveCustom?: boolean;
  recover?: boolean;
  major?: boolean;
  legacyGuard?: string;
  removeHosts?: boolean;
  promptHook?: boolean;
  back?: boolean;
}

const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);
// A person answering the prompt at a terminal sees the plan; --yes and --json runs do not.
const interactiveConsent = (opts: InstallOptions) => !opts.yes && !opts.json && interactive();

/** The way back from 2.x: the last 1.x release updates the install back to itself. */
const backTo1x = (dir: string): string => `npx joycraft@1.14.3 update ${quoted(dir)} --yes (in a project whose package.json sets devEngines.packageManager, use pnpm dlx joycraft@1.14.3 update ${quoted(dir)} --yes). First take \`paths.readOnly\` and any \`council:\` or \`standing:\` section out of joycraft.yaml, because its scripts stop on them. Finish and archive each open feature with a \`deferred\` entry in its follow-ups.json, because they stop on that too. Move a 0.7 skill you kept with --keep-custom out of the project, because the update stops on it.`;

/** What a project from the previous major version loses or must decide. Shown before a major update. */
const majorChanges = (dir: string): string[] => [
  'Everyday questions and reversible edits no longer need a brief, a reviewer or a close. Say "recorded job" for the old small-job record.',
  'The decision-page rule applies inside features and recorded jobs only; everyday questions go to chat.',
  'Antigravity no longer prefers `joycraft-wave` by default; `joycraft-wave` now installs only for Antigravity.',
  'New projects keep Joycraft\'s work in joycraft/, not docs/. Yours stays where it is: joycraft.yaml records the folders you use now, and nothing moves without your yes.',
  'Update and doctor refuse install paths that pass through a symbolic link (for example a linked .claude or .agents folder).',
  isBeta(pkg.version) ? `To go back, run \`npx joycraft@beta beta leave ${quoted(dir)}\`. In a project whose package.json sets devEngines.packageManager, use \`pnpm dlx\` in place of \`npx\`.` : `To go back: ${backTo1x(dir)}.`,
];

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
}

async function confirm(question: string): Promise<boolean> {
  return /^y(es)?$/i.test(await ask(`${question} [y/N] `));
}

function out(json: boolean | undefined, value: unknown, text: string): void {
  console.log(json ? JSON.stringify(value, null, 2) : text);
}

/** A run that stops with exit 1: the text for a person, or one JSON object with `status` for --json. */
function stop(opts: InstallOptions, status: string, text: string, detail: Record<string, unknown> = {}): void {
  out(opts.json, { status, exitCode: 1, ...detail, message: text }, text);
  process.exitCode = 1;
}

/** Stop on a plan that cannot be applied whole. True when it stopped. */
function stopped(opts: InstallOptions, reason: PlanStop | null, detail: Record<string, unknown>): boolean {
  if (reason) stop(opts, reason.status, `${reason.message}.`, detail);
  return reason !== null;
}

/** Hosts: --harness, else the recorded choice, else ask (defaulting to the host running this CLI). */
async function chooseHosts(root: string, opts: InstallOptions, fallback?: Host[]): Promise<Host[]> {
  if (opts.harness) return parseHosts(opts.harness);
  const recorded = recordedHosts(root) ?? fallback;
  if (recorded?.length) return recorded;
  const detected = detectHost();
  const suggestion = detected ?? 'claude';
  if (!interactive() || opts.yes || opts.json) return [suggestion];
  console.log(`Hosts: ${HOSTS.map((host) => `${host} (${HOST_LABELS[host]})`).join(', ')}`);
  const answer = await ask(`Install for which hosts? [${suggestion}] `);
  return answer ? parseHosts(answer) : [suggestion];
}

/** Without --yes: a terminal is asked; anything else gets the plan and exit 1, never a waiting prompt. */
async function approved(opts: InstallOptions, text: string, question: string, detail: Record<string, unknown> = {}): Promise<boolean> {
  if (opts.yes) return true;
  if (opts.json || !interactive()) {
    stop(opts, 'needs-yes', `${text}\n\nNothing changed. Re-run with --yes to apply.`, detail);
    return false;
  }
  console.log(text);
  if (await confirm(question)) return true;
  console.log('Nothing changed.');
  return false;
}

/**
 * The owner's answer about the 0.7 shell guard: the flag, else a terminal
 * question. `--yes` alone keeps it this time and records nothing. With no
 * terminal and no answer the result is 'stop': nothing may change.
 */
async function answerGuard(guard: LegacyGuard | null, opts: InstallOptions, detail: Record<string, unknown> = {}): Promise<GuardAnswer | undefined | 'stop'> {
  if (!guard) return undefined;
  if (opts.legacyGuard) {
    if (opts.legacyGuard !== 'remove' && opts.legacyGuard !== 'keep') throw new Error(`--legacy-guard takes remove or keep, not ${opts.legacyGuard}`);
    return opts.legacyGuard;
  }
  if (opts.yes) {
    // --json keeps stdout for the one JSON object.
    (opts.json ? console.error : console.log)(`Kept the old 0.7 shell guard (.claude/hooks/joycraft/) this time. ${GUARD_FLAG_HINT}`);
    return undefined;
  }
  if (opts.json || !interactive()) {
    stop(opts, 'legacy-guard', `${guardQuestion(guard)}\n${GUARD_FLAG_HINT}\n\nNothing changed.`, detail);
    return 'stop';
  }
  console.log(guardQuestion(guard));
  return /^r(emove)?$/i.test(await ask('[r/K] ')) ? 'remove' : 'keep';
}

const guardDone = (answer: GuardAnswer | undefined): string[] => answer === 'remove'
  ? ['Removed the old 0.7 shell guard; it is in the backup.'] : answer === 'keep' ? ['Kept the old 0.7 shell guard as your file; update will not ask again.'] : [];

async function install(dir: string, opts: InstallOptions, mode: 'init' | 'update'): Promise<void> {
  const root = resolve(dir);
  if (opts.plan && opts.recover) throw new Error('--plan cannot be combined with --recover. Recovery changes files.');
  if (opts.recover) {
    if (stopped(opts, heldStop((await checkConfig(root)).locked, recoveryPaths(root)), {})) return;
    const migrated = recoverLegacy(root);
    const result = migrated ? null : recoverInstall(root);
    const { kept, saved, copied, savedTo } = (migrated ?? result)!;
    const blocked = migrated?.blocked ?? [];
    const copies = savedTo && join(savedTo, 'files');
    const keptLines = kept.map((path) => {
      const copy = result?.backup ? join(result.backup, 'files', path) : null;
      return `${path} changed after the update, so it ${path === 'joycraft.yaml' ? 'stays as it is now' : 'keeps your later changes; Joycraft undid only its own part, where it could still find it'}.${copy && existsSync(join(root, copy)) ? ` The copy from before the update is ${copy}.` : ''}`;
    });
    if (saved.length) keptLines.push(`${saved.length} file(s) had changed after the interrupted update, or Joycraft cannot tell. The old versions are back, and these copies are in ${copies}/. Compare them and put back what you need:`, ...saved.map((path) => `  ${path}`));
    if (copied.length) keptLines.push(`Copied to ${copies}/ before recovery edited it: ${copied.join(', ')}. Compare it with the file now.`);
    if (blocked.length) keptLines.push(`Not restored, because another file is there now (the 0.7 file is in the backup's archive/ folder): ${blocked.join(', ')}`);
    out(opts.json, { recovered: migrated?.finished ? null : migrated ? 'migration' : result?.backup ? 'update' : null, ...(migrated?.finished ? { finished: 'migration' } : {}), ...(kept.length ? { kept } : {}), ...(copied.length ? { copied } : {}), ...(savedTo ? { saved, savedTo: copies } : {}), ...(blocked.length ? { blocked } : {}) },
      [migrated?.finished ? `The migration was already complete: this project runs Joycraft ${readManifest(root)?.joycraft}, and nothing was put back.`
        : migrated ? `Recovered the interrupted migration${keptLines.length ? '.' : '; the project is as it was before.'}` : result?.backup
        ? `Recovered the interrupted update (${result.restored} restored, ${result.deleted} removed).` : 'Nothing to recover.', ...keptLines].join('\n'));
    return;
  }

  // A plan for a half-changed project would be wrong.
  if (interrupted(root)) throw new Error(`${INTERRUPTED}. This run changed nothing`);

  // A project with an install record is updated, also when it still holds 0.7 skills its owner kept.
  const installed = readManifest(root);
  if (installed && !opts.back && newer(String(installed.joycraft), pkg.version)) {
    const next = isBeta(installed.joycraft) ? `Run: npx joycraft@beta update ${quoted(dir)}. To go back to an older version, run: npx joycraft@beta beta leave ${quoted(dir)}` : `Run: npx joycraft@latest update ${quoted(dir)}`;
    stop(opts, 'newer', `This project runs Joycraft ${installed.joycraft}, and this command is the older Joycraft ${pkg.version}. Nothing changed. ${next}`);
    return;
  }
  // Here the prompt hook would run in every project of this user.
  const home = homedir();
  if (!installed && home && existsSync(home) && existsSync(root) && realpathSync(root) === realpathSync(home)) {
    throw new Error('This is your home folder, not a project. Go to the project folder and run the command there. Nothing changed');
  }
  const legacy = installed ? null : detectLegacy(root);
  if (legacy) {
    if (opts.promptHook) { stop(opts, 'usage', `--prompt-hook does not go with a migration. Migrate first, then run: npx ${cliName()} update ${quoted(dir)} --prompt-hook`); return; }
    const hosts = opts.harness ? parseHosts(opts.harness) : legacy.hosts;
    const look = async () => {
      const config = await checkConfig(root);
      const plan = planLegacy(root, hosts, { locked: config.locked });
      // Every change the migration makes, for --json: `hooks` and `settings` are the settings files.
      const detail = { legacy: plan.legacy, archive: plan.archive, customized: plan.customized, replaced: plan.replaced, kept: plan.kept, settings: plan.settings, hooks: plan.install.hooks, gitignore: plan.install.gitignore, guard: plan.guard, install: plan.install.actions };
      return { config, plan, detail };
    };
    const { config, plan, detail } = await look();
    const blocked = legacyStop(plan);
    if (opts.plan || !opts.migrate) {
      out(opts.json, { status: opts.migrate ? 'plan' : 'legacy', exitCode: opts.migrate ? 0 : 1, ...detail, ...(blocked ? { stop: blocked } : {}), ...(config.error ? { joycraftYaml: { error: config.error } } : {}) },
        [formatLegacyPlan(plan, !opts.migrate, dir), ...formatPaths(config.error ? { error: config.error } : null), ...(blocked ? [`  ${blocked.message}.`] : [])].join('\n'));
      if (!opts.migrate) process.exitCode = 1;
      return;
    }
    if (config.error) { stop(opts, 'config', configStop(config.error), detail); return; }
    if (stopped(opts, blocked, detail)) return;
    let keep: string[] = [];
    if (plan.customized.length) {
      if (opts.keepCustom) keep = plan.customized;
      else if (!opts.archiveCustom) {
        if (opts.json || !interactive()) {
          stop(opts, 'customized', `${formatLegacyPlan(plan, false)}\n\nNothing changed. Add --keep-custom or --archive-custom to decide the customized files.`, detail);
          return;
        }
        for (const path of plan.customized) if (/^k/i.test(await ask(`Customized ${path}: keep it in place or archive it? [k/A] `))) keep.push(path);
      }
    }
    const guardAnswer = await answerGuard(plan.guard, opts, detail);
    if (guardAnswer === 'stop' || stopped(opts, legacyStop(plan, guardAnswer), detail)) return;
    if (!(await approved(opts, formatLegacyPlan(plan, false), 'Migrate the 0.7 install to this version of Joycraft?', detail))) return;
    // joycraft.yaml is not written here, because the runtime keeps a 0.7 project's docs/ folders as they are.
    // The yes was for the plan on the screen: with another one now, nothing is written.
    const now = await look();
    if (now.config.error || JSON.stringify(now.detail) !== JSON.stringify(detail)) throw new Error(CHANGED);
    const result = migrateLegacy(now.plan, { keep, guardAnswer });
    trackBeta(root);
    const wiring = await checkWiring(root);
    out(opts.json, { status: 'migrated', exitCode: 0, ...result, hooks: plan.install.hooks, wiring }, [
      `Migrated to Joycraft ${plan.install.to.joycraft}. ${result.archived.length} 0.7 file(s) archived in ${result.backup}/.`,
      ...(plan.replaced.length ? [`Archived with your changes, because this version has its own file there: ${plan.replaced.join(', ')}`] : []),
      ...(result.keptCustom.length ? [`Kept in place: ${result.keptCustom.join(', ')}`] : []),
      ...guardDone(guardAnswer),
      ...hookLines(plan.install),
      ...formatWiring(wiring, '', { dir }),
    ].join('\n'));
    return;
  }

  if (mode === 'update' && !installed) {
    stop(opts, 'not-installed', `Joycraft is not installed here. Install it with: npx ${cliName()} init${dir === '.' ? '' : ` ${quoted(dir)}`}`);
    return;
  }
  const hosts = await chooseHosts(root, opts);
  // An existing install is updated, whichever verb runs: init gets every guard update has.
  const upgrade = Boolean(installed);
  // All that decides this run, and the lines that tell a person about it. Read again after the answer.
  const look = async () => {
    // joycraft.yaml names the work folders, so the new joycraft/ default moves nothing in an older project.
    // A project that never had Joycraft gets joycraft/, and its own docs/ folders are left alone.
    const fresh = neverHadJoycraft(root, upgrade);
    const pathsPlan = await planPaths(root, { fresh });
    const pathsWrite = pathsPlan && !('error' in pathsPlan) ? pathsPlan : null;
    const plan = planInstall(root, hosts, { locked: (await checkConfig(root, pathsWrite?.text)).locked, promptHook: opts.promptHook });
    // An unfinished queue would follow the new rules for its remaining specs.
    const open = upgrade ? await openQueues(root) : [];
    const openLines = openQueueLines(open, plan.to.joycraft);
    // The update rewrites the block between Joycraft's markers; every plan and question says so first.
    const block = upgrade ? await planManagedBlock(root) : null;
    const blockLines = [...formatManagedBlock(block?.result ?? null, { planned: true }), ...formatPaths(pathsPlan)];
    const files: UserWrite[] = [...(block?.write ? [block.write] : []), ...(pathsWrite ? [{ path: 'joycraft.yaml' as const, text: pathsWrite.text, from: pathsWrite.from }] : [])];
    return { fresh, pathsPlan, pathsWrite, plan, open, openLines, block, blockLines, files, text: [formatPlan(plan), ...blockLines, ...openLines].join('\n') };
  };
  const seen = await look();
  const { fresh, pathsPlan, pathsWrite, plan, open, openLines, blockLines } = seen;
  const plannedBlock = seen.block?.result ?? null;
  const userFiles = seen.files.map((file) => file.path);
  const blocked = planStop(plan, userFiles);
  const pathsJson = pathsPlan ? { joycraftYaml: pathsWrite ? { create: pathsWrite.create, paths: pathsWrite.paths } : pathsPlan } : {};
  const skippedHooks = plan.hooks.skipped.length ? { skippedHooks: plan.hooks.skipped } : {};
  const moveLines = fresh ? [] : await moveOffer(dir, pathsWrite?.paths);
  const majorOf = (version?: string) => Number.parseInt(version ?? '', 10);
  const major = installed && majorOf(installed.joycraft) < majorOf(plan.to.joycraft)
    ? { from: installed.joycraft, to: plan.to.joycraft, changes: majorChanges(dir) } : null;
  const majorLines = major ? [`Joycraft ${major.to} is a major update from ${major.from}.`, 'What changes:', ...major.changes.map((line) => `  - ${line}`)] : [];
  // The user's yes is for the version in this plan, so the command names it, not @latest.
  const consent = `npx joycraft@${plan.to.joycraft} update ${quoted(dir)} --yes --major${opts.legacyGuard ? ` --legacy-guard ${opts.legacyGuard}` : ''}${opts.harness ? ` --harness ${hosts.join(',')}` : ''}${opts.removeHosts ? ' --remove-hosts' : ''}${opts.promptHook ? ' --prompt-hook' : ''}`;
  if (opts.plan) {
    // Nothing records the hosts yet, so the check is told which ones were chosen.
    let wiring = await checkWiring(root, { hosts });
    // The update rewrites the block, so its finding is not left for the agent.
    if (wiring && plannedBlock?.lines) {
      const findings = wiring.findings.filter((finding) => finding.check !== 'managed-block');
      wiring = { ...wiring, findings, wired: !findings.length };
    }
    out(opts.json, { ...plan, ...(blocked ? { stop: blocked } : {}), wiring, ...pathsJson, ...(moveLines.length ? { moveOffer: moveLines } : {}), ...(plannedBlock ? { managedBlock: plannedBlock } : {}), ...(upgrade ? { openQueues: open } : {}), ...(open.length ? { openQueuesNote: 'If the user already said to update now, that answers the open-queue question: do not ask again.' } : {}), ...(major ? { major } : {}) },
      [formatPlan(plan), ...(blocked ? [`  ${blocked.message}.`] : []), ...blockLines, ...formatWiring(wiring, '  ', { planned: true, dir }), ...openLines, ...moveLines,
        ...(major ? [...majorLines, `It needs the user's yes: ${consent}`] : [])].join('\n'));
    return;
  }
  // Every change this run would make, for a --json stop.
  const detail = { ...pathsJson, plan, ...(plannedBlock ? { managedBlock: plannedBlock } : {}), ...(upgrade ? { openQueues: open } : {}) };
  // With settings that are not valid, every Joycraft command would stop after the install.
  if (pathsPlan && 'error' in pathsPlan) { stop(opts, 'config', configStop(pathsPlan.error), detail); return; }
  if (stopped(opts, blocked, detail)) return;
  // --harness that leaves out an installed host removes its files: --yes alone is not that consent.
  if (plan.removedHosts.length && opts.yes && !opts.removeHosts) {
    const names = plan.removedHosts.map((host) => `${HOST_LABELS[host]} (${host})`).join(', ');
    out(opts.json, { status: 'remove-hosts', exitCode: 1, removedHosts: plan.removedHosts, ...detail }, [
      `--harness ${hosts.join(',')} leaves out ${names}, installed here: its Joycraft files would be removed. Nothing changed.`,
      formatPlan(plan),
      `To keep it, run with --harness ${[...hosts, ...plan.removedHosts].join(',')}. To remove it, add --remove-hosts.`,
    ].join('\n'));
    process.exitCode = 1;
    return;
  }
  // A major update changes how the project works. Installed 1.x instructions run
  // `update --yes` and expect a plan that stops, so an unattended run stops here.
  if (major && !interactiveConsent(opts) && !opts.major) {
    out(opts.json, { status: 'major', exitCode: 1, ...pathsJson, ...(moveLines.length ? { moveOffer: moveLines } : {}), ...major, command: consent, consentNote: 'Run command if the user already said yes or to update now; otherwise ask first and write no file before the answer.', plan, ...(plannedBlock ? { managedBlock: plannedBlock } : {}), openQueues: open }, [
      `Joycraft ${major.to} is a major update from ${major.from}. Nothing changed.`,
      formatPlan(plan), ...blockLines, ...openLines, ...moveLines,
      ...majorLines.slice(1),
      // One yes is enough: an agent that already has it runs the pinned command instead of asking again.
      `If the user already said yes or to update now (open queues included), run: ${consent}`,
      'Otherwise show the user this plan and these changes, and ask first. Write no file before the answer.',
    ].join('\n'));
    process.exitCode = 1;
    return;
  }
  const guardAnswer = await answerGuard(plan.guard, opts, detail);
  if (guardAnswer === 'stop') return;
  plan.guardAnswer = guardAnswer;
  if (stopped(opts, planStop(plan, userFiles), detail)) return;
  // What a person at the terminal sees before the question; a major update names its changes.
  const consentText = (extra: string[] = []) => [formatPlan(plan), ...extra, ...blockLines, ...openLines, ...majorLines].join('\n');
  // The yes was for what the person saw: when any of it is different now, nothing is written.
  const apply = async () => {
    const now = await look();
    now.plan.guardAnswer = guardAnswer;
    if (now.text !== seen.text || !samePlan(now.plan, plan)) throw new Error(CHANGED);
    const { block } = now;
    const result = applyInstall(now.plan, { files: now.files });
    trackBeta(root);
    const managedBlock = block && { ...block.result, ...(block.result.updated ? { backup: result.backup } : {}) };
    return { result, managedBlock };
  };
  if (!plan.actions.some((action) => action.kind !== 'conflict') && !plan.gitignore.length && !guardAnswer && !plan.hooks.changes.length) {
    // A stale block between Joycraft's markers, or an old version record, is rewritten even
    // when no file changes, and so is a host added or removed. That is still a write, so it waits for the same yes as any other.
    const record = staleRecord(root, plan.to.joycraft, hosts);
    const work = plannedBlock?.updated || record || pathsWrite;
    if (work && !(await approved(opts, consentText(record ? [`  ${MANIFEST_PATH} records ${record}`] : []), 'Update Joycraft?', detail))) return;
    const managedBlock = work ? (await apply()).managedBlock : plannedBlock;
    const wiring = await checkWiring(root);
    out(opts.json, { status: 'noop', exitCode: 0, ...pathsJson, ...(moveLines.length ? { moveOffer: askMove(moveLines, dir) } : {}), ...skippedHooks, version: plan.to.joycraft, hosts, plan, wiring, ...(managedBlock ? { managedBlock } : {}) },
      [`Joycraft ${plan.to.joycraft} is up to date for ${hosts.join(', ')}.`, ...formatManagedBlock(managedBlock), ...skippedLines(plan), ...pathsDone(pathsWrite), ...formatWiring(wiring, '', { dir }), ...askMove(moveLines, dir)].join('\n'));
    return;
  }
  if (opts.yes && !opts.json && openLines.length) console.log(openLines.join('\n'));
  const question = !installed ? 'Install Joycraft?' : openLines.length ? 'Update now? (No waits until the queue ends)' : 'Update Joycraft?';
  if (!(await approved(opts, consentText(), question, detail))) return;
  // The CLI writes no entry file, except that an update rewrites the text between
  // Joycraft's markers in AGENTS.md (backed up); the agent wires up the rest.
  const { result, managedBlock } = await apply();
  const wiring = await checkWiring(root);
  out(opts.json, { status: 'applied', exitCode: 0, ...pathsJson, ...(moveLines.length ? { moveOffer: askMove(moveLines, dir) } : {}), ...skippedHooks, version: plan.to.joycraft, hosts, ...result, wiring, ...(managedBlock ? { managedBlock } : {}), ...(upgrade ? { openQueues: open } : {}), removedHosts: plan.removedHosts }, [
    `${installed ? 'Updated' : 'Installed'} Joycraft ${plan.to.joycraft} for ${hosts.join(', ')}: ${result.written.length} written, ${result.removed.length} removed.`,
    ...plan.removedHosts.map((host) => `Removed Joycraft for ${HOST_LABELS[host]} (${host}).`),
    ...(result.backup ? [`Previous files are in ${result.backup}/.`] : []),
    ...formatManagedBlock(managedBlock),
    ...guardDone(guardAnswer),
    ...result.conflicts.map((path) => `Kept your file (not installed): ${path}`),
    ...oldFileLines(plan),
    ...hookLines(plan),
    ...pathsDone(pathsWrite),
    ...(isBeta(plan.to.joycraft) ? [`This is a beta. Tell your agent "Joycraft problem: ..." when something goes wrong, and it keeps a note on this machine. Say "leave the Joycraft beta" to go back.`] : []),
    ...(installed || wiring?.findings.length ? [] : ['Next: open your coding agent here and say what you want to build. Joycraft sets up the rest.']),
    ...formatWiring(wiring, '', { dir }),
    ...askMove(moveLines, dir),
  ].join('\n'));
}

type HookRun = { hooks: Plan['hooks'] };
/** Why a prompt hook was not added; printed after --yes too, since that run shows no plan. */
const skippedLines = (plan: HookRun): string[] => plan.hooks.skipped.map((item) => `${item.path}: ${item.reason}.`);

/** The prompt hooks this run added or skipped, and what the user does once. */
function hookLines(plan: HookRun): string[] {
  const added = plan.hooks.changes.filter((change) => change.kind === 'add');
  return [
    ...(added.length ? [`Added Joycraft's prompt hook to ${added.map((change) => change.path).join(' and ')}. Delete the entry to turn it off; updates leave it out then.`] : []),
    ...(added.some((change) => change.host === 'codex')
      ? ['Codex runs a project hook only after you trust it. In Codex, open /hooks once and trust Joycraft\'s prompt hook.'] : []),
    ...skippedLines(plan),
  ];
}

/** Why install or update stops on joycraft.yaml. */
const configStop = (error: string) => `${error.replace(/\.$/, '')}. Joycraft's commands would stop on this, so nothing was installed or updated. Fix joycraft.yaml, then run the command again.`;

/** The line for joycraft.yaml: what install or update wrote. */
function pathsDone(plan: PathsPlan | null): string[] {
  if (!plan) return [];
  const folders = [plan.paths.features, plan.paths.archive, plan.paths.context].join(', ');
  return [`${plan.create ? 'Wrote' : 'Updated'} joycraft.yaml: Joycraft's folders are ${folders}.`];
}

const program = new Command();
// With --json, a wrong argument gives one JSON object too. Subcommands made after this line inherit it.
if (process.argv.includes('--json')) {
  program.exitOverride((error) => {
    if (error.exitCode) console.log(JSON.stringify({ status: 'error', exitCode: error.exitCode, error: error.message.replace(/^error: /, '') }, null, 2));
    process.exit(error.exitCode);
  });
}

program
  .name('joycraft')
  .description('Install and update Joycraft in a project')
  .version(pkg.version, '-v, --version');

const installCommand = (name: 'init' | 'update', description: string) => program
  .command(name)
  .description(description)
  .argument('[dir]', 'Project directory', '.')
  .option('--harness <list>', `Hosts to install for (${HOSTS.join(', ')}), comma or space separated`)
  .option('--yes', 'Apply without asking')
  .option('--plan', 'Show what would change and exit; writes nothing')
  .option('--json', 'Print machine-readable output')
  .option('--migrate', 'Migrate a Joycraft 0.7 install to this version')
  .option('--keep-custom', 'Migration: keep customized 0.7 files in place, except where this version installs its own file')
  .option('--archive-custom', 'Migration: archive customized 0.7 files with the rest')
  .option('--recover', 'Undo an interrupted update or migration')
  .option('--major', 'Apply an update to a new major version without asking (after the user agreed)')
  .option('--remove-hosts', 'With --yes: let --harness remove installed hosts it leaves out (their Joycraft files go)')
  .option('--prompt-hook', 'Also add the optional prompt hook for Claude Code and Codex (off by default)')
  .addOption(new Option('--back', 'Allow an update to an older version than the installed one (used by `beta leave`)').hideHelp())
  .option('--legacy-guard <answer>', 'The old 0.7 shell guard: remove (backed up) or keep')
  .action(async (dir: string, opts: InstallOptions) => {
    // `--harness --json` takes the flag as its value.
    if (opts.harness === '--json') opts.json = true;
    try { await install(dir, opts, name); }
    catch (error) {
      // A recovery command names the folder this run was given.
      // Only the reads before the first write give a bare ENOENT: another run moved a file while this one planned.
      const { code, path = '' } = error as NodeJS.ErrnoException;
      const moved = code === 'ENOENT' && !opts.recover && existsSync(resolve(dir)) && path.startsWith(resolve(dir));
      const message = moved ? CHANGED : forTarget((error as Error).message, dir);
      if (opts.json) console.log(JSON.stringify({ status: 'error', exitCode: 1, error: message }, null, 2));
      console.error(`Error: ${message}`);
      process.exitCode = 1;
    }
  });

installCommand('init', 'Install Joycraft into a project');
installCommand('update', 'Update Joycraft, or migrate a 0.7 install with --migrate');

program
  .command('doctor')
  .description('Check the Joycraft install against its manifest')
  .argument('[dir]', 'Project directory', '.')
  .option('--json', 'Print machine-readable output')
  .action(async (dir: string, opts: { json?: boolean }) => {
    let result: ReturnType<typeof doctor>;
    try { result = doctor(dir); } catch (error) {
      out(opts.json, { ok: false, error: (error as Error).message }, `Joycraft: needs attention\n  ${(error as Error).message}`);
      process.exitCode = 1;
      return;
    }
    // Wiring is advice: it is listed, but only install problems set the exit code.
    const version = readManifest(resolve(dir))?.joycraft;
    // An older major version passed its own checks: this version's rules apply only after an update.
    const older = version && Number.parseInt(version, 10) < Number.parseInt(pkg.version, 10) ? version : null;
    const ahead = version && newer(version, pkg.version) ? version : null;
    const aheadLine = `This project runs Joycraft ${ahead}, and this command is the older Joycraft ${pkg.version}. For a full check, run: npx ${ahead && isBeta(ahead) ? 'joycraft@beta' : 'joycraft@latest'} doctor ${quoted(dir)}`;
    const wiring = result.installed && !older && !ahead ? await checkWiring(dir) : null;
    const configError = result.installed && !older && !ahead ? (await checkConfig(dir)).error : null;
    if (configError) result.ok = false;
    const pendingLines = result.interrupted ? [`  ${forTarget(INTERRUPTED, dir)}`] : [];
    out(opts.json, { ...result, wiring, ...(configError ? { config: configError } : {}), ...(older ? { update: { from: older, to: pkg.version } } : {}), ...(ahead ? { newer: { installed: ahead, command: pkg.version, message: aheadLine } } : {}) }, !result.installed ? ['Joycraft is not installed here.', ...pendingLines].join('\n')
      : [`Joycraft ${result.tag}: ${!result.ok ? 'needs attention' : wiring?.findings.length ? 'files ok, entry files not wired up' : 'ok'}`, ...(configError ? [`  ${configError}`] : []), ...pendingLines, ...result.missing.map((path) => `  missing: ${path}`),
        ...result.notInstalled.map((path) => `  not installed, because the project has its own file there: ${path}. Move that file, then run update`),
        ...result.edited.map((path) => `  edited: ${path}`),
        ...(older ? [`  This project runs Joycraft ${older}, and this command is Joycraft ${pkg.version}. To see what an update changes, run: npx ${cliName()} update ${quoted(dir)} --plan`] : []),
        ...(ahead ? [`  ${aheadLine}`] : []),
        ...(wiring?.findings ?? []).map((finding) => `  advice (${finding.path}): ${finding.detail}`),
        ...(wiring?.findings.length ? [`  To wire it up, tell your agent: "${WIRING_SENTENCE}"`, `  An agent runs \`${runtimeCommand(dir, 'wiring.mjs')} --root ${quoted(dir)}\` and follows its output.`] : [])].join('\n'));
    if (!result.ok) process.exitCode = 1;
  });

const beta = program.command('beta', { hidden: !isBeta(pkg.version) }).description('Joycraft betas: see them, report on them, or go back');

/** Run one beta command; an error is one line, or one JSON object for --json. */
async function betaRun(opts: { json?: boolean }, work: () => Promise<void>): Promise<void> {
  try { await work(); } catch (error) {
    const message = (error as Error).message;
    if (opts.json) console.log(JSON.stringify({ status: 'error', exitCode: 1, error: message }, null, 2));
    console.error(`Error: ${message}`);
    process.exitCode = 1;
  }
}

beta.command('status')
  .description('Every beta project on this machine: version, notes and newer versions')
  .argument('[dir]', 'Project directory', '.')
  .option('--json', 'Print machine-readable output')
  .action((dir: string, opts: { json?: boolean }) => betaRun(opts, async () => {
    const [projects, tags] = await Promise.all([betaProjects(dir), npmTags()]);
    out(opts.json, { npm: tags, projects: projects.map((item) => ({ ...item, available: item.installed && !item.ended ? newestFor(item.installed, tags) : null })) }, formatStatus(projects, tags));
  }));

beta.command('report')
  .description('All problem notes from the beta projects on this machine, as Markdown')
  .argument('[dir]', 'Project directory', '.')
  .option('--json', 'Print machine-readable output')
  .action((dir: string, opts: { json?: boolean }) => betaRun(opts, async () => {
    const projects = await betaProjects(dir);
    out(opts.json, { projects }, formatReport(projects));
  }));

beta.command('leave')
  .description('Go back to the version from before the beta, or to --to')
  .argument('[dir]', 'Project directory', '.')
  .option('--to <version>', 'The older version to go back to, such as 2.0.0-beta.1')
  .option('--plan', 'Show what would change and exit; writes nothing')
  .option('--yes', 'Apply without asking')
  .option('--json', 'Print machine-readable output')
  .action((dir: string, opts: { to?: string; plan?: boolean; yes?: boolean; json?: boolean }) => betaRun(opts, async () => {
    const plan = await planLeave(dir, opts.to);
    const text = formatLeave(plan);
    const { edits, ...shown } = plan;
    const detail = { ...shown, changes: edits.map((edit) => edit.path) };
    if (opts.plan) { out(opts.json, { status: 'plan', exitCode: 0, ...detail }, text); return; }
    if (!(await approved(opts, text, `Go back to Joycraft ${plan.to}?`, detail))) return;
    const { output, ...result } = await leaveBeta(plan);
    out(opts.json, { status: 'left', exitCode: 0, ...result }, [
      ...(output ? [output] : []),
      `Back on Joycraft ${result.to}. Nothing is committed: check it with git status.`,
      ...(result.backup ? [`The files this changed are in ${result.backup}/.`] : []),
      ...(result.config ? [`Joycraft ${result.to} cannot read joycraft.yaml: ${result.config}. Fix that line first.`] : []),
    ].join('\n'));
  }));

if (process.argv.length <= 2) {
  program.outputHelp();
  process.exit(0);
}

program.parse();
