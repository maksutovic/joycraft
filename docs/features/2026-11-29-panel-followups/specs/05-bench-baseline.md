---
id: 5
status: in-review
---
# The benchmark keeps a reviewer-text change only when it beats main's own noise

Parent: [brief](../brief.md), section `bench`.

## acceptance

- Baseline arm: by default a run also reviews the same subjects with main's reviewer text (`--baseline <ref>`, default `origin/main`, read with `git show <ref>:<path>` for each REVIEWER_FILES entry into the run folder), and both arms run `--reps` times (default 3) on r6, controls and vacuous. Replay runs once per arm and is reported, not judged. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-5-1]`.
- Rule: the verdict replaces BAR: spread = max − min of the baseline arm's per-rep counts per group; PASS when, in every judged group, the candidate's mean is not below the baseline's mean by more than the spread (controls: false positives not above baseline by more than the spread); the output names a group where the candidate exceeds baseline by more than the spread as a gain. `reviewer-bench.json` records both arms per group, `baselineRef`, `baselineSha256`, `reps` and the verdict. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-5-2]`.
- Same text: when the candidate text hash equals the baseline's, the run says so and runs one arm. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-5-3]`.
- Tests stub every model call and cover PASS, FAIL and gain. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-5-4]`.

## Test changes

- `tests/trial-reviewer-bench.test.ts` class 1: acceptance bullets state the new rule; an assertion that pins the old BAR changes to it.

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- Settled: decision `baseline-arm` = `default`. Keep `--only`, `--budget-usd` (no default cap is required by the owner: keep the flag, raise its default so a full two-arm run is not stopped early, and say the value), `--effort`, `--model`. Do not run the real bench.
- Files: `scripts/trial/reviewer-bench.mjs`, `scripts/trial/reviewer-bench.json`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/trial-reviewer-bench.test.ts`. Run the recorded gate once, before review.
