import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Spec: docs/features/2026-11-21-test-release/specs/23-worker-commands-text.md
const root = join(__dirname, '..');
const raw = (...parts: string[]) => readFileSync(join(root, 'payload', ...parts), 'utf8');
const read = (...parts: string[]) => raw(...parts).replace(/\s+/g, ' ');
const agents = {
  implementer: read('.claude', 'agents', 'joycraft-implementer.md'),
  reviewer: read('.claude', 'agents', 'joycraft-reviewer.md'),
};
const dispatch = read('.joycraft', 'references', 'dispatch.md');
const setup = read('.joycraft', 'references', 'setup.md');
const evidence = join(root, 'payload', '.joycraft', 'runtime', 'evidence.mjs');

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** A Git project that ignores .joycraft/local/ and keeps a worker variable in the machine-local env map. */
function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jc-worker-commands-')));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, '.gitignore'), '.joycraft/local/\n');
  git('add', '-A'); git('commit', '-q', '-m', 'init');
  mkdirSync(join(dir, '.joycraft', 'local'), { recursive: true });
  writeFileSync(join(dir, '.joycraft', 'local', 'evidence-env.json'), '{"RUNNER_MAX_WORKERS": "3"}\n');
  return dir;
}

describe('worker commands text', () => {
  it('[AC:spec-23-1] both agent files and dispatch.md name heredoc, source and cd out as forbidden and point to the printed commands', () => {
    for (const text of Object.values(agents)) {
      expect(text).toContain("never `&&`, `;`, `|`, `$(git …)`, a heredoc, `source` or `cd` out of the root, which worktree isolation refuses. Paste the startup output's `commands`.");
    }
    expect(dispatch).toContain("or use `$(git …)`, a heredoc, `source` or `cd` out of the root; a worktree-isolated host refuses these. Paste the startup output's `commands`.");
  });

  it('[AC:spec-23-2] attended setup sends a runner worker variable to the machine-local evidence-env.json, which evidence applies', () => {
    expect(setup).toContain("When the runner config cannot hold a worker cap, put the runner's worker variable in the machine-local `.joycraft/local/evidence-env.json`, which `evidence.mjs` applies to every run, never in a tracked file.");
    const dir = fixture();
    const receipt = '.joycraft/local/receipt.log';
    const run = spawnSync(process.execPath, [evidence, 'run', '--receipt', receipt, '--', process.execPath, '-e', 'console.log("workers=" + process.env.RUNNER_MAX_WORKERS)'], { cwd: dir, encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(readFileSync(join(dir, receipt), 'utf8')).toContain('workers=3');
  });
});

// Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/02-one-worker-home.md
describe('one worker home (1.9.3)', () => {
  const implement = read('.agents', 'skills', 'joycraft-implement', 'SKILL.md');
  const worktrees = read('.joycraft', 'references', 'worktrees.md');

  it('[AC:spec-2-1] parallel workers get a worktrees.mjs tree on every host and never the host isolation as well', () => {
    expect(implement).toContain('own tree and build/cache state, on every host:');
    // [AC:spec-3-1] 1.9.4 adds the agent-type frontmatter to this sentence.
    expect(implement).toContain('Launch its worker without host worktree isolation (Claude Code: no Agent `isolation`, an agent type without `isolation` frontmatter), naming the printed `workerRoot`.');
    expect(implement).not.toContain('when the host has no native worktree isolation');
    expect(worktrees).toContain('`worktrees.mjs` is the one home for worker trees on every host:');
    expect(worktrees).toContain('Never use both:');
    for (const gone of ['isolation: "worktree"', 'worktree.baseRef', '.worktreeinclude', 'WorktreeCreate']) expect(worktrees).not.toContain(gone);
    expect(dispatch).not.toContain('auto-created worktree');
    expect(dispatch).toContain("A parallel spec's startup reads `--coordinator`, `--parallel` and `--access` from its `worktrees.mjs` record or the lease; pass them only to override.");
  });

  it('[AC:spec-2-2] the implementer runs each command in a named worker root with one cd prefix', () => {
    expect(agents.implementer).toContain("When the task names a worker root that is not your shell's folder, run each command as `cd <worker-root> && <one command>`: no worktree isolation is active, so this is the one allowed compound form.");
    expect(agents.implementer).toContain("which worktree isolation refuses. Paste the startup output's `commands`.");
  });

  it('[AC:spec-2-3] each stage update is said once, not again after the dispatch', () => {
    expect(implement).toContain('Give each concise stage update once; never repeat pre-dispatch text after the dispatch.');
  });
});

// Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/04-reviewer-start.md
describe('reviewer start text (1.9.3)', () => {
  it('[AC:spec-4-3] [AC:sl2-06c-text] the reviewer gets the start command, --help, the worker-root cd form, and the coordinator binds its agent ID at finish', () => {
    expect(agents.reviewer).toContain('run `node .joycraft/runtime/dispatch-start.mjs --queue <queue> --spec <id> --role reviewer` from your worker root, adding `--coordinator-session <id>` when the task names one. `--help` lists the defaults.');
    expect(agents.reviewer).toContain("When the task names a worker root that is not your shell's folder, run each command as `cd <worker-root> && <one command>`.");
    expect(dispatch).toContain('A Claude Code child cannot see its own agent ID. A reviewer child starts without it, writes `reviewer.actor` without `agentId` and returns the report path. The coordinator passes the launch-result ID as `--reviewer-agent <id>` to `finalize-review` for a PASS, else to `bind-reviewer` before any owner decision or waiver.');
  });
});

// Spec: docs/archive/2026-11-22-fixes-1-9-4/feature/specs/03-field-text.md
describe('field follow-up text (1.9.4)', () => {
  const implement = read('.agents', 'skills', 'joycraft-implement', 'SKILL.md');
  const completionRef = read('.joycraft', 'references', 'completion.md');
  const update = read('.joycraft', 'references', 'update.md');

  it('[AC:spec-3-1] the implement skill names the agent-type frontmatter, the focused rerun after an integration edit, and reopen', () => {
    expect(implement).toContain('an agent type without `isolation` frontmatter');
    expect(implement).toContain('In `checkpoint`, commit each finished spec, integrate it, rerun its focused tests after any integration edit, and review the integrated bytes before continuing.');
    expect(implement).toContain("When `submit` warns of a done spec's changed input, finish the queue, then run its printed `completion.mjs reopen` once and review it again.");
  });

  it('[AC:spec-3-2] completion, dispatch and update references describe reopen, the report path and when to update', () => {
    expect(completionRef).toContain('node .joycraft/runtime/completion.mjs reopen --queue <queue-path> --spec <id> --reason <text>');
    expect(completionRef).toContain("`reopen` moves such a spec back to `in-review`, keeps the old report in `reopened`, and restarts its review round count.");
    expect(dispatch).toContain('Each reviewer startup gets a new report path, which wins over any project naming rule.');
    expect(update).toContain('Update only between specs, while no implementer or reviewer runs; finish or park the work in progress first.');
  });
});

// Spec: .joycraft/local/loop/iter2/chair.md, sl2-06 part b (reviewer reading).
describe('reviewer reading (sl2-06b)', () => {
  it('[AC:sl2-06b-reading] the reviewer reads AGENTS.md, the matching map pages and the verify skill only, and skips the update check', () => {
    const text = agents.reviewer;
    expect(text).toContain('Read `AGENTS.md` (or `CLAUDE.md`), each page whose context-map row matches the spec, and `.claude/skills/joycraft-verify/SKILL.md`. Skip the update check. Open another reference only when a command refuses or a step below names it.');
    for (const gone of ['references/completion.md', 'contracts/types.d.ts', 'references/dispatch.md']) expect(agents.reviewer).not.toContain(gone);
  });
});

// Spec: .joycraft/local/loop/iter2/chair.md, sl2-06 part d (look before submit).
describe('look before submit (sl2-06d)', () => {
  it('[AC:sl2-06d-look] the implement skill runs the Look bullet before submit on a spec that changes what a user sees', () => {
    const implement = read('.agents', 'skills', 'joycraft-implement', 'SKILL.md');
    expect(implement).toContain('Before `submit` on a spec that changes what a user sees, run the Look bullet in `.joycraft/templates/recorded-job.md`. When the implementation is finished, set it `in-review`');
  });
});

// Spec: .joycraft/local/loop/iter4/spec-reviewer.md, sl3-07 (the reviewer probes,
// breaks a test and checks docs against code).
describe('reviewer checks (sl3-07)', () => {
  const verify = read('.agents', 'skills', 'joycraft-verify', 'SKILL.md');
  const words = (text: string) => text.split(/\s+/).filter(Boolean).length;

  it('[AC:sl3-07-probe] the verify skill probes one trusted input on the real surface', () => {
    expect(verify).toContain('name one input that a user or an outsider can change and the code trusts');
    expect(verify).toContain('Try it tampered on the real surface.');
  });

  it('[AC:sl3-07-can-fail] the verify skill reverts the change in the scratch copy and sees the test fail', () => {
    expect(verify).toContain('revert the change (or its key line) in the scratch copy and run its test. Record the red run. A test that stays green is `blocking`.');
  });

  it('[AC:sl3-07-docs] the verify skill checks changed doc lines against the code', () => {
    expect(verify).toContain('check each changed doc line that states behavior against the code it describes. A false line is `blocking`.');
  });

  it('[AC:sl3-07-reproduced] a reproduced defect blocks and is never a follow-up', () => {
    expect(verify).toContain('that you reproduced (command, exit status, what you saw). A reproduced defect is never a `follow-up`, with one exception: a security or data-loss problem outside the changed code is always a `follow-up`, never a `note`, with its danger in `summary`.');
    expect(verify).toContain("A defect inside a criterion's scope that a user would hit blocks the spec");
    expect(verify).not.toContain('A probe outside the named checks');
  });

  it('[AC:sl3-07-fix-round] the verify skill reads a fix diff for new defects', () => {
    expect(verify).toContain('read the fix diff for new defects, not only whether each open finding is closed.');
  });

  it('[AC:sl3-07-style] green tagged tests alone pass nothing, and style is skipped', () => {
    expect(verify).toContain('Skip style.');
    expect(verify).toContain('Green tagged tests alone pass no criterion.');
  });

  it('[AC:sl3-07-agent] the reviewer agent runs the four checks, blocks on reproduced defects and names no trace', () => {
    expect(agents.reviewer).toContain('Then run the four checks of the verify skill.');
    expect(agents.reviewer).toContain('defects it reproduced');
    expect(agents.reviewer).toContain('Read `AGENTS.md` (or `CLAUDE.md`), each page whose context-map row matches the spec, and `.claude/skills/joycraft-verify/SKILL.md`.');
    expect(agents.reviewer).not.toContain('trace');
    expect(verify).toContain('Report untraced criteria as findings');
  });

  it('[AC:sl3-07-words] the verify skill and the reviewer agent stay under their own caps', () => {
    expect(words(raw('.agents', 'skills', 'joycraft-verify', 'SKILL.md'))).toBeLessThanOrEqual(1367);
    expect(words(raw('.claude', 'agents', 'joycraft-reviewer.md'))).toBeLessThanOrEqual(347);
    // The every-spec files of tests/payload-guard.test.ts (which pins the list): this spec keeps their total at or below 12,192.
    const everySpec = ['.agents/skills/joycraft-implement/SKILL.md', '.agents/skills/joycraft-verify/SKILL.md', '.agents/skills/joycraft-decompose/SKILL.md',
      '.agents/skills/joycraft-testing/SKILL.md', '.claude/agents/joycraft-implementer.md', '.claude/agents/joycraft-reviewer.md',
      '.joycraft/references/testing.md', '.joycraft/references/workflow.md', '.joycraft/references/dispatch.md',
      '.joycraft/references/completion.md', '.joycraft/references/gates.md', '.joycraft/references/worktrees.md'];
    expect(everySpec.reduce((sum, path) => sum + words(raw(path)), 0)).toBeLessThanOrEqual(12192);
    const guard = readFileSync(join(root, 'tests', 'payload-guard.test.ts'), 'utf8');
    expect(guard).toContain('const FIELD_24_WORDS = 29919;');
    expect(guard).toContain('export const EVERY_SPEC_CAP = FIELD_24_WORDS - 17663;');
  });

  // Spec: docs/archive/2026-11-22-fixes-1-9-3/feature/specs/07-reviewer-cd-reason.md
  it('[AC:spec-7-1] dispatch.md gives the cd form with the reason the implementer agent gives', () => {
    const form = "When the task names a worker root that is not your shell's folder, run each command as `cd <worker-root> && <one command>`: no worktree isolation is active, so this is the one allowed compound form.";
    expect(agents.implementer).toContain(form);
    expect(dispatch).toContain(form);
  });
});
