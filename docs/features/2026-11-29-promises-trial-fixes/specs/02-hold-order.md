---
id: 2
status: in-review
---
# Outcome

A broken promise at feature close stops `close.mjs` before the archive and
exits 3. Parent: [brief](../brief.md), goal `hold-order`; `hold-order` =
`check-first`. Evidence: trial B (exit 0 on a hold; archived before the hold).

## acceptance

- `close.mjs --feature` runs the promises before the archive step. With a
  broken promise it still writes records and the tidy step as today, does not
  archive or make the archive commit, prints the `Hold the push:` line per
  broken row, and exits 3. The feature folder stays under `paths.features`.
  Check: `tests/runtime-close-feature.test.ts` "[AC:spec-1-8]" updated: exit 3,
  folder not moved, no `docs: archive` commit, one run of the promise.
- `--accept-promise <page>:<line>` (repeatable) lets close continue past that
  broken row: it archives and exits 0, and prints a note naming each accepted
  row. A broken row not accepted still holds. Check: same file, "accepted
  promise archives".
- With every promise passing, or no promises page, close behaves as today and
  exits 0. Check: existing tests in the same file stay green.
- The session-end skill's hold question lists: fix it in one more spec, change
  the promise to the new behaviour, open the PR anyway, or remove the promise;
  after the answer, run `close.mjs --feature` again (with `--accept-promise`
  for "open anyway"). Check: `tests/promises-page-text.test.ts` "[AC:spec-1-8]"
  updated.
- The usage line of `close.mjs` names `--accept-promise`. Check:
  `tests/runtime-close-feature.test.ts`.

## Test changes

- `tests/runtime-close-feature.test.ts` class 1: bullet 1 changes the spec-1-8
  close test to the new value (exit 3, no archive); bullets 2 and 5 add tests.
- `tests/promises-page-text.test.ts` class 1: bullet 4 states the new question.

## Not covered

- Unattended runners that ignore the exit code.

## Implementation and verification scope

- `payload/.joycraft/runtime/close.mjs`, `payload/.agents/skills/joycraft-session-end/SKILL.md`
  ("One push"; word cap 1,113), CHANGELOG.md 1.13.0 entry. Re-pin, build, update.
