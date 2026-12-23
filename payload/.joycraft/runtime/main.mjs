import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Git hands these to a hook (`git rev-parse --local-env-vars`, without the config ones). A command that
// inherits them works on this repository from any folder, also from its own throwaway one.
const gitVariables = ['GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_OBJECT_DIRECTORY', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_IMPLICIT_WORK_TREE', 'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE', 'GIT_NO_REPLACE_OBJECTS', 'GIT_REPLACE_REF_BASE', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_COMMON_DIR'];

/** The environment for a project's own command: `env` without the variables that tie Git to one repository. */
export const projectEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([name]) => !gitVariables.includes(name.toUpperCase())));

/** True when this module is the script node was asked to run, also through a symbolic link or on Windows. */
export function isMainModule(metaUrl) {
  if (!process.argv[1]) return false;
  try { return metaUrl === pathToFileURL(realpathSync(resolve(process.argv[1]))).href; } catch { return false; }
}
