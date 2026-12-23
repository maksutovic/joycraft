import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { applyInstall, planInstall } from '../src/install-v1.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const folder = 'docs/features/2026-11-21-f';
const queuePath = `${folder}/specs/.joycraft-spec-queue.json`;
const forbidden = /&&|;|\||\$\(|<<|\bsource\b|\bcd\b/;

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

/** A git project with the shipped runtime installed and one spec whose check inputs are tests/a and tests/b. */
function fixture({ focused, checks = ['tests/a.test.ts', 'tests/b.test.ts'], status = 'todo', rootName, noGit = false }: { focused?: string; checks?: string[]; status?: string; rootName?: string; noGit?: boolean }) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'jc-dispatch-commands-')));
  const pinned = realpathSync(mkdtempSync(join(tmpdir(), 'jc-dispatch-pin-')));
  dirs.push(base, pinned);
  const root = rootName ? join(base, rootName) : base;
  mkdirSync(root, { recursive: true });
  if (!noGit) git(root, 'init', '-q', '-b', 'main');
  applyInstall(planInstall(root, ['claude']));
  copyFileSync(join(root, '.joycraft/installation.json'), join(pinned, 'installation.json'));
  if (focused) put(join(root, 'joycraft.yaml'), `tests:\n  focused: ${JSON.stringify(focused)}\n`);
  put(join(root, '.gitignore'), '.joycraft/local/\n');
  put(join(root, folder, 'brief.md'), '# Brief\n\n## Goal\n\nText.\n');
  const spec = `${folder}/specs/01-a.md`;
  put(join(root, spec), `---\nid: 1\nstatus: ${status}\n---\n# A\n\n## acceptance\n\n- It works. Check: the tests pass.\n`);
  for (const file of checks) put(join(root, file), file.endsWith('.mjs') ? 'console.log("ran", process.argv.slice(1).join(","));\n' : 'test\n');
  put(join(root, 'src/a.ts'), 'export const a = 1;\n');
  put(join(root, queuePath), JSON.stringify({ schemaVersion: 1, feature: 'f', specs: [{ id: 1, file: '01-a.md', depends_on: [], status, mode: 'checkpoint',
    verification: { inputs: [{ path: `${folder}/brief.md`, kind: 'requirement' }, { path: spec, kind: 'requirement' }, { path: 'src/a.ts', kind: 'code' }, ...checks.map(path => ({ path, kind: 'check' }))],
      criteria: [{ id: 'spec-1-1', requirement: { path: spec, anchor: 'acceptance' }, requiredKinds: ['runtime'] }] } }] }, null, 2));
  if (!noGit) { git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'init'); }
  return { root, manifest: join(pinned, 'installation.json') };
}

function start({ root, manifest }: { root: string; manifest: string }, role: 'implementer' | 'reviewer') {
  const capabilities = ['filesystem:read', 'filesystem:write-report', ...(role === 'reviewer' ? ['agent:separate-context'] : [])].join(',');
  const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), '--worker-root', root, '--expected-manifest', manifest,
    '--queue', queuePath, '--spec', '1', '--role', role, '--implementer-session', 'impl-1', '--out', `.joycraft/local/packets/${role}-${Date.now()}.json`,
    '--capabilities', capabilities, '--native-session', role === 'reviewer' ? 'review-1' : 'impl-1'], { cwd: root, encoding: 'utf8' });
  return { status: result.status, stderr: result.stderr, output: result.stdout ? JSON.parse(result.stdout) : null };
}

describe('task startup commands', () => {
  it('[AC:spec-5-1] implementer and reviewer startup print the focused command built from the check inputs', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    const implementer = start(project, 'implementer');
    expect(implementer.status, implementer.stderr).toBe(0);
    expect(implementer.output.commands.focused).toEqual({ command: 'pnpm test tests/a.test.ts tests/b.test.ts', argv: ['pnpm', 'test', 'tests/a.test.ts', 'tests/b.test.ts'] });
    const reviewer = start(fixture({ focused: 'pnpm test {files}', status: 'in-review' }), 'reviewer');
    expect(reviewer.status, reviewer.stderr).toBe(0);
    expect(reviewer.output.commands.focused.command).toBe('pnpm test tests/a.test.ts tests/b.test.ts');
    const appended = start(fixture({ focused: 'npx vitest run' }), 'implementer');
    expect(appended.output.commands.focused.command).toBe('npx vitest run tests/a.test.ts tests/b.test.ts');
  });

  it('[AC:rc16-readonly-packet] startup never writes its packet into a read-only folder', () => {
    const { root, manifest } = fixture({});
    put(join(root, 'joycraft.yaml'), 'paths:\n  features: docs/features\n  archive: docs/archive\n  context: docs/context\n  readOnly: [Wiki]\n');
    put(join(root, 'Wiki/a.md'), 'x\n');
    put(join(root, '.gitignore'), '.joycraft/local/\nWiki/packet.json\n');
    const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), '--worker-root', root, '--expected-manifest', manifest, '--queue', queuePath, '--spec', '1', '--role', 'implementer',
      '--implementer-session', 'impl-1', '--out', 'Wiki/packet.json', '--capabilities', 'filesystem:read,filesystem:write-report', '--native-session', 'impl-1'], { cwd: root, encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('read-only folder');
    expect(existsSync(join(root, 'Wiki/packet.json'))).toBe(false);
  });

  it('[AC:spec-5-2] each step is one plain command with literal paths', () => {
    const implementer = start(fixture({ focused: 'pnpm test {files}' }), 'implementer').output.commands;
    expect(implementer.evidence).toMatch(new RegExp(`^node \\.joycraft/runtime/evidence\\.mjs run --receipt ${folder}/receipts/spec-1-implementer-focused-\\S+\\.log -- pnpm test tests/a\\.test\\.ts tests/b\\.test\\.ts$`));
    expect(implementer.submit).toBe(`node .joycraft/runtime/completion.mjs submit --queue ${queuePath} --spec 1`);
    const project = fixture({ focused: 'pnpm test {files}', status: 'in-review' });
    const reviewer = start(project, 'reviewer').output.commands;
    expect(reviewer.checkReport).toBe(`node .joycraft/runtime/dispatch-preflight.mjs check-report --worker-root ${project.root} --queue ${queuePath} --spec 1 --report ${folder}/specs/review-1.report.json`);
    expect(reviewer.finalizeReview).toBe(`node .joycraft/runtime/completion.mjs finalize-review --queue ${queuePath} --spec 1 --report ${folder}/specs/review-1.report.json`);
    expect(reviewer.evidence).toContain('evidence.mjs run --receipt');
    for (const command of [implementer.evidence, implementer.submit, reviewer.evidence, reviewer.checkReport, reviewer.finalizeReview]) expect(command).not.toMatch(forbidden);
    // The receipt path is one evidence.mjs accepts: it runs and writes there.
    const receipt = reviewer.evidence.split(' ')[4];
    const run = spawnSync(process.execPath, ['.joycraft/runtime/evidence.mjs', 'run', '--receipt', receipt, '--', process.execPath, '-e', '0'], { cwd: project.root, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
  });

  // 2.0 S9: readiness agrees with queue-check: a spec an open decision holds is not ready, and next does not start it.
  it('[AC:2.0-readiness] an open brief decision that holds the spec makes implementer startup not ready, with the hold in short output', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    put(join(project.root, folder, 'brief.md'), '---\ndecisions: [{"id":"surplus","status":"open"}]\n---\n# Brief\n\n## Goal\n\nText.\n');
    git(project.root, 'commit', '-q', '-am', 'open decision');
    const held = start(project, 'implementer');
    expect(held.status).toBe(2);
    expect(held.output.ready).toBe(false);
    expect(held.output.holds).toEqual([expect.stringContaining('open decision surplus')]);
    expect(held.output.next).not.toContain('--role implementer');
  });

  it('[AC:spec-5-3] without tests.focused or without check inputs, focused is null with a note and startup succeeds', () => {
    const noConfig = start(fixture({}), 'implementer');
    expect(noConfig.status).toBe(0);
    expect(noConfig.output.commands.focused).toBeNull();
    expect(noConfig.output.commands.note).toContain('tests.focused');
    const noChecks = start(fixture({ focused: 'pnpm test {files}', checks: [] }), 'implementer');
    expect(noChecks.status).toBe(0);
    expect(noChecks.output.commands.focused).toBeNull();
    expect(noChecks.output.commands.note).toContain('check input');
  });

  it('[review-5-1] printed commands run as printed through /bin/sh with a space in the worker root or a check path', () => {
    const run = (root: string, command: string) => spawnSync('/bin/sh', ['-c', command], { cwd: root, encoding: 'utf8' });
    for (const [rootName, checks] of [['my proj', ['tests/a.mjs', 'tests/b.mjs']], ['proj', ["tests/a b.mjs", "tests/it's.mjs"]]] as const) {
      const implementerProject = fixture({ focused: 'node {files}', checks: [...checks], rootName });
      const implementer = start(implementerProject, 'implementer');
      expect(implementer.status, implementer.stderr).toBe(0);
      const commands = implementer.output.commands;
      expect(commands.focused.argv).toEqual(['node', ...checks]);
      for (const command of [commands.focused.command, commands.evidence, commands.submit]) expect(command).not.toMatch(forbidden);
      const focusedRun = run(implementerProject.root, commands.focused.command);
      expect(focusedRun.status, focusedRun.stderr).toBe(0);
      expect(focusedRun.stdout).toContain('ran');
      const evidence = run(implementerProject.root, commands.evidence);
      expect(evidence.status, evidence.stderr).toBe(0);
      const submit = run(implementerProject.root, commands.submit);
      expect(submit.status, submit.stderr).toBe(0);

      const reviewerProject = fixture({ focused: 'node {files}', checks: [...checks], status: 'in-review', rootName });
      const reviewer = start(reviewerProject, 'reviewer');
      expect(reviewer.status, reviewer.stderr).toBe(0);
      const steps = reviewer.output.commands;
      for (const command of [steps.evidence, steps.checkReport, steps.finalizeReview]) expect(command).not.toMatch(forbidden);
      const reviewEvidence = run(reviewerProject.root, steps.evidence);
      expect(reviewEvidence.status, reviewEvidence.stderr).toBe(0);
      // No report exists yet, so both steps parse their arguments and stop only on the absent report.
      for (const command of [steps.checkReport, steps.finalizeReview]) {
        const result = run(reviewerProject.root, command);
        expect(result.status).toBe(1);
        expect(result.stderr).toContain('ENOENT');
        expect(result.stderr).toContain(join(reviewerProject.root, `${folder}/specs/review-1.report.json`));
        expect(result.stderr).not.toContain('Invalid or duplicate argument');
      }
    }
  }, 60_000);

  it('[review-5-2] {files} inside a word is replaced in place and quoted template arguments stay whole', () => {
    const inWord = start(fixture({ focused: 'vitest --dir={files} --run' }), 'implementer').output.commands.focused;
    expect(inWord.argv).toEqual(['vitest', '--dir=tests/a.test.ts', 'tests/b.test.ts', '--run']);
    expect(inWord.command).toBe('vitest --dir=tests/a.test.ts tests/b.test.ts --run');
    const quoted = start(fixture({ focused: `runner --name "unit tests" 'a b' {files}` }), 'implementer').output.commands.focused;
    expect(quoted.argv).toEqual(['runner', '--name', 'unit tests', 'a b', 'tests/a.test.ts', 'tests/b.test.ts']);
    expect(quoted.command).toBe(`runner --name 'unit tests' 'a b' tests/a.test.ts tests/b.test.ts`);
    const appended = start(fixture({ focused: `runner "x y"` }), 'implementer').output.commands.focused;
    expect(appended.argv).toEqual(['runner', 'x y', 'tests/a.test.ts', 'tests/b.test.ts']);
  });

  it('[review-5-3] two startups in the same second print different receipt paths', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    const first = start(project, 'implementer').output.commands.evidence.split(' ')[4];
    const second = start(project, 'implementer').output.commands.evidence.split(' ')[4];
    expect(first).not.toBe(second);
  });

  it('[review-5-4] reviewer receipts go to reviews/receipts and implementer receipts to receipts', () => {
    const implementer = start(fixture({ focused: 'pnpm test {files}' }), 'implementer').output.commands.evidence.split(' ')[4];
    expect(implementer.startsWith(`${folder}/receipts/spec-1-implementer-focused-`)).toBe(true);
    const project = fixture({ focused: 'pnpm test {files}', status: 'in-review' });
    const reviewer = start(project, 'reviewer').output.commands.evidence.split(' ')[4];
    expect(reviewer.startsWith(`${folder}/reviews/receipts/spec-1-reviewer-focused-`)).toBe(true);
    const run = spawnSync(process.execPath, ['.joycraft/runtime/evidence.mjs', 'run', '--receipt', reviewer, '--', process.execPath, '-e', '0'], { cwd: project.root, encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
  });

  it('[AC:spec-29-1] a check path holding the literal {files} is never expanded again', () => {
    const result = start(fixture({ focused: 'vitest run {files}', checks: ['tests/{files}.test.ts'] }), 'implementer');
    expect(result.status, result.stderr).toBe(0);
    expect(result.output.commands.focused.argv).toEqual(['vitest', 'run', 'tests/{files}.test.ts']);
  });

  it('[AC:spec-29-2] an unclosed quote in tests.focused gives focused null with a note, and startup exits 0', () => {
    const single = start(fixture({ focused: "vitest run 'x {files}" }), 'implementer');
    expect(single.status, single.stderr).toBe(0);
    expect(single.output.commands.focused).toBeNull();
    expect(single.output.commands.note).toContain('unclosed single quote');
    const double = start(fixture({ focused: 'vitest run "x {files}' }), 'implementer');
    expect(double.status, double.stderr).toBe(0);
    expect(double.output.commands.focused).toBeNull();
    expect(double.output.commands.note).toContain('unclosed double quote');
  });

  it('[AC:spec-29-3] a focused command with shell syntax runs as sh -c under evidence', () => {
    const project = fixture({ focused: 'pnpm build && vitest run {files}', checks: ['tests/a.test.ts'] });
    const result = start(project, 'implementer');
    expect(result.status, result.stderr).toBe(0);
    const { focused, evidence } = result.output.commands;
    expect(focused.argv).toEqual(['sh', '-c', 'pnpm build && vitest run tests/a.test.ts']);
    spawnSync('/bin/sh', ['-c', evidence], { cwd: project.root, encoding: 'utf8' });
    const receipt = evidence.split(' ')[4];
    const last = readFileSync(join(project.root, receipt), 'utf8').trimEnd().split('\n').pop() ?? '';
    expect(last.startsWith('joycraft-evidence: ')).toBe(true);
    const footer = JSON.parse(last.slice('joycraft-evidence: '.length));
    expect(footer.argv.slice(0, 2)).toEqual(['sh', '-c']);
    expect(footer.argv[2]).toBe('pnpm build && vitest run tests/a.test.ts');
    for (const template of ['a || b', 'a; b', 'a | b', 'a < f', 'a > f', 'a $(b)', 'a `b`']) {
      const shell = start(fixture({ focused: template, checks: ['tests/a.test.ts'] }), 'implementer').output.commands.focused;
      expect(shell.argv, template).toEqual(['sh', '-c', `${template} tests/a.test.ts`]);
    }
    const quotedOnly = start(fixture({ focused: `runner "a && b" {files}`, checks: ['tests/a.test.ts'] }), 'implementer').output.commands.focused;
    expect(quotedOnly.argv).toEqual(['runner', 'a && b', 'tests/a.test.ts']);
  }, 60_000);

  // Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/04-reviewer-start.md
  it('[AC:spec-4-1] --help prints the ready-to-run startup with placeholders and exits 0', () => {
    const { root } = fixture({});
    for (const flag of ['--help', '-h']) {
      const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), flag], { cwd: root, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe('');
      for (const word of ['--worker-root <absolute-worker-root>', '--expected-manifest', '--role implementer|reviewer', '--native-session <your-host-session-id>', '--native-agent <your-host-agent-id>', '--coordinator-session', 'agent:separate-context', '.joycraft/local/packets/<packet.json>']) {
        expect(result.stdout).toContain(word);
      }
    }
    // Any other unknown flag still stops startup.
    const other = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), '--helpme'], { cwd: root, encoding: 'utf8' });
    expect(other.status).toBe(1);
    expect(other.stderr).toContain('Invalid startup argument: --helpme');
  });

  // Spec: docs/archive/2026-11-28-runtime-fixes-restate/feature/specs/07-worker-start.md
  it('[AC:spec-7-1] implementer startup prints its own queue entry and no other spec entry', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    const queue = JSON.parse(readFileSync(join(project.root, queuePath), 'utf8'));
    put(join(project.root, folder, 'specs/02-b.md'), '---\nid: 2\nstatus: todo\n---\n# B\n\n## acceptance\n\n- It works. Check: the tests pass.\n');
    queue.specs.push({ ...queue.specs[0], id: 2, file: '02-b.md', depends_on: [1],
      verification: { inputs: [{ path: `${folder}/specs/02-b.md`, kind: 'requirement' }, { path: 'src/other-spec.ts', kind: 'code' }], criteria: [] } });
    put(join(project.root, queuePath), JSON.stringify(queue, null, 2));
    put(join(project.root, 'src/other-spec.ts'), 'export const b = 2;\n');
    git(project.root, 'add', '-A'); git(project.root, 'commit', '-q', '-m', 'second spec');
    const implementer = start(project, 'implementer');
    expect(implementer.status, implementer.stderr).toBe(0);
    const own = queue.specs[0];
    expect(implementer.output.queueEntry).toEqual({ id: own.id, file: own.file, depends_on: own.depends_on, verification: own.verification });
    const printed = JSON.stringify(implementer.output);
    for (const other of ['02-b.md', 'src/other-spec.ts']) expect(printed).not.toContain(other);
  });
});

// Spec: .joycraft/local/loop/iter1/chair.md, sl1-03 (Git settled at setup; early plain refusal).
describe('no Git: early plain refusal (sl1-03)', () => {
  const noGit = 'this folder is not a Git repository with a commit. Run git init, commit, then';

  it('[AC:sl1-03-submit] submit exits 1 with the plain message and leaves the spec todo', () => {
    const { root } = fixture({ noGit: true });
    const queueBefore = readFileSync(join(root, queuePath), 'utf8');
    const specBefore = readFileSync(join(root, folder, 'specs/01-a.md'), 'utf8');
    const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/completion.mjs'), 'submit', '--queue', queuePath, '--spec', '1'], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toBe(`Completion stopped: ${noGit} submit again.\n`);
    expect(result.stdout).toBe('');
    expect(JSON.parse(readFileSync(join(root, queuePath), 'utf8')).specs[0].status).toBe('todo');
    expect(readFileSync(join(root, queuePath), 'utf8')).toBe(queueBefore);
    expect(readFileSync(join(root, folder, 'specs/01-a.md'), 'utf8')).toBe(specBefore);
  });

  it('[AC:sl1-03-submit] a repository with no commit gets the same refusal', () => {
    const { root } = fixture({ noGit: true });
    git(root, 'init', '-q', '-b', 'main');
    const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/completion.mjs'), 'submit', '--queue', queuePath, '--spec', '1'], { cwd: root, encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(noGit);
  });

  it('[AC:sl1-03-start] task startup with no Git says the same instead of the ignore message', () => {
    const result = start(fixture({ noGit: true }), 'implementer');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`${noGit} start again.`);
    expect(result.stderr).not.toContain('git-ignored');
  });
});

// Spec: .joycraft/local/loop/iter1/chair.md, sl1-05 (readFirst is AGENTS.md plus the role skill).
describe('packet readFirst (sl1-05)', () => {
  const packetOf = (root: string, output: { packetPath: string }) => JSON.parse(readFileSync(join(root, output.packetPath), 'utf8'));

  it('[AC:sl1-05-readfirst] each packet lists AGENTS.md and the role skill only, with no runtime .mjs', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    writeFileSync(join(project.root, 'AGENTS.md'), '# Demo\n');
    const implementer = start(project, 'implementer');
    expect(implementer.status, implementer.stderr).toBe(0);
    const implementerPacket = packetOf(project.root, implementer.output);
    expect(implementerPacket.readFirst).toEqual(['AGENTS.md', '.claude/skills/joycraft-implement/SKILL.md']);
    const reviewing = fixture({ focused: 'pnpm test {files}', status: 'in-review' });
    const reviewer = start(reviewing, 'reviewer');
    expect(reviewer.status, reviewer.stderr).toBe(0);
    const reviewerPacket = packetOf(reviewing.root, reviewer.output);
    expect(reviewerPacket.readFirst).toEqual(['.claude/skills/joycraft-verify/SKILL.md']);
    for (const packet of [implementerPacket, reviewerPacket]) {
      expect(packet.readFirst.filter((file: string) => file.endsWith('.mjs'))).toEqual([]);
      expect(packet.roles[0].files).toContain('.joycraft/runtime/completion.mjs');
    }
  });
});

// Spec: .joycraft/local/loop/iter2/chair.md, sl2-06 part a (startup flag defaults).
describe('startup flag defaults (sl2-06a)', () => {
  const runStart = (root: string, args: string[]) => {
    const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), ...args], { cwd: root, encoding: 'utf8' });
    return { status: result.status, stderr: result.stderr, output: result.status === 0 && result.stdout ? JSON.parse(result.stdout) : null };
  };
  const claimQueue = (root: string, session: string) => {
    const result = spawnSync(process.execPath, [join(root, '.joycraft/runtime/coordinator.mjs'), 'claim', '--queue', queuePath, '--session', session, '--host', 'claude'], { cwd: root, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
  };
  const packetOf = (root: string, output: { packetPath: string }) => JSON.parse(readFileSync(join(root, output.packetPath), 'utf8'));

  it('[AC:sl2-06a-defaults] on a claimed queue, queue, spec, role and coordinator session are enough for both roles', async () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    claimQueue(project.root, 'lead-1');
    const implementer = runStart(project.root, ['--queue', queuePath, '--spec', '1', '--role', 'implementer', '--coordinator-session', 'lead-1']);
    expect(implementer.status, implementer.stderr).toBe(0);
    expect(implementer.output.ready).toBe(true);
    expect(implementer.output.packetPath).toMatch(/^\.joycraft\/local\/packets\/spec-1-implementer-\S+\.json$/);
    const implementerPacket = packetOf(project.root, implementer.output);
    expect(implementerPacket.implementerSessionId).toBe('lead-1');
    expect(implementerPacket.workerRoot).toBe(project.root);
    const { startupDefaults } = await import(pathToFileURL(join(project.root, '.joycraft/runtime/dispatch-start.mjs')).href);
    const filled = startupDefaults({ '--queue': queuePath, '--spec': '1', '--role': 'implementer' }, project.root).flags;
    expect(filled['--expected-manifest']).toBe(join(project.root, '.joycraft/installation.json'));
    expect(filled['--capabilities']).toBe('filesystem:read,filesystem:write-report');

    const reviewing = fixture({ focused: 'pnpm test {files}', status: 'in-review' });
    claimQueue(reviewing.root, 'lead-2');
    const reviewer = runStart(reviewing.root, ['--queue', queuePath, '--spec', '1', '--role', 'reviewer', '--coordinator-session', 'lead-2']);
    expect(reviewer.status, reviewer.stderr).toBe(0);
    // Reviewer startup checks agent:separate-context, so success shows the reviewer default carries it.
    expect(packetOf(reviewing.root, reviewer.output).implementerSessionId).toBe('lead-2');
  });

  it('[AC:spec-10-1] in a linked worktree whose main checkout has no install, startup pins this tree\'s manifest', async () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    const linked = join(dirname(project.root), `${basename(project.root)}-linked`);
    dirs.push(linked);
    git(project.root, 'worktree', 'add', '-q', '-b', 'work', linked);
    const linkedRoot = realpathSync(linked);
    // The main checkout moves to a commit with no Joycraft install, as a checkout on an older branch would.
    git(project.root, 'rm', '-rq', '.joycraft');
    git(project.root, 'commit', '-q', '-m', 'no install here');
    claimQueue(linkedRoot, 'lead-linked');
    const implementer = runStart(linkedRoot, ['--queue', queuePath, '--spec', '1', '--role', 'implementer', '--coordinator-session', 'lead-linked']);
    expect(implementer.status, implementer.stderr).toBe(0);
    expect(implementer.output.ready).toBe(true);
    const { startupDefaults } = await import(pathToFileURL(join(linkedRoot, '.joycraft/runtime/dispatch-start.mjs')).href);
    expect(startupDefaults({ '--queue': queuePath, '--spec': '1', '--role': 'implementer' }, linkedRoot).flags['--expected-manifest']).toBe(join(linkedRoot, '.joycraft/installation.json'));
    // With no lease and no worker record, the default is this tree's own manifest.
    expect(startupDefaults({ '--spec': '1', '--role': 'implementer' }, linkedRoot).flags['--expected-manifest']).toBe(join(linkedRoot, '.joycraft/installation.json'));
  });

  it('[AC:spec-11-1] the expected manifest default takes this tree\'s worker record first, then the lease root, then this tree', async () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    const coordinator = join(dirname(project.root), `${basename(project.root)}-coordinator`);
    const worker = join(dirname(project.root), `${basename(project.root)}-worker`);
    dirs.push(coordinator, worker);
    git(project.root, 'worktree', 'add', '-q', '-b', 'lead', coordinator);
    git(project.root, 'worktree', 'add', '-q', '-b', 'w1', worker);
    const [main, lead, work] = [project.root, realpathSync(coordinator), realpathSync(worker)];
    const { startupDefaults } = await import(pathToFileURL(join(work, '.joycraft/runtime/dispatch-start.mjs')).href);
    const manifestOf = () => startupDefaults({ '--queue': queuePath, '--spec': '1', '--role': 'implementer' }, work).flags['--expected-manifest'];
    expect(manifestOf()).toBe(join(work, '.joycraft/installation.json'));
    // A lease claimed in the coordinator tree: a worker with no record takes the lease root.
    claimQueue(lead, 'lead-3');
    expect(manifestOf()).toBe(join(lead, '.joycraft/installation.json'));
    // A worktrees.mjs record for this tree wins over the lease.
    put(join(main, '.joycraft/local/worktrees.json'), JSON.stringify({ schemaVersion: 1, trees: [{ path: relative(main, work), coordinatorRoot: '.' }] }));
    expect(manifestOf()).toBe(join(main, '.joycraft/installation.json'));
  });

  it('[AC:sl2-06a-one-refusal] one refusal lists every missing flag', () => {
    const { root } = fixture({});
    const bare = runStart(root, []);
    expect(bare.status).toBe(1);
    expect(bare.stderr).toBe('Task startup stopped: Task startup requires --queue, --spec, --role, --implementer-session, --out, --capabilities, --native-session; native identities must come from the active host (--help lists each flag and its default)\n');
    // An unclaimed queue has no lease, so the sessions have no default.
    const unclaimed = runStart(root, ['--queue', queuePath, '--spec', '1', '--role', 'implementer']);
    expect(unclaimed.status).toBe(1);
    expect(unclaimed.stderr).toContain('Task startup requires --implementer-session, --native-session;');
  });

  it('[AC:sl2-06a-explicit-wins] explicit flags win, and --coordinator-session stays explicit', () => {
    const project = fixture({ focused: 'pnpm test {files}' });
    claimQueue(project.root, 'lead-1');
    const explicit = runStart(project.root, ['--queue', queuePath, '--spec', '1', '--role', 'implementer', '--coordinator-session', 'lead-1',
      '--native-session', 'own-1', '--out', '.joycraft/local/packets/mine.json', '--capabilities', 'filesystem:read,filesystem:write-report,agent:separate-context',
      '--expected-manifest', project.manifest]);
    expect(explicit.status, explicit.stderr).toBe(0);
    expect(explicit.output.packetPath).toBe('.joycraft/local/packets/mine.json');
    const packet = packetOf(project.root, explicit.output);
    expect(packet.implementerSessionId).toBe('own-1');
    // A pinned manifest that lacks the role files refuses, so an explicit --expected-manifest is the one read.
    writeFileSync(project.manifest, JSON.stringify({ schemaVersion: 1, files: [{ path: 'x', sha256: 'a'.repeat(64) }] }));
    const pinned = runStart(project.root, ['--queue', queuePath, '--spec', '1', '--role', 'implementer', '--coordinator-session', 'lead-1', '--expected-manifest', project.manifest]);
    expect(pinned.status).toBe(1);
    expect(pinned.stderr).toContain('Pinned expected installation does not include');
    const noCoordinator = runStart(project.root, ['--queue', queuePath, '--spec', '1', '--role', 'implementer']);
    expect(noCoordinator.status).toBe(1);
    expect(noCoordinator.stderr).toContain('pass --coordinator-session lead-1');
  });

  it('[AC:sl2-06a-help] --help names each default and says the capabilities default is a claim', () => {
    const { root } = fixture({});
    const help = spawnSync(process.execPath, [join(root, '.joycraft/runtime/dispatch-start.mjs'), '--help'], { cwd: root, encoding: 'utf8' });
    expect(help.status).toBe(0);
    for (const line of ['--worker-root: this folder.', "--expected-manifest: .joycraft/installation.json in the coordinator's tree (this tree's worktrees.mjs record, else the lease), else this folder.", "--native-session: the coordinator lease's session", 'That default is a claim, not an observation']) expect(help.stdout).toContain(line);
  });
});

// Spec: .joycraft/local/loop/iter2/chair.md, sl2-06 part c (reviewer ID bound at finish).
describe('reviewer agent ID bound at finish (sl2-06c)', () => {
  const reportPath = `${folder}/specs/review-1.report.json`;
  const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  const node = (root: string, script: string, args: string[]) => spawnSync(process.execPath, [join(root, '.joycraft/runtime', script), ...args], { cwd: root, encoding: 'utf8' });
  const checkReport = (root: string, ...extra: string[]) => node(root, 'dispatch-preflight.mjs', ['check-report', '--worker-root', root, '--queue', queuePath, '--spec', '1', '--report', reportPath, ...extra]);
  const finalize = (root: string, ...extra: string[]) => node(root, 'completion.mjs', ['finalize-review', '--queue', queuePath, '--spec', '1', '--report', reportPath, ...extra]);

  /** An in-review spec with a report (PASS unless told) from a child of the implementer's session that wrote no agentId. */
  function reviewed({ implementerAgent, reviewerAgent, verdict = 'PASS', result = 'PASS', cause, brief }: { implementerAgent?: string; reviewerAgent?: string; verdict?: string; result?: string; cause?: string; brief?: string } = {}) {
    const { root } = fixture({ status: 'in-review' });
    if (brief) put(join(root, folder, 'brief.md'), brief);
    const out = node(root, 'completion.mjs', ['snapshot', '--queue', queuePath, '--spec', '1', '--out', '.joycraft/local/subject.json']);
    expect(out.status, out.stderr).toBe(0);
    const subject = JSON.parse(readFileSync(join(root, '.joycraft/local/subject.json'), 'utf8'));
    const receipt = 'ok\njoycraft-evidence: ' + JSON.stringify({ argv: ['pnpm', 'test', 'tests/a.test.ts'], exitCode: 0, timedOut: false, revision: subject.implementationRevision }) + '\n';
    put(join(root, '.joycraft/local/receipt.log'), receipt);
    const report = { schemaVersion: 1, subject, implementerSessionId: 'lead-1', implementerActor: { host: 'claude', sessionId: 'lead-1', ...(implementerAgent ? { agentId: implementerAgent } : {}) },
      reviewer: { sessionId: 'lead-1', actor: { host: 'claude', sessionId: 'lead-1', ...(reviewerAgent ? { agentId: reviewerAgent } : {}) }, independent: true, scopeReviewed: true },
      verdict, unresolved: verdict === 'PASS' ? [] : ['the check did not pass'], createdAt: new Date().toISOString(),
      flows: [{ id: 'flow-1', subjectIdentity: subject.identity, representativeInput: 'the fixture', expected: 'the tests pass', limits: ['fixture only'], criteria: ['spec-1-1'],
        observations: [{ kind: 'runtime', method: 'test', result, ...(cause ? { cause } : {}), actual: 'they ran', receipts: [{ path: '.joycraft/local/receipt.log', sha256: sha(receipt) }], command: { argv: ['pnpm', 'test', 'tests/a.test.ts'], exitCode: 0 } }] }] };
    put(join(root, reportPath), JSON.stringify(report, null, 2));
    return root;
  }
  const status = (root: string) => JSON.parse(readFileSync(join(root, queuePath), 'utf8')).specs[0].status;

  it('[AC:sl2-06c-check] check-report skips only the child-ID check in agent-at-finish mode', () => {
    const root = reviewed();
    const strict = checkReport(root);
    expect(strict.status).toBe(1);
    expect(strict.stderr).toContain('completion.mjs bind-reviewer --queue <path> --spec <id> --report <path> --reviewer-agent <id>');
    const deferred = checkReport(root, '--agent-at-finish', 'true');
    expect(deferred.status, deferred.stderr).toBe(0);
    // Every other check still runs: a reviewer that is not independent is refused in the same mode.
    const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    put(join(root, reportPath), JSON.stringify({ ...report, reviewer: { ...report.reviewer, independent: false } }, null, 2));
    const notIndependent = checkReport(root, '--agent-at-finish', 'true');
    expect(notIndependent.status).toBe(1);
    expect(notIndependent.stderr).toContain('An independent reviewer is required');
    expect(checkReport(root, '--agent-at-finish', 'yes').stderr).toContain('--agent-at-finish takes only true');
  });

  it('[AC:sl2-06c-finish] finalize-review writes the launch-result ID into the report, then checks and hashes it', () => {
    const root = reviewed();
    const without = finalize(root);
    expect(without.status).toBe(1);
    expect(without.stderr).toContain('An independent reviewer must have a distinct native actor; bind the agent ID from the launch result first: completion.mjs bind-reviewer');
    expect(status(root)).toBe('in-review');
    // --json prints the full result with the accepted-report hash; the default is the short form.
    const bound = finalize(root, '--reviewer-agent', 'agent-7', '--json');
    expect(bound.status, bound.stderr).toBe(0);
    const result = JSON.parse(bound.stdout);
    expect(result).toMatchObject({ status: 'done', unchanged: false });
    const bytes = readFileSync(join(root, reportPath));
    expect(JSON.parse(bytes.toString('utf8')).reviewer.actor).toEqual({ host: 'claude', sessionId: 'lead-1', agentId: 'agent-7' });
    expect(result.acceptedReport.sha256).toBe(sha(bytes));
    // The same call again is idempotent, and the report is not written again.
    const again = finalize(root, '--reviewer-agent', 'agent-7');
    expect(again.status, again.stderr).toBe(0);
    expect(JSON.parse(again.stdout).unchanged).toBe(true);
    expect(readFileSync(join(root, reportPath)).equals(bytes)).toBe(true);
  });

  it('[AC:sl2-06c-distinct] the distinct-actor check stays: the implementer\'s own ID or a different recorded ID is refused', () => {
    const same = reviewed({ implementerAgent: 'agent-1' });
    const refused = finalize(same, '--reviewer-agent', 'agent-1');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('distinct');
    expect(status(same)).toBe('in-review');
    const recorded = reviewed({ reviewerAgent: 'agent-9' });
    const before = readFileSync(join(recorded, reportPath));
    const differs = finalize(recorded, '--reviewer-agent', 'agent-7');
    expect(differs.status).toBe(1);
    expect(differs.stderr).toContain('differs from --reviewer-agent');
    expect(readFileSync(join(recorded, reportPath)).equals(before)).toBe(true);
    // A legacy report without reviewer.actor cannot take an ID.
    const legacy = reviewed();
    const report = JSON.parse(readFileSync(join(legacy, reportPath), 'utf8'));
    delete report.implementerActor; delete report.reviewer.actor;
    put(join(legacy, reportPath), JSON.stringify(report, null, 2));
    expect(finalize(legacy, '--reviewer-agent', 'agent-7').stderr).toContain('--reviewer-agent needs a report with reviewer.actor');
  });

  it('[AC:sl2-06c-unchanged] a refused finalize leaves the report bytes unchanged, and the correct ID is accepted afterwards', () => {
    const root = reviewed({ implementerAgent: 'agent-1' });
    const before = readFileSync(join(root, reportPath));
    const wrong = finalize(root, '--reviewer-agent', 'agent-1');
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('distinct');
    expect(readFileSync(join(root, reportPath)).equals(before)).toBe(true);
    expect(status(root)).toBe('in-review');
    const right = finalize(root, '--reviewer-agent', 'agent-7');
    expect(right.status, right.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(root, reportPath), 'utf8')).reviewer.actor.agentId).toBe('agent-7');
    expect(status(root)).toBe('done');
  });

  const bind = (root: string, agent: string) => node(root, 'completion.mjs', ['bind-reviewer', '--queue', queuePath, '--spec', '1', '--report', reportPath, '--reviewer-agent', agent]);

  it('[AC:sl2-06c-owner] a FAIL report from the agent-at-finish flow takes its ID with bind-reviewer, then accept-owner accepts it', () => {
    const root = reviewed({ implementerAgent: 'agent-1', verdict: 'FAIL', result: 'FAIL' });
    expect(checkReport(root, '--agent-at-finish', 'true').stderr).toContain('Report verdict must be PASS');
    const decisionPath = `${folder}/owner-acceptance.json`;
    const decide = () => {
      const bytes = readFileSync(join(root, reportPath));
      const report = JSON.parse(bytes.toString('utf8'));
      put(join(root, decisionPath), JSON.stringify({ schemaVersion: 1, kind: 'owner-acceptance', queuePath, specId: 1, subjectIdentity: report.subject.identity,
        review: { path: reportPath, sha256: sha(bytes) }, instruction: 'Accept spec 1 as it is.', limitations: ['the check did not pass'], createdAt: new Date().toISOString() }, null, 2));
      return node(root, 'completion.mjs', ['accept-owner', '--queue', queuePath, '--spec', '1', '--decision', decisionPath]);
    };
    // Without the ID, accept-owner refuses and names the bind step.
    const unbound = decide();
    expect(unbound.status).toBe(1);
    expect(unbound.stderr).toContain('completion.mjs bind-reviewer');
    // A refused bind leaves the bytes as they were.
    const before = readFileSync(join(root, reportPath));
    const wrong = bind(root, 'agent-1');
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain('distinct');
    expect(readFileSync(join(root, reportPath)).equals(before)).toBe(true);
    const bound = bind(root, 'agent-7');
    expect(bound.status, bound.stderr).toBe(0);
    expect(JSON.parse(bound.stdout)).toMatchObject({ status: 'bound', unchanged: false, report: { path: reportPath, sha256: sha(readFileSync(join(root, reportPath))) } });
    expect(JSON.parse(bind(root, 'agent-7').stdout).unchanged).toBe(true);
    const accepted = decide();
    expect(accepted.status, accepted.stderr).toBe(0);
    expect(JSON.parse(accepted.stdout)).toMatchObject({ status: 'done', unchanged: false, verdict: 'FAIL' });
    expect(status(root)).toBe('done');
    expect(bind(root, 'agent-7').stderr).toContain('only an in-review spec');
  });

  it('[AC:sl2-06c-waiver] an UNVERIFIED tool-break report from the agent-at-finish flow takes its ID with bind-reviewer, then accept-waiver --report accepts it', () => {
    const instruction = 'skip the browser check when tools break';
    const brief = `---\ndecisions: [{"id": "waive", "status": "clarified", "answer": "yes", "note": "${instruction}"}]\n---\n# Brief\n\n## Goal\n\nText.\n`;
    const root = reviewed({ verdict: 'UNVERIFIED', result: 'UNVERIFIED', cause: 'tool-break', brief });
    const waiverPath = `${folder}/waiver.json`;
    put(join(root, waiverPath), JSON.stringify({ schemaVersion: 1, kind: 'feature-waiver', queuePath, covers: ['tool-break'], instruction, decision: 'waive',
      source: { path: `${folder}/brief.md`, sha256: sha(readFileSync(join(root, folder, 'brief.md'))) }, createdAt: new Date().toISOString() }, null, 2));
    const waive = () => node(root, 'completion.mjs', ['accept-waiver', '--queue', queuePath, '--spec', '1', '--waiver', waiverPath, '--report', reportPath]);
    const unbound = waive();
    expect(unbound.status).toBe(1);
    expect(unbound.stderr).toContain('completion.mjs bind-reviewer');
    const bound = bind(root, 'agent-7');
    expect(bound.status, bound.stderr).toBe(0);
    const waived = waive();
    expect(waived.status, waived.stderr).toBe(0);
    expect(JSON.parse(waived.stdout)).toMatchObject({ status: 'done', unchanged: false, verdict: 'UNVERIFIED', waiver: { review: { path: reportPath, sha256: sha(readFileSync(join(root, reportPath))) } } });
    expect(status(root)).toBe('done');
  });

  it('[AC:sl2-06c-no-actor] a same-session report with no actor records fails agent-at-finish check-report and says what to write', () => {
    const root = reviewed();
    const report = JSON.parse(readFileSync(join(root, reportPath), 'utf8'));
    delete report.implementerActor; delete report.reviewer.actor;
    put(join(root, reportPath), JSON.stringify(report, null, 2));
    const refused = checkReport(root, '--agent-at-finish', 'true');
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('write implementerActor and reviewer.actor as { host, sessionId } with no agentId');
    expect(checkReport(root).stderr).not.toContain('implementerActor and reviewer.actor');
  });

  it('[AC:sl2-06c-commands] a same-session reviewer with no agent ID gets check-report in agent-at-finish mode and no finalize step', () => {
    const project = fixture({ focused: 'pnpm test {files}', status: 'in-review' });
    const claim = node(project.root, 'coordinator.mjs', ['claim', '--queue', queuePath, '--session', 'lead-1', '--host', 'claude']);
    expect(claim.status, claim.stderr).toBe(0);
    const child = node(project.root, 'dispatch-start.mjs', ['--queue', queuePath, '--spec', '1', '--role', 'reviewer', '--coordinator-session', 'lead-1']);
    expect(child.status, child.stderr).toBe(0);
    const commands = JSON.parse(child.stdout).commands;
    expect(commands.checkReport).toBe(`node .joycraft/runtime/dispatch-preflight.mjs check-report --worker-root ${project.root} --queue ${queuePath} --spec 1 --report ${reportPath} --agent-at-finish true`);
    expect(commands.finalizeReview).toBeUndefined();
    expect(commands.finish).toBe(`Do not run finalize-review. Return the report path: for a PASS the coordinator runs node .joycraft/runtime/completion.mjs finalize-review --queue ${queuePath} --spec 1 --report ${reportPath} --reviewer-agent <agent ID from the launch result>. For FAIL or UNVERIFIED it runs node .joycraft/runtime/completion.mjs bind-reviewer --queue ${queuePath} --spec 1 --report ${reportPath} --reviewer-agent <that ID> before any owner decision.`);
    const withAgent = node(project.root, 'dispatch-start.mjs', ['--queue', queuePath, '--spec', '1', '--role', 'reviewer', '--coordinator-session', 'lead-1', '--native-agent', 'agent-7']);
    expect(withAgent.status, withAgent.stderr).toBe(0);
    const own = JSON.parse(withAgent.stdout).commands;
    expect(own.checkReport).not.toContain('--agent-at-finish');
    expect(own.finalizeReview).toBe(`node .joycraft/runtime/completion.mjs finalize-review --queue ${queuePath} --spec 1 --report ${reportPath}`);
    expect(own.finish).toBeUndefined();
  });
});

// Spec: .joycraft/local/loop/iter4/specs.md, sl3-04 (the runtime prints the next command).
describe('the runtime prints the next command (sl3-04)', () => {
  const reportPath = `${folder}/specs/review-1.report.json`;
  const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  const node = (root: string, script: string, args: string[]) => spawnSync(process.execPath, [join(root, '.joycraft/runtime', script), ...args], { cwd: root, encoding: 'utf8' });
  const sh = (root: string, command: string) => spawnSync('/bin/sh', ['-c', command], { cwd: root, encoding: 'utf8' });
  const lease = (root: string) => JSON.parse(readFileSync(join(root, '.joycraft/local/coordinators/f.json'), 'utf8'));
  const claim = (root: string, session: string, ...extra: string[]) => node(root, 'coordinator.mjs', ['claim', '--queue', queuePath, '--session', session, '--host', 'claude', ...extra]);

  // Group A trial F13: headless Antigravity dispatched the implementer and ended its turn before the
  // subagent finished, in 5 of 5 queue runs. The implement skill is at its word cap, so the claim says it.
  it('[AC:2.0-agy-wait] an Antigravity claim tells the coordinator to wait for each subagent reply; other hosts get no such line', () => {
    const { root } = fixture({ focused: 'node {files}', checks: ['tests/a.mjs'] });
    const agy = node(root, 'coordinator.mjs', ['claim', '--queue', queuePath, '--session', 'lead-1', '--host', 'antigravity']);
    expect(agy.status, agy.stderr).toBe(0);
    expect(JSON.parse(agy.stdout).waitForSubagents).toBe('Antigravity returns from a subagent call before the subagent finishes. Wait for each reply before the next step. Never end your turn while a dispatched spec is open.');
    const claude = claim(root, 'lead-1');
    expect(claude.status, claude.stderr).toBe(0);
    expect(JSON.parse(claude.stdout)).not.toHaveProperty('waitForSubagents');
  });

  it('[AC:sl3-04-base] a first claim records HEAD as baseRevision; a renewal and a take-over keep it', () => {
    const { root } = fixture({ focused: 'node {files}', checks: ['tests/a.mjs'] });
    const head = git(root, 'rev-parse', 'HEAD');
    const first = claim(root, 'lead-1');
    expect(first.status, first.stderr).toBe(0);
    expect(lease(root).baseRevision).toBe(head);
    expect(JSON.parse(first.stdout)).toMatchObject({ ready: true, renewed: false, baseRevision: head });
    put(join(root, 'src/a.ts'), 'export const a = 2;\n');
    git(root, 'commit', '-q', '-am', 'later');
    expect(claim(root, 'lead-1').status).toBe(0);
    expect(lease(root).baseRevision).toBe(head);
    expect(claim(root, 'lead-2', '--take-over').status).toBe(0);
    expect(lease(root)).toMatchObject({ sessionId: 'lead-2', baseRevision: head });
    // --json prints the whole lease, as before.
    expect(JSON.parse(claim(root, 'lead-2', '--json').stdout).lease.baseRevision).toBe(head);
  });

  it('[AC:sl3-04-next] claim, implementer startup, submit and finalize-review each print a next command that runs unchanged', () => {
    const { root } = fixture({ focused: 'node {files}', checks: ['tests/a.mjs'] });
    const claimed = claim(root, 'lead-1');
    expect(claimed.status, claimed.stderr).toBe(0);
    // The first step of a session on a queue is the preflight; when it is finished, it prints the dispatch.
    const preflight = JSON.parse(claimed.stdout).next;
    expect(preflight).toBe(`node .joycraft/runtime/preflight.mjs --queue ${queuePath}`);
    mkdirSync(join(root, 'docs/context'), { recursive: true });
    writeFileSync(join(root, 'docs/context/preflight.md'), '| Tool | Check |\n|---|---|\n| node | `node --version` |\n');
    const tried = sh(root, `${preflight} --result 'Permission prompts=works'`);
    expect(tried.stdout, tried.stderr).toContain('Preflight: ');
    const afterClaim = JSON.parse(claim(root, 'lead-1').stdout).next;
    expect(tried.stdout).toContain(`The worker's first command: ${afterClaim}\n`);
    expect(afterClaim).toBe(`node .joycraft/runtime/dispatch-start.mjs --queue ${queuePath} --spec 1 --role implementer --coordinator-session lead-1`);
    const started = sh(root, afterClaim);
    expect(started.status, started.stderr).toBe(0);
    const startup = JSON.parse(started.stdout);
    expect(startup).toMatchObject({ ready: true, next: `node .joycraft/runtime/completion.mjs submit --queue ${queuePath} --spec 1` });
    // The short form leaves out the bookkeeping that --json prints.
    expect(startup.hooks).toBeUndefined();
    const submitted = sh(root, startup.next);
    expect(submitted.status, submitted.stderr).toBe(0);
    const submit = JSON.parse(submitted.stdout);
    expect(submit).toMatchObject({ ready: true, status: 'in-review', next: `node .joycraft/runtime/dispatch-start.mjs --queue ${queuePath} --spec 1 --role reviewer --coordinator-session lead-1` });
    const reviewer = sh(root, submit.next);
    expect(reviewer.status, reviewer.stderr).toBe(0);
    const review = JSON.parse(reviewer.stdout);
    expect(review.next).toBe(review.commands.checkReport);
    // A PASS report from the same session, finalized with the launch-result agent ID.
    expect(node(root, 'completion.mjs', ['snapshot', '--queue', queuePath, '--spec', '1', '--out', '.joycraft/local/subject.json']).status).toBe(0);
    const subject = JSON.parse(readFileSync(join(root, '.joycraft/local/subject.json'), 'utf8'));
    const receipt = 'ok\njoycraft-evidence: ' + JSON.stringify({ argv: ['node', 'tests/a.mjs'], exitCode: 0, timedOut: false, revision: subject.implementationRevision }) + '\n';
    put(join(root, '.joycraft/local/receipt.log'), receipt);
    put(join(root, reportPath), JSON.stringify({ schemaVersion: 1, subject, implementerSessionId: 'lead-1', implementerActor: { host: 'claude', sessionId: 'lead-1' },
      reviewer: { sessionId: 'lead-1', actor: { host: 'claude', sessionId: 'lead-1' }, independent: true, scopeReviewed: true },
      verdict: 'PASS', unresolved: [], createdAt: new Date().toISOString(),
      flows: [{ id: 'flow-1', subjectIdentity: subject.identity, representativeInput: 'the fixture', expected: 'the tests pass', limits: ['fixture only'], criteria: ['spec-1-1'],
        observations: [{ kind: 'runtime', method: 'test', result: 'PASS', actual: 'they ran', receipts: [{ path: '.joycraft/local/receipt.log', sha256: sha(receipt) }], command: { argv: ['node', 'tests/a.mjs'], exitCode: 0 } }] }] }, null, 2));
    const finalized = node(root, 'completion.mjs', ['finalize-review', '--queue', queuePath, '--spec', '1', '--report', reportPath, '--reviewer-agent', 'agent-7']);
    expect(finalized.status, finalized.stderr).toBe(0);
    const final = JSON.parse(finalized.stdout);
    expect(final).toMatchObject({ ready: true, status: 'done', next: `node .joycraft/runtime/status.mjs --queue ${queuePath}` });
    expect(final.acceptedReport).toBeUndefined();
    const status = sh(root, final.next);
    expect(status.status, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout).features[0].next).toBe(final.next);
    // --json still prints the full result, with next added.
    const full = node(root, 'completion.mjs', ['finalize-review', '--queue', queuePath, '--spec', '1', '--report', reportPath, '--json']);
    expect(JSON.parse(full.stdout)).toMatchObject({ status: 'done', unchanged: true, acceptedReport: { path: reportPath }, next: final.next });
  }, 60_000);

  it('[AC:sl3-04-changed] submit lists a changed file the inputs do not name and exits 0; reviewer startup notes it as scope', () => {
    const { root } = fixture({ focused: 'node {files}', checks: ['tests/a.mjs'] });
    expect(claim(root, 'lead-1').status).toBe(0);
    put(join(root, 'src/a.ts'), 'export const a = 2;\n');
    put(join(root, 'src/stray.ts'), 'export const stray = 1;\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'work');
    const submitted = node(root, 'completion.mjs', ['submit', '--queue', queuePath, '--spec', '1']);
    expect(submitted.status, submitted.stderr).toBe(0);
    const { changed } = JSON.parse(submitted.stdout);
    expect(changed).toContain('src/stray.ts');
    expect(changed).toContain('src/a.ts');
    const reviewer = node(root, 'dispatch-start.mjs', ['--queue', queuePath, '--spec', '1', '--role', 'reviewer', '--coordinator-session', 'lead-1']);
    expect(reviewer.status, reviewer.stderr).toBe(0);
    const { scope } = JSON.parse(reviewer.stdout);
    expect(scope.diff).toBe(`git diff ${lease(root).baseRevision}`);
    expect(scope.outside).toContain('src/stray.ts');
    expect(scope.outside).not.toContain('src/a.ts');
  }, 60_000);
});
