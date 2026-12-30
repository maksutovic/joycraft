import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { payloadRoot } from './payload.js';

/** A feature whose queue still has specs that are not done. */
export interface OpenQueue { feature: string; notDone: number }

const QUEUE = join('specs', '.joycraft-spec-queue.json');

const LEGACY_FEATURES = 'docs/features';

/** The project's features folder: joycraft.yaml `paths.features`, read by this package's own config reader. With a mistake elsewhere in the file, the folder it names still counts. */
export async function featuresFolder(root: string): Promise<string> {
  const config = await import(pathToFileURL(join(payloadRoot(), '.joycraft', 'runtime', 'config.mjs')).href);
  try { return config.readConfig(root).paths.features; } catch { /* read the one setting */ }
  try {
    const named = config.parseYaml(readFileSync(join(root, 'joycraft.yaml'), 'utf8')).paths?.features;
    if (typeof named === 'string' && !named.split('/').includes('..')) return posix.normalize(named);
  } catch { /* the 1.x default */ }
  return LEGACY_FEATURES;
}

/**
 * Features whose queue has a spec not `done` (`todo` or `in-review`). Read only;
 * an unreadable queue is skipped. Updating now would make the rest of such a
 * queue follow the new rules. status.mjs also reads the 1.x folder docs/features, so a queue there counts too.
 */
export async function openQueues(root: string): Promise<OpenQueue[]> {
  // Two names can lead to one folder.
  const homes = new Set([await featuresFolder(root), LEGACY_FEATURES].map((folder) => join(root, folder))
    .filter((home) => statSync(home, { throwIfNoEntry: false })?.isDirectory()).map((home) => realpathSync.native(home)));
  const open: OpenQueue[] = [];
  const entries = [...homes].flatMap((home) => readdirSync(home, { withFileTypes: true }).filter((item) => item.isDirectory()).map(({ name }) => ({ home, name })));
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(entry.home, entry.name, QUEUE);
    if (!existsSync(file)) continue;
    try {
      const queue = JSON.parse(readFileSync(file, 'utf8'));
      const notDone = (Array.isArray(queue.specs) ? queue.specs : []).filter((spec: { status?: unknown }) => spec?.status !== 'done').length;
      if (notDone) open.push({ feature: typeof queue.feature === 'string' ? queue.feature : entry.name, notDone });
    } catch { /* an unreadable queue names nothing */ }
  }
  return open;
}

export function openQueueLines(open: readonly OpenQueue[], version: string): string[] {
  if (!open.length) return [];
  const shown = open.slice(0, 5).map(({ feature, notDone }) => `${feature} (${notDone})`).join(', ');
  const more = open.length > 5 ? ` and ${open.length - 5} more` : '';
  return [`Specs not done in ${open.length} ${open.length === 1 ? 'feature' : 'features'}: ${shown}${more}. If you update now, they follow Joycraft ${version} rules. You can update after the queue. If the user already said to update now, do not ask again.`];
}
