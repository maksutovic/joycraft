---
id: 9
status: in-review
---
# The benchmark is blind, tolerates main's own sampling noise, and records only real comparisons

Parent: [brief](../brief.md), section `bench`. Follow-ups f1–f7 of spec 5's review (`specs/review-5.report.json`); settled: decision `baseline-arm` = `default`.

## acceptance

- Blind: no review process can learn its arm or read any score or answer key. No arm name in its environment, arguments, prompt or working folder, and every scorer prompt and score file sits outside every folder a review process can read (`--add-dir`, its cwd and their parents' bench folders). Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-9-1]`.
- Tolerance: a group's tolerance is not below a floor that reflects sampling noise when main's runs happen to agree. The floor is written as a named constant with its reason in a comment (for example one subject for r6 and controls, and one vacuous review per run). Under stubbed runs where both arms draw from the same per-subject rates, an equal text fails at most 10% of 200 seeded simulated runs, and a text whose vacuous rate drops from 0.8 to 0.5 fails at least 80%. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-9-2]`.
- Hash and same text: `textSha256` hashes each reviewer file's name and length with its bytes, so moving text between files changes it. A run whose arms have equal text records verdict `same-text`, not `PASS`, and `--record` refuses it. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-9-3]`.
- Records: `--record` refuses a non-joycraft reviewer run (also through `--from`) and refuses `--reps` below 2. A review that exits 0 with no parseable result makes the run incomplete (exit 3), never a clean control. Check: `tests/trial-reviewer-bench.test.ts` `[AC:spec-9-4]`.

## Test changes

- `tests/trial-reviewer-bench.test.ts` class 1: the acceptance bullets state the new behavior. An assertion that pinned the old same-text PASS or the zero-spread rule changes to it.

## Not covered

Anything in the brief's Scope and limits. Running the real benchmark (spec 6).

## Implementation and verification scope

- Files: `scripts/trial/reviewer-bench.mjs`, `tests/trial-reviewer-bench.test.ts`, `docs/context/institutional-knowledge.md` (only if the run's cost or shape changes). The simulation in acceptance 2 is a test with a seeded random generator and stubbed model calls. Do not run the real benchmark.

## Decision needed

Review round 2 (`review-9-r2.report.json`) failed `spec-9-1` a second time: staged copy subjects keep `node_modules/.vitest-cache/_manifest-*.json`, which names the subjects folder (r2-f1), and with `--jobs` above 1 a thrown job leaves an empty run folder behind (r2-f2). Both are small and affect both arms alike. The same review found that bench calls inherit the shell's `CLAUDE_EFFORT` and session variables (r2-f6), which could override `--effort` in the sweep. Held for the owner: allow one more fix round, or accept with limits.

Owner, 2026-11-29, on the hold: "Yes, fix it" (one more fix round, including the inherited `CLAUDE_*` session variables).
