import { Command } from 'commander';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join, resolve } from 'path';
import { createInterface } from 'node:readline/promises';
import { applyInstall, checkWiring, doctor, formatManagedBlock, formatPlan, formatWiring, refreshManagedBlock, WIRING_SENTENCE, planInstall, readManifest, recordedHosts, recordVersion, recoverInstall } from './install-v1.js';
import { detectLegacy, formatLegacyPlan, migrateLegacy, planLegacy, recoverLegacy } from './legacy-07.js';
import { applyRollback, formatRollback, planRollback } from './rollback.js';
import { GUARD_FLAG_HINT, guardQuestion, type GuardAnswer, type LegacyGuard } from './legacy-guard.js';
import { detectHost, HOST_LABELS, HOSTS, parseHosts, type Host } from './payload.js';
import { openQueueLines, openQueues } from './open-queues.js';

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
}

const interactive = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);
// A person answering the prompt at a terminal sees the plan; --yes and --json runs do not.
const interactiveConsent = (opts: InstallOptions) => !opts.yes && !opts.json && interactive();

/** What a project from the previous major version loses or must decide. Shown before a major update. */
const MAJOR_CHANGES = [
  'Everyday questions and reversible edits no longer need a brief, a reviewer or a close. Say "recorded job" for the old small-job record.',
  'AGENTS.md no longer runs the update check at each session start. Only the joycraft-entry skill runs it, so add your own rule if you want a check every session.',
  'The decision-page rule applies inside features and recorded jobs only; everyday questions go to chat.',
  'Update and doctor refuse install paths that pass through a symbolic link (for example a linked .claude or .agents folder).',
  'To go back: npx joycraft@1.14.3 update . --yes',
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

/** Hosts: --harness, else the recorded choice, else ask (defaulting to the host running this CLI). */
async function chooseHosts(root: string, opts: InstallOptions, fallback?: Host[]): Promise<Host[]> {
  if (opts.harness) return parseHosts(opts.harness);
  const recorded = recordedHosts(root) ?? fallback;
  if (recorded?.length) return recorded;
  const detected = detectHost();
  const suggestion = detected ?? 'claude';
  if (!interactive() || opts.yes) return [suggestion];
  console.log(`Hosts: ${HOSTS.map((host) => `${host} (${HOST_LABELS[host]})`).join(', ')}`);
  const answer = await ask(`Install for which hosts? [${suggestion}] `);
  return answer ? parseHosts(answer) : [suggestion];
}

/** Without --yes: a terminal is asked; anything else gets the plan and exit 1, never a waiting prompt. */
async function approved(opts: InstallOptions, text: string, question: string): Promise<boolean> {
  if (opts.yes) return true;
  console.log(text);
  if (!interactive()) {
    console.log('\nNothing changed. Re-run with --yes to apply.');
    process.exitCode = 1;
    return false;
  }
  if (await confirm(question)) return true;
  console.log('Nothing changed.');
  return false;
}

/**
 * The owner's answer about the 0.7 shell guard: the flag, else a terminal
 * question. `--yes` alone keeps it this time and records nothing. With no
 * terminal and no answer the result is 'stop': nothing may change.
 */
async function answerGuard(guard: LegacyGuard | null, opts: InstallOptions): Promise<GuardAnswer | undefined | 'stop'> {
  if (!guard) return undefined;
  if (opts.legacyGuard) {
    if (opts.legacyGuard !== 'remove' && opts.legacyGuard !== 'keep') throw new Error(`--legacy-guard takes remove or keep, not ${opts.legacyGuard}`);
    return opts.legacyGuard;
  }
  if (opts.yes) {
    console.log(`Kept the old 0.7 shell guard (.claude/hooks/joycraft/) this time. ${GUARD_FLAG_HINT}`);
    return undefined;
  }
  if (!interactive()) {
    console.log(`${guardQuestion(guard)}\n${GUARD_FLAG_HINT}\n\nNothing changed.`);
    process.exitCode = 1;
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
    const migrated = recoverLegacy(root);
    const result = migrated ? null : recoverInstall(root);
    out(opts.json, { recovered: migrated ? 'migration' : result?.restored || result?.deleted ? 'update' : null },
      migrated ? 'Recovered the interrupted migration; the project is as it was before.' : result && (result.restored || result.deleted)
        ? `Recovered the interrupted update (${result.restored} restored, ${result.deleted} removed).` : 'Nothing to recover.');
    return;
  }

  const legacy = detectLegacy(root);
  if (legacy) {
    const hosts = opts.harness ? parseHosts(opts.harness) : legacy.hosts;
    const plan = planLegacy(root, hosts);
    if (opts.plan || !opts.migrate) {
      out(opts.json, { legacy: plan.legacy, archive: plan.archive, customized: plan.customized, kept: plan.kept, settings: plan.settings, install: plan.install.actions },
        formatLegacyPlan(plan, !opts.migrate));
      if (!opts.migrate) process.exitCode = 1;
      return;
    }
    let keep: string[] = [];
    if (plan.customized.length) {
      if (opts.keepCustom) keep = plan.customized;
      else if (!opts.archiveCustom) {
        if (!interactive()) {
          console.log(formatLegacyPlan(plan, false));
          console.log('\nNothing changed. Add --keep-custom or --archive-custom to decide the customized files.');
          process.exitCode = 1;
          return;
        }
        for (const path of plan.customized) if (/^k/i.test(await ask(`Customized ${path}: keep it in place or archive it? [k/A] `))) keep.push(path);
      }
    }
    const guardAnswer = await answerGuard(plan.guard, opts);
    if (guardAnswer === 'stop') return;
    if (!(await approved(opts, formatLegacyPlan(plan, false), 'Migrate the 0.7 install to this version of Joycraft?'))) return;
    const result = migrateLegacy(plan, { keep, guardAnswer });
    const wiring = await checkWiring(root);
    out(opts.json, { ...result, wiring }, [
      `Migrated to Joycraft ${plan.install.to.joycraft}. ${result.archived.length} 0.7 file(s) archived in ${result.backup}/.`,
      ...(result.keptCustom.length ? [`Kept in place: ${result.keptCustom.join(', ')}`] : []),
      ...guardDone(guardAnswer),
      `Undo with: npx joycraft@latest rollback`,
      ...formatWiring(wiring),
    ].join('\n'));
    return;
  }

  const installed = readManifest(root);
  if (mode === 'update' && !installed) {
    console.log('Joycraft is not installed here. Install it with: npx joycraft@latest init');
    process.exitCode = 1;
    return;
  }
  const hosts = await chooseHosts(root, opts);
  const plan = planInstall(root, hosts);
  // An unfinished queue would follow the new rules for its remaining specs.
  const open = mode === 'update' ? await openQueues(root) : [];
  const openLines = openQueueLines(open, plan.to.joycraft);
  if (opts.plan) {
    // Nothing records the hosts yet, so the check is told which ones were chosen.
    let wiring = await checkWiring(root, { hosts });
    const managedBlock = mode === 'update' ? await refreshManagedBlock(root, { dryRun: true }) : null;
    // The update rewrites the block, so its finding is not left for the agent.
    if (wiring && managedBlock?.lines) {
      const findings = wiring.findings.filter((finding) => finding.check !== 'managed-block');
      wiring = { ...wiring, findings, wired: !findings.length };
    }
    out(opts.json, { ...plan, wiring, ...(managedBlock ? { managedBlock } : {}), ...(mode === 'update' ? { openQueues: open } : {}) },
      [formatPlan(plan), ...formatManagedBlock(managedBlock, { planned: true }), ...formatWiring(wiring, '  ', { planned: true }), ...openLines].join('\n'));
    return;
  }
  // A major update changes how the project works. Installed 1.x instructions run
  // `update --yes` and expect a plan that stops, so an unattended run stops here.
  const major = (version?: string) => Number.parseInt(version ?? '', 10);
  if (mode === 'update' && installed && !interactiveConsent(opts) && !opts.major && major(installed.joycraft) < major(plan.to.joycraft)) {
    const managedBlock = await refreshManagedBlock(root, { dryRun: true });
    out(opts.json, { status: 'major', exitCode: 1, from: installed.joycraft, to: plan.to.joycraft, changes: MAJOR_CHANGES, plan, ...(managedBlock ? { managedBlock } : {}) }, [
      `Joycraft ${plan.to.joycraft} is a major update from ${installed.joycraft}. Nothing changed.`,
      formatPlan(plan), ...formatManagedBlock(managedBlock, { planned: true }),
      'What changes:', ...MAJOR_CHANGES.map((line) => `  - ${line}`),
      'Show the user this plan and these changes. After their yes, run: npx joycraft@latest update . --yes --major',
    ].join('\n'));
    process.exitCode = 1;
    return;
  }
  const guardAnswer = await answerGuard(plan.guard, opts);
  if (guardAnswer === 'stop') return;
  plan.guardAnswer = guardAnswer;
  if (!plan.actions.some((action) => action.kind !== 'conflict') && !plan.gitignore.length && !guardAnswer) {
    // A stale block between Joycraft's markers is rewritten even when no file changes.
    const managedBlock = mode === 'update' ? await refreshManagedBlock(root) : null;
    if (mode === 'update') recordVersion(root, plan.to.joycraft);
    const wiring = await checkWiring(root);
    out(opts.json, { status: 'noop', exitCode: 0, version: plan.to.joycraft, hosts, plan, wiring, ...(managedBlock ? { managedBlock } : {}) },
      [`Joycraft ${plan.to.joycraft} is up to date for ${hosts.join(', ')}.`, ...formatManagedBlock(managedBlock), ...formatWiring(wiring)].join('\n'));
    return;
  }
  if (opts.yes && !opts.json && openLines.length) console.log(openLines.join('\n'));
  const question = !installed ? 'Install Joycraft?' : openLines.length ? 'Update now? (No waits until the queue ends)' : 'Update Joycraft?';
  if (!(await approved(opts, [formatPlan(plan), ...openLines].join('\n'), question))) return;
  const result = applyInstall(plan);
  // The CLI writes no entry file, except that `update` rewrites the text between
  // Joycraft's markers in AGENTS.md (backed up); the agent wires up the rest.
  const managedBlock = mode === 'update' ? await refreshManagedBlock(root, { backup: result.backup }) : null;
  const wiring = await checkWiring(root);
  out(opts.json, { status: 'applied', exitCode: 0, version: plan.to.joycraft, hosts, ...result, wiring, ...(managedBlock ? { managedBlock } : {}), ...(mode === 'update' ? { openQueues: open } : {}) }, [
    `${installed ? 'Updated' : 'Installed'} Joycraft ${plan.to.joycraft} for ${hosts.join(', ')}: ${result.written.length} written, ${result.removed.length} removed.`,
    ...(result.backup ? [`Previous files are in ${result.backup}/.`] : []),
    ...formatManagedBlock(managedBlock),
    ...guardDone(guardAnswer),
    ...result.conflicts.map((path) => `Kept your file (not installed): ${path}`),
    ...(installed || wiring?.findings.length ? [] : ['Next: open your coding agent here and say what you want to build. Joycraft sets up the rest.']),
    ...formatWiring(wiring),
  ].join('\n'));
}

const program = new Command();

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
  .option('--keep-custom', 'Migration: keep customized 0.7 files in place')
  .option('--archive-custom', 'Migration: archive customized 0.7 files with the rest')
  .option('--recover', 'Undo an interrupted update or migration')
  .option('--major', 'Apply an update to a new major version without asking (after the user agreed)')
  .option('--legacy-guard <answer>', 'The old 0.7 shell guard: remove (backed up) or keep')
  .action(async (dir: string, opts: InstallOptions) => {
    try { await install(dir, opts, name); }
    catch (error) { console.error(`Error: ${(error as Error).message}`); process.exitCode = 1; }
  });

installCommand('init', 'Install Joycraft into a project');
installCommand('update', 'Update Joycraft, or migrate a 0.7 install with --migrate');

program
  .command('rollback')
  .description('Restore the backup made during a 0.7 migration')
  .argument('[backup]', 'Backup folder name or timestamp (default: the latest migration)')
  .option('--dir <dir>', 'Project directory', '.')
  .option('--yes', 'Apply the rollback')
  .option('--force', 'Also remove Joycraft files edited after the migration')
  .action((backup: string | undefined, opts: { dir: string; yes?: boolean; force?: boolean }) => {
    try {
      const plan = planRollback(opts.dir, backup, { force: opts.force });
      console.log(formatRollback(plan));
      if (!opts.yes) { console.log('\nNothing changed. Re-run with --yes to roll back.'); return; }
      applyRollback(plan);
      console.log('Rolled back.');
    } catch (error) { console.error(`Error: ${(error as Error).message}`); process.exitCode = 1; }
  });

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
    const wiring = result.installed ? await checkWiring(dir) : null;
    out(opts.json, { ...result, wiring }, !result.installed ? 'Joycraft is not installed here.'
      : [`Joycraft ${result.tag}: ${result.ok ? 'ok' : 'needs attention'}`, ...result.missing.map((path) => `  missing: ${path}`),
        ...result.edited.map((path) => `  edited: ${path}`),
        ...(wiring?.findings ?? []).map((finding) => `  advice (${finding.path}): ${finding.detail}`),
        ...(wiring?.findings.length ? [`  To wire it up, tell your agent: "${WIRING_SENTENCE}"`] : [])].join('\n'));
    if (!result.ok) process.exitCode = 1;
  });

if (process.argv.length <= 2) {
  program.outputHelp();
  process.exit(0);
}

program.parse();
