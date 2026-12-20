---
id: 2
status: in-review
---
# Carry evidence across handoffs

See the [brief](../brief.md).

## acceptance

- `actual-exercise` Allow a positive minimum of successful uses of a required runtime path. A fallback, pooled count, missing or insufficient count cannot satisfy it. Check coverage and keep legacy criteria working. Check: `tests/runtime-report-gate.test.ts`.
- `command-match` Require a successful matching unpatched command for a captured pass. Reject contradictory, malformed, timed-out and patch-only results, including delivery with a fault. Preserve supporting negative controls. Check: `tests/runtime-report-gate.test.ts`, `tests/runtime-wave-gate.test.ts`.
- `handoff` Status identifies changed declared inputs on accepted work by spec and path, including unavailable inputs. Stay read-only and compatible with prior records. No alert for an unrelated edit or a restored file. Show current evidence separately from historical acceptance before a feature closes. Check: `tests/runtime-handoff.test.ts`.
- `targeted` Split independent outcomes. Use ordinary variants and connected transitions, count successful live use separately and choose a formal check only when it strengthens an explicit invariant. Give a returning coordinator a targeted next step. Check: `tests/text-spec-tier.test.ts`, `tests/runtime-handoff.test.ts`.
- `closure` A promoted feature cannot close as a recorded small job even under the small-job exception. Preserve normal recorded closure. Tell the agent to leave reported marker ambiguity untouched during cleanup. Check: `tests/runtime-close.test.ts`, `tests/runtime-handoff.test.ts`.

## Test changes

- `tests/runtime-status-load.test.ts` class 1: acceptance 3.
- `tests/runtime-report-gate.test.ts` class 1: acceptance 1, 2.
- `tests/runtime-wave-gate.test.ts` class 1: acceptance 2.
- `tests/runtime-handoff.test.ts` class 1: acceptance 3, 4, 5.
- `tests/text-spec-tier.test.ts` class 1: acceptance 4, 5.
- `tests/runtime-close.test.ts` class 1: acceptance 5.

## Implementation and verification scope

Exercise the CLI in disposable projects and inspect the shipped guidance. Use the coupled sources and focused checks declared in this queue. The generated payload pin must agree with the tree after each change. Maintain existing word limits. No deployment, UI or universal model compliance claim.

## Independence

The handoff checks run against explicit review records and test projects. They do not use the entry-file writer or depend on accepting its upgrade behavior. Run this work separately while the upgrade is held. Neither a green gate nor this review authorizes release.

## Review history before the authorized additional rounds

Release hold. [Round three](review-2-r3.report.json) reproduced a failure
when an accepted brief becomes a directory or symbolic link. Status exits
without the affected spec ID or the simultaneous change in a code file.
The [earlier scoped pass](review-2-r2.report.json) covered a different revision.
Its command diagnostic follow-up is fixed. Keep [round one](review-2.report.json)
as the record of the original command and queue-closure failures.

A future repair should report unavailable declarations without following links,
preserve every other recheck and withhold archive readiness when decisions are
unreadable. The three-review limit has been reached. Leave the spec in review
and retain each report. No owner acceptance or waiver has been requested.

The owner authorized additional rounds on this work. Repair and review the changed inputs independently. Keep the original findings.
