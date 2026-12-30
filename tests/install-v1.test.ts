import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyInstall, checkWiring, formatWiring, planInstall, planManagedBlock, recoverInstall, WIRING_SENTENCE } from '../src/install-v1.js';
import { planPaths, type PathsPlan } from '../src/layout.js';
// @ts-expect-error -- plain JavaScript runtime module
import { managedBlock } from '../payload/.joycraft/runtime/wiring.mjs';
import { ROUTE_HOOK_COMMANDS } from '../src/route-hook.js';

// Runs after each file that an in-process install writes, as another program could.
const onWrite = vi.hoisted(() => ({ run: null as ((path: string) => void) | null }));
vi.mock('../src/files.js', async (original) => {
  const actual = await original<typeof import('../src/files.js')>();
  return { ...actual, writeFile: (...args: Parameters<typeof actual.writeFile>) => { actual.writeFile(...args); onWrite.run?.(args[1]); } };
});

// Spec 10 (install-entry-files): init, update and doctor report an unwired
// project and never write AGENTS.md or CLAUDE.md. Spec sl3-02: the one exception,
// `update` rewrites the text between Joycraft's markers in AGENTS.md.
const repo = join(__dirname, '..');
// Its own build folder, so it never races the other CLI test file's build.
const cli = join(repo, '.test-dist-wiring/cli.js');
const dirs: string[] = [];

beforeAll(() => {
  execFileSync(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist-wiring', '--no-config'], { cwd: repo, stdio: 'ignore' });
}, 120000);
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', input: '' });

const UNWIRED_AGENTS = '# App\n\nSome notes the team wrote.\n';
const UNWIRED_CLAUDE = '# Claude notes\n\nUse pnpm.\n';
// Wired in 2.0 means the marked block; loose Joycraft lines are a finding.
const WIRED_AGENTS = [
  '# App', '',
  managedBlock, '',
  '## Context Map', '',
  '| Document | Read it when… |', '|---|---|',
  '| `docs/architecture.md` | Changing how modules talk to each other |', '',
].join('\n');
const WIRED_CLAUDE = '@AGENTS.md\n\n## Claude Code\n';

function project(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-wiring-'));
  dirs.push(dir);
  writeFileSync(join(dir, 'package.json'), '{"name":"app","scripts":{"test":"node --test"}}\n');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const entryCheck = join(repo, 'payload/.joycraft/runtime/entry-check.mjs');
const currentBlock = () => execFileSync(process.execPath, [entryCheck, 'block'], { encoding: 'utf8' }).replace(/\n$/, '');
// The block that Joycraft 1.9.4 installed.
const BLOCK_194 = [
  '<!-- joycraft:managed -->',
  '- First action in each session: run `node .joycraft/runtime/update-check.mjs check`. If it prints JSON, follow `.joycraft/references/update.md`.',
  "- Ask a person to answer or approve anything only through Joycraft's decision artifact (`node .joycraft/runtime/artifacts/cli.mjs`, see `.joycraft/references/artifacts.md#asking-questions`), in the project's question style. Every page that shows a person a document, a question or a decision comes from that engine: never write your own HTML page for one. Show every other document a person must read (a plan, spec set, report or review) as an engine page (`--doc`), never only as Markdown in chat, where the person works (see `.joycraft/references/artifacts.md#showing-a-page`), and say where it is.",
  '- A Context Map row that matches your next step binds: read that page first, and again after a compaction or in a new agent. A record (a log or history) is an audit trail: search it to learn why or when; do not read it at the start.',
  '- When a fact here disagrees with the code, trust the code and report it. A rule holds even when the code breaks it.',
  '- Search the mapped pages first. A doc that no map row reaches is working material, not current truth.',
  '<!-- /joycraft:managed -->',
].join('\n');
const ABOVE = '# App\n\nMy own rules above.\n\n';
const BELOW = '\n\n## Context Map\n\n| Document | Read it when… |\n|---|---|\n| `docs/architecture.md` | Changing modules |\n\nMy notes below.\n';
const UPDATED_LINE = /^Updated Joycraft's block in AGENTS\.md \(lines (\d+)–(\d+)\)\. The previous file is in (\S+)\/\.$/m;

const bytes = (dir: string, path: string) => (existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : null);

describe('spec 10: init, update and doctor report an unwired project', () => {
  it('init on a bare project prints the findings and the sentence; AGENTS.md and CLAUDE.md bytes are unchanged', () => {
    const dir = project({ 'AGENTS.md': UNWIRED_AGENTS, 'CLAUDE.md': UNWIRED_CLAUDE });
    const result = run(dir, 'init', '.', '--harness', 'claude', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`"${WIRING_SENTENCE}"`);
    expect(result.stdout).toMatch(/AGENTS\.md has no Joycraft block/);
    expect(result.stdout).toMatch(/Context Map/);
    expect(result.stdout).toMatch(/@AGENTS\.md/);
    expect(bytes(dir, 'AGENTS.md')).toBe(UNWIRED_AGENTS);
    expect(bytes(dir, 'CLAUDE.md')).toBe(UNWIRED_CLAUDE);
  });

  it('init with no entry files reports them missing and creates neither', () => {
    const dir = project();
    const result = run(dir, 'init', '.', '--harness', 'claude,codex', '--yes', '--json');
    expect(result.status, result.stderr).toBe(0);
    const output = JSON.parse(result.stdout);
    expect(output.wiring.wired).toBe(false);
    expect(output.wiring.findings.map((finding: { check: string }) => finding.check)).toEqual(['no-agents-md', 'no-claude-import']);
    expect(existsSync(join(dir, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(dir, 'CLAUDE.md'))).toBe(false);
  });

  it('a no-change update records the running version, so the update check stops naming an old one', () => {
    const dir = project({ 'AGENTS.md': UNWIRED_AGENTS });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const manifestPath = join(dir, '.joycraft', 'installation.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    // An older release of the same major: a major update stops for consent instead.
    const current = manifest.joycraft;
    writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, joycraft: '2.0.0-rc.0' }, null, 2)}\n`);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/up to date/);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8'))).toEqual(manifest);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).joycraft).toBe(current);
    // --plan still writes nothing.
    writeFileSync(manifestPath, `${JSON.stringify({ ...manifest, joycraft: '2.0.0-rc.0' }, null, 2)}\n`);
    expect(run(dir, 'update', '.', '--plan').status).toBe(0);
    expect(JSON.parse(readFileSync(manifestPath, 'utf8')).joycraft).toBe('2.0.0-rc.0');
  });

  it('update reports an unwired project, also when nothing changes', () => {
    const dir = project({ 'AGENTS.md': UNWIRED_AGENTS });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toMatch(/up to date/);
    expect(result.stdout).toContain(`"${WIRING_SENTENCE}"`);
    expect(bytes(dir, 'AGENTS.md')).toBe(UNWIRED_AGENTS);
  });

  it('a wired project gets no sentence from init, update or doctor', () => {
    const dir = project({ 'AGENTS.md': WIRED_AGENTS, 'CLAUDE.md': WIRED_CLAUDE });
    for (const args of [['init', '.', '--harness', 'claude', '--yes'], ['update', '.', '--yes'], ['doctor', '.']]) {
      const result = run(dir, ...args);
      expect(result.status, `${args[0]}: ${result.stderr}`).toBe(0);
      expect(result.stdout, args[0]).not.toContain(WIRING_SENTENCE);
      expect(result.stdout, args[0]).not.toMatch(/not wired up|advice/);
    }
    expect(bytes(dir, 'AGENTS.md')).toBe(WIRED_AGENTS);
    expect(bytes(dir, 'CLAUDE.md')).toBe(WIRED_CLAUDE);
  });

  it('doctor lists each wiring finding as advice and exits 0 when the install is sound', () => {
    const dir = project({ 'AGENTS.md': UNWIRED_AGENTS });
    applyInstall(planInstall(dir, ['claude']));
    const result = run(dir, 'doctor', '.');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/: files ok, entry files not wired up/);
    // The command it names reports the problem.
    expect(result.stdout).toContain('An agent runs `node .joycraft/runtime/wiring.mjs --root .` and follows its output.');
    expect(spawnSync(process.execPath, ['.joycraft/runtime/wiring.mjs', '--root', '.'], { cwd: dir, encoding: 'utf8' }).stdout).toContain('AGENTS.md');
    expect(result.stdout.match(/^ {2}advice \(/gm)).toHaveLength(3);
    expect(result.stdout).toContain(`"${WIRING_SENTENCE}"`);
    const json = JSON.parse(run(dir, 'doctor', '.', '--json').stdout);
    expect(json.ok).toBe(true);
    expect(json.wiring.findings.map((finding: { check: string }) => finding.check)).toEqual(['no-joycraft-lines', 'no-context-map', 'no-claude-import']);
  });

  it('doctor exit code reflects only install problems, not wiring', () => {
    const wired = project({ 'AGENTS.md': WIRED_AGENTS, 'CLAUDE.md': WIRED_CLAUDE });
    applyInstall(planInstall(wired, ['claude']));
    rmSync(join(wired, '.joycraft/runtime/scope.mjs'));
    const broken = run(wired, 'doctor', '.');
    expect(broken.status).toBe(1);
    expect(broken.stdout).toMatch(/missing: \.joycraft\/runtime\/scope\.mjs/);
    expect(broken.stdout).not.toContain(WIRING_SENTENCE);
  });

  it('--plan --json includes a wiring field and writes nothing', () => {
    const dir = project({ 'AGENTS.md': UNWIRED_AGENTS });
    const result = run(dir, 'init', '.', '--harness', 'claude', '--plan', '--json');
    expect(result.status, result.stderr).toBe(0);
    const plan = JSON.parse(result.stdout);
    expect(plan.actions.length).toBeGreaterThan(0);
    expect(plan.wiring).toMatchObject({ wired: false, advice: [] });
    expect(plan.wiring.findings.map((finding: { check: string }) => finding.check)).toEqual(['no-joycraft-lines', 'no-context-map', 'no-claude-import']);
    expect(run(dir, 'init', '.', '--harness', 'claude', '--plan').stdout).toContain('After this install');
    expect(existsSync(join(dir, '.joycraft'))).toBe(false);
    expect(bytes(dir, 'AGENTS.md')).toBe(UNWIRED_AGENTS);
    const wired = project({ 'AGENTS.md': WIRED_AGENTS });
    expect(JSON.parse(run(wired, 'init', '.', '--harness', 'codex', '--plan', '--json').stdout).wiring).toMatchObject({ wired: true, findings: [] });
  });

  it('checkWiring runs the package copy, never the project copy', async () => {
    const dir = project({ 'AGENTS.md': WIRED_AGENTS });
    expect(await checkWiring(dir)).toMatchObject({ wired: true });
    applyInstall(planInstall(dir, ['codex']));
    writeFileSync(join(dir, '.joycraft/runtime/wiring.mjs'), 'globalThis.projectWiringRan = true; throw new Error("project code");\n');
    expect(await checkWiring(dir)).toMatchObject({ wired: true });
    expect((globalThis as { projectWiringRan?: boolean }).projectWiringRan).toBeUndefined();
  });

  it('reports areas setup has not mapped yet as advice without unwiring the project', async () => {
    const dir = project({ 'AGENTS.md': WIRED_AGENTS, 'docs/context/project.md': '# Project\n\n## Not yet mapped\n\n- `services/billing/`\n' });
    const wiring = await checkWiring(dir);
    expect(wiring?.wired).toBe(true);
    expect(wiring?.advice.map((item) => item.check)).toEqual(['unmapped-areas']);
    expect(formatWiring(wiring).join('\n')).toContain('Not mapped yet');
  });
});

describe('sl3-02: update refreshes the managed block', () => {
  const installed = (agents: string) => {
    const dir = project({ 'AGENTS.md': agents });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    return dir;
  };

  it('[AC:sl3-02-rewrite] [AC:sl3-02-backup-line] update --yes replaces the 1.9.4 block and keeps every byte outside the markers', () => {
    const before = `${ABOVE}${BLOCK_194}${BELOW}`;
    const dir = installed(before);
    expect(bytes(dir, 'AGENTS.md'), 'init leaves the block').toBe(before);
    rmSync(join(dir, '.joycraft/runtime/scope.mjs'));
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(bytes(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
    const lines = result.stdout.split('\n').filter((line) => UPDATED_LINE.test(line));
    expect(lines).toHaveLength(1);
    const [, a, b, backup] = UPDATED_LINE.exec(lines[0])!;
    expect([Number(a), Number(b)]).toEqual([5, 4 + BLOCK_194.split('\n').length]);
    expect(result.stdout).toContain(`Previous files are in ${backup}/.`);
    expect(bytes(dir, join(backup, 'files', 'AGENTS.md'))).toBe(before);
    expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).managedBlock).toEqual({ updated: false, backup: null, lines: null });
  });

  it('[AC:sl3-02-rewrite] CRLF line endings stay CRLF, inside and outside the block', () => {
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    const dir = installed(crlf(`${ABOVE}${BLOCK_194}${BELOW}`));
    expect(run(dir, 'update', '.', '--yes').status).toBe(0);
    expect(bytes(dir, 'AGENTS.md')).toBe(crlf(`${ABOVE}${currentBlock()}${BELOW}`));
  });

  it('[AC:sl3-02-noop-update] with no payload change, update still rewrites a stale block and reports it in --json', () => {
    const dir = installed(`${ABOVE}${BLOCK_194}${BELOW}`);
    const result = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout);
    expect(result.status).toBe('noop');
    expect(result.managedBlock).toMatchObject({ updated: true, lines: [5, expect.any(Number)] });
    expect(bytes(dir, join(result.managedBlock.backup, 'files', 'AGENTS.md'))).toBe(`${ABOVE}${BLOCK_194}${BELOW}`);
    expect(bytes(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
    expect(result.wiring.findings.map((finding: { check: string }) => finding.check)).not.toContain('managed-block');
  });

  // A first init leaves the block; init over an existing install updates it like update (install-consent.test.ts).
  it('[AC:sl3-02-no-touch] no markers, one marker, a fenced block, a current block, a first init and --plan leave AGENTS.md as it is', () => {
    const [open] = BLOCK_194.split('\n');
    const cases = {
      'no markers': UNWIRED_AGENTS,
      'one marker': `${ABOVE}${BLOCK_194.split('\n').slice(0, -1).join('\n')}${BELOW}`,
      'fenced block': `${ABOVE}\`\`\`md\n${BLOCK_194}\n\`\`\`${BELOW}`,
      'closing before opening': `${ABOVE}<!-- /joycraft:managed -->\n- old\n${open}${BELOW}`,
      'current block': `${ABOVE}${currentBlock()}${BELOW}`,
    };
    for (const [name, text] of Object.entries(cases)) {
      const dir = installed(text);
      expect(bytes(dir, 'AGENTS.md'), `${name}: init`).toBe(text);
      const result = run(dir, 'update', '.', '--yes');
      expect(result.status, `${name}: ${result.stderr}`).toBe(0);
      expect(result.stdout, name).not.toMatch(UPDATED_LINE);
      expect(bytes(dir, 'AGENTS.md'), name).toBe(text);
    }
    const stale = `${ABOVE}${BLOCK_194}${BELOW}`;
    const dir = project({ 'AGENTS.md': stale });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    expect(bytes(dir, 'AGENTS.md')).toBe(stale);
    const plan = run(dir, 'update', '.', '--plan');
    expect(plan.stdout).toContain("Will update Joycraft's block in AGENTS.md");
    expect(JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout).managedBlock).toMatchObject({ updated: true, lines: [5, expect.any(Number)] });
    expect(bytes(dir, 'AGENTS.md')).toBe(stale);
    expect(existsSync(join(dir, '.joycraft-backups'))).toBe(false);
  });

  it('[AC:fix-1-10-1-plan] update --plan says what update --yes then does to the block, and a current block plans no change', () => {
    const dir = installed(`${ABOVE}${BLOCK_194}${BELOW}`);
    const plan = JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout).managedBlock;
    expect(plan).toMatchObject({ updated: true, backup: '.joycraft-backups/update-<time>', lines: [5, 4 + BLOCK_194.split('\n').length] });
    const human = run(dir, 'update', '.', '--plan').stdout;
    expect(human).toContain(`Will update Joycraft's block in AGENTS.md (lines 5–${4 + BLOCK_194.split('\n').length}). The previous file goes to .joycraft-backups/update-<time>/.`);
    expect(bytes(dir, 'AGENTS.md')).toBe(`${ABOVE}${BLOCK_194}${BELOW}`);
    const applied = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).managedBlock;
    expect(applied).toMatchObject({ updated: true, lines: plan.lines, backup: expect.stringMatching(/^\.joycraft-backups\/update-/) });
    expect(JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout).managedBlock).toEqual({ updated: false, backup: null, lines: null });
    expect(run(dir, 'update', '.', '--plan').stdout).not.toContain("Joycraft's block");
  });

  it('[AC:fix-1-10-1-guard] a project guard that every backticked page in AGENTS.md exists stays green after update from a 1.9 block', () => {
    // The field guard: each backticked .md path in AGENTS.md (anchor dropped) names a file.
    const guard = (dir: string) => [...bytes(dir, 'AGENTS.md')!.matchAll(/`([^`\s]+?\.md)(?:#[^`\s]*)?`/g)]
      .map((match) => match[1]).filter((page) => !existsSync(join(dir, page)));
    const dir = installed(`${ABOVE}${BLOCK_194}${BELOW}`);
    mkdirSync(join(dir, 'docs'), { recursive: true });
    writeFileSync(join(dir, 'docs/architecture.md'), '# Architecture\n');
    expect(guard(dir), 'green before the update').toEqual([]);
    const result = run(dir, 'update', '.', '--yes');
    expect(result.status, result.stderr).toBe(0);
    expect(bytes(dir, 'AGENTS.md')).toBe(`${ABOVE}${currentBlock()}${BELOW}`);
    expect(guard(dir)).toEqual([]);
    expect(result.stdout).not.toContain('which this project does not have');
    // The guard bites: the 1.10.0 Close line named a fixed traps page.
    writeFileSync(join(dir, 'AGENTS.md'), `${bytes(dir, 'AGENTS.md')}\nAdd a trap to \`docs/context/traps.md\`.\n`);
    expect(guard(dir)).toEqual(['docs/context/traps.md']);
  });
});

describe('Joycraft 2.0 entry handoff', () => {
  it('[AC:native] installs seven short context-first instructions: the session update check, live evidence, finish receipt, independent triage, and the live-change yes', () => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const text = execFileSync(process.execPath, [join(dir, '.joycraft/runtime/entry-check.mjs'), 'block'], { encoding: 'utf8' });
    expect(text.trim().split(/\s+/).length).toBeLessThanOrEqual(210);
    expect(text.match(/^- /gm)).toHaveLength(7);
    expect(text).toContain("- Get the user's yes before changing a live database, deploy or external API you did not create, unless project rules differ.\n<!-- /joycraft:managed -->");
    expect(text).toContain('First action in each session: run `node .joycraft/runtime/update-check.mjs check`');
    expect(text).toContain('Do work directly unless asked for specs/queues');
    expect(text).toContain('keep read-only work read-only');
    expect(text).toContain('node .joycraft/runtime/finish.mjs check');
    expect(text).not.toMatch(/close\.mjs|Path: small job|brief\.md/);
    expect(bytes(dir, '.joycraft/templates/recorded-job.md')).toContain('close.mjs');
  });

  it.each(['open', 'close', 'pair'])('[AC:upgrade] preserves the whole entry file on a duplicate %s marker', duplicate => {
    const [start, end] = ['<!-- joycraft:managed -->', '<!-- /joycraft:managed -->'];
    const nested = duplicate === 'open' ? start + '\nUser rule\n' + BLOCK_194
      : BLOCK_194 + '\nUser rule\n' + (duplicate === 'close' ? end : BLOCK_194);
    const source = ABOVE + nested + BELOW;
    const dir = project({ 'AGENTS.md': source });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    for (const mode of ['--plan', '--yes']) {
      const result = run(dir, 'update', '.', mode, '--json');
      expect(result.status, result.stderr).toBe(0);
      const data = JSON.parse(result.stdout);
      expect(bytes(dir, 'AGENTS.md')).toBe(source);
      expect(data.managedBlock).toMatchObject({ updated: false, backup: null });
      expect(data.wiring.findings.map((f: { check: string }) => f.check)).toContain('managed-block-ambiguous');
    }
  });

  it.each([
    ['indented end', '<!-- joycraft:managed -->\n- Old\n  <!-- /joycraft:managed -->\nOwner rule\n<!-- /joycraft:managed -->'],
    ['indented start', '<!-- joycraft:managed -->\nOwner rule\n\t' + BLOCK_194],
    ['mixed line endings', '# Owner example\r~~~md\n' + BLOCK_194 + '\n~~~'],
    ['trailing note', BLOCK_194 + ' Keep this\nOwner rule\n<!-- /joycraft:managed -->'],
    ['damaged end', '<!-- joycraft:managed -->\n- Old\n<!-- /joycraft-managed -->\nOwner rule\n<!-- /joycraft:managed -->'],
    ['boundaries split by a fence', '<!-- joycraft:managed -->\n- Old\n~~~md\n<!-- /joycraft:managed -->\n<!-- joycraft:managed -->\n~~~\nOwner rule\n<!-- /joycraft:managed -->'],
    ['raw HTML', '<pre>\n' + BLOCK_194 + '\n</pre>'],
    ['a block in an HTML comment', '<!--\n' + BLOCK_194 + '\n-->'],
    ['a block in an HTML block', '<div>\n' + BLOCK_194 + '\n</div>'],
    ['a fence in an HTML block', '<details>\n```md\n' + BLOCK_194 + '\n```\n</details>'],
    ['an unclosed HTML comment', '<!--\nDraft\n\n' + BLOCK_194],
    ['escaped backticks in two info strings', ['```md \\`draft\\`', BLOCK_194, '```', '', '```md \\`draft\\`', 'Second example', '```'].join('\n')],
  ])('[AC:upgrade] %s leaves uncertain ownership for manual inspection', (_, fragment) => {
    const source = ABOVE + fragment + BELOW;
    const dir = project({ 'AGENTS.md': source });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    for (const mode of ['--plan', '--yes']) {
      const result = run(dir, 'update', '.', mode, '--json');
      expect(result.status, result.stderr).toBe(0);
      const data = JSON.parse(result.stdout);
      expect(data.managedBlock.updated).toBe(false);
      expect(bytes(dir, 'AGENTS.md')).toBe(source);
      expect(existsSync(join(dir, '.joycraft-backups'))).toBe(false);
      expect(data.wiring.findings).toContainEqual(expect.objectContaining({ check: 'managed-block-ambiguous', fix: expect.stringMatching(/their yes/) }));
    }
    const entry = spawnSync(process.execPath, [join(dir, '.joycraft/runtime/entry-check.mjs')], { encoding: 'utf8', cwd: dir });
    expect(JSON.parse(entry.stdout).findings).toContainEqual(expect.objectContaining({ check: 'managed-block-ambiguous', fix: expect.stringMatching(/their yes/) }));
  });

  it.each([
    ['bullet', '- ```sh\n  make verify\n  ```', '```'],
    ['ordered', '1. ```sh\n   make verify\n   ```', '```'],
    ['list continuation', '- Run tests\n\n    ```sh\n    make verify\n  ```', '```'],
    ['indented list continuation', '- Run tests\n\n  ```sh\n  make verify', '```'],
    ['tildes', '- ~~~sh\n  make verify\n  ~~~', '~~~'],
    ['quoted', '> ~~~sh\n> make verify\n> ~~~', '~~~'],
    ['HTML comment', '<!--\n~~~sh\n-->', '~~~'],
  ])('[AC:upgrade] a %s fence cannot expose a later example to an update', (_, prefix, fence) => {
    const dir = project();
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const example = [prefix, '', 'Example', '', fence, '<!-- joycraft:managed -->', 'Owner rule', '<!-- /joycraft:managed -->', fence, ''].join('\n');
    for (const source of [example, '\uFEFF' + (example + '\n' + BLOCK_194).replaceAll('\n', '\r\n')]) {
      writeFileSync(join(dir, 'AGENTS.md'), source);
      for (const mode of ['--plan', '--yes']) {
        const result = run(dir, 'update', '.', mode, '--json');
        expect(result.status, result.stderr).toBe(0);
        const data = JSON.parse(result.stdout);
        expect(data.managedBlock).toEqual({ updated: false, backup: null, lines: null });
        expect(data.wiring.findings).toContainEqual(expect.objectContaining({ check: 'managed-block-ambiguous', fix: expect.stringMatching(/their yes/) }));
        expect(bytes(dir, 'AGENTS.md')).toBe(source);
        expect(existsSync(join(dir, '.joycraft-backups'))).toBe(false);
      }
    }
  });

  // Panel review of 2.0: ordinary owner content above the block must not block the upgrade.
  it.each([
    ['a numbered step with an indented fence', '1. Build:\n   ```bash\n   pnpm build\n   ```\n\n'],
    ['a bullet with an indented fence', '- Build:\n  ```bash\n  pnpm build\n  ```\n\n'],
    ['a one-line HTML element', '<p align="center"><img src="logo.png" alt="Logo"></p>\n\n'],
    ['an autolink line', '<https://example.com/docs>\n\n'],
    ['a marker quoted in inline code', 'Joycraft owns the text between `<!-- joycraft:managed -->` and its close.\n\n'],
    ['a multi-line HTML comment', '<!--\nNotes for maintainers.\nKeep this short.\n-->\n\n'],
    ['a multi-line HTML block', '<div align="center">\n  <img src="logo.png">\n</div>\n\n'],
    ['a wrapped placeholder line', '<your-name> and <your-email>\ngo in the commit trailer.\n\n'],
    ['three backticks inside a sentence', 'Wrap commands in ``` fences, never ~~~ ones.\n\n'],
    ['a closed pre element', '<pre>\nraw text\n</pre>\n\n'],
  ])('[AC:upgrade] upgrades the block below %s', (_, owner) => {
    const source = ABOVE + owner + BLOCK_194 + BELOW;
    const dir = project({ 'AGENTS.md': source });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const result = run(dir, 'update', '.', '--yes', '--json');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).managedBlock.updated).toBe(true);
    expect(bytes(dir, 'AGENTS.md')).toBe(ABOVE + owner + currentBlock() + BELOW);
    const again = JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout);
    expect(again.wiring.findings.map((f: { check: string }) => f.check)).not.toContain('managed-block-ambiguous');
  });

  it('[AC:upgrade] accepts a trailing space after a marker', () => {
    const source = ABOVE + BLOCK_194.replace('<!-- joycraft:managed -->', '<!-- joycraft:managed --> ') + BELOW;
    const dir = project({ 'AGENTS.md': source });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).managedBlock.updated).toBe(true);
  });

  it('[AC:upgrade] still refuses an indented fence that closes at another indentation', () => {
    const source = ABOVE + '- Run:\n\n  ```sh\n  make\n```\n' + BLOCK_194 + '\n```\n' + BELOW;
    const dir = project({ 'AGENTS.md': source });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    expect(JSON.parse(run(dir, 'update', '.', '--yes', '--json').stdout).managedBlock.updated).toBe(false);
    expect(bytes(dir, 'AGENTS.md')).toBe(source);
  });

  it.each(['    ~~~', '~~~```', '\t~~~', '~~', '```'])('[AC:upgrade] keeps a fenced example after %j while upgrading the real block', trap => {
    const example = ['~~~md', trap, BLOCK_194, '~~~'].join('\n');
    const dir = project({ 'AGENTS.md': ABOVE + example + '\nOwner rule\n' + BLOCK_194 + BELOW });
    expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
    const result = run(dir, 'update', '.', '--yes', '--json');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).managedBlock.updated).toBe(true);
    expect(bytes(dir, 'AGENTS.md')).toBe(ABOVE + example + '\nOwner rule\n' + currentBlock() + BELOW);
  });

  it.each(['~~~', '```'])('[AC:upgrade] respects a BOM before a %s fence or a real block', fence => {
    const bom = '\uFEFF';
    const example = [fence + 'md', BLOCK_194, fence, 'Owner rule'].join('\n');
    for (const [source, expected] of [
      [bom + example, bom + example],
      [bom + example + '\n' + BLOCK_194, bom + example + '\n' + currentBlock()],
      [bom + BLOCK_194 + BELOW, bom + currentBlock() + BELOW],
    ]) {
      const dir = project({ 'AGENTS.md': source });
      expect(run(dir, 'init', '.', '--harness', 'codex', '--yes').status).toBe(0);
      for (const mode of ['--plan', '--yes']) {
        const result = run(dir, 'update', '.', mode, '--json');
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout).managedBlock.updated).toBe(source !== expected);
        expect(bytes(dir, 'AGENTS.md')).toBe(mode === '--plan' ? source : expected);
      }
    }
  });
});

it('[AC:upgrade] stale inventory cannot grant ownership of instructions, settings or project files', () => {
  const owner = {
    'AGENTS.md': UNWIRED_AGENTS, 'CLAUDE.md': UNWIRED_CLAUDE,
    'joycraft.yaml': 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n', '.claude/settings.json': '{}\n', '.claude/settings.local.json': '{}\n',
    '.claude/hooks/joycraft/deny-patterns.txt': 'my rule\n', '.agents/skills/custom/SKILL.md': 'mine\n',
    'docs/context/plan.md': 'our decisions\n', '.joycraft/local/notes.md': 'my work\n', 'src/main.js': 'run();\n',
  };
  const retired = '.joycraft/runtime/retired.mjs';
  const dir = project({ ...owner, [retired]: 'old\n' });
  applyInstall(planInstall(dir, ['codex']));
  const path = join(dir, '.joycraft/installation.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  for (const file of [...Object.keys(owner), './AGENTS.md', '.joycraft/runtime/../../CLAUDE.md', retired]) {
    manifest.files.push({ path: file, sha256: '0'.repeat(64) });
  }
  writeFileSync(path, JSON.stringify(manifest));
  const preview = run(dir, 'update', '--plan', '--json');
  expect(preview.status, preview.stderr).toBe(0);
  expect(JSON.parse(preview.stdout).actions.map((item: { path: string }) => item.path)).toEqual([retired]);
  expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(manifest);
  const result = run(dir, 'update', '--yes', '--legacy-guard', 'keep', '--json');
  expect(result.status, result.stderr).toBe(0);
  for (const [file, original] of Object.entries(owner)) expect(bytes(dir, file)).toBe(original);
  expect(existsSync(join(dir, retired))).toBe(false);
  expect(JSON.parse(readFileSync(path, 'utf8')).files).toHaveLength(manifest.files.length - Object.keys(owner).length - 3);
});

it('[AC:upgrade] refuses stale inventory below a linked directory before changing either owner file', () => {
  const dir = project({ 'AGENTS.md': UNWIRED_AGENTS, 'CLAUDE.md': UNWIRED_CLAUDE });
  applyInstall(planInstall(dir, ['codex']));
  const alias = '.joycraft/runtime/retired';
  symlinkSync(dir, join(dir, alias), 'junction');
  const path = join(dir, '.joycraft/installation.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    manifest.files.push({ path: alias + '/' + file, sha256: '0'.repeat(64) });
  }
  writeFileSync(path, JSON.stringify(manifest));
  for (const action of ['--plan', '--yes']) {
    const result = run(dir, 'update', action);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('symbolic link');
    expect(bytes(dir, 'AGENTS.md')).toBe(UNWIRED_AGENTS);
    expect(bytes(dir, 'CLAUDE.md')).toBe(UNWIRED_CLAUDE);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(manifest);
  }
});

it('[AC:upgrade] rejects a linked directory even when installing an absent leaf or applying an earlier plan', () => {
  const dir = project({});
  const planned = planInstall(dir, ['claude']);
  mkdirSync(join(dir, '.claude'));
  symlinkSync(dir, join(dir, '.claude/skills'), 'junction');
  expect(() => planInstall(dir, ['claude'])).toThrow(/symbolic link/);
  expect(() => applyInstall(planned)).toThrow(/symbolic link/);
  expect(existsSync(join(dir, 'joycraft-entry'))).toBe(false);
  expect(existsSync(join(dir, '.joycraft/installation.json'))).toBe(false);
});

it('[AC:upgrade] neither order of plan and recover applies an interrupted update', () => {
  const journal = '.joycraft/local/update-journal.json';
  const file = '.joycraft/runtime/old.mjs';
  const backup = '.joycraft-backups/update-test';
  const data = JSON.stringify({ schemaVersion: 1, backup, saved: [file], created: [] });
  const dir = project({ [journal]: data, [file]: 'new', [backup + '/files/' + file]: 'original' });
  for (const command of ['update', 'init']) {
    for (const args of [['--recover', '--plan'], ['--plan', '--recover']]) {
      const result = run(dir, command, ...args, '--json');
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('--plan');
      expect(bytes(dir, journal)).toBe(data);
      expect(bytes(dir, file)).toBe('new');
    }
  }
  expect(run(dir, 'update', '--recover').status).toBe(0);
  expect(bytes(dir, file)).toBe('original');
  expect(existsSync(join(dir, journal))).toBe(false);
});

it('[AC:upgrade] preflights all recovery paths before restoring or removing any file', () => {
  const journal = '.joycraft/local/update-journal.json';
  const migrated = '.joycraft/local/migrate-journal.json';
  const backup = '.joycraft-backups/update-test';
  const old = '.joycraft-backups/migrate-test';
  const file = '.joycraft/runtime/example.mjs';
  const base = { schemaVersion: 1, backup, saved: [file], created: [] };
  for (const change of [
    { created: ['CLAUDE.md'] }, { saved: [file, 'AGENTS.md'] },
    { saved: [file, '.joycraft/runtime/../../AGENTS.md'] },
    { saved: [file, '.joycraft/runtime/missing.mjs'] }, { backup: '../other' },
    { created: ['.claude/settings.json'] }, { saved: [file, file] },
  ]) {
    const data = JSON.stringify({ ...base, ...change });
    const dir = project({ [journal]: data, [file]: 'new', [backup + '/files/' + file]: 'original',
      'AGENTS.md': UNWIRED_AGENTS, 'CLAUDE.md': UNWIRED_CLAUDE, [backup + '/files/AGENTS.md']: 'stale' });
    expect(run(dir, 'update', '--recover').status, data).not.toBe(0);
    expect(bytes(dir, journal)).toBe(data);
    expect(bytes(dir, file)).toBe('new');
    expect(bytes(dir, 'AGENTS.md')).toBe(UNWIRED_AGENTS);
    expect(bytes(dir, 'CLAUDE.md')).toBe(UNWIRED_CLAUDE);
  }
  const move = { from: 'CLAUDE.md', to: old + '/archive/CLAUDE.md' };
  const data = JSON.stringify({ schemaVersion: 1, backup: old, moves: [move], settingsBackup: null });
  const dir = project({ [journal]: JSON.stringify(base), [file]: 'new', [backup + '/files/' + file]: 'original',
    [migrated]: data, [move.to]: 'old instructions' });
  expect(run(dir, 'update', '--recover').status).not.toBe(0);
  expect(existsSync(join(dir, 'CLAUDE.md'))).toBe(false);
  expect(bytes(dir, file)).toBe('new');
  expect(bytes(dir, migrated)).toBe(data);
});

describe('loose Joycraft lines (trial T-U1 F-25)', () => {
  it('reports loose lines as unwired so doctor and update name entry-check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'joycraft-loose-'));
    writeFileSync(join(dir, 'AGENTS.md'), '# App\n\n- First action in each session: run `node .joycraft/runtime/update-check.mjs check`.\n');
    const wiring = await checkWiring(dir);
    expect(wiring?.wired).toBe(false);
    expect(wiring?.findings.map((finding: { check: string }) => finding.check)).toContain('loose-joycraft-lines');
    expect(formatWiring(wiring).join('\n')).toContain('is part of the approved update');
    expect(formatWiring(wiring, '', { planned: true }).join('\n')).not.toContain('is part of the approved update');
    rmSync(dir, { recursive: true, force: true });
  });
});


it('[AC:r3-race] the loser of two updates at the same time gets a plain message', () => {
  const dir = project();
  // The other run finished first and closed the shared journal.
  const journal = join(dir, '.joycraft/local/update-journal.json');
  const files = [{ path: 'joycraft.yaml' as const, from: null, get text() { if (existsSync(journal) && readFileSync(journal).length) rmSync(journal); return 'paths: {}\n'; } }];
  expect(() => applyInstall(planInstall(dir, ['codex']), { files })).toThrow(/Another Joycraft run changed this project at the same time/);
});

describe('a save while the update runs', () => {
  it.each([
    ['AGENTS.md', `${ABOVE}${BLOCK_194}${BELOW}\n- A rule saved now.\n`],
    ['joycraft.yaml', '# mine\ncommands:\n  gate: npm run all\n'],
    ['.claude/settings.json', '{ "model": "saved-now" }\n'],
    ['.gitignore', 'saved-now/\n'],
  ])('[AC:r6-save] %s keeps a save made between the plan and the write', async (path, mine) => {
    const dir = project({ 'AGENTS.md': `${ABOVE}${BLOCK_194}${BELOW}`, 'joycraft.yaml': '# mine\n', '.claude/settings.json': `${JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: 'command', command: ROUTE_HOOK_COMMANDS['.claude/settings.json'] }] }] } })}\n`, '.gitignore': 'old/\n' });
    const block = await planManagedBlock(dir);
    const paths = await planPaths(dir) as PathsPlan;
    const files = [block.write!, { path: 'joycraft.yaml' as const, text: paths.text, from: paths.from }];
    const plan = planInstall(dir, ['claude']);
    // During the payload writes.
    onWrite.run = (written) => { if (written === '.joycraft/runtime/gate.mjs') writeFileSync(join(dir, path), mine); };
    try { expect(() => applyInstall(plan, { files })).toThrow(`${path} was saved while Joycraft was working, so Joycraft did not write it: your version is still there. Joycraft stopped partway. To put the files back, run:`); }
    finally { onWrite.run = null; }
    expect(bytes(dir, path)).toBe(mine);
    recoverInstall(dir);
    expect(bytes(dir, path)).toBe(mine);
    // Before the first write: nothing is written at all.
    const second = project({ 'AGENTS.md': `${ABOVE}${BLOCK_194}${BELOW}` });
    const { write } = await planManagedBlock(second);
    writeFileSync(join(second, 'AGENTS.md'), 'saved now\n');
    expect(() => applyInstall(planInstall(second, ['claude']), { files: [write!] })).toThrow(/changed after this plan was made, so nothing was written/);
    expect([bytes(second, 'AGENTS.md'), existsSync(join(second, '.joycraft/runtime'))]).toEqual(['saved now\n', false]);
  });
});
