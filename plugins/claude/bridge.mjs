// The panel's only way into a project. It runs the Joycraft that the project installed, so the
// brief and joycraft.yaml keep one reader and one writer. It starts after a press by the person
// or a call by the agent, never by itself.
//   node bridge.mjs state <folder> [project]  open questions and saved councils
//   node bridge.mjs load <folder> <brief>     the open questions of one brief
//   node bridge.mjs answer <root> <brief>     save the JSON on stdin
//   node bridge.mjs map <folder>              the Context Map, its pages and what is wrong with them
//   node bridge.mjs page <root> <page>        the text of one mapped page
// It always prints one JSON object. `problem` says in plain words what went wrong.
import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const [command, folder, asked] = process.argv.slice(2);
const OLD = 'This project has an older Joycraft. Ask the agent to update it: "update Joycraft".';
const NONE = 'No Joycraft in this folder. Is the project in a folder below it? Open the panel with its path: in Claude, type /joycraft and the path. Or ask the agent to install Joycraft.';

/** The nearest folder at or above `start` that has Joycraft. */
function projectRoot(start) {
  for (let dir = existsSync(start) ? realpathSync(start) : resolve(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.joycraft/runtime/artifacts/cli.mjs'))) return dir;
    if (dirname(dir) === dir) return null;
  }
}

function joycraft(root, script, args, input = '') {
  const ran = spawnSync(process.execPath, [join(root, '.joycraft/runtime', script), ...args], { cwd: root, encoding: 'utf8', input, timeout: 30_000, maxBuffer: 32_000_000 });
  // An older runtime answers an unknown command with its usage text, not with JSON.
  if (ran.status !== 0) return { problem: /stopped: Use |Unknown or repeated argument|Cannot find module/.test(ran.stderr) ? OLD : ran.stderr.trim().split('\n').at(-1).replace(/^[\w ]+ stopped: /, '') || 'Joycraft gave no answer.' };
  try { return JSON.parse(ran.stdout); } catch { return { problem: OLD }; }
}

function main() {
  if (!existsSync(folder)) return { problem: `There is no folder ${folder}.` };
  // A page is not looked up from its own folder: the project's map decides which pages can be read.
  const file = asked === undefined || command === 'page' ? null : resolve(folder, asked);
  const start = command === 'state' && file ? file : file ? dirname(file) : statSync(folder).isDirectory() ? folder : dirname(folder);
  if (command === 'state' && !existsSync(start)) return { problem: `There is no folder ${asked} in ${folder}.` };
  const root = projectRoot(start);
  if (!root) return { problem: NONE };
  if (command === 'state') {
    const { briefs = [], problems = [], problem } = joycraft(root, 'artifacts/cli.mjs', ['open']);
    const saved = joycraft(root, 'council.mjs', ['saved']);
    return { root, briefs, problems, councils: saved.councils ?? [], ...(problem ? { problem } : {}), ...(saved.problem ? { councilProblem: saved.problem } : {}) };
  }
  if (command === 'map') return { root, ...joycraft(root, 'map-view.mjs', []) };
  if (command === 'page') return { root, ...joycraft(root, 'map-view.mjs', ['--page', asked]) };
  const brief = relative(root, existsSync(file) ? realpathSync(file) : file).split(sep).join('/');
  if (command === 'load') {
    const { briefs, problem } = joycraft(root, 'artifacts/cli.mjs', ['open', '--brief', brief]);
    return problem ? { root, problem } : { root, ...briefs[0] };
  }
  let input = '';
  return new Promise(accept => {
    process.stdin.on('data', part => { input += part; });
    process.stdin.on('end', () => accept({ root, ...joycraft(root, 'artifacts/cli.mjs', ['answer', '--brief', brief, '--change'], input) }));
  });
}

console.log(JSON.stringify(await main()));
