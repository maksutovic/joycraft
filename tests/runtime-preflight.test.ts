import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { draft, draftNote, pageRows, preflight, report, sleepMinutes, userMessage } from '../payload/.joycraft/runtime/preflight.mjs';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { claim, nextCommand, preflightDue } from '../payload/.joycraft/runtime/coordinator.mjs';

const command = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'preflight.mjs');
const QUEUE = 'docs/features/shop/specs/.joycraft-spec-queue.json';
const RECORD = '.joycraft/local/preflight/shop.json';
const PAGE = 'docs/context/preflight.md';
const page = (...rows: string[]) => `# Preflight\n\n| Tool | For | Check | When it fails |\n|---|---|---|---|\n${rows.join('\n')}\n`;
const good = '| good | builds | `node --version` | Install good |';
const gone = '| refunder | test payments | `no-such-tool-here login status` | Run `refunder login` |';
// This computer, as a fixed one: enough space, does not sleep.
const machine = { free: 50, power: 'sleep 0' };
const prompts = { tool: 'Permission prompts', ok: true };

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const spec = (id: number, name: string, extra = {}) => ({ id, file: `0${id}-${name}.md`, depends_on: [], status: 'todo', mode: 'batch',
  verification: { inputs: [{ path: `src/${name}.ts`, kind: 'code' }], criteria: [{ id: `ac-${id}`, requirement: { path: `docs/features/shop/specs/0${id}-${name}.md`, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] }, ...extra });
function project(files: Record<string, string> = {}, specs?: object[]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-preflight-')));
  dirs.push(root);
  if (specs) put(root, QUEUE, JSON.stringify({ schemaVersion: 1, feature: 'shop', specs }));
  put(root, 'joycraft.yaml', 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n');
  for (const [file, body] of Object.entries(files)) put(root, file, body);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'ignore' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'start');
  return root;
}
const run = (root: string, options = {}) => preflight({ root, machine, ...options });
const row = (result: { rows: { tool: string }[] }, tool: string) => result.rows.find(item => item.tool === tool);
const recorded = (root: string) => JSON.parse(readFileSync(join(root, RECORD), 'utf8')).runs;

describe('the preflight tries what the work needs', () => {
  it('says that all works in one line, and that the user can go', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: ['good'] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    const total = result.rows.length;
    expect(userMessage(result)).toBe(`Preflight: ${total} of ${total} work. You can walk away.`);
  });

  it('names a missing CLI, the spec that waits, what to do, and what runs meanwhile', async () => {
    const root = project({ [PAGE]: page(good, gone) }, [spec(1, 'cart', { tools: ['good'] }), spec(2, 'refunds', { tools: ['refunder'] }), spec(3, 'refund-mail', { tools: [], depends_on: [2] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    const total = result.rows.length;
    expect(userMessage(result)).toBe([`Preflight: ${total - 1} of ${total} work. Before you walk away:`,
      '- refunder (test payments): not found on this machine. Spec 2 (refunds) waits for it. To do: Install `no-such-tool-here`. Then: Run `refunder login`.',
      'Meanwhile I work on spec 1 (cart).', 'Tell me when it is fixed, and I try it again.'].join('\n'));
  });

  it('starts the free spec, holds only the one that waits, and frees it after the repair', async () => {
    const root = project({ [PAGE]: page(good, gone) }, [spec(1, 'refunds', { tools: ['refunder'] }), spec(2, 'cart', { tools: [] })]);
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 1 ');
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 2 ');
    // With the free one done, the next step is to try the tool again, not to stop.
    put(root, QUEUE, JSON.stringify({ schemaVersion: 1, feature: 'shop', specs: [spec(1, 'refunds', { tools: ['refunder'] }), spec(2, 'cart', { tools: [], status: 'done' })] }));
    expect(nextCommand({ root, queuePath: QUEUE })).toBe(`node .joycraft/runtime/preflight.mjs --queue ${QUEUE}`);
    put(root, PAGE, page(good, '| refunder | test payments | `node --version` | Run `refunder login` |'));
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 1 ');
  });

  it('holds no spec that did not say it needs the broken tool', async () => {
    const root = project({ [PAGE]: page(gone) }, [spec(1, 'cart')]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(result.waiting).toEqual([]);
    expect(userMessage(result)).toContain('Spec 1 (cart) may need it.');
    expect(userMessage(result)).toContain('Meanwhile I work on spec 1 (cart).');
  });

  it('ends a check that hangs, with all that it started, and tries the others at the same time', async () => {
    const hang = (name: string) => `| ${name} | x | \`node hang.cjs ${name}\` | Restart it |`;
    const root = project({ [PAGE]: page(hang('one'), hang('two'), hang('three'), good),
      'hang.cjs': `const { spawn } = require('node:child_process');
require('node:fs').writeFileSync(process.argv[2] + '.pid', String(spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']).pid));
setInterval(() => {}, 1000);` });
    const started = Date.now();
    const result = await run(root, { limit: 3, results: [prompts] });
    expect(Date.now() - started).toBeLessThan(8000);
    for (const name of ['one', 'two', 'three']) {
      expect(row(result, name)).toMatchObject({ result: 'fails', why: 'no answer in 3 s' });
      const pid = Number(readFileSync(join(root, `${name}.pid`), 'utf8'));
      await expect.poll(() => { try { process.kill(pid, 0); return 'runs'; } catch { return 'ended'; } }).toBe('ended');
    }
    expect(row(result, 'good')).toMatchObject({ result: 'works' });
  }, 30_000);

  it('finds a missing tool also at the start of a pipeline', async () => {
    const root = project({ [PAGE]: page('| piped | x | `no-such-tool-here list | cat` | Install it |') });
    expect(row(await run(root), 'piped')).toMatchObject({ result: 'fails', why: 'not found on this machine' });
  });

  it('finds a port in use', async () => {
    const server = createServer().listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const { port } = server.address() as { port: number };
    const root = project({ [PAGE]: page(`| dev server port | x | \`port ${port}\` | Stop the other server |`) });
    expect(row(await run(root), 'dev server port')).toMatchObject({ result: 'fails', why: `port ${port} is in use` });
    await new Promise(resolve => server.close(resolve));
    expect(row(await run(root), 'dev server port')).toMatchObject({ result: 'works' });
  });
});

describe('the preflight shows no secret', () => {
  const secret = 'sk_live_abcdefghijklmnop1234';

  it('says only whether a variable is set, here or in a .env file', async () => {
    const root = project({ '.env.local': `SHOP_SET_KEY=${secret}\nSHOP_EMPTY_KEY=\n`, '.env.example': 'SHOP_GONE_KEY=fill-me\n',
      [PAGE]: page('| set | x | `env SHOP_SET_KEY` | x |', '| empty | x | `env SHOP_EMPTY_KEY` | x |', `| gone | x | \`env SHOP_GONE_KEY=${secret}\` | Put SHOP_GONE_KEY=${secret} in .env.local |`) }, [spec(1, 'cart')]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(row(result, 'set')).toMatchObject({ result: 'works' });
    expect(row(result, 'empty')).toMatchObject({ result: 'fails', why: 'SHOP_EMPTY_KEY is not set' });
    expect(row(result, 'gone')).toMatchObject({ result: 'fails', why: 'SHOP_GONE_KEY is not set' });
    for (const text of [JSON.stringify(result.rows), report(result, { root, queuePath: QUEUE, again: '' }), readFileSync(join(root, RECORD), 'utf8')]) expect(text).not.toContain(secret);
  });

  it('names to the agent the commands that ran, without a secret in them, and never their output', async () => {
    // A value that no pattern knows as a secret.
    const odd = 'correct-horse-battery';
    const root = project({ 'leak.cjs': `console.log('${odd}'); console.error('${odd}'); process.exit(3);`,
      [PAGE]: page(`| leaky | x | \`node leak.cjs --key ${secret}\` | Sign in |`, `| var | x | \`env SHOP_GONE_KEY=${odd}\` | Set it |`) });
    const out = spawnSync(process.execPath, [command, '--tools', 'leaky,var'], { cwd: root, encoding: 'utf8' });
    expect(out.stdout).toContain('the check failed (exit 3)');
    expect(out.stdout).toMatch(/\| leaky \| does not work \| `node leak\.cjs --key [^`]+` \|/);
    expect(out.stdout).toContain('| `env SHOP_GONE_KEY` |');
    expect(out.stdout.slice(out.stdout.indexOf('Preflight:'))).not.toContain('leak.cjs');
    for (const hidden of [odd, secret]) expect(out.stdout + out.stderr).not.toContain(hidden);
  });
});

describe('what only the agent can try', () => {
  const mcp = '| Tracker MCP | issues | read-only: list one project | Connect it again |';

  it('does not count as working until the agent says what it saw', async () => {
    const root = project({ [PAGE]: page(mcp) }, [spec(1, 'cart', { tools: ['tracker'] })]);
    const first = await run(root, { queuePath: QUEUE });
    expect(row(first, 'Tracker MCP')).toMatchObject({ result: 'untried' });
    expect(userMessage(first)).toBeNull();
    const text = report(first, { root, queuePath: QUEUE, again: 'again' });
    expect(text).toContain('| Tracker MCP | you must try it |  | read-only: list one project |');
    expect(text).toContain("--result 'Tracker MCP=works'");
    expect(text).toContain('never look for a token or another way in');
    expect(text).not.toContain('You can walk away');

    const second = await run(root, { queuePath: QUEUE, results: [prompts, { tool: 'Tracker MCP', ok: false, why: 'sign-in expired' }] });
    expect(second.waiting).toEqual([1]);
    expect(userMessage(second)).toContain('- Tracker MCP (issues): sign-in expired. Spec 1 (cart) waits for it. To do: Connect it again.');
    // An agent that only reads the message has told nobody.
    const told = report(second, { root, queuePath: QUEUE, again: '' });
    expect(told).toContain('End the turn. Your final message is the text under this line, word for word.');
    expect(told.endsWith(`---\n${userMessage(second)}`)).toBe(true);
    expect(told).toContain(userMessage(second));
    // The second run finishes the first, and is kept for later as one run.
    expect(recorded(root)).toHaveLength(1);
    expect(recorded(root)[0]).toMatchObject({ waiting: [1], rows: expect.arrayContaining([expect.objectContaining({ tool: 'Tracker MCP', result: 'fails', why: 'sign-in expired', specs: [1] })]) });
  });

  it('refuses a result for a row that a command checks', async () => {
    const root = project({ [PAGE]: page(gone) }, [spec(1, 'cart')]);
    await expect(run(root, { queuePath: QUEUE, results: [{ tool: 'refunder', ok: true }] })).rejects.toThrow(/not a row that you try yourself/);
  });

  it('looks itself whether a variable is set that a spec names and the page does not', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: ['SHOP_GONE_KEY'] })]);
    expect(row(await run(root, { queuePath: QUEUE }), 'SHOP_GONE_KEY')).toMatchObject({ result: 'fails', why: 'SHOP_GONE_KEY is not set', specs: [1] });
  });

  it('asks for a row when a spec names a tool that the page does not have', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: ['mailer'] })]);
    const result = await run(root, { queuePath: QUEUE });
    expect(row(result, 'mailer')).toMatchObject({ result: 'untried', specs: [1] });
    expect(report(result, { root, queuePath: QUEUE, again: '' })).toContain(`Add a row to ${PAGE} for: mailer.`);
  });
});

describe('only what is needed', () => {
  it('leaves out the rows of a package that no spec touches', async () => {
    const rows = '| Tool | Package | For | Check | When it fails |\n|---|---|---|---|---|\n| web tool | apps/web | x | `node --version` | x |\n| api tool | `apps/api/` | x | `node --version` | x |\n';
    const root = project({ [PAGE]: rows, 'apps/web/x.ts': '', 'apps/api/x.ts': '' }, [spec(1, 'cart', { verification: { ...spec(1, 'cart').verification, inputs: [{ path: 'apps/api/cart.ts', kind: 'code' }] } })]);
    const tools = (await run(root, { queuePath: QUEUE })).rows.map((item: { tool: string }) => item.tool);
    expect(tools).toContain('api tool');
    expect(tools).not.toContain('web tool');
  });

  it('a small job checks only its tools, writes nothing and gives the user no message', async () => {
    const root = project({ [PAGE]: page(good, gone) });
    const result = await run(root, { tools: ['good'] });
    expect(result.rows.map((item: { tool: string }) => item.tool)).toEqual(['good']);
    expect(report(result, { root, queuePath: null, again: '' })).toContain('All work. Go on; the user needs no message.');
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
    expect(status).toBe('');
    expect(userMessage(await run(root, { tools: ['refunder'] }))).toBe('Preflight: 0 of 1 work. To fix:\n- refunder (test payments): not found on this machine. To do: Install `no-such-tool-here`. Then: Run `refunder login`.\nTell me when it is fixed, and I try it again.');
  });

  it('with no page promises nothing, and gives the one order to write the page', async () => {
    const root = project({}, [spec(1, 'cart')]);
    claim({ root, queuePath: QUEUE, session: 'first' });
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(result.rows.every((item: { result: string }) => item.result === 'works')).toBe(true);
    expect(userMessage(result)).toBeNull();
    const text = report(result, { root, queuePath: QUEUE, again: 'again' });
    expect(text).toContain('| Git | works | `git rev-parse HEAD` |');
    expect(text).toContain(`Nothing is known yet about this project's own tools, sign-ins and variables, because it has no ${PAGE}.`);
    expect(text).toContain('Do it now, then run `again` again: write that page');
    expect(text).toContain('No tools needed? Leave the header alone.');
    expect(text).not.toMatch(/You can walk away|End the turn|--result|token/);
    // It stays due until a run with the page.
    expect(preflightDue(root, QUEUE, 'first')).toBe(true);
    put(root, PAGE, page(good));
    expect(userMessage(await run(root, { queuePath: QUEUE }))).toContain('You can walk away.');
    expect(preflightDue(root, QUEUE, 'first')).toBe(false);
  });

  it('needs no page when each spec says which tools it uses', async () => {
    const root = project({}, [spec(1, 'cart', { tools: [] })]);
    expect(userMessage(await run(root, { queuePath: QUEUE, results: [prompts] }))).toContain('You can walk away.');
  });

  it('[AC:apps] names the apps that have each MCP server, leaves out one that is off, and keeps the user\'s own off the page', () => {
    const home = project({
      '.gemini/config/mcp_config.json': '{"mcpServers":{"tracker":{"env":{"KEY":"sk_live_abcdefghijklmnop1234"}},"drive":{},"old":{"disabled":true}}}',
      '.claude/settings.json': '{"disabledMcpjsonServers":["asleep"]}',
      '.codex/config.toml': '[mcp_servers.notes]\ncommand = "x"\n[mcp_servers.notes.env]\nKEY = "sk_live_abcdefghijklmnop1234"\n',
    });
    const root = project({
      '.mcp.json': '{"mcpServers":{"tracker":{},"frozen":{},"asleep":{},"parked":{"disabled":true}}}',
      '.agents/mcp_config.json': '{"mcpServers":{"maps":{}}}',
      '.cursor/mcp.json': '{"mcpServers":{"figma":{}}}',
      '.claude/settings.local.json': '{"disabledMcpjsonServers":["frozen"]}',
      '.codex/config.toml': 'model = "x"\n[mcp_servers.db]\ncommand = "x"\n\n[mcp_servers."gone"]\nenabled = false\n',
    });
    const text = draft(root, { home });
    expect(text).toContain('| tracker MCP | only in Claude Code, Copilot CLI, Oh My Pi and Antigravity |');
    expect(text).toContain('| maps MCP | only in Antigravity |');
    expect(text).toContain('| figma MCP | only in Cursor |');
    expect(text).toContain('| db MCP | only in Codex |');
    expect(text).not.toMatch(/drive|asleep MCP|frozen MCP|parked MCP|gone MCP|sk_live|\bnotes\b/);
    // The user's own servers are for the agent only: a team shares the page.
    expect(draftNote(root, { home, host: 'antigravity' })).toMatch(/^Not part of the page: Antigravity on this computer also has the MCP servers drive\./);
    expect(draftNote(root, { home, host: 'claude' })).toBe('');
    put(home, '.claude.json', JSON.stringify({ mcpServers: { mail: {} }, projects: { [root]: { mcpServers: { local: {} }, disabledMcpjsonServers: ['tracker'] } } }));
    expect(draftNote(root, { home, host: 'claude' })).toContain('mail and local');
    // The user turned this one off for the project.
    expect(draft(root, { home })).not.toContain('| tracker MCP |');
  });

  it('[AC:apps] skips a row of another app, unless a spec names that tool', async () => {
    const rows = '| Tool | For | Check |\n|---|---|---|\n| tracker MCP | issues; only in Claude Code | read one item |\n| drive MCP | files; only in Codex and Antigravity | read one item |\n| both MCP | only in the evening | read one item |\n| figma MCP | only in Cursor | read one item |\n';
    const own = async (host: string | null, tools?: string[]) => {
      const root = project({ [PAGE]: rows }, [spec(1, 'cart', tools ? { tools } : {})]);
      return (await run(root, { queuePath: QUEUE, host })).rows.map((row: { tool: string }) => row.tool).filter((tool: string) => tool.endsWith('MCP'));
    };
    expect(await own('antigravity')).toEqual(['drive MCP', 'both MCP']);
    expect(await own('claude')).toEqual(['tracker MCP', 'both MCP']);
    expect(await own(null)).toEqual(['tracker MCP', 'drive MCP', 'both MCP', 'figma MCP']);
    expect(await own('antigravity', ['tracker'])).toEqual(['tracker MCP']);
  });

  it('drafts a page from the names in the project files, never the values', () => {
    const root = project({ '.mcp.json': '{"mcpServers":{"tracker":{"env":{"KEY":"sk_live_abcdefghijklmnop1234"}}}}', '.env.example': 'SHOP_KEY=sk_live_abcdefghijklmnop1234\n', 'fly.toml': '' });
    const text = draft(root);
    expect(text).toContain('| tracker MCP |');
    expect(text).toContain('`env SHOP_KEY`');
    expect(text).toContain('`fly auth whoami`');
    expect(text).not.toContain('sk_live');
    expect(existsSync(join(root, PAGE))).toBe(false);
  });
});

describe('when it runs, and what stops work later', () => {
  it('is due once for each session of a queue with work left', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: ['good'] })]);
    claim({ root, queuePath: QUEUE, session: 'first' });
    expect(preflightDue(root, QUEUE, 'first')).toBe(true);
    await run(root, { queuePath: QUEUE });
    expect(preflightDue(root, QUEUE, 'first')).toBe(true);
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(preflightDue(root, QUEUE, 'first')).toBe(false);
    expect(preflightDue(root, QUEUE, 'second')).toBe(true);
    expect(preflightDue(root, QUEUE, 'first', Date.now() + 13 * 3600_000)).toBe(true);
    put(root, QUEUE, JSON.stringify({ schemaVersion: 1, feature: 'shop', specs: [spec(1, 'cart', { status: 'in-review' })] }));
    expect(preflightDue(root, QUEUE, 'second')).toBe(false);
  });

  it('names a full disk and a machine that goes to sleep, and holds no spec for them', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: [] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts], machine: { free: 1.25, power: ' sleep                10 (sleep prevented by powerd)\n' } });
    expect(result.waiting).toEqual([]);
    expect(userMessage(result)).toContain('- Disk space: 1.3 GB free. It can stop all the work.');
    expect(userMessage(result)).toContain('- Staying awake: this Mac sleeps after 10 min. It can stop all the work.');
  });

  it('reads the sleep setting', () => {
    expect(sleepMinutes(' disksleep            10\n sleep                0\n')).toBe(0);
    expect(sleepMinutes(' sleep                1 (sleep prevented by powerd, caffeinate)\n')).toBe(0);
    expect(sleepMinutes(' sleep                1 (sleep prevented by powerd)\n')).toBe(1);
  });

  it('holds every spec when the test command is not there', async () => {
    const root = project({}, [spec(1, 'cart', { tools: [] })]);
    put(root, 'joycraft.yaml', `${readFileSync(join(root, 'joycraft.yaml'), 'utf8')}tests:\n  focused: no-such-runner {files}\n`);
    expect((await run(root, { queuePath: QUEUE, results: [prompts] })).waiting).toEqual([1]);
  });

  it('tries the review tools that the project recorded', async () => {
    const review = '## Review loop\n\n<!-- joycraft:review-loop v2 {"packages":{".":{"categories":["web"],"tools":{"playwright":"present"},"chosen":[{"id":"playwright","canShow":["picture"]}]}}} -->\n';
    const root = project({ 'AGENTS.md': review, 'package.json': '{"dependencies":{"vite":"1.0.0"}}' }, [spec(1, 'cart')]);
    expect(row(await run(root, { queuePath: QUEUE }), 'Playwright')).toMatchObject({ result: 'fails' });
  });
});

describe('no row of the page is lost without a word', () => {
  const line = '|---|---|---|---|\n';

  it.each([
    ['a Command column', `| Tool | For | Command | When it fails |\n${line}| a | x | \`node --version\` | f |\n| b | x | \`node -p 1\` | f |\n`],
    ['a blank line between rows', `| Tool | For | Check | When it fails |\n${line}| a | x | \`node --version\` | f |\n\n| b | x | \`node -p 1\` | f |\n`],
    ['a second table under its own heading', `| Tool | For | Check | When it fails |\n${line}| a | x | \`node --version\` | f |\n\n## More\n\n| Tool | Check |\n|---|---|\n| b | \`node -p 1\` |\n`],
    ['no outer pipes', 'Tool | For | Check | When it fails\n--- | --- | --- | ---\na | x | `node --version` | f\nb | x | `node -p 1` | f\n'],
  ])('reads %s', async (_name, body) => {
    const root = project({ [PAGE]: `# Preflight\n\n${body}` }, [spec(1, 'cart', { tools: ['a'] })]);
    const { rows } = await run(root);
    expect(rows.filter((item: { tool: string }) => 'ab'.includes(item.tool)).map(({ tool, result, ran }: Record<string, string>) => [tool, result, ran])).toEqual([['a', 'works', 'node --version'], ['b', 'works', 'node -p 1']]);
  });

  it.each([
    ['a table of checks with no Tool column', `${page(good).slice(13)}\n| Thing | Check |\n|---|---|\n| a | \`do a\` |\n`, 'a table without a Tool and a Check column'],
    ['only rows with no header', '| a | x | `do a` | f |\n', 'it has no table with a Tool and a Check column'],
    ['a row with too many cells', `${page(good).slice(13)}| b | x | y | \`node -p 1\` | f |\n`, 'a row with more cells than its header'],
    ['no table at all', '- gh: `gh auth status`\n', 'it has no table with a Tool and a Check column'],
  ])('says so for %s, and promises nothing', async (_name, body, problem) => {
    const root = project({ [PAGE]: `# Preflight\n\n${body}` }, [spec(1, 'cart', { tools: [] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(userMessage(result)).toBeNull();
    const text = report(result, { root, queuePath: QUEUE, again: 'again' });
    expect(text).toContain(problem);
    expect(text).toContain('Do it now, then run `again` again: correct the page.');
    expect(text).not.toContain('You can walk away');
  });

  it.each([
    ['another table', '\n## Owners\n\n| Service | Owner |\n|---|---|\n| shop | Ann |\n| mail | Ben |\n'],
    ['prose with a pipe', '\nUse staging | production, never both.\n\nPipe output with a | b.\n'],
  ])('takes %s for the text that it is, before and after the checks', async (_name, extra) => {
    const root = project({ [PAGE]: `${extra}\n${page(good)}${extra}` }, [spec(1, 'cart')]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(result.rows.map((item: { tool: string }) => item.tool)).toEqual(['good', 'Git', 'Disk space', 'Staying awake', 'Permission prompts']);
    expect(userMessage(result)).toContain('You can walk away.');
  });

  it('needs no row on the page of a project that uses no tools', async () => {
    const root = project({ [PAGE]: page() }, [spec(1, 'cart')]);
    expect(userMessage(await run(root, { queuePath: QUEUE, results: [prompts] }))).toContain('You can walk away.');
  });

  it.each(['-', 'all', '*', './src', 'apps/web, src', '`src/`', 'Src', 'no/such/folder', 'apps/web, everything'])('tries a row whose Package is %s, and tells the user that it is broken', async scope => {
    const root = project({ 'src/cart.ts': '', 'apps/web/x.ts': '', [PAGE]: `| Tool | Package | Check |\n|---|---|---|\n| broken | ${scope} | \`no-such-tool-here\` |\n` }, [spec(1, 'cart')]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(row(result, 'broken')).toMatchObject({ result: 'fails', maybe: [1] });
    expect(userMessage(result)).not.toContain('You can walk away');
  });

  it('reads its own template', () => {
    const template = readFileSync(join(__dirname, '..', 'payload/.joycraft/templates/preflight.md'), 'utf8');
    expect(pageRows(project({ [PAGE]: template }))).toMatchObject({ problems: [], rows: [{ tool: 'gh', command: 'gh auth status' }] });
  });
});

describe('the message, the next command and the record agree', () => {
  const decision = { id: 'vat', status: 'open', question: 'Which VAT rate applies?', answer: null, context: 'x', options: [{ value: 'a', label: 'A', description: 'a' }, { value: 'b', label: 'B', description: 'b' }], recommendation: 'a', affected: ['vat'] };
  const brief = `---\ndecisions: [\n  ${JSON.stringify(decision)}\n]\n---\n\n# Shop\n\n## VAT\n\nText.\n`;
  const cites = (id: number, name: string, extra = {}) => { const made = spec(id, name, extra); return { ...made, verification: { ...made.verification, inputs: [...made.verification.inputs, { path: 'docs/features/shop/brief.md', kind: 'requirement', scope: { anchors: ['vat'], decisionIds: ['vat'] } }] } }; };

  it('puts an open decision in the message, and does not say that it works on the spec it holds', async () => {
    const root = project({ [PAGE]: page(good, gone), 'docs/features/shop/brief.md': brief }, [spec(1, 'refunds', { tools: ['refunder'] }), cites(2, 'invoice', { tools: [] }), spec(3, 'mail', { tools: [], depends_on: [2] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    const message = userMessage(result);
    expect(message).toContain('- Your answer: Which VAT rate applies? Spec 2 (invoice) waits for it.');
    expect(message).toContain('No spec can start before that.');
    expect(message).not.toContain('Meanwhile');
    expect(report(result, { root, queuePath: QUEUE, again: '' })).toMatch(/No other spec can start\. If this session did work, end it first as joycraft-session-end says\. End the turn\./);
  });

  it('asks for the decision also when every tool works, and names the spec that the next command starts', async () => {
    const root = project({ [PAGE]: page(good), 'docs/features/shop/brief.md': brief }, [cites(1, 'invoice', { tools: [] }), spec(2, 'cart', { tools: [] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    const total = result.rows.length;
    expect(userMessage(result)).toBe([`Preflight: ${total} of ${total} work. Before you walk away:`, '- Your answer: Which VAT rate applies? Spec 1 (invoice) waits for it.', 'Meanwhile I work on spec 2 (cart).'].join('\n'));
    // Text between tool calls can stay hidden: the free spec goes to the background, and the turn ends with the message.
    const told = report(result, { root, queuePath: QUEUE, again: '' });
    expect(told).toMatch(/1\. Start the next spec with a worker that runs in the background .*--spec 2 .*\n2\. End the turn\. Your final message is the text under this line, word for word\./);
    expect(told.endsWith(`---\n${userMessage(result)}`)).toBe(true);
  });

  it('holds a spec until its tool was seen to work, also after a run that was not finished', async () => {
    const root = project({ [PAGE]: page('| Tracker MCP | issues | list one project | Connect it |') }, [spec(1, 'cart', { tools: ['tracker'] }), spec(2, 'mail', { tools: [] })]);
    await run(root, { queuePath: QUEUE, results: [prompts, { tool: 'Tracker MCP', ok: false, why: 'signed out' }] });
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 2 ');
    await run(root, { queuePath: QUEUE });
    await run(root, { queuePath: QUEUE });
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 2 ');
    await run(root, { queuePath: QUEUE, results: [prompts, { tool: 'Tracker MCP', ok: true }] });
    expect(nextCommand({ root, queuePath: QUEUE })).toContain('--spec 1 ');
  });

  it('tells the agent which specs run in a tree without the ignored files', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: [], execution: { parallel: true } }), spec(2, 'mail', { tools: [] })]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(report(result, { root, queuePath: QUEUE, again: '' })).toContain('Spec 1 (cart) runs in its own tree. Ignored files such as `.env.local` are not there');
    expect(userMessage(result)).not.toContain('tree');
  });

  it('leaves the tree of the user clean', async () => {
    const root = project({ [PAGE]: page(good) }, [spec(1, 'cart', { tools: ['good'] })]);
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' })).toBe('');
    expect(recorded(root)).toHaveLength(1);
  });
});

describe('a check tells the truth', () => {
  it('counts an answer after || and not a missing program in a pipe', async () => {
    const root = project({ [PAGE]: page('| fallback | x | `no-such-tool-here x \\|\\| node --version` | f |', '| both | x | `no-such-tool-here x \\| cat \\|\\| node --version` | f |', '| neither | x | `no-such-tool-here x \\|\\| node -e "process.exit(4)"` | f |') });
    const result = await run(root);
    expect(row(result, 'fallback')).toMatchObject({ result: 'works' });
    expect(row(result, 'both')).toMatchObject({ result: 'fails', why: 'not found on this machine' });
    expect(row(result, 'neither')).toMatchObject({ result: 'fails' });
  });

  it('drafts no sign-in check that says works for a user who is signed out', async () => {
    // What each command does when nobody is signed in, as seen with the real programs; fly from its source.
    const signedOut: Record<string, string> = { gh: 'exit 1', vercel: 'exit 1', supabase: 'exit 1', fly: 'exit 1', docker: 'exit 1',
      npx: 'echo "You are not authenticated. Please run wrangler login."; exit 0' };
    const root = project({ '.github/x': '', 'vercel.json': '{}', 'wrangler.toml': '', 'supabase/x': '', 'fly.toml': '', 'compose.yaml': '' });
    for (const [name, body] of Object.entries(signedOut)) { put(root, `bin/${name}`, `#!/bin/sh\n${body}\n`); chmodSync(join(root, 'bin', name), 0o755); }
    put(root, PAGE, draft(root));
    const before = process.env.PATH;
    process.env.PATH = `${join(root, 'bin')}${delimiter}${before}`;
    try {
      const { rows } = await run(root, { tools: ['gh', 'vercel', 'wrangler', 'supabase', 'fly', 'docker'] });
      expect(rows.map((item: { tool: string; result: string }) => `${item.tool} ${item.result}`)).toEqual(['gh fails', 'vercel fails', 'wrangler fails', 'supabase fails', 'fly fails', 'docker fails']);
      // An older wrangler, signed in: it knows no --json.
      put(root, 'bin/npx', '#!/bin/sh\ncase "$*" in *--json*) echo "Unknown argument: json" >&2; exit 1;; *) echo "You are logged in with an OAuth Token, associated with the email a@example.com.";; esac\n');
      expect(row(await run(root, { tools: ['wrangler'] }), 'wrangler')).toMatchObject({ result: 'works' });
    } finally { process.env.PATH = before; }
  });
});

describe('what would stop the end of the queue is said at its start', () => {
  const queue = [spec(1, 'cart', { tools: [] })];

  it('names how many files are not committed, where they are, and that the feature cannot be closed', async () => {
    const root = project({ [PAGE]: page(good), 'joycraft/a.md': 'a\n' }, queue);
    for (const file of ['joycraft/a.md', 'joycraft/b.md', 'notes/plan one.md', 'todo.txt']) put(root, file, 'changed\n');
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(userMessage(result)).toContain('- Git (commits): 4 files are changed and not committed: joycraft/ (2), notes/ (1) and todo.txt. The feature cannot be closed until they are saved. To do: Commit them, or tell me that I may.');
    expect(result.waiting).toEqual([]);
  });

  it("does not count the agent's own files of the queue", async () => {
    const root = project({ 'AGENTS.md': '# Shop\n' }, queue);
    for (const file of [PAGE, 'AGENTS.md', 'docs/features/shop/brief.md', 'docs/features/shop/specs/01-cart.md', 'src/cart.ts']) put(root, file, file === PAGE ? page(good) : 'changed\n');
    expect(row(await run(root, { queuePath: QUEUE, results: [prompts] }), 'Git')).toMatchObject({ result: 'works' });
    // Without a queue there is nothing to close.
    put(root, 'todo.txt', 'x\n');
    expect(row(await run(root, { results: [prompts] }), 'Git')).toMatchObject({ result: 'works' });
    expect(row(await run(root, { queuePath: QUEUE, results: [prompts] }), 'Git')).toMatchObject({ result: 'fails', why: '1 file is changed and not committed: todo.txt' });
  });

  it('takes a refused permission only with the commands that were refused', async () => {
    const root = project({ [PAGE]: page(good) }, queue);
    const said = (why: string) => run(root, { queuePath: QUEUE, results: [{ tool: 'Permission prompts', ok: false, why }] });
    await expect(said('refused two read-only shell commands')).rejects.toThrow('refused: <each command or action, in full>');
    expect(userMessage(await said('refused: printenv HOME; npm test'))).toContain('- Permission prompts: refused: printenv HOME; npm test. It can stop all the work. To do: Allow what is named here for this project.');
    expect(report(await run(root, { queuePath: QUEUE }), { root, queuePath: QUEUE, again: '' })).toMatch(/scratch\.mjs take shop[^]*refused: <each command or action, in full>/);
  });

  it('repeats in the status of the queue what was broken, until a later run sees it work', async () => {
    const root = project({ [PAGE]: page(good, gone) }, [spec(1, 'refunds', { tools: ['refunder'] })]);
    const broken = () => JSON.parse(spawnSync(process.execPath, [join(command, '..', 'status.mjs')], { cwd: root, encoding: 'utf8' }).stdout).features[0].broken;
    expect(broken()).toBeUndefined();
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(broken()).toEqual([expect.stringContaining('End your final message with each one'), '- refunder: not found on this machine. To do: Install `no-such-tool-here`. Then: Run `refunder login`.']);
    put(root, PAGE, page(good, '| refunder | test payments | `node --version` | Run `refunder login` |'));
    await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(broken()).toBeUndefined();
  });
});
