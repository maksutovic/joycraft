---
id: 2
status: in-review
---
# Outcome

Joycraft documents the promises page and setup proposes one with real rows.
Parent: [brief](../brief.md), goal `promises-page`. `offer` =
`close-and-setup` (settled on the page). Depends on spec 1.

## acceptance

- `payload/.joycraft/references/knowledge.md` routes "a standing guarantee about
  the product and the command that checks it" to `<paths.context>/promises.md`,
  with the table format and one example row. Check:
  `tests/promises-page-text.test.ts` "knowledge routes promises".
- Setup's Propose step has one sentence: propose up to three promises the
  project already keeps (a CI check, a size budget, a documented guarantee),
  each with its command; write the page and its map row only on a yes; propose
  none when nothing qualifies. Check: same file, "setup offers promises in one
  sentence".
- At feature close, for each brief Done when line that sets a level that
  should keep holding, session end proposes one promise row with its command
  and the measured value, and writes it only on a yes. A feature with no such
  line gets no question. Check: same file, "close proposes a promise from a
  level-setting goal" (skill text names the rule and the no-question case).
- The map row's read-when is "Changing anything a promise covers, or adding a
  promise". Check: same file.
- The reviewer agent text is unchanged: it already reads matched map pages.
  Check: same file asserts `joycraft-reviewer.md` has no promise wording.
- A fresh `init` on a temp project creates no promises page. Check:
  `tests/promises-page-text.test.ts` "init writes no page".

## Test changes

- `tests/promises-page-text.test.ts` class 1: spec 1 creates it; this spec adds acceptance bullets 1–6.

## Not covered

- Agents inventing promises the project does not already keep.

## Implementation and verification scope

- `payload/.joycraft/references/knowledge.md`, `payload/.joycraft/references/setup.md`,
  `payload/.agents/skills/joycraft-session-end/SKILL.md` (close proposal),
  optional template `payload/.joycraft/templates/promises.md`.
- No reviewer or verify-skill change, so no reviewer benchmark run.
- `node scripts/pin-payload.mjs`; CHANGELOG entry.
