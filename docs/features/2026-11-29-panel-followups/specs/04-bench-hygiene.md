---
id: 4
status: in-review
---
# The benchmark records what it ran and where its subjects live

Parent: [brief](../brief.md), section `bench`.

## acceptance

- Comment: `scripts/trial/reviewer-bench.mjs` no longer says the pass bar was "written before any run"; it says the bar was set and changed after runs (5de27d6, 06c422e) and is replaced by spec 5. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-4-1]`.
- Record: `reviewer-bench.json` written by `--record` holds `model`, `scorerSha256` (sha256 of the scorer prompt file in the subjects folder) and `attempts` (records of this text hash, counting FAILs), beside the existing fields; a FAIL is recorded too. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-4-2]`.
- Subjects: `docs/context/institutional-knowledge.md` says where the maintainer's subjects folder is and what it holds, and the Reviewer benchmark row in `AGENTS.md` points there; `reviewer-bench.mjs` itself still holds no home path (existing test). Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-4-3]`.

## Test changes

- `tests/trial-reviewer-bench.test.ts` class 1: acceptance bullets 1-2 add checks; model calls stay stubbed as the file does today.

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- The maintainer's subjects folder is `/Users/compiler/Developer/ride-trial/loop/checks` (found in an earlier session; it holds bench/, control/, r6/, replay/ ...). Write it in the context page, not in the script. Do not run the real bench (it spends money); test with the existing stubs.
- Files: `scripts/trial/reviewer-bench.mjs`, `docs/context/institutional-knowledge.md`, `AGENTS.md`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/trial-reviewer-bench.test.ts`. Run the recorded gate once, before review.
