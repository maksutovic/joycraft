---
name: joycraft-session-end
description: Close an authorized Joycraft implementation session, report evidence honestly, and archive a wholly accepted feature only at the session boundary.
compatibility: Requires Node.js 22+ and the installed .joycraft runtime for the archive helper.
---

# Joycraft Session End

Start with the clean-tree check: run `git status --porcelain`. The approved
queue's own files are not the user's: its approval covers their local commits,
so commit them by file name, with no question. When anything else remains, the tree holds the user's work: report what the steps below find, fix
nothing, commit nothing of the user's and push nothing. Run each step in its
read-only form: `status.mjs` without `--fix`, `cleanup.mjs tidy` to report,
the prune preview without `--apply`, the archive preview without `--apply`.
Gate messages, cleanup fixes and the lease release also wait.

At feature close, for each brief `Done when` line that sets a level that
should keep holding, propose one promise row with its command and the measured value
([knowledge](../../../.joycraft/references/knowledge.md)); write it only on a
yes. With no such line, ask no question.

Before closing a finished queue, run `node .joycraft/runtime/status.mjs`.
For `recheck`, rerun affected checks or report what remains unverified.

## Use it, then check every request

When every spec is done, before the close:

1. **Use it.** When a person sees or uses the result, give one fresh agent only
   the user's goals and the start command. It does each main journey in the
   running product, on test data only, as that person: own words, two requests at once, a wrong
   entry, data saved before this change. Reproduce each break it reports; one that
   stops a goal gets a fix spec, then one more use.
2. **Every request.** List each thing the user asked for since the feature began
   (chat, briefs, page notes). Finish what is missing and in scope.

The final message starts with the result, then: each request as done, not done or
changed, and why; what nobody tried; `Needs you:` each action with its reason and
link or exact text, or "nothing"; the next step. No IDs, hashes or report paths.

When every spec of the queue is done, run `node .joycraft/runtime/close.mjs --feature <slug> --session <id> --context <pages>`
and act on what it prints. Use the steps below only when it refuses or the queue
is not finished.

Completion needs an accepted PASS receipt or an owner-acceptance record
bound to current findings. Commits, command results and implementer claims
alone never suffice. Name blocked dependencies.

Release only leases and locks you own; never force a remote tip.

Name owner-accepted work as `done, owner-accepted with <limits>`, never PASS or
verified, and a spec under a feature waiver as `done, waived by the user:
"<instruction>"`, never reviewed.

If a completion operation failed or was interrupted, never hand-edit statuses: follow the recovery in [completion guidance](../../../.joycraft/references/completion.md).

## Records

Run `node .joycraft/runtime/status.mjs --fix` (repairs accepted specs' lagging
frontmatter, lists features ready to archive) and
`node .joycraft/runtime/gate.mjs check`. Do each gate message's step; tell
the user any you could not clear. Ask the user only open decisions and status
`questions` (findings rule: `$joycraft-verify`); report its `deferred`
entries as follow-ups, with no question. Record each answer with
`node .joycraft/runtime/follow-ups.mjs`: a decision in the brief, then
`--decided`; a requested change in a new spec or the held spec, then
`--fixed` once done; a "no" as `--dismissed` with the user's words and `--risk`. Never
archive a feature whose question the user asked to wait.

When an `UNVERIFIED` review names only an environment condition, record it and
arrange a fresh review once it is fixed; make no unchanged-code fix round.

Route each reusable fact the session established to its one home, as [knowledge guidance](../../../.joycraft/references/knowledge.md) says. Leave feature intent in the brief.

Write nothing temporal into an entry file or a guide: a date, a status or a hand-off goes to its record, as the [cleanup reference](../../../.joycraft/references/cleanup.md#what-to-find-on-each-page) says.

Run `joycraft-cleanup` in its session-end mode. Put its other findings on the
session-end page; with none, say so in one line. Commit the records and
cleanup's fixes in their own commit, `docs: session-end records`, before tidy:
`tidy --verify` refuses every changed file that no fixable finding names, so a
record cannot ride in the tidy commit. With no record or fix written, skip it.

## One tidy commit

Tidy without being asked. Run `node .joycraft/runtime/cleanup.mjs tidy` and fix
only the lines its `fixable: true` findings name, never an entry file or rule
text. When `cleanup.mjs tidy --verify` passes, make one commit with the message it
prints; it carries only the tidy fixes. With no fix, it prints no message:
make no commit.

## Worktree prune

Preview `node .joycraft/runtime/worktrees.mjs prune` and apply it with
`--apply`: it removes only clean, integrated trees of done specs and keeps the
rest with their reason. Report kept trees and their size from `list`.
When this session coordinated a queue and no work on it remains, release the
lease with `node .joycraft/runtime/coordinator.mjs release --queue <queue> --session <your-session-id>`.

## Archive last

Archive only after the host has ended active work for a feature, never while a
worker or unfinished dependent needs the feature paths. Read
[archive guidance](../../../.joycraft/references/archive.md) before
preparing the host attestation.

Preview first (it names each unmet requirement), then run it again with
`--apply`:

```sh
node .joycraft/runtime/archive.mjs archive --feature <slug> --phase session-end --attestation <attestation.json>
```

If queue or spec edits after acceptance block archival, use the
archive-reconciliation path in the archive guidance when the owner authorized
it, and report `archived with reconciliation`, never renewed acceptance. Never
rewrite acceptance hashes, roll back a queue or re-review done work only to
move a folder. Unresolved product work and corrupt or missing evidence still block closure.

After `--apply`, fix the tests the preview listed in `namedFiles` (see the
archive guidance), then commit the move and those edits in their own commit,
`docs: archive <slug>`. That commit takes every archive edit: the move, the live
docs it relinked and the path edits in the tests the preview listed.

## One push

A `promise` finding holds the push: ask to fix it in one more spec, change or
remove the promise, or open the PR anyway (`--accept-promise <page>:<line>`),
then rerun `close.mjs`. Push and open a PR only with a yes from `## Rules` or
the user, asked once before the first push and recorded there. With no
`promise` finding, make one push that carries these commits and opens the PR, or updates the
open one. With no remote, make the same commits, skip the push and say the work
is local; do the same on a no. After merge, session end does nothing more: say that the next session
start checks, read-only, that the change deployed and works.
