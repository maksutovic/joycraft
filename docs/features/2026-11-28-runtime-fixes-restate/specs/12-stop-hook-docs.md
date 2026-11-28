---
id: 12
status: in-review
---
# The gate docs and decision log describe the repeated-stop release

Parent: [brief](../brief.md), section `stop-hook`. Follow-up `f-stale-docs` of spec 4's review.

## acceptance

- Comment: the comment above the stop handling in `payload/.joycraft/runtime/gate.mjs` says that a repeated stop lets the agent stop when every remaining problem needs a person, and still blocks otherwise. Check: `tests/text-stop-hook-docs.test.ts` `[AC:spec-12-1]`.
- gates.md: `payload/.joycraft/references/gates.md` "The Stop hook" says that on a repeated stop where only a person can act (a pending-journal conflict, a missing or changed legacy decision file), the check exits 0 and Claude Code shows the problems to the user; every other problem still blocks. Check: `tests/text-stop-hook-docs.test.ts` `[AC:spec-12-1]`.
- Decision log: `docs/context/decision-log.md` has a 2026-11-28 row that names this narrow release and says it keeps the 2026-11-16 rejection of releasing a repeated stop with a false `done`. Check: `tests/text-stop-hook-docs.test.ts` `[AC:spec-12-1]`.

## Test changes

- `tests/text-stop-hook-docs.test.ts` class 1: new file.

## Not covered

Anything in the brief's Scope and limits. The CHANGELOG entry (spec 9).

## Implementation and verification scope

- Files: `payload/.joycraft/runtime/gate.mjs` (comment only), `payload/.joycraft/references/gates.md`, `docs/context/decision-log.md`, `tests/text-stop-hook-docs.test.ts`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; check `tests/payload-guard.test.ts` word caps.
