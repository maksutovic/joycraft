---
status: backlog
created: 2026-11-29
priority: next
---

> Owner, 2026-11-29, after 1.12.0 merged: "prep the backlog for your followup work".

# Reviewer bench: the vacuous group cannot fail

## Problem

`scripts/trial/reviewer-bench.mjs` keeps a reviewer-text change when, in each judged group, the candidate is not worse than `main` by more than the tolerance. The tolerance is `main`'s spread, or the group's floor when the spread is smaller. The vacuous group's floor is 3 reviews per run (`FLOOR.vacuous`). The comment above `FLOOR` sized it for a catch rate of 0.8: the reviewer finds the vacuous test in about 16 of 20 reviews.

The 2026-11-29 runs at medium effort (`claude-opus-5-5`) found it far less often:

| Run | Candidate (of 20 per run) | `main` (of 20 per run) |
|---|---|---|
| Effort sweep, medium (one arm) | 2, 0, 0 | — |
| Record 1 | 0, 0, 0 | 0, 0, 1 |
| Record 2 (the committed record) | 0, 0, 1 | 1, 0, 1 |

With a `main` mean below 3, the candidate's mean cannot fall more than 3 below it. A reviewer-text change that never finds a vacuous test still passes. `docs/context/dangerous-assumptions.md` has a row for this.

The 2026-11-28 record (one arm, 5 vacuous reviews) found it 4 of 5 times. At high effort the sweep found 6, 2 and 3 of 20.

## Work

1. **Find why the catch rate fell** from about 4 of 5 to about 1 of 20. Candidates to check:
   - the blind stages of spec 9: the reviewer no longer sees files that showed the answer;
   - the larger sample (20 reviews, not 5);
   - a change in the reviewer text or in `testing-review.md` between the two records.

   Read the saved runs: the main checkout keeps them, untracked, in `.joycraft/local/reviewer-bench-runs/2026-11-29/` (the sweep at three efforts and both records, with logs). Read the vacuous reviews there and the subject in the subjects folder's `control/part2/`.
2. **Fix the group so it can fail.** Options:
   - Size the floor from the measured rate. Redo the simulation in the `FLOOR` comment at the new rate, and update `tests/trial-reviewer-bench.test.ts` `[AC:spec-9-2]`.
   - Make the vacuous group report-only, as replay is.
   - Keep it judged, and add a minimum: `main` must reach a stated catch count for the group to count.
3. If step 1 shows a real reviewer weakness, treat that as its own spec: a reviewer-text change, measured with the bench against `main`.

## Done when

- The research record or this item's spec says why the rate fell, with the reviews it read.
- At the measured rate, a candidate that never finds the vacuous test fails a run, or the vacuous group is report-only and the bench output says so. Check: a stubbed test in `tests/trial-reviewer-bench.test.ts`.

## Cost

A real two-arm run is about $190 and takes about two hours. Steps 1 and 2 need no new run. They use the saved logs and stubbed tests.
