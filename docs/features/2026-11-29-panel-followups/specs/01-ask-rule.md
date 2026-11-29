---
id: 1
status: in-review
---
# The always-loaded ask rule matches the chat yes/no exception

Parent: [brief](../brief.md), section `ask-rule`.

## acceptance

- Managed line: the second managed line in `payload/.joycraft/runtime/wiring.mjs` says that a choice between options goes through the decision artifact and that one quick yes/no or an open question with no options stays in chat; it no longer says "answer or approve anything only through". The page rule (engine pages, never your own HTML, documents as `--doc` pages) is unchanged. Check: `tests/text-ask-rule.test.ts` `[AC:spec-1-1]`.
- One copy: `references/workflow.md`, `references/setup.md` (both places) and the entry skill no longer restate the exception in their own words; each either drops the sentence (the managed line now carries it) or uses the managed line's exact words. Check: `tests/text-ask-rule.test.ts` `[AC:spec-1-2]`.
- Pins: `tests/install-v1.test.ts` and `tests/runtime-trust-sentence.test.ts` hold the new line (class 1). Check: `tests/text-ask-rule.test.ts` `[AC:spec-1-3]`.

## Test changes

- `tests/text-ask-rule.test.ts` class 1: new file. `tests/install-v1.test.ts` and `tests/runtime-trust-sentence.test.ts` class 1: acceptance bullet 1 states the new managed line.

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- The managed line is rewritten into every user project by `update` (that is intended). Keep the managed block's total inside any cap a test pins (search `tests/` for managedBlock word caps).
- Files: `payload/.joycraft/runtime/wiring.mjs`, `payload/.joycraft/references/workflow.md`, `payload/.joycraft/references/setup.md`, `payload/.agents/skills/joycraft-entry/SKILL.md`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/text-ask-rule.test.ts`, `tests/install-v1.test.ts`, `tests/runtime-trust-sentence.test.ts`. Run the recorded gate once, before review.
