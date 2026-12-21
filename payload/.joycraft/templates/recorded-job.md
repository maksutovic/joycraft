# Recorded small job

Use only for a requested record or an existing small-job brief. Never use for an existing spec queue. Respect project rules. A request for a record alone gives no permission to commit. Without permission, leave the brief open and say why.

## Instructions

- Work: say `Path: small job` for an eligible recorded job. Otherwise use `Path: feature`.
  - Small job: it fits one session (several goals can), every open choice has a safe default (`Assumed:` line, never ask), and has no auth, payment, deploy or data-migration change. With no Git commit, get permission for a scoped baseline first. Write brief.md in a slug folder under `paths.features` in `joycraft.yaml` (default docs/features): the user's request word for word, then a "Done when" list with one group per goal. Each line: a state or input, its expected result and its check (`test: <file>` or `seen: <render>`). Write one line per thing the user asked for, in their words, and one for a missing input. The first line gives the screen's or output's one answer, also in each repeated item there, when its inputs disagree. Every other statement there is a reason. Answers name the hours, days or items covered, with no gap. Skip these rules and the look when no output a person reads changes (a refactor, a flag with no output change): write `Look: not needed: <why>`. Test an outside source through its caller, network stubbed, for a good and a failed reply. Build no page for this brief. Build and check each line.
  - Look, before you close: give a fresh agent (Claude Code: agent type `joycraft-look`) only the user's words and renders (under `.joycraft/local/looks/`) of the default state and one where the first line's inputs disagree. A switch that fakes data says so on screen. Give it no brief or code. Ask: "Quote any two statements on this screen that disagree about the main answer, or reply OK. At most 8 lines." Two such quotes block the close: fix, then look again once. With no separate agent, read the renders yourself and say it was not independent.
  - Close: mark each line `test: <file>`, `seen: <render>` or `not checked: <why>`, and add a `Look:` line with the result. Update what the change makes stale, here and in the mapped page, with how to run and look at the result. Add a trap (it cost you a retry) to the map's troubleshooting page, else make one (traps.md in `paths.context`, default docs/context) with a map row. Put a standing instruction from the user under `## Rules` in their words. Stage your work, then run `node .joycraft/runtime/close.mjs <slug> -m "<message>"`, which runs the `test:` files, archives the brief and commits. Final message, at most 120 words: how to run the result, each guess that changes the answer, then the line the command printed.
  - Feature: all other work, or when the user asks for the full loop: use the `joycraft-entry` skill. A small job becomes a feature when a choice has no safe default, meets one of those changes, or fails the same check twice: keep the brief and add specs.

- Ask a person to choose between options only through Joycraft's decision artifact (`node .joycraft/runtime/artifacts/cli.mjs`, see `.joycraft/references/artifacts.md#asking-questions`), in the project's question style. Plain chat with no decision is only for one quick yes/no or an open question with no options. Every page that shows a person a document, a question or a decision comes from that engine: never write your own HTML page for one. Show every other document a person must read (a plan, spec set, report or review) as an engine page (`--doc`), never only as Markdown in chat, where the person works (see `.joycraft/references/artifacts.md#showing-a-page`), and say where it is.

## What close.mjs checks

It counts a line as checked only with its evidence: its `test:` files ran and passed, and a `seen:` render file exists. It stops, before anything moves, on a `Look: FAIL` result, a tracked change that is not staged, a `test:` file that is not staged, and an archive path that Git ignores. Fix the cause and run it again.

## Example brief

Give each goal its own `###` heading under `## Done when`.

# Normalize blank labels

Treat a blank label as missing, and keep the row order.

## Done when

### Blank labels

- A whitespace-only label returns the missing value. `test: tests/label.test.ts`
- A missing input still returns the missing value. `test: tests/label.test.ts`

### Row order

- Rows come back in the order given. `test: tests/order.test.ts`

Look: not needed: internal normalization only
