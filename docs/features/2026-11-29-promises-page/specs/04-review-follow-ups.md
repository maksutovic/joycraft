---
id: 4
status: in-review
---
# Outcome

Fix two follow-ups from the spec 3 review (`review-3.report.json` f2, f3).
Parent: [brief](../brief.md), goals `run-promises` and `dogfood-page`.

## acceptance

- tidy's `new-doc` check skips an added Markdown page that an entry file
  (`AGENTS.md` or `CLAUDE.md`) names in backticks or links; an added page no
  entry file names still counts. Check: `tests/runtime-cleanup-tidy.test.ts`
  "new-doc skips a page the map names".
- The example row in `payload/.joycraft/references/knowledge.md` and the row in
  `docs/context/promises.md` say why with the fact `cleanup.mjs` records: Codex
  stops reading AGENTS.md at 32,768 bytes. No file says Codex "drops" it.
  Check: `tests/promises-page-text.test.ts` "the 32 KB promise names the Codex
  read limit".

## Test changes

- `tests/runtime-cleanup-tidy.test.ts` class 1: acceptance bullet 1 adds one test.
- `tests/promises-page-text.test.ts` class 1: acceptance bullet 2 adds one test.

## Not covered

- Other `new-doc` cases (unmapped new pages still count).

## Implementation and verification scope

- `payload/.joycraft/runtime/cleanup.mjs` (`rangeFindings`), `payload/.joycraft/references/knowledge.md`,
  `docs/context/promises.md`, CHANGELOG.md. Re-pin and update the install.
