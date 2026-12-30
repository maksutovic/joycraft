import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

// The person's answer must reach the brief and wake the agent, with no "I answered" in chat.
const assets = join(__dirname, '../payload/.joycraft/assets/artifacts');
const cli = join(__dirname, '../payload/.joycraft/runtime/artifacts/cli.mjs');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['CI', 'CODEX_CI', 'CLAUDE_CODE_SESSION_ATTENDED', 'JOYCRAFT_HEADLESS'].includes(key)));
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const options = [{ value: 'file', label: 'One file' }, { value: 'sqlite', label: 'A database' }];
const question = (id: string, more = {}) => ({ id, status: 'open', question: `Which ${id}?`, answer: null, affected: ['brief.md'], options, ...more });
const BRIEF = 'joycraft/features/reading/brief.md';
function project(decisions: object[] = [question('storage'), question('shelf')]) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jc-answer-')));
  dirs.push(root);
  put(root, BRIEF, `---\nfeature: reading\ndecisions: ${JSON.stringify(decisions, null, 2)}\n---\n# Reading\n`);
  put(root, 'joycraft.yaml', 'paths:\n  features: joycraft/features\n  archive: joycraft/archive\n  context: joycraft/context\n');
  return root;
}
const put = (root: string, file: string, body: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), body); };
const run = (root: string, args: string[], input = '', more = {}) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8', input, env: { ...env, ...more }, timeout: 20000 });
const text = (root: string) => readFileSync(join(root, BRIEF), 'utf8');

describe('open and answer', () => {
  it('[AC:open-answer] lists each brief with open questions, and names a broken one without hiding the rest', () => {
    // A settled decision with no options is old and legal: it must not hide the open one.
    const root = project([{ id: 'old', status: 'clarified', answer: 'yes' }, question('storage')]);
    put(root, 'joycraft/features/broken/brief.md', '---\ndecisions: [{]\n---\n');
    put(root, 'joycraft/features/quiet/brief.md', '---\ndecisions: []\n---\n');
    const all = run(root, ['open']);
    expect(all.status, all.stderr).toBe(0);
    const found = JSON.parse(all.stdout);
    expect(found.briefs.map((item: any) => [item.brief, item.questions.map((q: any) => q.id)])).toEqual([[BRIEF, ['storage']]]);
    expect(found.problems.map((item: any) => item.brief)).toEqual(['joycraft/features/broken/brief.md']);
    expect(JSON.parse(run(root, ['open', '--brief', BRIEF]).stdout).briefs).toEqual(found.briefs);
    rmSync(join(root, 'joycraft/features'), { recursive: true });
    expect(JSON.parse(run(root, ['open']).stdout)).toEqual({ briefs: [], problems: [] });
  });

  it('[AC:open-answer] saves one answer at once and prints what is still open', () => {
    const root = project();
    const { revision } = JSON.parse(run(root, ['open', '--brief', BRIEF]).stdout).briefs[0];
    const saved = run(root, ['answer', '--brief', BRIEF], JSON.stringify({ revision, answers: [{ id: 'storage', answer: 'file', note: 'Beside "the" app' }] }));
    expect(saved.status, saved.stderr).toBe(0);
    const left = JSON.parse(saved.stdout);
    expect(left.saved).toEqual(['storage']);
    expect(left.questions.map((q: any) => q.id)).toEqual(['shelf']);
    expect(left.revision).not.toBe(revision);
    expect(text(root)).toContain('"note": "Beside \\"the\\" app"');

    const before = text(root);
    const refuse = (request: object, ...flags: string[]) => {
      const result = run(root, ['answer', '--brief', BRIEF, ...flags], JSON.stringify(request));
      expect(result.status).toBe(1);
      expect(text(root)).toBe(before);
      return result.stderr;
    };
    expect(refuse({ revision, answers: [{ id: 'shelf', answer: 'file' }] })).toContain('Brief changed');
    const change = { revision: left.revision, answers: [{ id: 'storage', answer: 'sqlite', change: true }] };
    expect(refuse(change)).toContain('Reopen the decision');
    expect(refuse({ ...change, answers: [{ id: 'storage', answer: 'sqlite' }] }, '--change')).toContain('Reopen the decision');
    expect(refuse({ revision: left.revision, answers: [{ id: 'storage', answer: 'file', note: 'Silent note edit' }] })).toContain('Reopen the decision');
    expect(refuse({ revision: left.revision, answers: [{ id: 'storage', answer: 'file', note: 'Silent note edit' }] }, '--change')).toContain('Reopen the decision');
    expect(refuse({ revision: left.revision, answers: [{ id: 'shelf', answer: 'custom' }] })).toContain('requires a note');
    expect(run(root, ['answer', '--brief', BRIEF], 'not json').stderr).toContain('one JSON object on stdin');
    expect(run(root, ['answer', '--brief', BRIEF, '--change'], JSON.stringify(change)).status).toBe(0);
    expect(text(root)).toContain('"answer": "sqlite"');
  });
});

describe('serve --wait', () => {
  function serve(root: string) {
    const child = spawn(process.execPath, [cli, 'serve', '--brief', BRIEF, '--json', '--wait'], { cwd: root, env });
    let out = '';
    child.stdout.on('data', chunk => { out += chunk; });
    const ended = new Promise<number | null>(accept => child.on('close', accept));
    const url = new Promise<string>((accept, reject) => {
      child.stdout.on('data', () => { if (out.includes('\n')) accept(JSON.parse(out.split('\n')[0]).url); });
      child.on('close', code => reject(new Error(`ended early: ${code} ${out}`)));
    });
    return { child, ended, url, lines: () => out.trim().split('\n') };
  }
  /** What the page does: save, then read the saved state back. */
  async function save(url: string, answers: object[]) {
    const token = /token:"([a-f0-9]+)"/.exec(await (await fetch(url)).text())![1];
    const { model } = await (await fetch(`${url}/state`)).json();
    const posted = await fetch(`${url}/answers`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url, 'x-artifact-token': token }, body: JSON.stringify({ revision: model.source.revision, viewRevision: model.source.viewRevision, answers }) });
    expect(posted.status).toBe(200);
    await new Promise(accept => setTimeout(accept, 600));
    return (await fetch(`${url}/state`)).json();
  }

  it('[AC:serve-wait] ends after the last open answer, not before, and prints IDs without the answers', async () => {
    const root = project([question('storage'), question('shelf'), question('later', { status: 'backlogged' })]);
    const page = serve(root);
    const url = await page.url;
    expect((await save(url, [{ id: 'storage', answer: 'file' }])).message).toBe('Answers save directly to your brief.');
    await new Promise(accept => setTimeout(accept, 2500));
    expect(page.child.exitCode).toBeNull();
    // The page reads its answers back after the save: that reply must arrive before the end.
    const last = await save(url, [{ id: 'shelf', answer: 'custom', note: 'secret words' }]);
    expect(last.message).toContain('If nothing happens, send any message.');
    expect(await page.ended).toBe(0);
    expect(JSON.parse(page.lines().at(-1)!)).toEqual({ brief: BRIEF, answered: ['storage', 'shelf'] });
    expect(page.lines().join()).not.toContain('secret words');
  });

  it('[AC:serve-wait] an answer that reaches the brief another way also ends it', async () => {
    const root = project([question('storage')]);
    const page = serve(root);
    await page.url;
    const { revision } = JSON.parse(run(root, ['open', '--brief', BRIEF]).stdout).briefs[0];
    run(root, ['answer', '--brief', BRIEF], JSON.stringify({ revision, answers: [{ id: 'storage', answer: 'file' }] }));
    expect(await page.ended).toBe(0);
  });

  it('[AC:serve-wait] a question that was dropped is not called answered', async () => {
    const root = project();
    const page = serve(root);
    await page.url;
    put(root, BRIEF, text(root).replaceAll('"status": "open"', '"status": "discarded"'));
    expect(await page.ended).toBe(0);
    expect(JSON.parse(page.lines().at(-1)!)).toEqual({ brief: BRIEF, answered: [] });
  });

  it('[AC:serve-wait] a brief that was moved away ends the wait with the reason', async () => {
    const root = project();
    const page = serve(root);
    let problem = '';
    page.child.stderr.on('data', chunk => { problem += chunk; });
    await page.url;
    rmSync(join(root, 'joycraft/features/reading'), { recursive: true });
    expect(await page.ended).toBe(1);
    expect(problem).toContain(`${BRIEF} is no longer there`);
  });

  it('[AC:serve-wait] a page whose files stay unreadable ends the wait; one that is broken for a moment does not', async () => {
    const root = project([question('storage')]);
    const { startArtifact } = await import('../payload/.joycraft/runtime/artifacts/server.mjs');
    const server = await startArtifact({ root, brief: BRIEF, wait: true });
    const good = text(root);
    const broken = '---\ndecisions: [{]\n---\n';
    const over = server.answered({ every: 50, quiet: 50, patience: 3000 });
    put(root, BRIEF, broken);
    await new Promise(accept => setTimeout(accept, 500));
    put(root, BRIEF, good.replace('"status": "open"', '"status": "discarded"'));
    expect((await over).questions[0].status).toBe('discarded');
    put(root, BRIEF, broken);
    await expect(server.answered({ every: 50, patience: 300 })).rejects.toThrow(/can no longer read its files/);
    await server.close();
  });

  it('[AC:serve-wait] a reply that the page reads slowly is not cut', async () => {
    const root = project([question('storage')]);
    // Pictures make the page larger than what the connection holds, so the reply waits for its reader.
    for (const name of ['a', 'b', 'c']) writeFileSync(join(root, `${name}.png`), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(1_900_000)]));
    put(root, 'look.md', '# Look\n\n![a](a.png)\n\n![b](b.png)\n\n![c](c.png)\n');
    const { startArtifact } = await import('../payload/.joycraft/runtime/artifacts/server.mjs');
    const server = await startArtifact({ root, brief: BRIEF, docs: ['look.md'], wait: true });
    const reply = await new Promise<import('node:http').IncomingMessage>(accept => get(server.url, accept));
    put(root, BRIEF, text(root).replace('"status": "open"', '"status": "discarded"'));
    let isOver = false;
    const over = server.answered({ every: 50, quiet: 100 }).then(() => { isOver = true; });
    await new Promise(accept => setTimeout(accept, 1500));
    expect(isOver).toBe(false);
    let bytes = 0;
    for await (const part of reply) bytes += part.length;
    expect(bytes).toBeGreaterThan(7_000_000);
    await over;
    await server.close();
  });

  it('[AC:serve-wait] it names what was answered during the wait, also when the questions changed meanwhile', async () => {
    const before = [question('dropped'), question('again', { answer: 'file' }), question('old', { status: 'clarified', answer: 'file' })];
    const root = project(before);
    const page = serve(root);
    await page.url;
    put(root, BRIEF, text(project([question('dropped', { status: 'discarded' }), question('again', { status: 'backlogged', answer: 'file' }), before[2], question('added', { status: 'clarified', answer: 'sqlite' })])));
    expect(await page.ended).toBe(0);
    expect(JSON.parse(page.lines()[1])).toEqual({ brief: BRIEF, answered: ['added'] });
  });

  it('[AC:serve-wait] with nothing to ask it ends at once; a headless run still writes the file', () => {
    const settled = project([question('storage', { status: 'clarified', answer: 'file' })]);
    const none = run(settled, ['serve', '--brief', BRIEF, '--wait']);
    expect([none.status, none.stdout]).toEqual([0, `No open question on this page: ${BRIEF}\n`]);
    const file = run(project(), ['serve', '--brief', BRIEF, '--wait', '--json'], '', { CODEX_CI: '1' });
    expect(JSON.parse(file.stdout).file).toMatch(/\.html$/);
    put(settled, 'a.md', '# A\n');
    expect(run(settled, ['serve', '--doc', 'a.md', '--wait']).stderr).toContain('--wait needs --brief');
  });
});

describe('a page published as a Claude artifact', () => {
  const model = { schemaVersion: 1, artifactId: 'a', source: { path: BRIEF, revision: 'r', viewRevision: 'v' }, questions: [question('storage'), question('shelf'), question('later', { status: 'backlogged' })] };
  function page(comments: any) {
    const store = new Map<string, any>();
    const db = { doc: (key: string) => ({ set: async (value: any) => { store.set(key, value); }, get: async () => ({ exists: store.has(key), data: () => store.get(key) }) }) };
    const window: any = { document: { getElementById: () => ({}) } };
    runInNewContext(readFileSync(join(assets, 'transports.js'), 'utf8'), { window, setTimeout });
    const transport = window.JoycraftArtifactTransports.claude(model, { host: { use: async (name: string) => (name === 'db' ? db : comments) } });
    return { save: (id: string) => transport.save({ revision: 'r', answers: [{ id, answer: 'file', note: 'secret words' }] }), store };
  }
  const working = (sent: any[], state = 'available') => ({ canSendToClaude: async () => state, anchorFor: async () => ({ path: 'p', x: 0, y: 0 }), sendToClaude: async (value: any) => { sent.push(value); return { threadId: 't1' }; } });

  it('[AC:artifact-wake] tells Claude once nothing is open, in fixed words without an answer', async () => {
    const sent: any[] = [];
    const { save } = page(working(sent));
    const first = await save('storage');
    expect([first.message, first.followUp, sent.length]).toEqual(['Saved. 1 question is still open.', undefined, 0]);
    const last = await save('shelf');
    expect(await last.followUp).toBe('Saved, and Claude was told. If nothing happens, send any message.');
    expect(sent.length).toBe(1);
    expect(JSON.stringify(sent)).not.toContain('secret words');
    expect(sent[0].text).toContain(BRIEF);
    // A changed note afterwards goes to the same thread.
    await (await save('shelf')).followUp;
    expect(sent[1].threadId).toBe('t1');
  });

  it('[AC:artifact-wake] keeps the answers and asks for one message when the host cannot tell Claude', async () => {
    const failing = { ...working([]), sendToClaude: async () => { throw Object.assign(new Error('no'), { code: 'claude_unavailable' }); } };
    for (const comments of [null, working([], 'no_session'), failing]) {
      const { save, store } = page(comments);
      await save('storage');
      const last = await save('shelf');
      expect(last.message).toBe('Saved. If nothing happens, send any message.');
      expect(await last.followUp).toBe(last.message);
      expect(store.size).toBe(2);
    }
  });
});
