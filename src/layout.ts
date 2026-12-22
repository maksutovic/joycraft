import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { payloadRoot } from './payload.js';

// Joycraft 2.0 keeps its work folders in joycraft/ (1.x: docs/). The runtime reads them
// from joycraft.yaml, and tools outside Joycraft read the same keys with the old docs/
// defaults. So install and update write the three folders into joycraft.yaml: a new
// project gets joycraft/, an existing project gets the folders it uses now, and
// nothing moves. Moving an existing project is a separate step that the user chooses.

export const CONFIG_FILE = 'joycraft.yaml';
const KEYS = ['features', 'archive', 'context'] as const;
type WorkPaths = Record<(typeof KEYS)[number], string>;

export interface PathsPlan {
  /** joycraft.yaml does not exist yet. */
  create: boolean;
  paths: WorkPaths;
  /** The project keeps the 1.x docs/ folders. */
  legacy: boolean;
  /** The whole new joycraft.yaml. */
  text: string;
}

interface MovePlan { problems: string[]; others: string[] | null }

interface ConfigModule {
  parseYaml(text: string): Record<string, unknown>;
  readConfig(root: string): { paths: WorkPaths & { readOnly: string[] } };
  withPaths(text: string | null, paths: WorkPaths): string;
  defaults: { paths: WorkPaths };
  legacyPaths: WorkPaths;
}

/** The payload's own config reader: the package never runs code from the project. */
async function configModule(): Promise<ConfigModule> {
  return import(pathToFileURL(join(payloadRoot(), '.joycraft', 'runtime', 'config.mjs')).href) as Promise<ConfigModule>;
}

const same = (a: WorkPaths, b: WorkPaths) => KEYS.every((key) => a[key] === b[key]);

/** True for a spec queue under `folder`: Joycraft 1.x wrote these, so the folder is its own. */
function hasQueue(root: string, folder: string): boolean {
  try { return readdirSync(join(root, folder), { recursive: true }).some((name) => /(^|[\\/])\.joycraft-spec-queue\.json$/.test(String(name))); } catch { return false; }
}

/**
 * A project that never had Joycraft: no manifest, no joycraft.yaml, no Joycraft text
 * in its entry files and no spec queue. Its docs/features, docs/archive and
 * docs/context are its own, so Joycraft uses joycraft/ and offers no move.
 */
export function neverHadJoycraft(dir: string, installed: boolean): boolean {
  const root = resolve(dir);
  if (installed || lstatSync(join(root, CONFIG_FILE), { throwIfNoEntry: false })) return false;
  const names = (file: string) => { try { return /joycraft/i.test(readFileSync(join(root, file), 'utf8')); } catch { return false; } };
  return !names('AGENTS.md') && !names('CLAUDE.md') && !hasQueue(root, 'docs/features') && !hasQueue(root, 'docs/archive');
}

const stop = (why: string) => new Error(`${CONFIG_FILE} ${why}. Fix or remove it, then run the command again. Nothing changed.`);

/** The text of joycraft.yaml, or null for none. Throws, before any write, for one that cannot be read. */
function configText(root: string): string | null {
  const file = join(root, CONFIG_FILE);
  if (!lstatSync(file, { throwIfNoEntry: false })) return null;
  if (!existsSync(file)) throw stop('is a symbolic link to a file that does not exist');
  try { return readFileSync(file, 'utf8'); } catch (error) { throw stop(`cannot be read (${(error as NodeJS.ErrnoException).code})`); }
}

/**
 * What install or update writes to joycraft.yaml: null when it already names the
 * three folders, `{ error }` when it has a mistake or cannot be edited safely
 * (nothing is written then). The folders are the ones the runtime uses now; `fresh`
 * is a project that never had Joycraft.
 */
export async function planPaths(dir: string, { fresh = false } = {}): Promise<PathsPlan | { error: string } | null> {
  const root = resolve(dir);
  const config = await configModule();
  const text = configText(root);
  let plan: PathsPlan;
  try {
    const current = fresh ? config.defaults.paths : config.readConfig(root).paths;
    const explicit = (text === null ? {} : (config.parseYaml(text).paths ?? {})) as Record<string, unknown>;
    if (KEYS.every((key) => typeof explicit[key] === 'string')) return null;
    const paths = { features: current.features, archive: current.archive, context: current.context };
    if (lstatSync(join(root, CONFIG_FILE), { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`it is a symbolic link. Add these under "paths:" yourself: ${KEYS.map((key) => `${key}: ${paths[key]}`).join(', ')}`);
    }
    plan = { create: text === null, paths, legacy: same(paths, config.legacyPaths), text: config.withPaths(text, paths) };
  } catch (error) {
    const why = (error as Error).message.replace(new RegExp(`^${CONFIG_FILE.replace('.', '\\.')}:? ?`), '');
    return { error: `${CONFIG_FILE} was not changed: ${why}` };
  }
  if (text !== null) try { accessSync(join(root, CONFIG_FILE), constants.W_OK); } catch { throw stop('is write-protected, and it needs the three work folders'); }
  return plan;
}

/** The plan's lines for joycraft.yaml. */
export function formatPaths(plan: PathsPlan | { error: string } | null): string[] {
  if (!plan) return [];
  if ('error' in plan) return [`  ${plan.error}`];
  const folders = KEYS.map((key) => plan.paths[key]).join(', ');
  const verb = plan.create ? `${CONFIG_FILE} (new) records` : `${CONFIG_FILE} gains paths (backed up); it records`;
  return [plan.legacy || !plan.create
    ? `  ${verb} the folders this project uses now: ${folders}. Nothing moves.`
    : `  ${verb} Joycraft's folders: ${folders}.`];
}

/** The project's answer to the move offer, kept in `.joycraft/preferences.json`. */
function moveDeclined(root: string): boolean {
  try {
    const preferences = JSON.parse(readFileSync(join(root, '.joycraft', 'preferences.json'), 'utf8'));
    return preferences?.layout?.move === 'declined';
  } catch { return false; }
}

/**
 * The opt-in move for a project that keeps the 1.x docs/ folders: the exact
 * commands and what they change. None when the project uses other folders, has
 * declined, or already has a joycraft/ work folder. Update never runs it.
 */
export async function moveOffer(dir: string, paths?: WorkPaths): Promise<string[]> {
  const root = resolve(dir);
  const config = await configModule();
  let current: WorkPaths;
  try { current = paths ?? config.readConfig(root).paths; } catch { return []; }
  if (!same(current, config.legacyPaths) || moveDeclined(root)) return [];
  if (KEYS.some((key) => existsSync(join(root, config.defaults.paths[key])))) return [];
  const moves = KEYS.filter((key) => existsSync(join(root, current[key])));
  if (!moves.length) return [];
  // A move that would refuse (an open spec queue, a folder in the way) is not offered: a later update offers it.
  let plan: MovePlan;
  try {
    const layout = await import(pathToFileURL(join(payloadRoot(), '.joycraft', 'runtime', 'layout.mjs')).href) as { planMove(root: string): MovePlan };
    plan = layout.planMove(root);
  } catch { return []; }
  if (plan.problems.length) return [];
  return [
    'Optional move, not part of this update: Joycraft 2.0 keeps its own folders in joycraft/, apart from your docs/. It moves:',
    ...moves.map((key) => `  git mv ${current[key]} ${config.defaults.paths[key]}`),
    `  and rewrites the paths in ${CONFIG_FILE}, the lines in AGENTS.md and CLAUDE.md that name these folders (Context Map rows included) and the links in the moved context pages. It commits nothing.`,
    ...(plan.others?.length ? [`  ${plan.others.length} other file(s) also name these folders. The move does not change them; the preview lists them.`] : []),
    '  Preview: node .joycraft/runtime/layout.mjs move',
  ];
}

/**
 * The offer after an applied update, with the question last. A plan prints the
 * offer without it: an agent read the instruction there as plan detail and never asked.
 */
export function askMove(offer: string[]): string[] {
  if (!offer.length) return [];
  const folders = offer.map((line) => /^ {2}git mv (\S+) /.exec(line)?.[1]).filter(Boolean).join(', ');
  return [
    ...offer,
    'Agent that ran this command: the update is done and one question is open. End your final message to the user with it, word for word:',
    `  "Joycraft keeps its work in ${folders}. It can keep these folders in joycraft/ instead, apart from your docs/. Do you want me to move them? Nothing moves without your yes."`,
    'On a yes, run node .joycraft/runtime/layout.mjs move --yes, show the result, and ask before you edit any other file it lists. On a no, run node .joycraft/runtime/layout.mjs move --decline, which stops this offer.',
  ];
}
