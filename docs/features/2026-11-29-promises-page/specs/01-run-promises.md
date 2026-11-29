---
id: 1
status: in-review
---
# Outcome

`cleanup.mjs tidy` runs each promise on `<paths.context>/promises.md` and reports
a broken one as a finding at its row. Parent: [brief](../brief.md), goal
`run-promises`. `source` = `page` (settled). `run-where` = `hold` (settled in chat: "Hold the PR, ask").

## acceptance

- A promises page whose table rows all have passing commands adds no finding to
  tidy. Check: `tests/runtime-cleanup-promises.test.ts` "passing promises add
  nothing", a temp project with two `true`-style rows.
- A row whose command exits non-zero gives exactly one finding: `check:
  'promise'`, `path` the page, `line` the row's line, `detail` `Promise broke:
  <promise> (<command> exit <n>)`, `fixable: false`. Check: same file, "broken
  promise points at its row", a row running `exit 3`.
- A command not found, or past 120 s, goes to `skipped` with the promise text,
  never to `findings`. Check: same file, "missing tool is skipped", a row
  naming a command that does not exist; the timeout case with a 1 s test
  override.
- Commands run from the project root through the same runner as
  `customChecks`. Check: same file, a row that reads a root-relative file.
- With no promises page, tidy output is byte-identical to today. Check: same
  file, "no page, no change", compared with a run on a project without the page.
- Start advice (`quick`) and the plain `cleanup.mjs` report run no promise
  command. Check: same file, a row that writes a marker file; the marker is
  absent after both.
- A row whose Check cell has no backticked command is one finding `Promise has
  no command`, at its row. Check: same file.
- At session end, a `promise` finding stops session end before the push: it
  reports the broken promise and asks the person to fix it in one more spec,
  open the PR anyway, or remove the promise. With no `promise` finding,
  session end pushes as today. Check: `tests/promises-page-text.test.ts`
  "session end holds the push on a broken promise" (skill text).
- `cleanup.mjs --checks` lists `promise` with its kind. Check:
  `tests/runtime-cleanup-checks.test.ts`.

## Test changes

- `tests/runtime-cleanup-promises.test.ts` class 1: new file; every acceptance bullet above.
- `tests/runtime-cleanup-checks.test.ts` class 1: acceptance bullet 9 adds the `promise` row.
- `tests/promises-page-text.test.ts` class 1: new file; acceptance bullet 8 (session-end hold text).

## Not covered

- Which promises a project keeps: the project's own content.
- A per-spec gate: promises run once per queue, after the last spec.

## Implementation and verification scope

- `payload/.joycraft/runtime/cleanup.mjs`: parse the table (first table under the
  page's heading whose header is `Promise | Check | Why`), reuse the
  `customChecks` runner and skip logic, add `promise` to the check list, call it
  in `tidyReport` only when `!quick`. Context-page findings sort first already.
- `payload/.joycraft/references/cleanup.md`: one row for the `promise` check.
- `payload/.agents/skills/joycraft-session-end/SKILL.md` ("One push") and the
  matching step in `payload/.joycraft/runtime/close.mjs` output: the hold.
- Run `node scripts/pin-payload.mjs` after the payload edit; installed copy
  updates via `pnpm build && node dist/cli.js update . --yes`.
- CHANGELOG entry (product path).
