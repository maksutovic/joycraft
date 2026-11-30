---
id: 3
status: in-review
---
# Outcome

`joycraft update` tells the person when a feature queue is not finished, so the
rest of the queue does not silently follow new rules. Brief:
`../brief.md#update-mid-queue`. Settled ruling: `update-mid-queue` = warn ("When
a queue has specs not done, update says so in one line and asks: update now, or
after the queue.").

## acceptance

- Open queue: a queue file `<paths.features>/<feature>/specs/.joycraft-spec-queue.json`
  with at least one spec whose status is not `done`. `paths.features` comes from
  the project's `joycraft.yaml`, else `docs/features`. An unreadable queue file is
  skipped. Check: `tests/update-open-queue.test.ts` with three fixtures (one open,
  one all done, one broken JSON).
- `update --plan` and `update --plan --json` on a project with an open queue add
  the line `<n> specs in <feature> are not done. If you update now, they follow
  Joycraft <to> rules. You can update after the queue.` (one line per open
  feature) and the JSON field `openQueues: [{ feature, notDone }]`. With no open
  queue, the text output is unchanged and `openQueues` is `[]`.
  Check: `tests/update-open-queue.test.ts`.
- Interactive `update` (terminal, no `--yes`) shows the same line before the
  question, and the question becomes `Update now? (No waits until the queue
  ends)`. `--yes` prints the line and updates. A non-interactive run without
  `--yes` prints it with the plan and changes nothing (as today).
  Check: `tests/update-open-queue.test.ts` for `--yes` and the plan path; the
  terminal question by its text.
- `init` never prints the line. Check: `tests/update-open-queue.test.ts`.
- `payload/.joycraft/references/update.md` "Update" step 1: when the plan's
  `openQueues` is not empty, ask once (update now, or after the queue) before
  step 2; with action `apply` (automatic updates), wait until the queue ends and
  apply then, without asking. In STE. Check: `tests/update-open-queue.test.ts`
  reads the reference; `node scripts/pin-payload.mjs` run after the edit.
- `CHANGELOG.md` has an entry under the next minor version heading.
  Check: `tests/update-open-queue.test.ts` greps `openQueues` in the top section.

## Test changes

- `tests/update-open-queue.test.ts` class 1: new file; acceptance bullets 1–6.

## Not covered

- Specs in review (`in-review`) count as not done; there is no separate wording.
- The session-start update check line does not change.
- Release fields (version, `joycraft.release`, summary, `releaseVersion`) are set
  by session end for the whole feature, not here.

## Implementation and verification scope

- `src/cli.ts` (`install`, `approved`, `--plan` output), a new small
  `src/open-queues.ts` that reads `joycraft.yaml` `paths.features` and the queue
  files (read only; the CLI must not import the project's installed runtime).
- Owning source for queue status: `payload/.joycraft/runtime/status.mjs`
  (`queuePaths`, statuses `todo`/`in-review`/`done`). Coupled path to check:
  a project with `paths.features: work/features` must find its queue there, not
  in `docs/features`.
- `payload/.joycraft/references/update.md`, then `node scripts/pin-payload.mjs`.
- `CHANGELOG.md`, new `tests/update-open-queue.test.ts`.
