---
id: 2
status: in-review
---
# The small-job Look and answer rules apply only to output a person reads

Parent: [brief](../brief.md), section `look-scope`.

## acceptance

- Condition: in the managed Work line (`wiring.mjs`), the "answers leave no gap" sentences and the Look bullet apply when the result shows a person an answer or a screen; the text says a small job that changes no output a person reads (a refactor, a CLI flag with no output change) skips the Look and writes `Look: not needed: <why>`. Check: `tests/text-small-job.test.ts` `[AC:spec-2-1]`.
- Close: `close.mjs <slug>` accepts a brief whose Look line is `Look: not needed: <reason>` (non-empty reason) without `--accept`, and still refuses a brief with no `Look:` line. Check: `tests/text-small-job.test.ts` `[AC:spec-2-2]`.
- Cap: the Work line stays inside its pinned word cap (`tests/text-small-job.test.ts`); the existing small-job tests pass, changed only where acceptance bullet 1 states new text. Check: `tests/text-small-job.test.ts` `[AC:spec-2-3]`.

## Test changes

- `tests/text-small-job.test.ts` class 1: acceptance bullet 1 states the condition (a pinned phrase may change). `tests/runtime-close.test.ts` class 1: bullet 2 adds the not-needed case.

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- `close.mjs` reads the Look line through `lookResult`; `wiring.mjs:29-30` holds the answer and Look rules. The Work line is at 479 of 480 words: cut as much as you add. These rules came from one weather-app speed loop (c5acb78, c294977); keep them for any output a person reads.
- Files: `payload/.joycraft/runtime/wiring.mjs`, `payload/.joycraft/runtime/close.mjs`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/text-small-job.test.ts`, `tests/runtime-close.test.ts`. Run the recorded gate once, before review.
