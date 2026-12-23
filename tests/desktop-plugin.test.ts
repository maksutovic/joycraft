import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// The panel for the ChatGPT and Antigravity desktop apps: a local MCP server and one page.
const repo = join(__dirname, '..');
const plugin = join(repo, 'plugins/desktop');
const text = (file: string) => readFileSync(join(repo, file), 'utf8');
const json = (file: string) => JSON.parse(text(file));
const ends: Array<() => void> = [];
afterEach(() => { for (const end of ends.splice(0).reverse()) end(); });
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const BRIEF = 'joycraft/features/reading/brief.md';
const question = (id: string) => ({ id, status: 'open', question: `Which ${id}?`, answer: null, affected: [], options: [{ value: 'file', label: 'One file' }, { value: 'sqlite', label: 'A database' }] });

function project() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-desktop-')));
  ends.push(() => rmSync(root, { recursive: true, force: true }));
  cpSync(join(repo, 'payload/.joycraft'), join(root, '.joycraft'), { recursive: true });
  put(root, 'joycraft.yaml', 'paths:\n  features: joycraft/features\ncouncil:\n  members:\n    - codex\n  saved:\n    release-panel:\n      stage: code\n');
  put(root, BRIEF, `---\nfeature: reading\ndecisions: ${JSON.stringify([question('storage'), question('shelf')])}\n---\n# Reading\n`);
  put(root, 'AGENTS.md', '# App\n\n## Context Map\n\n| Page | When |\n|---|---|\n| `joycraft/context/a.md` | Always |\n');
  put(root, 'joycraft/context/a.md', '# A page\n');
  return root;
}

/** Speak to the server as an app does. `roots`: the folders that the app can tell. */
async function app(roots?: string[]) {
  const child = spawn(process.execPath, [join(plugin, 'server.mjs')], { cwd: tmpdir(), stdio: ['pipe', 'pipe', 'inherit'] });
  ends.push(() => { child.kill(); });
  let next = 1, told = () => {};
  const gaveRoots = new Promise<void>(accept => { told = accept; });
  const calls = new Map<unknown, (message: any) => void>();
  const send = (message: object) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.method === 'roots/list') { send({ id: message.id, result: { roots: roots!.map(root => ({ uri: pathToFileURL(root).href })) } }); told(); } else calls.get(message.id)?.(message);
  });
  const ask = (method: string, params: object = {}) => new Promise<any>(accept => { const id = next++; calls.set(id, accept); send({ id, method, params }); });
  const hello = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: roots ? { roots: {} } : {} });
  send({ method: 'notifications/initialized' });
  if (roots) await gaveRoots;
  return { hello, ask, call: async (name: string, args: object = {}) => (await ask('tools/call', { name, arguments: args })).result };
}

describe('the desktop plugin', () => {
  it('[AC:desktop-server] both apps find the package, and it holds the same reader as the Claude panel', () => {
    const market = json('.agents/plugins/marketplace.json');
    expect(market.plugins.map((item: any) => [item.name, item.source.path])).toEqual([['joycraft', './plugins/desktop']]);
    const [codex, antigravity] = [json('plugins/desktop/.codex-plugin/plugin.json'), json('plugins/desktop/plugin.json')];
    expect([codex.name, antigravity.name]).toEqual(['joycraft', 'joycraft']);
    expect(codex.version).toBe(antigravity.version);
    expect(json(join('plugins/desktop', codex.mcpServers)).mcpServers.joycraft.args).toEqual(['./server.mjs']);
    expect(json('plugins/desktop/mcp_config.json').mcpServers.joycraft.args).toEqual(['${PLUGIN_ROOT}/server.mjs']);
    // An app copies only the plugin folder, so the reader is a copy. Change both.
    expect(text('plugins/desktop/bridge.mjs')).toBe(text('plugins/claude/bridge.mjs'));
    expect(existsSync(join(plugin, 'LICENSE'))).toBe(true);
  });

  it('[AC:desktop-server] the page stands alone, and project text never becomes HTML in it', async () => {
    const { ask, hello } = await app();
    expect(hello.result.capabilities).toEqual({ tools: {}, resources: {} });
    const [resource] = (await ask('resources/list')).result.resources;
    const [page] = (await ask('resources/read', { uri: resource.uri })).result.contents;
    expect(page.mimeType).toBe('text/html;profile=mcp-app');
    expect(page.text).toBe(text('plugins/desktop/page.html'));
    expect(page.text).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write|\beval\(|localStorage|(?:src|href)=|https?:/);
    expect(() => new Function(/<script>([\s\S]*)<\/script>/.exec(page.text)![1])).not.toThrow();
    expect((await ask('resources/read', { uri: 'file:///etc/hosts' })).error.message).toMatch(/Not supported/);
    expect((await ask('nope')).error.code).toBe(-32601);
  });

  it('[AC:desktop-server] the agent can ask and open; only the page can save an answer', async () => {
    const root = project();
    const { ask, call } = await app();
    const tools = (await ask('tools/list')).result.tools;
    const forAgent = tools.filter((tool: any) => !tool._meta.ui.visibility);
    expect(forAgent.map((tool: any) => [tool.name, tool._meta.ui.resourceUri])).toEqual([['ask_decisions', 'ui://joycraft/panel'], ['open_panel', 'ui://joycraft/panel']]);
    expect(tools.filter((tool: any) => tool._meta.ui.visibility).every((tool: any) => tool._meta.ui.visibility.join() === 'app')).toBe(true);
    const asked = await call('ask_decisions', { brief: join(root, BRIEF) });
    expect(asked.content[0].text).toMatch(/shows 2 open question\(s\)[\s\S]*Never answer for the person[\s\S]*- Which storage\? \(One file \/ A database \/ Something else\)/);
    expect(asked.structuredContent).toMatchObject({ root, tab: 'questions', first: BRIEF, councils: [{ name: 'release-panel' }] });
    const [brief] = asked.structuredContent.briefs;
    const saved = (await call('panel_answer', { project: root, brief: BRIEF, revision: brief.revision, answers: [{ id: 'storage', answer: 'file', note: 'mine' }] })).structuredContent;
    expect(saved).toMatchObject({ saved: ['storage'], questions: [{ id: 'shelf' }] });
    expect(readFileSync(join(root, BRIEF), 'utf8')).toMatch(/"note": ?"mine"/);
    const again = (await call('panel_answer', { project: root, brief: BRIEF, revision: brief.revision, answers: [{ id: 'shelf', answer: 'file' }] })).structuredContent;
    expect(again.problem).toMatch(/Brief changed/);
    await call('panel_answer', { project: root, brief: BRIEF, revision: saved.revision, answers: [{ id: 'shelf', answer: 'file' }] });
    expect((await call('ask_decisions', { brief: join(root, BRIEF) })).content[0].text).toMatch(/^No open question/);
    expect(await call('ask_decisions', { brief: 'brief.md' })).toMatchObject({ isError: true });
    // A brief outside the features folder shows too, and stays when the page reads the project again.
    const other = 'docs/old/brief.md';
    put(root, other, `---\nfeature: old\ndecisions: ${JSON.stringify([question('colour')])}\n---\n`);
    put(root, 'joycraft/features/next/brief.md', `---\nfeature: next\ndecisions: ${JSON.stringify([question('size')])}\n---\n`);
    const outside = (await call('ask_decisions', { brief: join(root, other) })).structuredContent;
    expect([outside.first, outside.briefs.map((item: any) => item.brief).sort()]).toEqual([other, [other, 'joycraft/features/next/brief.md']]);
    expect((await call('panel_state', { project: root, briefs: [other, BRIEF] })).structuredContent.briefs.map((item: any) => item.brief).sort()).toEqual([other, 'joycraft/features/next/brief.md']);
    expect((await call('panel_map', { project: root })).structuredContent.pages[0].path).toBe('joycraft/context/a.md');
    expect((await call('panel_page', { project: root, page: 'joycraft/context/a.md' })).structuredContent.text).toBe('# A page\n');
  });

  it('[AC:desktop-server] opened from the app\'s own menu, it finds the project or says how to name it', async () => {
    const root = project();
    const blank = await app();
    expect((await blank.call('open_panel')).content[0].text).toMatch(/No project is chosen yet\. Ask the agent/);
    expect((await blank.call('open_panel', { project: 'apps/shop' })).content[0].text).toMatch(/absolute path/);
    expect((await blank.call('open_panel', { project: root })).content[0].text).toBe('The Joycraft panel shows 2 open question(s) and 1 saved council(s): release-panel.');
    expect((await blank.call('open_panel', { tab: 'map' })).structuredContent).toMatchObject({ root, tab: 'map' });
    const withRoots = await app([root]);
    expect((await withRoots.call('open_panel')).structuredContent.root).toBe(root);
    // The app's folder is above the project: the project that the agent asked about stays.
    const above = await app([dirname(root)]);
    expect((await above.call('open_panel')).content[0].text).toMatch(/^No Joycraft in this folder/);
    await above.call('ask_decisions', { brief: join(root, BRIEF) });
    expect((await above.call('open_panel')).structuredContent.root).toBe(root);
    expect((await above.call('open_panel', { project: join(root, 'typo') })).content[0].text).toMatch(/^There is no folder/);
  });
});
