---
id: 1
status: in-review
---
# Require evidence of the claimed path

See the [feature brief](../brief.md).

## acceptance

- `independent-outcomes` The spec template and decomposition guidance split independently failing outcomes. Require a fresh ordinary positive for variable language and a connected trace through relevant intermediate states for a journey. Count the live path separately from its fallback only where a green run could skip the promised capability. Check: `tests/text-spec-tier.test.ts` exercises this case.
- `actual-exercise` An opt-in runtime criterion with a positive integer minExecutions needs a dedicated flow with a qualifying runtime observation reporting at least that many successful executions. Reject missing, invalid, zero, insufficient or pooled counts. An unmarked criterion remains compatible. Check: `tests/runtime-report-gate.test.ts` exercises this case.
- `command-match` A PASS command backed by Joycraft run footers needs a successful matching argv without timeout or fault patch. Reject conflicting or malformed sole evidence before acceptance, allow auxiliary failures alongside matching success and preserve raw legacy evidence. Check: `tests/runtime-report-gate.test.ts` exercises this case.
- `gate-original` A patched or timed-out zero exit cannot authorize delivery. A green current project gate still can. Check: `tests/runtime-wave-gate.test.ts` exercises this case.

## Test changes

- `tests/text-spec-tier.test.ts` class 1: acceptance 1.
- `tests/runtime-report-gate.test.ts` class 1: acceptance 2, 3.
- `tests/runtime-wave-gate.test.ts` class 1: acceptance 4.

## Not covered

No global requirement to instrument tests. A reported count is a reviewer observation, not independent authentication of the underlying device. No freshness claim for legacy logs.

## Implementation and verification scope

The queue names the coupled sources and focused checks. Verify the actual CLI boundaries in temporary projects and inspect the installed guidance against the acceptance conditions. The payload pin is regenerated for each change.
