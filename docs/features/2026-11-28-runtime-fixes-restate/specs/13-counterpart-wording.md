---
id: 13
status: in-review
---
# The implementer names a counterpart instead of editing the queue

Parent: [brief](../brief.md), section `worker-start`. Follow-up `f-counterpart-queue` of spec 7's round-2 review.

## acceptance

- Wording: `payload/.claude/agents/joycraft-implementer.md` says "For a change across state, data or producer/consumer boundaries, inspect the counterpart code; name it in your final message." and no longer tells the worker to add it to the verification inputs (the queue file it must not open). Check: `tests/text-worker-start.test.ts` `[AC:spec-13-1]`.
- Cap: the every-spec total stays at or below 12,192 words. Check: `tests/text-worker-start.test.ts` `[AC:spec-13-1]` with `tests/text-worker-commands.test.ts` unchanged and passing.

## Test changes

- `tests/text-worker-start.test.ts` class 1: acceptance bullet 1 states the new sentence; the old `[AC:spec-7-3]` "Kept" entry for the counterpart line changes to it.

## Not covered

Anything in the brief's Scope and limits. Who adds the input: the coordinator, as implement and dispatch.md already say.

## Implementation and verification scope

- Files: `payload/.claude/agents/joycraft-implementer.md`, `tests/text-worker-start.test.ts`. Run `node scripts/pin-payload.mjs` after the edit.
