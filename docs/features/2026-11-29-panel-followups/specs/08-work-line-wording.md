---
id: 8
status: in-review
---
# The small-job answer, skip and look sentences keep their full meaning

Parent: [brief](../brief.md), section `look-scope`. Follow-ups f1, f2 and f3 of spec 2's review.

## acceptance

- Wording: in the managed Work line (`payload/.joycraft/runtime/wiring.mjs`) the skip example says "a flag with no output change" (not "a CLI flag"); the first answer sentence names the screen as well as the output and says "each repeated item there"; the reasons sentence says "Every other statement there"; the look bullet says "read the renders yourself" when there is no separate agent. The Work line stays at or under 480 words, and the three sentences shortened to pay for it keep their rules (each line names a state or input, its expected result and its check; an outside source is tested through its caller with the network stubbed, for a good and a failed reply; no page for this brief, build and check each line). This repository's `AGENTS.md` block matches. Check: `tests/text-small-job.test.ts` `[AC:spec-8-1]`.

## Test changes

- `tests/text-small-job.test.ts` class 1: the acceptance bullet states the new phrases; the pinned phrases change to them.

## Not covered

Anything in the brief's Scope and limits. The brief template's answer wording (a feature brief has no Look).

## Implementation and verification scope

- Files: `payload/.joycraft/runtime/wiring.mjs`, `AGENTS.md`, `tests/text-small-job.test.ts`. Run `node scripts/pin-payload.mjs`, `pnpm build` and `node dist/cli.js update . --yes` after the edit.
