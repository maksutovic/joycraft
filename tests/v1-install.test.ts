import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { applyInstall, doctor, planInstall, readManifest } from '../src/install-v1.js';
import { detectLegacy, migrateLegacy, planLegacy, recoverLegacy } from '../src/legacy-07.js';
import { applyRollback, formatRollback, GATE_HOOK_COMMAND, planRollback } from '../src/rollback.js';
import { detectHost, filesForHosts, parseHosts, renderAntigravityAgent, type Host } from '../src/payload.js';
import { withoutRouteHook } from '../src/route-hook.js';

const repo = join(__dirname, '..');
// Its own build folder, so packaging tests that read dist/ never see a partial build.
const cli = join(repo, '.test-dist/cli.js');
// Real installs by published releases: the oldest 0.7, four later ones, and one
// project that 0.7.2 installed and 0.7.9 then 0.7.17 updated (files from several releases).
const versions = ['0.7.0', '0.7.8', '0.7.10', '0.7.15', '0.7.17', 'mixed-0.7.2-0.7.17'];
const dirs: string[] = [];

beforeAll(() => {
  execFileSync(join(repo, 'node_modules/.bin/tsup'), ['src/cli.ts', '--format', 'esm', '--platform', 'node', '--out-dir', '.test-dist', '--no-config'], { cwd: repo, stdio: 'ignore' });
}, 120000);
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'joycraft-v1-'));
  dirs.push(dir);
  return dir;
}

function fixture07(version: string): string {
  const dir = temp();
  execFileSync('tar', ['-xzf', join(repo, `tests/fixtures/v07/${version}.tar.gz`), '-C', dir]);
  return dir;
}

function stack(kind: 'node' | 'python' | 'rust' | 'go'): string {
  const dir = temp();
  const files = { node: ['package.json', '{"name":"app","scripts":{"test":"node --test"}}\n'], python: ['pyproject.toml', '[project]\nname = "app"\n'],
    rust: ['Cargo.toml', '[package]\nname = "app"\nversion = "0.1.0"\n'], go: ['go.mod', 'module example.com/app\n\ngo 1.23\n'] }[kind];
  writeFileSync(join(dir, files[0]), files[1]);
  return dir;
}

/** Hash of every file except the backups folder. */
function treeHash(root: string, skip = /^\.joycraft-backups(\/|$)/): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name); const rel = relative(root, path);
      if (skip.test(rel)) continue;
      if (statSync(path).isDirectory()) walk(path);
      else hash.update(`${rel}\0${statSync(path).mode & 0o777}\0`).update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

const run = (dir: string, ...args: string[]) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', input: '' });

describe('spec 12: install and update from the payload', () => {
  it('AC1: init installs for each stack type and doctor passes', () => {
    for (const kind of ['node', 'python', 'rust', 'go'] as const) {
      const dir = stack(kind);
      const result = run(dir, 'init', '.', '--harness', 'claude,codex', '--yes');
      expect(result.status, result.stderr).toBe(0);
      expect(existsSync(join(dir, '.claude/skills/joycraft-entry/SKILL.md'))).toBe(true);
      expect(existsSync(join(dir, '.agents/skills/joycraft-entry/SKILL.md'))).toBe(true);
      expect(doctor(dir).ok).toBe(true);
      expect(run(dir, 'doctor', '.').status).toBe(0);
    }
  });

  it('AC2: update replaces untouched Joycraft files, backs up an edited one, and never replaces a file it did not install', () => {
    const dir = stack('node');
    applyInstall(planInstall(dir, ['claude']));
    const manifest = readManifest(dir)!;
    const edited = '.claude/skills/joycraft-entry/SKILL.md';
    const untouched = '.joycraft/runtime/scope.mjs';
    writeFileSync(join(dir, edited), 'my edits\n');
    // Pretend the last install shipped different bytes for both files.
    const old = { ...manifest, files: manifest.files.map((file) => (file.path === untouched ? { ...file, sha256: createHash('sha256').update('old\n').digest('hex') } : file.path === edited ? { ...file, sha256: 'f'.repeat(64) } : file)) };
    writeFileSync(join(dir, '.joycraft/installation.json'), JSON.stringify(old));
    writeFileSync(join(dir, untouched), 'old\n');
    const plan = planInstall(dir, ['claude']);
    expect(plan.actions).toEqual(expect.arrayContaining([{ kind: 'replace', path: untouched }, { kind: 'replace-edited', path: edited }]));
    const result = applyInstall(plan);
    expect(readFileSync(join(dir, result.backup!, 'files', edited), 'utf8')).toBe('my edits\n');
    expect(doctor(dir).edited).toEqual([]);
    const user = '.claude/skills/joycraft-entry/extra.md';
    writeFileSync(join(dir, user), 'mine\n');
    expect(planInstall(dir, ['claude']).actions.some((action) => action.path === user)).toBe(false);
  });

  it('AC2: init and update never change the bytes of AGENTS.md, CLAUDE.md or the user settings, except Joycraft\'s prompt hook entry', () => {
    const dir = stack('node');
    const user = {
      'AGENTS.md': '# My project\n\nMy own rules.\n',
      'CLAUDE.md': '@AGENTS.md\n\nMy Claude notes.\n',
      '.claude/settings.json': '{\n  "model": "opus",\n  "permissions": { "allow": ["Bash(ls)"] }\n}\n',
    };
    mkdirSync(join(dir, '.claude'), { recursive: true });
    for (const [path, text] of Object.entries(user)) writeFileSync(join(dir, path), text);
    const init = run(dir, 'init', '.', '--harness', 'claude,codex', '--yes');
    expect(init.status, init.stderr).toBe(0);
    // The settings gain only Joycraft's prompt hook; without it, every byte is the user's.
    const unhooked = (path: string) => { const text = readFileSync(join(dir, path), 'utf8'); return path.endsWith('settings.json') ? withoutRouteHook(text) : text; };
    for (const [path, text] of Object.entries(user)) expect(unhooked(path), path).toBe(text);
    const update = run(dir, 'update', '.', '--yes');
    expect(update.status, update.stderr).toBe(0);
    for (const [path, text] of Object.entries(user)) expect(unhooked(path), path).toBe(text);
  });

  it('AC3: the host choice is recorded and reused', () => {
    const dir = stack('node');
    expect(run(dir, 'init', '.', '--harness', 'pi,omp', '--yes').status).toBe(0);
    expect(readManifest(dir)!.hosts).toEqual(['pi', 'omp']);
    const plan = JSON.parse(run(dir, 'update', '.', '--plan', '--json').stdout);
    expect(plan.hosts).toEqual(['pi', 'omp']);
  });

  it('AC4: without a terminal or --yes it prints the plan and exits 1; --plan --json writes nothing', () => {
    const dir = stack('node');
    const before = treeHash(dir);
    const plain = run(dir, 'init', '.', '--harness', 'claude');
    expect(plain.status).toBe(1);
    expect(plain.stdout).toMatch(/Re-run with --yes/);
    const planned = run(dir, 'init', '.', '--harness', 'claude', '--plan', '--json');
    expect(planned.status).toBe(0);
    expect(JSON.parse(planned.stdout).actions.length).toBeGreaterThan(0);
    expect(treeHash(dir)).toBe(before);
  });

  it('AC5: the host running the CLI is detected from its environment', () => {
    expect(detectHost({ CLAUDECODE: '1' })).toBe('claude');
    expect(detectHost({ CODEX_THREAD_ID: 'x' })).toBe('codex');
    expect(detectHost({ OPENCODE: '1' })).toBe('opencode');
    // CODEX_HOME is a user's setting, there in every shell.
    expect(detectHost({ CODEX_HOME: '/x' })).toBe(null);
    expect(detectHost({ CODEX_HOME: '/x', OPENCODE: '1' })).toBe('opencode');
    expect(detectHost({ ANTIGRAVITY_AGENT: '1' })).toBe('antigravity');
    expect(detectHost({ ANTIGRAVITY_CONVERSATION_ID: 'x' })).toBe('antigravity');
    expect(detectHost({})).toBe(null);
    // OpenMP's variables are not Oh My Pi's.
    expect(detectHost({ OMP_NUM_THREADS: '8', OMP_SCHEDULE: 'static' })).toBe(null);
    expect(detectHost({ OMP_NUM_THREADS: '8', OMP_PROFILE: 'work' })).toBe('omp');
  });

  it('antigravity host alias and install layout use .agents/skills, .agents/agents, and wave-ctl.mjs without .claude/', () => {
    expect(parseHosts('antigravity')).toEqual(['antigravity']);
    expect(parseHosts('agy')).toEqual(['antigravity']);
    expect(() => parseHosts('unknown-host')).toThrow(/antigravity/);
    const dir = stack('node');
    const result = run(dir, 'init', '.', '--harness', 'antigravity', '--yes');
    expect(result.status).toBe(0);
    expect(existsSync(join(dir, '.agents/skills/joycraft-entry/SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, '.agents/skills/joycraft-wave/SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, '.joycraft/runtime/wave-ctl.mjs'))).toBe(true);
    for (const name of ['joycraft-implementer', 'joycraft-reviewer', 'joycraft-look', 'joycraft-wave-implementer', 'joycraft-wave-reviewer', 'joycraft-wave-reviewer-deep']) {
      expect(existsSync(join(dir, `.agents/agents/${name}.md`)), name).toBe(true);
    }
    expect(existsSync(join(dir, '.agents/agents/joycraft-reviewer-deep.md'))).toBe(false);
    expect(existsSync(join(dir, '.joycraft/installation.json'))).toBe(true);
    expect(existsSync(join(dir, '.claude'))).toBe(false);
    expect(readManifest(dir)?.hosts).toEqual(['antigravity']);

    const expectedImplTools = 'tools:\n  - read_file\n  - edit_file\n  - write_file\n  - run_command\n  - send_message';
    const expectedReviewerTools = 'tools:\n  - read_file\n  - run_command\n  - send_message';

    // The default agents follow the queue rules, like Claude Code's.
    const reviewer = readFileSync(join(dir, '.agents/agents/joycraft-reviewer.md'), 'utf8');
    expect(reviewer).toMatch(/^name: joycraft-reviewer$/m);
    expect(reviewer).toMatch(/^subagent: true$/m);
    expect(reviewer).toMatch(/^mainAgent: false$/m);
    expect(reviewer).not.toMatch(/^effort:/m);
    expect(reviewer).toContain('dispatch-start.mjs');
    expect(reviewer).toContain('.agents/skills/joycraft-verify/SKILL.md');
    expect(reviewer).not.toContain('wave-ctl');
    expect(reviewer).not.toMatch(/never re-run/i);
    expect(reviewer).not.toContain('.claude/skills/');
    const implementer = readFileSync(join(dir, '.agents/agents/joycraft-implementer.md'), 'utf8');
    expect(implementer).toMatch(/^name: joycraft-implementer$/m);
    expect(implementer).toMatch(/^model: inherit$/m);
    expect(implementer).toContain(expectedImplTools);
    expect(implementer).toContain('dispatch-start.mjs');
    expect(implementer).toContain('completion.mjs submit');
    expect(implementer).not.toContain('wave-ctl');

    // The wave agents have their own names, and only the wave skill names them.
    const waveReviewer = readFileSync(join(dir, '.agents/agents/joycraft-wave-reviewer.md'), 'utf8');
    expect(waveReviewer).toMatch(/^name: joycraft-wave-reviewer$/m);
    expect(waveReviewer).toMatch(/^model: flash$/m);
    expect(waveReviewer).toContain(expectedReviewerTools);
    expect(waveReviewer).not.toContain('write_file');
    expect(waveReviewer).not.toContain('edit_file');
    expect(waveReviewer).toContain('wave-ctl.mjs verify');
    const deepReviewer = readFileSync(join(dir, '.agents/agents/joycraft-wave-reviewer-deep.md'), 'utf8');
    expect(deepReviewer).toMatch(/^name: joycraft-wave-reviewer-deep$/m);
    expect(deepReviewer).not.toMatch(/^model:/m);
    expect(deepReviewer).toContain(expectedReviewerTools);
    expect(deepReviewer).not.toContain('write_file');
    expect(deepReviewer).toContain('wave-ctl.mjs verify');
    const waveImplementer = readFileSync(join(dir, '.agents/agents/joycraft-wave-implementer.md'), 'utf8');
    expect(waveImplementer).toMatch(/^name: joycraft-wave-implementer$/m);
    expect(waveImplementer).toMatch(/^model: inherit$/m);
    expect(waveImplementer).toContain(expectedImplTools);
    const waveSkill = readFileSync(join(dir, '.agents/skills/joycraft-wave/SKILL.md'), 'utf8');
    for (const name of ['joycraft-wave-implementer', 'joycraft-wave-reviewer', 'joycraft-wave-reviewer-deep']) expect(waveSkill).toContain(`\`${name}\``);
    expect(waveSkill).not.toMatch(/`joycraft-(?:implementer|reviewer)`/);
    expect(waveSkill).toContain('--receipt');
    for (const skill of readdirSync(join(dir, '.agents/skills')).filter((name) => name !== 'joycraft-wave')) {
      const text = readFileSync(join(dir, '.agents/skills', skill, 'SKILL.md'), 'utf8');
      expect(text, skill).not.toMatch(/joycraft-wave-(?:implementer|reviewer)/);
    }

    const look = readFileSync(join(dir, '.agents/agents/joycraft-look.md'), 'utf8');
    expect(look).toMatch(/^name: joycraft-look$/m);
    expect(look).toContain('tools:\n  - read_file');
    expect(look).toMatch(/^model: flash$/m);
    expect(look).toMatch(/^subagent: true$/m);
    expect(look).toMatch(/^mainAgent: false$/m);
    expect(look).not.toContain('tools: Read');
    expect(look).not.toContain('model: haiku');
  });

  it('non-antigravity hosts omit .agents/agents and the wave files, while claude,antigravity receives both layouts', () => {
    const wave = (path: string) => /^\.(?:agents|claude)\/skills\/joycraft-wave\/|^\.joycraft\/runtime\/wave-ctl\.mjs$|^\.joycraft\/templates\/antigravity\//.test(path);
    for (const host of ['codex', 'pi', 'omp', 'copilot', 'opencode', 'claude'] as Host[]) {
      const paths = filesForHosts([host]).map((file) => file.path);
      expect(paths.some((path) => path.startsWith('.agents/agents/')), host).toBe(false);
      expect(paths.filter(wave), host).toEqual([]);
    }
    const both = filesForHosts(['claude', 'antigravity']).map((file) => file.path);
    expect(both).toContain('.agents/skills/joycraft-wave/SKILL.md');
    expect(both).toContain('.joycraft/runtime/wave-ctl.mjs');
    expect(both.some((path) => path.startsWith('.claude/skills/joycraft-wave/'))).toBe(false);

    const mixed = stack('node');
    const result = run(mixed, 'init', '.', '--harness', 'claude,antigravity', '--yes');
    expect(result.status).toBe(0);
    expect(existsSync(join(mixed, '.claude/agents/joycraft-look.md'))).toBe(true);
    expect(existsSync(join(mixed, '.agents/agents/joycraft-look.md'))).toBe(true);
    const claudeLook = readFileSync(join(mixed, '.claude/agents/joycraft-look.md'), 'utf8');
    const agyLook = readFileSync(join(mixed, '.agents/agents/joycraft-look.md'), 'utf8');
    expect(claudeLook).toContain('tools: Read');
    expect(claudeLook).toContain('model: haiku');
    expect(agyLook).toContain('tools:\n  - read_file');
    expect(agyLook).toContain('model: flash');
  });

  it('update removes the wave files from a non-Antigravity install and backs up an edited one', () => {
    const dir = stack('node');
    applyInstall(planInstall(dir, ['codex']));
    const manifest = readManifest(dir)!;
    // An older release installed the wave files for every host.
    const ctl = '.joycraft/runtime/wave-ctl.mjs';
    const skill = '.agents/skills/joycraft-wave/SKILL.md';
    mkdirSync(join(dir, '.agents/skills/joycraft-wave'), { recursive: true });
    writeFileSync(join(dir, ctl), 'old wave-ctl\n');
    writeFileSync(join(dir, skill), 'my edits\n');
    const old = { ...manifest, files: [...manifest.files,
      { path: ctl, sha256: createHash('sha256').update('old wave-ctl\n').digest('hex') },
      { path: skill, sha256: createHash('sha256').update('shipped\n').digest('hex') }] };
    writeFileSync(join(dir, '.joycraft/installation.json'), JSON.stringify(old));
    const plan = planInstall(dir, ['codex']);
    expect(plan.actions).toEqual(expect.arrayContaining([{ kind: 'remove', path: ctl, edited: false }, { kind: 'remove', path: skill, edited: true }]));
    const result = applyInstall(plan);
    expect(existsSync(join(dir, ctl))).toBe(false);
    expect(existsSync(join(dir, skill))).toBe(false);
    expect(readFileSync(join(dir, result.backup!, 'files', skill), 'utf8')).toBe('my edits\n');
    expect(readManifest(dir)!.files.some((file) => file.path === ctl || file.path === skill)).toBe(false);
    expect(doctor(dir).ok).toBe(true);
  });

  it('with Copilot chosen, .claude/agents/ omits `model: inherit`, which Copilot rejects as an unknown model', () => {
    // Group A trial F14: Copilot's task call failed with "400 The requested model is not supported"
    // (modelSelectionSource agent_definition_default) until `model: inherit` was deleted.
    const agentFiles = (hosts: Host[]) => new Map(filesForHosts(hosts)
      .filter((file) => file.path.startsWith('.claude/agents/')).map((file) => [file.path, file.bytes.toString('utf8')]));
    const claude = agentFiles(['claude']);
    expect(claude.get('.claude/agents/joycraft-reviewer.md')).toMatch(/^model: inherit$/m);
    for (const hosts of [['claude', 'copilot'], ['claude', 'copilot', 'antigravity']] as Host[][]) {
      const files = agentFiles(hosts);
      expect([...files.keys()], hosts.join()).toEqual([...claude.keys()]);
      for (const [path, text] of files) {
        expect(text, path).not.toMatch(/^model: inherit$/m);
        expect(text.replace(/^model: inherit\n/m, ''), path).toBe(text);
        expect(text, path).toBe(claude.get(path)!.replace(/^model: inherit\n/m, ''));
      }
      expect(files.get('.claude/agents/joycraft-reviewer.md')).toMatch(/^name: joycraft-reviewer$/m);
    }
    // Copilot alone installs no agent files, as before.
    expect(agentFiles(['copilot']).size).toBe(0);
  });

  it('renderAntigravityAgent rejects missing frontmatter and unmapped tools or models', () => {
    expect(() => renderAntigravityAgent('# No frontmatter\n')).toThrow(/frontmatter/i);
    expect(() => renderAntigravityAgent('---\nname: bad\ntools: UnknownTool\n---\nBody\n')).toThrow(/Unsupported tool/);
    expect(() => renderAntigravityAgent('---\nname: bad\nmodel: unknown-model\n---\nBody\n')).toThrow(/Unsupported model/);
  });
});

describe('spec 13: a 0.7 install gets a dry run', () => {
  it.each(versions)('AC1–AC3: %s is detected, nothing changes, and all three choices are named', (version) => {
    const dir = fixture07(version);
    const skill = '.claude/skills/joycraft-tune/SKILL.md';
    writeFileSync(join(dir, skill), `${readFileSync(join(dir, skill), 'utf8')}\nMy own rule.\n`);
    const before = treeHash(dir);
    const result = run(dir, 'update', '.');
    expect(result.status).toBe(1);
    expect(treeHash(dir)).toBe(before);
    expect(result.stdout).toContain(`  ${skill}`);
    for (const choice of ['update --migrate', 'npx joycraft@0.7.17 update', 'migrating-from-0.7.md']) expect(result.stdout).toContain(choice);
    expect(run(dir, 'init', '.').status).toBe(1);
    expect(treeHash(dir)).toBe(before);
  });
});

describe('spec 14: migrate from 0.7', () => {
  it.each(versions)('AC1/AC3: %s migrates cleanly; 0.7 files are moved, never deleted', (version) => {
    const dir = fixture07(version);
    const plan = planLegacy(dir);
    expect(plan.customized).toEqual([]);
    const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    const claude = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
    const result = migrateLegacy(plan);
    const installed = new Set(readManifest(dir)!.files.map((file) => file.path));
    for (const path of plan.archive) {
      // Gone, or now the 1.0 file of the same name; the 0.7 bytes are in the backup either way.
      expect(!existsSync(join(dir, path)) || installed.has(path), path).toBe(true);
      expect(existsSync(join(dir, result.backup, 'archive', path)), path).toBe(true);
    }
    expect(detectLegacy(dir)).toBe(null);
    expect(doctor(dir).ok).toBe(true);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(agents);
    expect(readFileSync(join(dir, 'CLAUDE.md'), 'utf8')).toBe(claude);
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toMatch(/^\.joycraft-backups\/$/m);
    const settings = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
    expect(JSON.stringify(settings)).not.toContain('joycraft-version-check');
    const commands = Object.values<any>(settings.hooks).flat().flatMap((group: any) => group.hooks.map((hook: any) => hook.command));
    expect(commands).toContain('"$CLAUDE_PROJECT_DIR"/.claude/hooks/joycraft/block-dangerous.sh');
  });

  it('AC2: a customized skill is kept or archived as chosen, never lost', () => {
    const dir = fixture07('0.7.17');
    const kept = '.claude/skills/joycraft-tune/SKILL.md';        // no 1.0 skill at this path
    const overlapping = '.claude/skills/joycraft-implement/SKILL.md'; // 1.0 installs here
    for (const path of [kept, overlapping]) writeFileSync(join(dir, path), 'customized\n');
    const plan = planLegacy(dir);
    expect(plan.customized.sort()).toEqual([overlapping, kept].sort());
    const result = migrateLegacy(plan, { keep: [kept, overlapping] });
    expect(readFileSync(join(dir, kept), 'utf8')).toBe('customized\n');
    expect(readFileSync(join(dir, result.backup, 'archive', overlapping), 'utf8')).toBe('customized\n');
    expect(readFileSync(join(dir, overlapping), 'utf8')).not.toBe('customized\n');
  });

  it('AC4: 0.7 spec queues stay as read-only history, byte for byte', () => {
    const dir = fixture07('0.7.17');
    const queue = 'docs/features/old-feature/specs/.joycraft-spec-queue.json';
    mkdirSync(join(dir, 'docs/features/old-feature/specs'), { recursive: true });
    writeFileSync(join(dir, queue), '{"specs":[{"id":1,"status":"complete"}]}\n');
    migrateLegacy(planLegacy(dir));
    expect(readFileSync(join(dir, queue), 'utf8')).toBe('{"specs":[{"id":1,"status":"complete"}]}\n');
  });

  it('AC5: an interrupted migration recovers to the pre-migration tree', () => {
    const dir = fixture07('0.7.17');
    const before = treeHash(dir, /^(\.joycraft-backups|\.joycraft)(\/|$)/);
    const plan = planLegacy(dir);
    // The 1.0 install fails part way, after every 0.7 file has moved.
    mkdirSync(join(dir, '.claude/agents'), { recursive: true });
    chmodSync(join(dir, '.claude/agents'), 0o500);
    expect(() => migrateLegacy(plan)).toThrow();
    chmodSync(join(dir, '.claude/agents'), 0o700);
    rmdirSync(join(dir, '.claude/agents'));
    expect(recoverLegacy(dir)).toMatchObject({ finished: false, kept: [], blocked: [], saved: [] });
    expect(treeHash(dir, /^(\.joycraft-backups|\.joycraft)(\/|$)/)).toBe(before);
    expect(detectLegacy(dir)).not.toBe(null);
  });
});

describe('a stop around the migration record', () => {
  const outside = /^(\.joycraft-backups|\.joycraft\/local)(\/|$)/;

  it('[AC:r3-record] a failed migration.json write recovers the whole 0.7 project', () => {
    const dir = fixture07('0.7.17');
    const before = treeHash(dir, outside);
    // A folder in its place makes the write of the record fail.
    const record = join(dir, '.joycraft-backups/migrate-x/migration.json');
    mkdirSync(record, { recursive: true });
    expect(() => migrateLegacy(planLegacy(dir), { stamp: 'x', guardAnswer: 'remove' })).toThrow(/--recover/);
    rmdirSync(record);
    const result = run(dir, 'update', '.', '--recover');
    expect(result.stdout, result.stderr).toContain('the project is as it was before');
    expect(treeHash(dir, outside)).toBe(before);
    expect(readManifest(dir)).toBe(null);
    expect(run(dir, 'rollback').stderr).toContain('No migration backup');
  });

  it('[AC:r3-record] the state an older Joycraft left (installed, no record) is named, and rollback then restores 0.7', () => {
    const dir = fixture07('0.7.17');
    const before = treeHash(dir);
    const { backup } = migrateLegacy(planLegacy(dir));
    const file = join(dir, backup, 'migration.json');
    const { moves, settingsBackup } = JSON.parse(readFileSync(file, 'utf8'));
    rmSync(file);
    mkdirSync(join(dir, '.joycraft/local'), { recursive: true });
    writeFileSync(join(dir, '.joycraft/local/migrate-journal.json'), JSON.stringify({ schemaVersion: 1, backup, moves, settingsBackup }));
    const result = run(dir, 'update', '.', '--recover');
    expect(result.stdout).toMatch(/already complete.*nothing was put back.*rollback/);
    expect(existsSync(join(dir, 'docs/.joycraft/manifest.json'))).toBe(false);
    expect(run(dir, 'rollback', '--yes').status).toBe(0);
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:r3-sources] rollback and recovery with a missing backup source change nothing', () => {
    for (const lost of ['archive/docs/.joycraft/manifest.json', 'files/.claude/settings.json']) {
      const dir = fixture07('0.7.17');
      const { backup } = migrateLegacy(planLegacy(dir));
      rmSync(join(dir, backup, lost));
      rmSync(join(dir, '.claude/settings.json'));
      const before = treeHash(dir, /^$/);
      const result = run(dir, 'rollback', '--yes');
      expect([result.status, treeHash(dir, /^$/)]).toEqual([1, before]);
      expect(result.stderr).toContain(`Missing: ${join(backup, lost)}`);
    }
  });
});

describe('spec 15: rollback', () => {
  it('[AC:r3-old-hooks] rollback after guard removal and a later edit puts the 0.7 hooks back and says so', () => {
    const dir = fixture07('0.7.17');
    const settings = join(dir, '.claude/settings.json');
    const original = JSON.parse(readFileSync(settings, 'utf8'));
    migrateLegacy(planLegacy(dir), { guardAnswer: 'remove' });
    writeFileSync(settings, JSON.stringify({ model: 'mine', ...JSON.parse(readFileSync(settings, 'utf8')) }));
    const result = run(dir, 'rollback', '--yes');
    expect(result.stdout, result.stderr).toMatch(/settings\.json has your later changes.*The hooks of Joycraft 0\.7 go back into it/);
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ model: 'mine', ...original });
  });

  it('[AC:r3-gitignore] rollback removes a .gitignore that the migration made', () => {
    const dir = fixture07('0.7.17');
    rmSync(join(dir, '.gitignore'), { force: true });
    migrateLegacy(planLegacy(dir));
    expect(existsSync(join(dir, '.gitignore'))).toBe(true);
    applyRollback(planRollback(dir));
    expect(existsSync(join(dir, '.gitignore'))).toBe(false);
  });

  /** A 0.7 project migrated with the guard kept, then updated with --legacy-guard remove. */
  function guardRemovedLater(change: (dir: string) => void = () => {}) {
    const dir = fixture07('0.7.17');
    change(dir);
    const before = treeHash(dir);
    const { backup } = migrateLegacy(planLegacy(dir));
    expect(run(dir, 'update', '.', '--yes', '--legacy-guard', 'remove').status).toBe(0);
    expect(existsSync(join(dir, GUARD, 'block-dangerous.sh'))).toBe(false);
    const update = readdirSync(join(dir, '.joycraft-backups')).find((name) => name.startsWith('update-'))!;
    return { dir, before, record: join(dir, backup, 'migration.json'), later: join(dir, '.joycraft-backups', update, 'files') };
  }
  const GUARD = '.claude/hooks/joycraft';

  it('[AC:r4-guard] rollback after a later guard removal restores the script and its list from that update', () => {
    // As 0.7.17 left it, and with only the guard hook in a form the migration does not touch.
    const guardOnly = (dir: string) => writeFileSync(join(dir, '.claude/settings.json'), `${JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `"$CLAUDE_PROJECT_DIR"/${GUARD}/block-dangerous.sh` }] }] } }, null, 2)}\n`);
    for (const change of [undefined, guardOnly]) {
      const { dir, before } = guardRemovedLater(change);
      const result = run(dir, 'rollback', '--yes');
      expect(result.stdout, result.stderr).toContain('Rolled back.');
      expect(treeHash(dir)).toBe(before);
    }
  });

  it('[AC:r4-guard] with no copy of the script or its list, rollback changes nothing and names the file', () => {
    for (const lost of ['block-dangerous.sh', 'deny-patterns.txt']) {
      const { dir, record, later } = guardRemovedLater();
      // A record from 1.14.3 does not list its copies.
      const { saved: _, created: __, ...old } = JSON.parse(readFileSync(record, 'utf8'));
      writeFileSync(record, JSON.stringify(old));
      rmSync(join(later, GUARD, lost));
      const before = treeHash(dir, /^$/);
      const result = run(dir, 'rollback', '--yes');
      expect([result.status, treeHash(dir, /^$/)]).toEqual([1, before]);
      expect(result.stderr).toMatch(new RegExp(`Nothing was changed.*${lost}`));

      const direct = fixture07('0.7.17');
      const { backup } = migrateLegacy(planLegacy(direct), { guardAnswer: 'remove' });
      rmSync(join(direct, backup, 'install/files', GUARD, lost));
      const tree = treeHash(direct, /^$/);
      const refused = run(direct, 'rollback', '--yes');
      expect([refused.status, treeHash(direct, /^$/)]).toEqual([1, tree]);
      expect(refused.stderr).toMatch(new RegExp(`not complete, so nothing was changed.*${lost}`));
    }
  });

  it('[AC:r4-guard] a hook of the user whose file was never there is named, and rollback goes on', () => {
    const dir = fixture07('0.7.17');
    const settings = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
    settings.hooks.Stop = [{ hooks: [{ type: 'command', command: 'node scripts/gone.mjs' }] }];
    writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify(settings));
    const before = treeHash(dir);
    migrateLegacy(planLegacy(dir));
    const result = run(dir, 'rollback', '--yes');
    expect(result.stdout).toMatch(/runs scripts\/gone\.mjs, which is not in the project[\s\S]*Rolled back\./);
    expect(treeHash(dir)).toBe(before);
  });

  it('[AC:r4-gitignore] a .gitignore with just the two lines that was there before stays', () => {
    const dir = fixture07('0.7.17');
    writeFileSync(join(dir, '.gitignore'), '.joycraft/local/\n.joycraft-backups/\n');
    const before = treeHash(dir);
    const { backup } = migrateLegacy(planLegacy(dir));
    const plan = planRollback(dir);
    expect(plan.notes.join()).not.toContain('.gitignore');
    // An older record cannot tell, so the file stays and the plan says so.
    const record = join(dir, backup, 'migration.json');
    const { saved: _, created: __, ...old } = JSON.parse(readFileSync(record, 'utf8'));
    writeFileSync(record, JSON.stringify(old));
    expect(planRollback(dir).notes.join()).toContain('.gitignore has only');
    applyRollback(planRollback(dir));
    expect(treeHash(dir)).toBe(before);
  });

  it.each(versions)('AC1: migrate then roll back %s restores the tree byte for byte', (version) => {
    const dir = fixture07(version);
    const before = treeHash(dir);
    migrateLegacy(planLegacy(dir));
    expect(treeHash(dir)).not.toBe(before);
    applyRollback(planRollback(dir));
    expect(treeHash(dir)).toBe(before);
    expect(readdirSync(join(dir, '.joycraft-backups')).some((name) => name.startsWith('migrate-'))).toBe(true);
  });

  it('AC2/AC3: without --yes nothing changes; a 1.0 file edited after the migration is kept unless forced', () => {
    const dir = fixture07('0.7.17');
    migrateLegacy(planLegacy(dir));
    const edited = '.joycraft/runtime/scope.mjs';
    writeFileSync(join(dir, edited), '// my change\n');
    const before = treeHash(dir);
    const dry = run(dir, 'rollback');
    expect(dry.stdout).toContain(`kept, edited after the migration (use --force to remove): ${edited}`);
    expect(treeHash(dir)).toBe(before);
    applyRollback(planRollback(dir));
    expect(readFileSync(join(dir, edited), 'utf8')).toBe('// my change\n');
  });

  const gate = (dir: string, flag: string) => spawnSync(process.execPath, ['.joycraft/runtime/gate.mjs', 'hook', flag], { cwd: dir, encoding: 'utf8' });
  const userSettings = '{\n  "model": "opus",\n  "hooks": {\n    "Stop": [\n      { "hooks": [ { "type": "command", "command": "echo my-own-stop" } ] }\n    ]\n  },\n  "permissions": { "allow": ["Bash(ls)"] }\n}\n';

  it('the rollback rule for the gate hook is the one gate.mjs writes', async () => {
    const mod = await import(join(repo, 'payload/.joycraft/runtime/gate.mjs'));
    expect(GATE_HOOK_COMMAND).toBe(mod.hookCommand);
  });

  it('gates on with no settings backup: rollback removes only the gate Stop hook', () => {
    const dir = fixture07('0.7.17');
    // Settings without 0.7 hooks: the migration leaves them alone and keeps no backup.
    writeFileSync(join(dir, '.claude/settings.json'), userSettings);
    migrateLegacy(planLegacy(dir));
    expect(gate(dir, '--on').status).toBe(0);
    const on = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
    expect(on).toContain(JSON.stringify(GATE_HOOK_COMMAND));
    const plan = planRollback(dir);
    expect(formatRollback(plan)).toContain("remove Joycraft's gate Stop hook from .claude/settings.json");
    applyRollback(plan);
    const after = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
    expect(after).not.toContain('gate.mjs');
    expect(after).toBe(userSettings);
    expect(JSON.parse(after).hooks.Stop[0].hooks[0].command).toBe('echo my-own-stop');
    expect(existsSync(join(dir, '.joycraft/runtime/gate.mjs'))).toBe(false);
  });

  it('gates on with no settings backup and no state record: the hook is cut, other bytes stay', () => {
    const dir = fixture07('0.7.17');
    writeFileSync(join(dir, '.claude/settings.json'), userSettings);
    migrateLegacy(planLegacy(dir));
    expect(gate(dir, '--on').status).toBe(0);
    rmSync(join(dir, '.joycraft/local/gate-hook.json'));
    applyRollback(planRollback(dir));
    const after = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
    expect(after).not.toContain('gate.mjs');
    expect(JSON.parse(after)).toEqual(JSON.parse(userSettings));
  });

  it('every module gate.mjs loads, directly or not, is in .joycraft/runtime/', () => {
    const runtime = join(repo, 'payload/.joycraft/runtime');
    const seen = new Set<string>(); const queue = ['gate.mjs'];
    while (queue.length) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const [, spec] of readFileSync(join(runtime, file), 'utf8').matchAll(/(?:^|\n)\s*(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]/g)) {
        if (spec.startsWith('node:')) continue;
        expect(spec, `${file} imports ${spec}`).toMatch(/^\.\//);
        expect(relative(runtime, join(runtime, dirname(file), spec)).startsWith('..')).toBe(false);
        queue.push(relative(runtime, join(runtime, dirname(file), spec)));
      }
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('gates on, gate.mjs edited and kept: rollback still removes the hook, since its imports go', () => {
    const dir = fixture07('0.7.17');
    writeFileSync(join(dir, '.claude/settings.json'), userSettings);
    migrateLegacy(planLegacy(dir));
    expect(gate(dir, '--on').status).toBe(0);
    const gateFile = join(dir, '.joycraft/runtime/gate.mjs');
    writeFileSync(gateFile, `${readFileSync(gateFile, 'utf8')}\n// my change\n`);
    const plan = planRollback(dir);
    expect(plan.edited).toContain('.joycraft/runtime/gate.mjs');
    expect(plan.remove).toContain('.joycraft/runtime/identity.mjs');
    expect(formatRollback(plan)).toContain("remove Joycraft's gate Stop hook from .claude/settings.json");
    applyRollback(plan);
    expect(readFileSync(join(dir, '.claude/settings.json'), 'utf8')).toBe(userSettings);
    expect(readFileSync(gateFile, 'utf8')).toContain('// my change');
  });

  it('gates on with a settings backup: rollback restores the backup as before', () => {
    const dir = fixture07('0.7.17');
    const original = readFileSync(join(dir, '.claude/settings.json'), 'utf8');
    migrateLegacy(planLegacy(dir));
    expect(gate(dir, '--on').status).toBe(0);
    const plan = planRollback(dir);
    expect(plan.gateHook).toBe(false);
    expect(formatRollback(plan)).not.toContain('gate Stop hook');
    applyRollback(plan);
    expect(readFileSync(join(dir, '.claude/settings.json'), 'utf8')).toBe(original);
  });

  it('GATE_HOOK_COMMAND is the command gate.mjs writes', () => {
    expect(readFileSync(join(repo, 'payload/.joycraft/runtime/gate.mjs'), 'utf8')).toContain(`export const hookCommand = '${GATE_HOOK_COMMAND}';`);
  });

  it('a linked settings file that the migration must edit is refused before any file moves', () => {
    const dir = fixture07('0.7.17');
    const settings = join(dir, '.claude/settings.json');
    writeFileSync(join(dir, 'shared.json'), readFileSync(settings));
    rmSync(settings);
    symlinkSync('../shared.json', settings);
    const before = treeHash(dir);
    expect(() => migrateLegacy(planLegacy(dir))).toThrow(/symbolic link/);
    expect(treeHash(dir)).toBe(before);
  });

  it('an interrupted migration keeps a hook the user added after it', () => {
    const dir = fixture07('0.7.17');
    // The last step, the install record, fails on a folder in its place.
    mkdirSync(join(dir, '.joycraft'), { recursive: true });
    const plan = planLegacy(dir);
    mkdirSync(join(dir, '.joycraft/installation.json'));
    expect(() => migrateLegacy(plan)).toThrow();
    rmdirSync(join(dir, '.joycraft/installation.json'));
    const settings = JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8'));
    settings.env = { MINE: '1' };
    writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify(settings, null, 2));

    const { kept } = recoverLegacy(dir)!;
    expect(kept).toEqual(['.claude/settings.json']);
    expect(JSON.parse(readFileSync(join(dir, '.claude/settings.json'), 'utf8')).env).toEqual({ MINE: '1' });
  });

  it('no settings file: rollback runs without error and writes none', () => {
    const dir = fixture07('0.7.17');
    rmSync(join(dir, '.claude/settings.json'));
    migrateLegacy(planLegacy(dir));
    const plan = planRollback(dir);
    expect(plan.gateHook).toBe(false);
    expect(() => applyRollback(plan)).not.toThrow();
    expect(existsSync(join(dir, '.claude/settings.json'))).toBe(false);
  });
});
