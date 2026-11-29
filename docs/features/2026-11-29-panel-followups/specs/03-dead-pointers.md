---
id: 3
status: in-review
---
# No text tells an agent to reuse model or effort choices nothing records; the Execution Profile block is gone

Parent: [brief](../brief.md), section `dead-pointers`.

## acceptance

- Skills: the entry skill no longer tells the agent to reuse "model, effort, role, concurrency, and verification choices" from preferences; `references/setup.md` no longer says the same; `joycraft-verify/SKILL.md` no longer names a "project-selected reviewer model". Any rule in those sentences that something does record (question style, inspecting the host) stays. Check: `tests/text-dead-pointers.test.ts` `[AC:spec-3-1]`.
- Repo: this repository's `AGENTS.md` has no `## Execution Profile` section and no `joycraft:execution-profile` markers (decision `execution-profile` = `delete`), and no test or script expects them. Check: `tests/text-dead-pointers.test.ts` `[AC:spec-3-2]`.
- No pointer: no file under `payload/` mentions an execution profile or tells an agent to reuse a recorded effort. Check: `tests/text-dead-pointers.test.ts` `[AC:spec-3-3]`.

## Test changes

- `tests/text-dead-pointers.test.ts` class 1: new file. If `tests/trial-reviewer-bench.test.ts` slices AGENTS.md on the execution-profile marker, it is class 1 too (acceptance bullet 2).

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- Settled: decision `execution-profile` = `delete`. `joycraft-verify/SKILL.md` is a reviewer-bench input: its hash changes, so `tests/trial-reviewer-bench.test.ts` [AC:sl3-07-bench-current] will need a fresh record; that record is made by spec 6, so mark the gate failure on that one pinned hash as expected in your final message, do not re-record here.
- Files: `payload/.agents/skills/joycraft-entry/SKILL.md`, `payload/.joycraft/references/setup.md`, `payload/.agents/skills/joycraft-verify/SKILL.md`, `AGENTS.md`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/text-dead-pointers.test.ts`. Run the recorded gate once, before review.
