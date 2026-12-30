import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The vendored Joycraft bundle that ships in this package (payload/PIN pins its source). */
export interface Pin {
  schemaVersion: 1;
  source: string;
  tag: string;
  commit: string;
  files: Record<string, string>;
}

export const HOSTS = ['claude', 'codex', 'pi', 'omp', 'copilot', 'opencode', 'antigravity'] as const;
export type Host = (typeof HOSTS)[number];

export const HOST_LABELS: Record<Host, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  pi: 'Pi',
  omp: 'Oh My Pi',
  copilot: 'GitHub Copilot CLI',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
};

export const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');

/** payload/ beside dist/ in the package, or beside src/ in a checkout. */
export function payloadRoot(start = dirname(fileURLToPath(import.meta.url))): string {
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, 'payload', 'PIN'))) return join(dir, 'payload');
    if (dirname(dir) === dir) throw new Error('This Joycraft package has no payload/PIN');
  }
}

export function readPin(root = payloadRoot()): Pin {
  const pin = JSON.parse(readFileSync(join(root, 'PIN'), 'utf8')) as Pin;
  if (pin.schemaVersion !== 1 || typeof pin.commit !== 'string' || !pin.files) throw new Error('Unsupported payload PIN');
  return pin;
}

/** This package's own version. */
export const packageVersion = (): string => String(JSON.parse(readFileSync(join(payloadRoot(), '..', 'package.json'), 'utf8')).version);

/** True for a beta version such as 2.0.0-beta.1. */
export const isBeta = (version: string): boolean => version.includes('-');

/** How a message names this package for npx. While a beta runs, npm's `latest` is the older stable version. */
export const cliName = (): string => (isBeta(packageVersion()) ? 'joycraft@beta' : 'joycraft@latest');

export interface PlannedFile { path: string; source: string; bytes: Buffer }

const CLAUDE_TO_ANTIGRAVITY_TOOLS: Record<string, string> = {
  Read: 'read_file',
  Edit: 'edit_file',
  Write: 'write_file',
  Bash: 'run_command',
};

const CLAUDE_TO_ANTIGRAVITY_MODELS: Record<string, string> = {
  inherit: 'inherit',
  haiku: 'flash',
  sonnet: 'inherit',
  opus: 'pro',
  flash: 'flash',
  pro: 'pro',
};

const DEFAULT_ANTIGRAVITY_AGENT_TOOLS = [
  'read_file',
  'edit_file',
  'write_file',
  'run_command',
  'send_message',
];

/**
 * Translate a Claude Code agent Markdown definition (`payload/.claude/agents/*.md`)
 * into Antigravity's `.agents/agents/<name>.md` format.
 */
export function renderAntigravityAgent(content: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(content);
  if (!match) throw new Error('Agent markdown is missing YAML frontmatter');
  const [, rawFrontmatter, body] = match;
  const outLines: string[] = [];
  let hasTools = false;
  let hasSubagent = false;
  let hasMainAgent = false;
  for (const line of rawFrontmatter.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const field = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!field) throw new Error(`Unsupported frontmatter line in agent: ${line}`);
    const [, key, rawValue] = field;
    const value = rawValue.trim();
    if (key === 'effort') continue;
    if (key === 'tools') {
      hasTools = true;
      const tools = value.split(/[\s,]+/).filter(Boolean).map((tool) => {
        const mapped = CLAUDE_TO_ANTIGRAVITY_TOOLS[tool];
        if (!mapped) throw new Error(`Unsupported tool for Antigravity agent: ${tool}`);
        return mapped;
      });
      outLines.push('tools:');
      for (const tool of tools) outLines.push(`  - ${tool}`);
      continue;
    }
    if (key === 'model') {
      const mapped = CLAUDE_TO_ANTIGRAVITY_MODELS[value];
      if (!mapped) throw new Error(`Unsupported model for Antigravity agent: ${value}`);
      outLines.push(`model: ${mapped}`);
      continue;
    }
    if (key === 'subagent') hasSubagent = true;
    if (key === 'mainAgent') hasMainAgent = true;
    outLines.push(`${key}: ${value}`);
  }
  if (!hasTools) {
    outLines.push('tools:');
    for (const tool of DEFAULT_ANTIGRAVITY_AGENT_TOOLS) outLines.push(`  - ${tool}`);
  }
  if (!hasSubagent) outLines.push('subagent: true');
  if (!hasMainAgent) outLines.push('mainAgent: false');
  return `---\n${outLines.join('\n')}\n---\n${body.replaceAll('.claude/skills/', '.agents/skills/')}`;
}

/**
 * A Claude Code agent definition as GitHub Copilot CLI reads it from `.claude/agents/`.
 * Copilot passes `model: inherit` through as a model name and refuses to start the agent
 * ("The requested model is not supported"); without the field it uses the session's model,
 * and Claude Code falls back to its default subagent model, which is the parent's.
 */
export function renderCopilotAgent(content: string): string {
  const match = /^(---\r?\n)([\s\S]*?\r?\n)(---\r?\n[\s\S]*)$/.exec(content);
  if (!match) return content;
  return match[1] + match[2].replace(/^model:[ \t]*inherit[ \t]*\r?\n/m, '') + match[3];
}

/** Antigravity's optional wave loop: its skill, controller and wave agents. No other host installs them. */
const ANTIGRAVITY_ONLY = /^(?:\.agents\/skills\/joycraft-wave\/|\.joycraft\/runtime\/wave-ctl\.mjs$|\.joycraft\/templates\/antigravity\/)/;

/** The beta skill and its script. Only a beta installs them, so the first stable update removes them. */
const BETA_ONLY = /^(?:\.agents\/skills\/joycraft-beta\/|\.joycraft\/runtime\/beta\.mjs$)/;

/**
 * Where each payload file goes for the chosen hosts. Every host but Claude Code
 * reads `.agents/skills/`; Claude Code reads `.claude/skills/` and its agents;
 * when Copilot CLI is chosen too, it reads those agents, so they omit `model: inherit`;
 * Antigravity also receives translated custom subagents in `.agents/agents/`
 * and the wave files.
 */
export function filesForHosts(hosts: readonly Host[], root = payloadRoot(), pin = readPin(root), beta = isBeta(packageVersion())): PlannedFile[] {
  const claude = hosts.includes('claude');
  const antigravity = hosts.includes('antigravity');
  // Copilot CLI also loads the custom agents that Claude Code's install writes to `.claude/agents/`.
  const copilot = hosts.includes('copilot');
  const shared = hosts.some((host) => host !== 'claude');
  const emittedAntigravityAgents = new Set<string>();
  const out: PlannedFile[] = [];
  for (const source of Object.keys(pin.files).sort()) {
    if (!antigravity && ANTIGRAVITY_ONLY.test(source)) continue;
    if (!beta && BETA_ONLY.test(source)) continue;
    // In a beta project, `joycraft@latest` in a shipped page would install the older stable version.
    const own = readFileSync(join(root, source));
    const bytes = beta && source.endsWith('.md') ? Buffer.from(own.toString('utf8').replaceAll('joycraft@latest', 'joycraft@beta')) : own;
    if (source.startsWith('.joycraft/')) out.push({ path: source, source, bytes });
    else if (source.startsWith('.agents/skills/')) {
      if (shared) out.push({ path: source, source, bytes });
      if (claude && !ANTIGRAVITY_ONLY.test(source)) {
        const path = source.replace(/^\.agents\/skills\//, '.claude/skills/');
        const text = source.endsWith('.md') ? Buffer.from(bytes.toString('utf8').replaceAll('.agents/skills/', '.claude/skills/')) : bytes;
        out.push({ path, source, bytes: text });
      }
    } else if (source.startsWith('.claude/agents/')) {
      if (claude) out.push({ path: source, source, bytes: copilot && source.endsWith('.md') ? Buffer.from(renderCopilotAgent(bytes.toString('utf8'))) : bytes });
      if (antigravity) {
        const path = source.replace(/^\.claude\/agents\//, '.agents/agents/');
        emittedAntigravityAgents.add(path);
        const templatePath = join(root, '.joycraft', 'templates', 'antigravity', basename(source));
        const text = source.endsWith('.md')
          ? (existsSync(templatePath) ? readFileSync(templatePath) : Buffer.from(renderAntigravityAgent(bytes.toString('utf8'))))
          : bytes;
        out.push({ path, source, bytes: text });
      }
    }
  }
  if (antigravity) {
    for (const source of Object.keys(pin.files).sort()) {
      if (!source.startsWith('.joycraft/templates/antigravity/') || !source.endsWith('.md')) continue;
      const agentPath = `.agents/agents/${basename(source)}`;
      if (emittedAntigravityAgents.has(agentPath)) continue;
      emittedAntigravityAgents.add(agentPath);
      out.push({ path: agentPath, source, bytes: readFileSync(join(root, source)) });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

// OpenMP's own variables (OMP_NUM_THREADS and the like) are common in shells and say nothing about Oh My Pi.
const OPENMP = /^OMP_(?:NUM_THREADS|THREAD_LIMIT|SCHEDULE|DYNAMIC|NESTED|MAX_ACTIVE_LEVELS|PROC_BIND|PLACES|STACKSIZE|WAIT_POLICY|CANCELLATION|DISPLAY_ENV|DISPLAY_AFFINITY|AFFINITY_FORMAT|DEFAULT_DEVICE|MAX_TASK_PRIORITY|TARGET_OFFLOAD|TOOL|TOOL_LIBRARIES|TOOL_VERBOSE_INIT|DEBUG|ALLOCATOR|NUM_TEAMS|TEAMS_THREAD_LIMIT|AVAILABLE_DEVICES)$/;

/** The host this CLI is running inside, from variables each host sets for its tools. */
export function detectHost(env: NodeJS.ProcessEnv = process.env): Host | null {
  // Oh My Pi sets CLAUDECODE too, beside its own OMPCODE. The runtime's host.mjs has the same rules.
  if (env.CLAUDE_CODE_ENTRYPOINT || (env.CLAUDECODE && !env.OMPCODE)) return 'claude';
  // CODEX_HOME is the user's own setting for the config folder; it is there in every shell.
  if (Object.keys(env).some((name) => name.startsWith('CODEX_') && name !== 'CODEX_HOME')) return 'codex';
  if (env.OPENCODE || Object.keys(env).some((name) => name.startsWith('OPENCODE_'))) return 'opencode';
  if (Object.keys(env).some((name) => name.startsWith('COPILOT_'))) return 'copilot';
  if (env.OMPCODE || env.OMP_CODING_AGENT || Object.keys(env).some((name) => name.startsWith('OMP_') && !OPENMP.test(name))) return 'omp';
  if (env.PI_CODING_AGENT) return 'pi';
  if (env.ANTIGRAVITY_AGENT || Object.keys(env).some((name) => name.startsWith('ANTIGRAVITY_'))) return 'antigravity';
  return null;
}

export function parseHosts(value: string): Host[] {
  const tokens = value.split(/[\s,]+/).map((token) => token.trim().toLowerCase()).filter(Boolean)
    .map((token) => (token === 'github-copilot' ? 'copilot' : token === 'agy' ? 'antigravity' : token));
  const unknown = tokens.filter((token) => !(HOSTS as readonly string[]).includes(token));
  if (unknown.length) throw new Error(`Unknown host: ${unknown.join(', ')}. Use ${HOSTS.join(', ')}`);
  return HOSTS.filter((host) => tokens.includes(host));
}
