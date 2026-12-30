// The Joycraft panel for the ChatGPT and Antigravity desktop apps: a local MCP server (stdio, one
// JSON-RPC message per line) with one page, page.html. It has no state of its own and no dependency:
// bridge.mjs runs the Joycraft that the project installed.
// The page can show only in the desktop apps. In a terminal the tools answer with plain text.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const PAGE = 'ui://joycraft/panel';
const file = name => fileURLToPath(new URL(name, import.meta.url));
let roots = [], project = null, asked = 0;
const waiting = new Map();

const project_ = { type: 'string', description: 'Absolute path of the project folder' };
const object = (properties, required = []) => ({ type: 'object', properties, required });
// The person's screen may do these. The agent must not: an answer is the person's to give.
const forPage = { ui: { visibility: ['app'] } };
const panel = { ui: { resourceUri: PAGE }, 'ui/resourceUri': PAGE };
const tools = [
  { name: 'ask_decisions', title: 'Ask the open questions', description: 'Show the person every open decision of a Joycraft brief beside the chat. It does not wait: end your turn after it, and their last answer starts the next one. Use it for questions that stand alone; questions about a document go on a page with that document.',
    inputSchema: object({ brief: { type: 'string', description: 'Absolute path of brief.md' } }, ['brief']), annotations: { readOnlyHint: true }, _meta: panel },
  { name: 'open_panel', title: 'Joycraft', description: 'Open the Joycraft panel beside the chat when the person asks for it: the waiting questions, the saved councils with a Start button, or the context map with its pages. Give the project folder.',
    inputSchema: object({ project: project_, tab: { type: 'string', enum: ['questions', 'councils', 'map'] } }), annotations: { readOnlyHint: true },
    _meta: { ...panel, 'openai/ui': { entrypoints: [{ type: 'thread' }] }, 'com.google.antigravity/ui': { entrypoints: [{ type: 'aux_pane', title: 'Joycraft' }] } } },
  { name: 'panel_state', description: 'For the panel: read the project again', inputSchema: object({ project: project_, briefs: { type: 'array', items: { type: 'string' } } }, ['project']), annotations: { readOnlyHint: true }, _meta: forPage },
  { name: 'panel_answer', description: 'For the panel: save an answer that the person gave there', inputSchema: object({ project: project_, brief: { type: 'string' }, revision: { type: 'string' }, answers: { type: 'array', items: { type: 'object' } } }, ['project', 'brief', 'revision', 'answers']), _meta: forPage },
  { name: 'panel_map', description: 'For the panel: read the context map', inputSchema: object({ project: project_ }, ['project']), annotations: { readOnlyHint: true }, _meta: forPage },
  { name: 'panel_page', description: 'For the panel: read one page of the context map', inputSchema: object({ project: project_, page: { type: 'string' } }, ['project', 'page']), annotations: { readOnlyHint: true }, _meta: forPage },
];

function bridge(args, input) {
  return new Promise(accept => {
    const child = spawn(process.execPath, [file('bridge.mjs'), ...args], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', problem = '';
    child.stdout.on('data', part => { out += part; });
    child.stderr.on('data', part => { problem += part; });
    child.on('error', error => accept({ problem: error.message }));
    child.on('close', () => { try { accept(JSON.parse(out)); } catch { accept({ problem: `Joycraft gave no answer. ${problem.trim().split('\n').find(line => /Error/.test(line)) ?? ''}`.trim() }); } });
    child.stdin.on('error', () => {});
    child.stdin.end(input ? JSON.stringify(input) : '');
  });
}

/** The project of a call: the one it names, else the app's folder, else the last one. `asked`: briefs that must be in it, also from outside the features folder. */
async function read(folder, asked = []) {
  const from = (folder ? [folder] : [...roots, project]).filter(Boolean);
  if (!from.length) return { briefs: [], councils: [], problem: 'No project is chosen yet. Ask the agent: "open the Joycraft panel for this project".' };
  if (!isAbsolute(from[0])) return { briefs: [], councils: [], problem: `Give the project as an absolute path, not ${from[0]}` };
  let first;
  for (const one of from) {
    const state = await bridge(['state', one]);
    first ??= state;
    if (!state.root) continue;
    project = state.root;
    const briefs = state.briefs ?? [];
    for (const brief of asked) {
      if (briefs.some(item => item.brief === brief)) continue;
      const { root: _root, ...got } = await bridge(['load', state.root, brief]);
      if (got.questions?.length) briefs.push(got);
    }
    return { councils: [], ...state, briefs };
  }
  return { briefs: [], councils: [], ...first };
}

const result = (text, data) => ({ content: [{ type: 'text', text }], structuredContent: data });
const listed = questions => questions.map(q => `- ${q.question} (${q.options.map(option => option.label).join(' / ')})`).join('\n');

async function call(name, args) {
  if (name === 'ask_decisions') {
    if (!isAbsolute(String(args.brief))) return { ...result('Give the brief as an absolute path.', {}), isError: true };
    const got = await bridge(['load', '/', String(args.brief)]);
    if (got.problem) return { ...result(`The panel cannot show this brief: ${got.problem}`, { problem: got.problem }), isError: true };
    if (!got.questions.length) return result(`No open question in ${got.brief}.`, { ...await read(got.root), tab: 'questions' });
    const state = await read(got.root, [got.brief]);
    return result(`The panel shows ${got.questions.length} open question(s) of ${got.brief}. End your turn now: the last answer starts the next one. Never answer for the person.\nIn a terminal there is no panel: ask these in chat instead.\n${listed(got.questions)}`, { ...state, tab: 'questions', first: got.brief });
  }
  if (name === 'open_panel') {
    const state = await read(args.project);
    const count = state.briefs.reduce((sum, brief) => sum + brief.questions.length, 0);
    return result(state.problem ?? `The Joycraft panel shows ${count} open question(s) and ${state.councils.length} saved council(s): ${state.councils.map(council => council.name).join(', ') || 'none'}.`, { ...state, tab: args.tab ?? (count || !state.councils.length ? 'questions' : 'councils') });
  }
  const data = name === 'panel_state' ? await read(args.project, args.briefs)
    : name === 'panel_answer' ? await bridge(['answer', args.project, args.brief], { revision: args.revision, answers: args.answers })
      : name === 'panel_map' ? await bridge(['map', args.project])
        : name === 'panel_page' ? await bridge(['page', args.project, args.page]) : null;
  if (!data) throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  return result(data.problem ?? 'Done.', data);
}

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

/** The folders of the app, when it says that it can tell them. */
function askRoots() {
  const id = `roots-${asked += 1}`;
  waiting.set(id, reply => { roots = (reply?.roots ?? []).flatMap(root => { try { return [resolve(fileURLToPath(root.uri))]; } catch { return []; } }); }); // only folders of this computer
  send({ id, method: 'roots/list' });
}
let canTellRoots = false;

async function answer({ method, params = {} }) {
  if (method === 'initialize') {
    canTellRoots = Boolean(params.capabilities?.roots);
    return { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'joycraft', version: JSON.parse(readFileSync(file('plugin.json'), 'utf8')).version } };
  }
  if (method === 'ping') return {};
  if (method === 'tools/list') return { tools };
  if (method === 'tools/call') return call(params.name, params.arguments ?? {});
  if (method === 'resources/list') return { resources: [{ uri: PAGE, name: 'Joycraft panel', mimeType: 'text/html;profile=mcp-app' }] };
  if (method === 'resources/templates/list') return { resourceTemplates: [] };
  if (method === 'resources/read' && params.uri === PAGE) return { contents: [{ uri: PAGE, mimeType: 'text/html;profile=mcp-app', text: readFileSync(file('page.html'), 'utf8'), _meta: { ui: { prefersBorder: false } } }] };
  throw Object.assign(new Error(`Not supported: ${method} ${params.uri ?? ''}`.trim()), { code: -32601 });
}

createInterface({ input: process.stdin }).on('line', async line => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return send({ id: null, error: { code: -32700, message: 'Not JSON' } }); }
  if (!message || typeof message !== 'object') return send({ id: null, error: { code: -32600, message: 'Not a request' } });
  if (message.method === undefined) { waiting.get(message.id)?.(message.result); waiting.delete(message.id); return; }
  if (message.id === undefined) { if (canTellRoots && /^notifications\/(initialized|roots\/list_changed)$/.test(message.method)) askRoots(); return; }
  try { send({ id: message.id, result: await answer(message) }); }
  catch (error) { send({ id: message.id, error: { code: error.code ?? -32603, message: error.message } }); }
});
