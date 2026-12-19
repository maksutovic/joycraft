---
id: 2
status: todo
---
# Close only a current review

See the [feature brief](../brief.md).

## acceptance

- `promoted` Small-job close refuses a feature with a spec queue even with --accept, preserving all files. Check: `tests/runtime-close.test.ts` exercises this case.
- `wave-current` Wave finalize requires the latest successful receipt digest from the reviewer and the selected reviewer tier. Reject changed code including untracked non-JS paths, invalidated or altered receipts and drift during checks before archiving or staging. An unchanged valid review closes with a receipt trailer. Check: `tests/wave-ctl.test.ts` exercises this case.
- `wave-preflight` Refuse an archive conflict, unexpected feature files, missing HEAD or unrelated pre-existing work without deleting or staging files. Check: `tests/wave-ctl.test.ts` exercises this case.
- `wave-tier` The tier command and dossier use the same risk signals including explicit paths, and a failed review invalidates the old pass. A retry cannot silently drop a known surviving probe. Check: `tests/wave-ctl.test.ts` exercises this case.
- `wave-checks` Honor a configured project gate once during verification. Do not report absent scripts as successful checks. Preserve the default scripted path. Check: `tests/wave-ctl.test.ts` exercises this case.

## Test changes

- `tests/runtime-close.test.ts` class 1: acceptance 1.
- `tests/wave-ctl.test.ts` class 1: acceptance 2, 3, 4, 5.

## Not covered

No attestation of host identity or concurrency lock for a separate process modifying the worktree. Risk signals are heuristics. No automatic retry on a refused close.

## Implementation and verification scope

The queue names the coupled sources and focused checks. Verify the actual CLI boundaries in temporary projects and inspect the installed guidance against the acceptance conditions. The payload pin is regenerated for each change.
