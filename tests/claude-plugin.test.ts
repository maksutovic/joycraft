import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The panel itself is tested with `claude plugin test plugins/claude`. Here: what people install,
// and the bridge against the runtime that ships.
const repo = join(__dirname, '..');
const plugin = join(repo, 'plugins/claude');
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const temp = () => { const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-panel-'))); dirs.push(dir); return dir; };
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const BRIEF = 'joycraft/features/reading/brief.md';
const question = (id: string) => ({ id, status: 'open', question: `Which ${id}?`, answer: null, affected: [], options: [{ value: 'file', label: 'One file' }, { value: 'sqlite', label: 'A database' }] });

function project() {
  const root = temp();
  cpSync(join(repo, 'payload/.joycraft'), join(root, '.joycraft'), { recursive: true });
  put(root, 'joycraft.yaml', 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\ncouncil:\n  members:\n    - codex\n  saved:\n    release-panel:\n      stage: code\n');
  put(root, BRIEF, `---\nfeature: reading\ndecisions: ${JSON.stringify([question('storage'), question('shelf')])}\n---\n# Reading\n`);
  return root;
}
const bridge = (cwd: string, args: string[], input?: object) => {
  const ran = spawnSync(process.execPath, [join(plugin, 'bridge.mjs'), ...args], { cwd, encoding: 'utf8', input: input ? JSON.stringify(input) : '' });
  expect(ran.status, ran.stderr).toBe(0);
  return JSON.parse(ran.stdout);
};

describe('the Claude plugin', () => {
  it('[AC:panel-behavior] the marketplace lists a plugin that exists, and the README installs it by that name', () => {
    const market = json(join(repo, '.claude-plugin/marketplace.json'));
    expect(market.plugins.map((item: any) => [item.name, item.source])).toEqual([['joycraft', './plugins/claude']]);
    const manifest = json(join(repo, market.plugins[0].source, '.claude-plugin/plugin.json'));
    expect(manifest.name).toBe('joycraft');
    for (const file of json(join(plugin, 'hooks/hooks.json')).modules) expect(existsSync(join(plugin, 'hooks', file))).toBe(true);
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain('/plugin install joycraft --marketplace maksutovic/joycraft');
    // The guide names the tool that the plugin registers.
    expect(readFileSync(join(plugin, 'hooks/register.tsx'), 'utf8')).toContain("name: 'ask_decisions'");
    expect(readFileSync(join(repo, 'payload/.joycraft/references/artifacts.md'), 'utf8')).toContain('`ask_decisions`');
  });

  it('[AC:panel-behavior] the bridge reads and saves through the project\'s own Joycraft, from any folder in it', () => {
    const root = project();
    mkdirSync(join(root, 'src/deep'), { recursive: true });
    const state = bridge(root, ['state', join(root, 'src/deep')]);
    expect([state.root, state.problem, state.councilProblem]).toEqual([root, undefined, undefined]);
    expect(state.briefs.map((item: any) => [item.brief, item.questions.length])).toEqual([[BRIEF, 2]]);
    expect(state.councils).toEqual([{ name: 'release-panel', stage: 'code', members: ['codex'] }]);
    const loaded = bridge(root, ['load', root, BRIEF]);
    expect(loaded).toEqual({ root, ...state.briefs[0] });
    const saved = bridge(root, ['answer', root, BRIEF], { revision: loaded.revision, answers: [{ id: 'storage', answer: 'custom', note: 'Two "files"\nplease' }] });
    expect([saved.problem, saved.saved, saved.questions.map((item: any) => item.id)]).toEqual([undefined, ['storage'], ['shelf']]);
    expect(decisions(root)[0]).toMatchObject({ status: 'clarified', answer: 'custom', note: 'Two "files"\nplease' });
    // The panel looks for these words to load the brief again.
    expect(bridge(root, ['answer', root, BRIEF], { revision: loaded.revision, answers: [{ id: 'shelf', answer: 'file' }] }).problem).toMatch(/Brief changed/);
    expect(bridge(root, ['answer', root, BRIEF], { revision: saved.revision, answers: [{ id: 'storage', answer: 'file', change: true }] }).problem).toBeUndefined();
    // A brief outside the session folder is found from its own path.
    expect(bridge(temp(), ['load', temp(), join(root, BRIEF)]).root).toBe(root);
  });

  it('[AC:map-tab] the bridge reads the map and one page of it', () => {
    const root = project();
    expect(bridge(root, ['map', root]).problem).toMatch(/no AGENTS\.md/);
    put(root, 'AGENTS.md', '# App\n\n## Context Map\n\n| Page | When |\n|---|---|\n| `joycraft/context/a.md` | Always |\n');
    put(root, 'joycraft/context/a.md', '# A page\n');
    expect(bridge(root, ['map', root])).toMatchObject({ root, entry: { path: 'AGENTS.md' }, pages: [{ path: 'joycraft/context/a.md', title: 'A page', when: 'Always' }] });
    expect(bridge(root, ['page', root, 'joycraft/context/a.md'])).toEqual({ root, path: 'joycraft/context/a.md', text: '# A page\n' });
    expect(bridge(root, ['page', root, 'joycraft.yaml']).problem).toMatch(/not on the Context Map/);
  });

  it('[AC:panel-behavior] the bridge says in plain words what is missing', () => {
    const above = temp();
    expect(bridge(above, ['state', above]).problem).toMatch(/^No Joycraft in this folder/);
    expect(bridge(above, ['state', above, 'nope']).problem).toMatch(/^There is no folder nope/);
    const inside = project();
    expect(bridge(inside, ['state', inside, 'typo']).problem).toMatch(/^There is no folder typo in/);
    expect(bridge(above, ['state', dirname(inside), inside.split('/').at(-1)!]).root).toBe(inside);
    const old = temp();
    put(old, '.joycraft/runtime/artifacts/cli.mjs', "console.error('Artifact stopped: Use serve [--brief <path>], build'); process.exitCode = 1;\n");
    const state = bridge(old, ['state', old]);
    expect([state.problem, state.councilProblem]).toEqual([expect.stringMatching(/older Joycraft/), expect.stringMatching(/older Joycraft/)]);
    const root = project();
    expect(bridge(root, ['load', root, 'nope/brief.md']).problem).toMatch(/ENOENT|no such file/);
    put(root, 'joycraft.yaml', 'council:\n  quorum: 2\n');
    expect(bridge(root, ['state', root]).councilProblem).toContain('unknown setting council.quorum');
  });
});
const decisions = (root: string) => JSON.parse(/decisions: ([\s\S]*?)\n---/.exec(readFileSync(join(root, BRIEF), 'utf8'))![1]);
