---
id: 1
status: in-review
---
# Outcome

Setup proposes only promises that add a check before the PR. Parent:
[brief](../brief.md), goal `setup-proposal`; `setup-proposal` = `narrow`.
Evidence: docs/research/2026-11-29-promises-trial.md (5 of 6 proposals repeated
CI; 1 was never run and failed on a clean checkout).

## acceptance

- The setup bullet proposes a promise only for a guarantee the project states,
  or CI checks, that the recorded test gate (`tests.gate`) does not cover. A
  check already inside the gate is not proposed. Check:
  `tests/promises-page-text.test.ts` "[AC:spec-2-2]" updated to the new sentence.
- The bullet says to run each command on the current checkout before proposing
  it, and to drop one that fails or needs local env or gitignored files. Check:
  same test.
- With none left, setup proposes none and says nothing about promises. Check:
  same test.
- `knowledge.md` says a promise command must pass on a clean checkout with no
  local env files. Check: same file, "promise commands need no local env".

## Test changes

- `tests/promises-page-text.test.ts` class 1: acceptance bullets 1-3 state the
  new setup sentence (replaces the spec-2-2 assertions of the 1.13.0 feature);
  bullet 4 adds one test.

## Not covered

- Judging whether a stated guarantee matters; the person says yes or no.

## Implementation and verification scope

- `payload/.joycraft/references/setup.md` (Propose, Promises bullet),
  `payload/.joycraft/references/knowledge.md` (promise paragraph),
  CHANGELOG.md 1.13.0 entry. Re-pin and update the install. Word caps apply.
