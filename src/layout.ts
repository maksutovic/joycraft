import { accessSync, constants, existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { payloadRoot } from './payload.js';
import type { Locked } from './files.js';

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
  /** The whole new joycraft.yaml, and the file it was made from (null for none). */
  text: string;
  from: string | null;
}

interface MovePlan { problems: string[]; others: string[] | null }

interface ConfigModule {
  parseYaml(text: string): Record<string, unknown>;
  readConfig(root: string): { paths: WorkPaths & { readOnly: string[] } };
  parseConfig(root: string, text: string): { paths: WorkPaths & { readOnly: string[] } };
  readOnlyRoot(paths: { readOnly: string[] }, file: string, root: string): string | null;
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
 * A project that never had Joycraft: no manifest, no marker or runtime command of Joycraft
 * in its entry files and no spec queue. The word Joycraft, or a joycraft.yaml, is no install. Its docs/features, docs/archive and
 * docs/context are its own, so Joycraft uses joycraft/ and offers no move.
 */
export function neverHadJoycraft(dir: string, installed: boolean): boolean {
  const root = resolve(dir);
  if (installed) return false;
  const names = (file: string) => { try { return /<!--\s*\/?joycraft:managed|\.joycraft\/runtime\//.test(readFileSync(join(root, file), 'utf8')); } catch { return false; } };
  return !names('AGENTS.md') && !names('CLAUDE.md') && !hasQueue(root, 'docs/features') && !hasQueue(root, 'docs/archive');
}

const reason = (error: unknown) => (error as Error).message.replace(/^joycraft\.yaml:? ?/, '');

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
    const parsed = text === null ? null : config.parseYaml(text).paths;
    const explicit = (typeof parsed === 'object' && parsed !== null ? parsed : {}) as Record<string, unknown>;
    if (text !== null && KEYS.every((key) => typeof explicit[key] === 'string')) { config.parseConfig(root, text); return null; }
    const current = fresh && !KEYS.some((key) => key in explicit) ? config.defaults.paths : config.readConfig(root).paths;
    const paths = { features: current.features, archive: current.archive, context: current.context };
    if (lstatSync(join(root, CONFIG_FILE), { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error(`it is a symbolic link. Add these under "paths:" yourself: ${KEYS.map((key) => `${key}: ${paths[key]}`).join(', ')}`);
    }
    if (text !== null && !Buffer.from(text).equals(readFileSync(join(root, CONFIG_FILE)))) {
      throw new Error(`it is not UTF-8 text. Save it as UTF-8, or add these under "paths:" yourself: ${KEYS.map((key) => `${key}: ${paths[key]}`).join(', ')}`);
    }
    plan = { create: text === null, paths, legacy: same(paths, config.legacyPaths), text: config.withPaths(text, paths), from: text };
    // The settings must be valid with the new lines too, or every Joycraft command would stop.
    config.parseConfig(root, plan.text);
  } catch (error) { return { error: `${CONFIG_FILE} was not changed: ${reason(error)}` }; }
  if (text !== null) try { accessSync(join(root, CONFIG_FILE), constants.W_OK); } catch { throw stop('is write-protected, and it needs the three work folders'); }
  return plan;
}

/**
 * The settings an install will run with: `text` is the joycraft.yaml it writes, else the
 * file there now. `locked` names the read-only folder (paths.readOnly) that holds a path.
 */
export async function checkConfig(dir: string, text?: string): Promise<{ error: string | null; locked: Locked }> {
  const root = resolve(dir);
  const config = await configModule();
  try {
    const { paths } = text === undefined ? config.readConfig(root) : config.parseConfig(root, text);
    return { error: null, locked: (path) => config.readOnlyRoot(paths, path, root) };
  } catch (error) { return { error: `${CONFIG_FILE} is not valid: ${reason(error)}`, locked: () => null }; }
}

/** The plan's lines for joycraft.yaml. */
export function formatPaths(plan: PathsPlan | { error: string } | null): string[] {
  if (!plan) return [];
  if ('error' in plan) return [`  ${plan.error}. Fix this first: install and update stop until then.`.replace(/\.\. /, '. ')];
  const folders = KEYS.map((key) => plan.paths[key]).join(', ');
  const verb = plan.create ? `${CONFIG_FILE} (new) records` : `${CONFIG_FILE} gains paths (backed up); it records`;
  return [plan.legacy || !plan.create
    ? `  ${verb} the folders this project uses now: ${folders}. Nothing moves.`
    : `  ${verb} Joycraft's folders: ${folders}.`];
}

/** A folder argument as a shell reads it back. */
export function quoted(dir: string): string {
  if (/^[\w@%+=:,./-]+$/.test(dir)) return dir;
  return process.platform === 'win32' ? `"${dir}"` : `'${dir.replaceAll("'", "'\\''")}'`;
}

/** The command for a runtime script of the project in `dir`, as the user named that folder. */
export const runtimeCommand = (dir: string, script: string): string =>
  `node ${quoted(`${dir === '.' ? '' : `${dir.replace(/[\\/]+$/, '')}/`}.joycraft/runtime/${script}`)}`;
const moveCommand = (dir: string, flag = ''): string => `${runtimeCommand(dir, 'layout.mjs')} move${flag}${dir === '.' ? '' : ` --root ${quoted(dir)}`}`;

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
 * declined, or already has a joycraft/ work folder. Update never runs it. The commands name `dir` as the user gave it.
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
    ...moves.map((key) => `  git ${dir === '.' ? '' : `-C ${quoted(dir)} `}mv ${current[key]} ${config.defaults.paths[key]}`),
    `  and rewrites the paths in ${CONFIG_FILE}, the lines in AGENTS.md and CLAUDE.md that name these folders (Context Map rows included) and the links in the moved context pages. It commits nothing.`,
    ...(plan.others?.length ? [`  ${plan.others.length} other file(s) also name these folders. The move does not change them; the preview lists them.`] : []),
    `  Preview: ${moveCommand(dir)}`,
  ];
}

/**
 * The offer after an applied update, with the question last. A plan prints the
 * offer without it: an agent read the instruction there as plan detail and never asked.
 */
export function askMove(offer: string[], dir: string): string[] {
  if (!offer.length) return [];
  const folders = offer.map((line) => /^ {2}git (?:-C .+ )?mv (\S+) \S+$/.exec(line)?.[1]).filter(Boolean).join(', ');
  return [
    ...offer,
    'Agent that ran this command: the update is done and one question is open. End your final message to the user with it, word for word:',
    `  "Joycraft keeps its work in ${folders}. It can keep these folders in joycraft/ instead, apart from your docs/. Do you want me to move them? Nothing moves without your yes."`,
    `On a yes, run ${moveCommand(dir, ' --yes')}, show the result, and ask before you edit any other file it lists. On a no, run ${moveCommand(dir, ' --decline')}, which stops this offer.`,
  ];
}
