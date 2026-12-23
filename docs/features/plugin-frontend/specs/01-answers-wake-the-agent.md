---
id: 1
status: in-review
---
# Answers wake the agent

Parent: [brief](../brief.md#goals), goal 1. Decisions `first-build` and
`question-place`.

## acceptance

- `cli.mjs open` prints JSON with each brief that has open decisions, its
  revision and those questions. `--brief <path>` gives one brief, or stops with
  the reason. Without it, a brief that cannot be read is listed with its problem
  and does not hide the others.
  Check: two briefs, one broken, gives one brief with questions and one problem.
- `cli.mjs answer --brief <path>` reads `{revision, answers}` on
  stdin, saves to the brief and prints what is still open with the new revision.
  Check: one of two questions answered prints the other one, and the brief on
  disk holds the first answer and its note.
- `answer` with an old revision saves nothing and exits 1. A settled answer is
  replaced only when that answer has `change: true` and the command has
  `--change`. Check: each case, brief bytes unchanged on refusal.
- `serve --wait` serves the page, prints the answered decision IDs and exits 0
  when the brief has no open question left on that page. A backlogged question
  does not hold it. A question that was dropped is not in the printed IDs. A brief
  that was moved away ends the wait with exit 1. Check: a real process and a real
  HTTP save; the page's last reply arrives before the exit, also a slow one.
- `serve --wait` without questions to answer exits 0 at once. A run that looks
  headless writes the file as before. Check: both.
- A page published as a Claude artifact sends a fixed comment to Claude after the
  save that leaves no open question, when the host offers that. The comment has
  no answer in it. When the host does not offer it, or it fails, the answers stay
  saved and the page says "Saved. If nothing happens, send any message." Check:
  the transport with a stand-in host, for available, unavailable and failing.

## Test changes

- `tests/runtime-answer-wake.test.ts` class 1: new file for the bullets above.

## Not covered

- Codex: its sandbox blocks the local page, so `serve --wait` is not claimed there.
- The comment on a real artifact needs the person's own press; see the live test
  in spec 3.
