import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseJson, readLocal, relativePath } from './identity.mjs';

// What a queue's preflights found, in <feature>/preflight.json. preflight.mjs writes it. The coordinator
// reads it here, and not from preflight.mjs, because that one imports the coordinator.

export const recordFile = queuePath => path.posix.join(path.posix.dirname(path.posix.dirname(queuePath)), 'preflight.json');
export const runsOf = (root, queuePath) => { try { return JSON.parse(readFileSync(path.join(root, recordFile(queuePath)), 'utf8')).runs ?? []; } catch { return []; } };

/** The specs that the last preflight of this queue left waiting for a broken tool. */
export const waitingSpecs = (root, queuePath) => runsOf(root, relativePath(queuePath)).at(-1)?.waiting ?? [];

/** True when a queue with work to start has no finished preflight from this session in the last 12 hours. */
export function preflightDue(root, queuePath, session, now = Date.now()) {
  const queue = parseJson(readLocal(root, queuePath), queuePath);
  const last = runsOf(root, queuePath).at(-1);
  return queue.specs.some(spec => spec.status === 'todo')
    && !(last && last.session === session && now - Date.parse(last.at) < 12 * 3600_000 && !last.rows.some(row => row.result === 'untried'));
}
