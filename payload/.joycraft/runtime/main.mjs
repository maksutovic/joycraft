import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** True when this module is the script node was asked to run, also through a symbolic link or on Windows. */
export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try { return metaUrl === pathToFileURL(realpathSync(resolve(process.argv[1]))).href; } catch { return false; }
}
