---
id: 1
status: in-review
---
# Start with project context and native work

See the [brief](../brief.md).

## acceptance

- `native` The installed block has at most 185 words and five bullets. It maps current knowledge first, directs local reversible edits to native work with focused checks and no automatic startup, brief, extra agents, commits or close, and protects read-only requests. Risk, ambiguity, repeated failures, queues and explicit work lead to entry. A stale block remains detectable. Check this checkout against its installed version. Check: `tests/text-small-job.test.ts`, `tests/payload-entry-check.test.ts`, `tests/runtime-trust-sentence.test.ts`.
- `choice` Move the recorded small-job requirements, look and close reminders to an explicit template. Entry routes opted-in jobs there, keeps full decisions and pages in the feature workflow, and does not automatically prefer a wave. Kickoff follows the new routes. Workers still run the Look check from its new home. Native work needs no restatement. Update checks belong at feature or setup entry. Check: `tests/text-small-job.test.ts`, `tests/text-ask-rule.test.ts`, `tests/text-restate.test.ts`, `tests/payload-entry-check.test.ts`.
- `upgrade` Install and update preserve owner text, record a backup for a single stale block, and leave duplicate, reversed, missing or fenced markers out of automatic edits. Flag an ambiguous block for manual inspection, including indented markers. Count the entire unclosed block against the existing 1,000-word entry budget. Test at 1,001 words with the shorter block. Keep update plans read-only and explain migration accurately. Check: `tests/install-v1.test.ts`, `tests/runtime-trust-sentence.test.ts`.
- `major` Release metadata agrees on 2.0.0, manual major update, manifest schema 1 and a current changelog. Keep legacy migration and rollback separate from 1.x upgrades. Check: `tests/public-docs.test.ts`, `tests/install-v1.test.ts`.

## Test changes

- `tests/text-small-job.test.ts` class 1: acceptance 1, 2.
- `tests/text-ask-rule.test.ts` class 1: acceptance 2.
- `tests/text-restate.test.ts` class 1: acceptance 2.
- `tests/payload-entry-check.test.ts` class 1: acceptance 1, 2.
- `tests/runtime-trust-sentence.test.ts` class 1: acceptance 1, 3.
- `tests/install-v1.test.ts` class 1: acceptance 3, 4.
- `tests/public-docs.test.ts` class 1: acceptance 4.
- `tests/text-worker-start.test.ts` class 1: acceptance 2.
- `tests/text-worker-commands.test.ts` class 1: acceptance 2.
- `tests/text-owner-gate-lines.test.ts` class 1: acceptance 3.
- `tests/runtime-cleanup-checks.test.ts` class 1: acceptance 3.

## Implementation and verification scope

Exercise the CLI in disposable projects and inspect the shipped guidance. Use the coupled sources and focused checks declared in this queue. The generated payload pin must agree with the tree after each change. Maintain existing word limits. No deployment, UI or universal model compliance claim.

## Review history before the authorized additional rounds

Release hold. [Round three](review-1-r3.report.json) found that a Markdown
list containing a fenced command can shift recognition of a later fenced
example. All eight examples lost owner text. Earlier failures in
[round one](review-1.report.json) and [round two](review-1-r2.report.json)
have regression checks. Do not accept or ship the unsafe updater. Decide how
to handle uncertain Markdown ownership before a new upgrade design proceeds.
Prefer a manual warning on ambiguous input. Retain all three reviews.

The owner authorized additional rounds on this work. Repair and review the changed inputs independently. Keep the original findings.
