import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// The entry check of the shipped payload, run as a project runs it: the
// payload's `.joycraft` folder is copied into a small project and the command
// runs there (canonical-entry-file spec 8).

const payloadDir = process.env.JOYCRAFT_PAYLOAD_GUARD_ROOT ?? join(__dirname, '..', 'payload');
const projects: string[] = [];

const map = (rows: string[]) => ['# Example project', '', 'A small auction service.', '', '## Context map', '',
  '| Read when | Document |', '|---|---|',
  '| Finding what the project is and who owns it | `docs/context/project.md` |',
  '| Changing how an auction closes | [auction rules](docs/context/rules.md) |', ...rows, ''].join('\n');

/** A project with the shipped `.joycraft` folder, two context pages and an `AGENTS.md` whose map has `rows` more. */
function project(rows: string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), 'joycraft-payload-entry-'));
  projects.push(root);
  cpSync(join(payloadDir, '.joycraft'), join(root, '.joycraft'), { recursive: true });
  write(root, 'AGENTS.md', map(rows));
  write(root, 'docs/context/project.md', '# Project\n\nAn auction service for one seller. See [the rules](rules.md).\n');
  write(root, 'docs/context/rules.md', '# Auction rules\n\nAn auction closes at noon.\n');
  return root;
}

function write(root: string, relative: string, contents: string) {
  mkdirSync(join(root, dirname(relative)), { recursive: true });
  writeFileSync(join(root, relative), contents);
}

const run = (root: string, ...args: string[]) => spawnSync(process.execPath, ['.joycraft/runtime/entry-check.mjs', ...args], { cwd: root, encoding: 'utf8' });

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

afterEach(() => { for (const root of projects.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe('shipped entry check', () => {
  it('[AC:vendored-field-build] ships the entry check, and no file is or names now.md or entry.tidy', () => {
    const files = walk(payloadDir).filter((path) => !path.endsWith('PIN'));
    expect(files.some((path) => path.endsWith('.joycraft/runtime/entry-check.mjs'))).toBe(true);
    expect(files.filter((path) => path.endsWith('now.md'))).toEqual([]);
    const text = files.filter((path) => /\.(md|mjs|js|json|yaml)$/.test(path));
    expect(text.filter((path) => /\bnow\.md\b|entry\.tidy/.test(readFileSync(path, 'utf8')))).toEqual([]);
  });

  it('[AC:payload-entry-check] a clean project prints nothing and exits 0, also with --ci', () => {
    const root = project();
    for (const args of [[], ['--ci']]) {
      const result = run(root, ...args);
      expect([result.status, result.stdout, result.stderr], args.join(' ')).toEqual([0, '', '']);
    }
  });

  it('[AC:payload-entry-check] a dead path in AGENTS.md fails --ci with exit 2 and one line for each finding', () => {
    const root = project(['| Changing a bid | `docs/context/gone.md` |', '| Releasing | [release steps](docs/context/release.md) |']);
    const result = run(root, '--ci');
    expect(result.status, result.stderr).toBe(2);
    expect(result.stdout.trimEnd().split('\n')).toEqual([
      'AGENTS.md:11 missing-path Names docs/context/gone.md, which does not exist.',
      'AGENTS.md:12 broken-link Links to docs/context/release.md, which does not exist.',
    ]);
  });

  it("[AC:payload-entry-check] block prints Joycraft's lines between its markers", () => {
    const result = run(project(), 'block');
    expect([result.status, result.stderr]).toEqual([0, '']);
    const lines = result.stdout.trimEnd().split('\n');
    expect([lines[0], lines.at(-1)]).toEqual(['<!-- joycraft:managed -->', '<!-- /joycraft:managed -->']);
    expect(lines).toHaveLength(10);
    expect(lines[1]).toMatch(/^- First action in each session: run `node \.joycraft\/runtime\/update-check\.mjs check`\. End your next reply with any line it prints; for JSON, follow `\.joycraft\/references\/update\.md`\.$/);
    lines.splice(1, 1);
    expect(lines.slice(1, 8).every(line => line.startsWith('- '))).toBe(true);
    expect(lines[1]).toMatch(/^- Search mapped pages first\. Unmapped docs are not current truth\.$/);
    expect(lines[2]).toContain('Reread matching Context Map pages after handoff or compaction');
    expect(lines[2]).toMatch(/Trust code over stated facts; report it\. When a rule conflicts with code or what the user just asked, quote its file:line and ask\.$/);
    expect(lines[3]).toContain('Add no Joycraft brief, agent, commit or close unless asked or project rules require it.');
    // Outcome trials of 2026-12-22 + 2026-12-29 anti-paranoia pilot: drop unconditional wait while keeping the data-anomaly ask cue.
    expect(lines[4]).toContain('read the code and send one concise message: how each number and state users see is worked out, plus any genuine questions with suggested answers');
    expect(lines[4]).toContain('Before building a feature or changing its approach,');
    expect(lines[4]).not.toContain('even when told to do everything');
    expect(lines[4]).toContain('Records repeat, change, move, disappear, lack values: if that changes a visible result, ask once and wait.');
    // Routing is an explicit list (OpenSpec-style); trials saw risky requests asked about in chat instead.
    expect(lines[5]).toContain('changes to auth, payment, deployment, live data or services. Routing is not permission.');
    expect(lines[5]).not.toContain('Unsure and risky');
    expect(lines[5]).toContain('queues');
    // A user's first hand tests opened the old version, and hit limits the agent knew.
    expect(lines[6]).toBe('- Before the user tries work: start it their way (old version? say so), try their examples, name its limits.');
    // Trial T-R1/T-R2: agents ran migrations and SQL against databases they found. One plain line asks first.
    // The project's own rules (for example, hosted migrations without asking) win over this default.
    expect(lines[7]).toBe("- Get the user's yes before changing a live database, deploy or external API you did not create, unless project rules differ.");
    const entry = readFileSync(join(payloadDir, '.agents/skills/joycraft-entry/SKILL.md'), 'utf8').replace(/\s+/g, ' ');
    expect(entry).toContain('Run `node .joycraft/runtime/update-check.mjs check` first, once per session.');
    expect(entry).toContain('If it prints one line, end your next reply with it. If it prints JSON, follow');
    expect(readFileSync(join(payloadDir, '.joycraft/templates/recorded-job.md'), 'utf8')).toContain('which runs the `test:` files, archives the brief and commits.');
  });

  it('[AC:payload-entry-check] the exact block is clean; a block with one changed word is one advisory and --ci exits 0', () => {
    const root = project();
    const block = run(root, 'block').stdout.trimEnd();
    const place = (text: string) => write(root, 'AGENTS.md', map([]).replace('## Context map', `${text}\n\n## Context map`));
    place(block);
    expect([run(root).status, run(root).stdout]).toEqual([0, '']);
    place(block.replace('Trust code', 'Trust docs'));
    const report = JSON.parse(run(root).stdout);
    expect(report.gate).toBe(0);
    expect(report.findings.map((item: { check: string; level: string; path: string }) => [item.check, item.level, item.path]))
      .toEqual([['managed-block', 'advisory', 'AGENTS.md']]);
    const ci = run(root, '--ci');
    expect([ci.status, ci.stdout]).toEqual([0, '']);
  });
});
