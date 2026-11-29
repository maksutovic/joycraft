---
id: 6
status: in-review
---
# The reviewer runs at the effort a measured sweep supports

Parent: [brief](../brief.md), section `effort-sweep`.

## acceptance

- Sweep: the coordinator runs the real benchmark (subjects in `docs/context/institutional-knowledge.md`) at reviewer effort low, medium and high on the current reviewer text, 3 reps each, same subjects and model, and records per-group results, cost and time in `docs/research/2026-11-29-reviewer-effort-sweep.md`, with the rule written in that file before the first run: pick the lowest effort whose every judged group is inside medium's range and whose cost is lower; if the levels do not separate, say so and keep the file unchanged. Check: `tests/text-reviewer-effort.test.ts` `[AC:spec-6-1]`.
- Pin: `payload/.claude/agents/joycraft-reviewer.md` sets the effort the record supports, using the frontmatter key Claude Code reads for subagent effort (the record names the key and how it was confirmed), or stays unchanged when the record says so. Check: `tests/text-reviewer-effort.test.ts` `[AC:spec-6-2]`.
- Record: `scripts/trial/reviewer-bench.json` is re-recorded with spec 5's two-arm rule for the final reviewer text, and `tests/trial-reviewer-bench.test.ts` [AC:sl3-07-bench-current] passes. Check: `tests/text-reviewer-effort.test.ts` `[AC:spec-6-3]`.

## Test changes

- `tests/text-reviewer-effort.test.ts` class 1: new file (reads the record and the agent file and checks they agree).

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- The bench passes `--effort` to the `claude -p` session; check whether a reviewer agent file's effort key overrides it, so the sweep varies the effort the reviewer actually runs at. Owner: no budget cap; spend what getting it right needs.
- Files: `payload/.claude/agents/joycraft-reviewer.md`, `scripts/trial/reviewer-bench.json`, `docs/research/2026-11-29-reviewer-effort-sweep.md`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/text-reviewer-effort.test.ts`, `tests/trial-reviewer-bench.test.ts`. Run the recorded gate once, before review.
