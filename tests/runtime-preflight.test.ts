import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { draft, preflight, report, sleepMinutes, userMessage } from '../payload/.joycraft/runtime/preflight.mjs';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { claim, nextCommand } from '../payload/.joycraft/runtime/coordinator.mjs';
// @ts-expect-error: the runtime is plain JavaScript with no type declarations.
import { preflightDue } from '../payload/.joycraft/runtime/preflight-record.mjs';

const command = join(__dirname, '..', 'payload', '.joycraft', 'runtime', 'preflight.mjs');
const QUEUE = 'docs/features/shop/specs/.joycraft-spec-queue.json';
const RECORD = 'docs/features/shop/preflight.json';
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
      '- refunder (test payments): not found on this machine. Spec 2 (refunds) waits for it. To do: Run `refunder login`.',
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

  it('prints neither the command of a check nor its output', async () => {
    // A value that no pattern knows as a secret.
    const odd = 'correct-horse-battery';
    const root = project({ [PAGE]: page(`| leaky | x | \`node -e "console.error('${odd}'); process.exit(3)"\` | Sign in |`) });
    const out = spawnSync(process.execPath, [command, '--tools', 'leaky'], { cwd: root, encoding: 'utf8' });
    expect(out.stdout).toContain('the check failed (exit 3)');
    expect(out.stdout + out.stderr).not.toContain(odd);
    expect(out.stdout + out.stderr).not.toContain('console.error');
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
    expect(text).toContain('| Tracker MCP | you must try it | read-only: list one project |');
    expect(text).toContain("--result 'Tracker MCP=works'");
    expect(text).not.toContain('You can walk away');

    const second = await run(root, { queuePath: QUEUE, results: [prompts, { tool: 'Tracker MCP', ok: false, why: 'sign-in expired' }] });
    expect(second.waiting).toEqual([1]);
    expect(userMessage(second)).toContain('- Tracker MCP (issues): sign-in expired. Spec 1 (cart) waits for it. To do: Connect it again.');
    // An agent that only reads the message has told nobody.
    const told = report(second, { root, queuePath: QUEUE, again: '' });
    expect(told).toContain('The user does not see this output. Before your next tool call, write this message to them');
    expect(told).toContain(userMessage(second));
    // The second run finishes the first, and is kept for later as one run.
    expect(recorded(root)).toHaveLength(1);
    expect(recorded(root)[0]).toMatchObject({ waiting: [1], rows: expect.arrayContaining([expect.objectContaining({ tool: 'Tracker MCP', result: 'fails', why: 'sign-in expired', specs: [1] })]) });
  });

  it('refuses a result for a row that a command checks', async () => {
    const root = project({ [PAGE]: page(gone) }, [spec(1, 'cart')]);
    await expect(run(root, { queuePath: QUEUE, results: [{ tool: 'refunder', ok: true }] })).rejects.toThrow(/not a row that you try yourself/);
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
    const root = project({ [PAGE]: rows }, [spec(1, 'cart', { verification: { ...spec(1, 'cart').verification, inputs: [{ path: 'apps/api/cart.ts', kind: 'code' }] } })]);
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
    expect(userMessage(await run(root, { tools: ['refunder'] }))).toBe('Preflight: 0 of 1 work. To fix:\n- refunder (test payments): not found on this machine. To do: Run `refunder login`.\nTell me when it is fixed, and I try it again.');
  });

  it('works in a project with no page, and says how to make one', async () => {
    const root = project({}, [spec(1, 'cart')]);
    const result = await run(root, { queuePath: QUEUE, results: [prompts] });
    expect(result.rows.every((item: { result: string }) => item.result === 'works')).toBe(true);
    expect(report(result, { root, queuePath: QUEUE, again: '' })).toContain(`This project has no ${PAGE}`);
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
