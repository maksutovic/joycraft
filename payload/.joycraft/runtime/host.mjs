// The agent app that runs this command, from the variables each app sets for its
// tools. src/payload.ts has the same rules for the installer: change both together.

// OpenMP's own variables (OMP_NUM_THREADS and the like) say nothing about Oh My Pi.
const OPENMP = /^OMP_(?:NUM_THREADS|THREAD_LIMIT|SCHEDULE|DYNAMIC|NESTED|MAX_ACTIVE_LEVELS|PROC_BIND|PLACES|STACKSIZE|WAIT_POLICY|CANCELLATION|DISPLAY_ENV|DISPLAY_AFFINITY|AFFINITY_FORMAT|DEFAULT_DEVICE|MAX_TASK_PRIORITY|TARGET_OFFLOAD|TOOL|TOOL_LIBRARIES|TOOL_VERBOSE_INIT|DEBUG|ALLOCATOR|NUM_TEAMS|TEAMS_THREAD_LIMIT|AVAILABLE_DEVICES)$/;

/** App names that a person reads. */
export const hostLabels = Object.freeze({ claude: 'Claude Code', codex: 'Codex', antigravity: 'Antigravity', opencode: 'OpenCode', copilot: 'Copilot CLI', omp: 'Oh My Pi', pi: 'Pi' });

/** Every app whose variables are here. More than one when an app was started from another one's shell. */
export function detectHosts(env = process.env) {
  const names = Object.keys(env);
  const found = {
    // Oh My Pi sets CLAUDECODE too, beside its own OMPCODE.
    claude: env.CLAUDE_CODE_ENTRYPOINT || (env.CLAUDECODE && !env.OMPCODE),
    // CODEX_HOME is the user's own setting for the config folder; it is there in every shell.
    codex: names.some(name => name.startsWith('CODEX_') && name !== 'CODEX_HOME'),
    opencode: env.OPENCODE || names.some(name => name.startsWith('OPENCODE_')),
    copilot: names.some(name => name.startsWith('COPILOT_')),
    omp: env.OMPCODE || env.OMP_CODING_AGENT || names.some(name => name.startsWith('OMP_') && !OPENMP.test(name)),
    pi: env.PI_CODING_AGENT,
    antigravity: env.ANTIGRAVITY_AGENT || names.some(name => name.startsWith('ANTIGRAVITY_')),
  };
  return Object.keys(found).filter(host => found[host]);
}

/** The one app this runs in, or null when none or more than one could be it. */
export function currentHost(env = process.env) {
  const hosts = detectHosts(env);
  return hosts.length === 1 ? hosts[0] : null;
}
