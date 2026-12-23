---
id: 4
status: todo
---
# The context map in the panel

Parent: [brief](../brief.md#goals), goal 4. Decision `context-view`. The panel
only reads: the agent makes each change.

## acceptance

- `node .joycraft/runtime/map-view.mjs` prints the Context Map of `AGENTS.md` as
  JSON: for each page when to read it, its group, title, words, last change and
  what `cleanup.mjs` finds in it. A page that is not there says so. Check: a
  project with one good page, one with a broken link, a missing page and a folder.
- `--page <path>` prints the text of `AGENTS.md` or of a mapped page. It refuses
  each other file, and a link that leads out of the project. Check: each.
- It works without Git and without a map. With no `AGENTS.md` it says what to ask
  the agent. Check: each.
- **Map tab.** What agents read in every session, then each group of pages with
  "When: …", size, last change and the number of things to check. A press shows
  the page and its findings. Check: the drawing, in the desktop app's form and in
  the terminal's.
- The person can say what is wrong with a page, or ask for a check of it. The
  agent gets the path and the person's words, never text from the page or from a
  finding. Check: the message.
- The map is read when the tab opens, not before. Check: no call before the press.

## Test changes

- `tests/runtime-map-view.test.ts` class 1: new.
- `tests/claude-plugin.test.ts` and `plugins/claude/hooks/panel.test.tsx` class 1:
  new cases for the map.

## Not covered

The shelves picture and the 3D view. Comparing two versions of the map.
