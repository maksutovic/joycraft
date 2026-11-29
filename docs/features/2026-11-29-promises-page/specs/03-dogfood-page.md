---
id: 3
status: in-review
---
# Outcome

This repo keeps its own promises page. Parent: [brief](../brief.md), goal
`dogfood-page`. `dogfood` = `yes` (settled). Depends on specs 1–2.

## acceptance

- `docs/context/promises.md` has these rows, each passing on the branch:
  AGENTS.md under 32,768 bytes (`test $(wc -c < AGENTS.md) -lt 32768`);
  payload/PIN matches payload/ (`node scripts/pin-payload.mjs --check`). Check:
  `node .joycraft/runtime/cleanup.mjs tidy` shows no `promise` finding.
- `AGENTS.md` Context Map has the row from spec 2. Check: `cleanup.mjs` reports
  no `broken-link` or `orphan` for the page.
- Breaking one promise on purpose (a temp edit to PIN) gives one `promise`
  finding at that row, then is reverted. Check: run once, record output in the
  spec's evidence.

## Test changes

none

## Not covered

- Promises that need a network or a release (npm publish state).

## Implementation and verification scope

- `docs/context/promises.md`, `AGENTS.md` map row.
