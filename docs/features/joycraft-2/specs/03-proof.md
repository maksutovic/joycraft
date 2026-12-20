---
id: 3
status: in-review
---
# Check one invariant and its application

See the [brief](../brief.md).

## acceptance

- `select` Guide the planner to select explicit proof requests and important universal rules. Keep ordinary work free of Lean, give implementers and reviewers the runnable check on selected specs, and document the model boundary. Check: `tests/runtime-proof.test.ts`.
- `prove` Run a self-contained Lean 4 model with a named theorem and a pinned proposition. Reject missing, trivial substitute, admitted and custom-axiom proofs, with useful feedback. An unavailable checker never passes. Permit repair and retry using fresh receipts. Check: `tests/runtime-proof.test.ts`.
- `connect` Require a separate successful check of the application, exact commands, measured path count and proof evidence bound to the current declared inputs. A stale model, stale implementation or missing check cannot satisfy the proof criterion. Check: `tests/runtime-proof.test.ts`.
- `measure` Verify opt-in live counts against matching captured output. Reject contradictory output even when the reported count is high. Preserve uncounted criteria. Check: `tests/runtime-report-gate.test.ts`.

## Test changes

- `tests/runtime-proof.test.ts` class 1: acceptance 1, 2, 3.
- `tests/runtime-report-gate.test.ts` class 1: acceptance 4.

## Implementation and verification scope

Use a small trusted, self-contained Lean module and a focused test of the real implementation. Name assumptions and test the boundary separately. No whole-application proof, trusted compiler verification, sandbox for untrusted code or mandatory dependency. Run the actual checker locally when installed. Keep missing-tool tests and the regular suite runnable without it.
