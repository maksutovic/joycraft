---
id: 2
status: in-review
---
# Saved councils

Parent: [brief](../brief.md#goals), goal 3. Decision `first-build`.

## acceptance

- `council.saved` in `joycraft.yaml` maps a name to a council: `stage` (`spec`,
  `code`, `ui` or `build`) and optional `about`, `question`, `members`,
  `contestants`, `bracket` and `judge`. A member is the name of one in
  `council.members`, a host name, or its own map of host, model, effort and name.
  Check: a valid file reads back; each wrong value names its setting.
- `council.mjs saved` lists them as JSON with one readable line for each member.
  With none saved, the list is empty and the exit code is 0. Check: both.
- `prepare --saved <name>` uses the saved values. A flag on the command wins over
  the saved value, and `--members` can name each saved member and
  anyone in `council.members`; a word that fits both means the saved one. An
  unknown name stops and lists the known names. Check: each.
- A saved question and the question of this run both reach the task text. Check:
  `TASK.md` has both.
- `--diff` alone is enough for a code review, and a question alone is enough to
  build from. With nothing changed, it says so. Check: each.
- A project with no `council.saved` behaves as before. Check: the existing
  council tests pass unchanged except for the default settings value.
- `council.md` tells the agent to save a council when the person asks to keep one.
  Check: the page names `council.saved` and `--saved`.

## Test changes

- `tests/runtime-council.test.ts` class 1: new cases; the default settings value
  gains `saved: {}`.

## Not covered

Different tasks for each member. Live state and a stop button.
