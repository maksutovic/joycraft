# Settings by request

The user never edits Joycraft settings or runs Joycraft commands by hand. They
say what they want; you make the change, show it, and check it.

## `joycraft.yaml`

The file is the user's. Install and update write only its three paths, on a yes.
Change it only when the user asks, and keep their comments and order. Map plain requests to settings:

| The user says | Setting |
|---|---|
| "Keep briefs and specs in `working/features`" | `paths.features` |
| "Put finished features in `working/archive`" | `paths.archive` |
| "Our project knowledge lives in `knowledge/`" | `paths.context` |
| "Agents may read `Wiki/` but never edit it" | `paths.readOnly` (a list of folders) |
| "After each feature is archived, sync our wiki" / "run `<command>`" | `hooks.afterArchive` |
| "This page describes `src/auction`" / "flag the auction page when that code changes" | `cleanup.impact` |
| "Let AGENTS.md be up to 1500 words" | `cleanup.entryWords` (counts own text, not Joycraft's block or review loop) |
| "Run drift, vale or docaudit at session end" | `checks:` (`name`, `run`; tidy reads `path:line: message` and `path:line rule message` lines; pick the checker's line output format) |
| "Our focused test is `pnpm test <file>`" / "run the gate once per wave" | `tests:` (`focused` with `{files}`, `gate`, `full`; `gateRuns`: `wave` or `spec`) |
| "Escalate auth paths / deep review" | `review:` (`model`, `escalateTo`, `highRiskPaths`) |
| "Allow ten reviews per spec" | `review.rounds` (1 to 20, default 3) |
| "People use it now" / "only warn, nobody uses it yet" | `standing.stage`: `released` / `building` ([standing check](standing-check.md)) |
| "Use claude, codex and agy as a council" | `council:` ([council](council.md)) |
| "Review with the app I am in, all three only for UI" | `council.seats` (`spec`, `code`, `ui`: `native` or `all`) |
| "Keep the `local-stack` worktree" | `cleanup.keepWorktrees` (branch, folder name or path) |

1. Read `joycraft.yaml`. If it does not exist, start from
   `.joycraft/templates/joycraft.yaml` and keep only the settings the user changes.
2. For `hooks.afterArchive`, find the command in the project first: a wiki or doc
   script, a `package.json` script, or the tool the user named. If none exists, ask
   what should run. The command
   gets `JOYCRAFT_FEATURE`, `JOYCRAFT_ARCHIVE_PATH` and `JOYCRAFT_SOURCE_PATH`.
3. For `cleanup.impact`, check that each `docs` page exists and each `source` glob
   matches files.
4. Moving `paths.*` does not move existing files. Say which folders hold files now,
   and offer to move them in the same change. For the 1.x `docs/` folders,
   `node .joycraft/runtime/layout.mjs move` shows the move; `--yes` runs it.
5. Show the change as a short diff and write it on the user's yes.
6. Run `node .joycraft/runtime/config.mjs`. If it stops, fix the file and run it
   again. Tell the user the settings now in effect.

To answer "what are my Joycraft settings?", run `config.mjs` and say what differs
from the defaults. Prompt hook on (Claude Code, Codex): show, then run
`npx joycraft@latest update . --prompt-hook` (`--plan`, then `--yes`). Off: remove its `route-hint.mjs` entry.

## A wiki the user keeps

Joycraft has no wiki of its own. When people keep one by hand, add its folder to
`paths.readOnly` and map its pages: Joycraft reads them and reports a stale page,
never edits it. Offer `afterArchive` only when a tool updates the wiki.

## Remove Joycraft

On "uninstall Joycraft" or "remove Joycraft":

1. Read `.joycraft/installation.json`. Its `files` list holds each installed path
   and the `sha256` it had at install.
2. Show the user what goes: the listed files, edited ones marked, Joycraft's Stop hook in `.claude/settings.json`
   when the gates are on, the `route-hint.mjs` entry, and `.joycraft/`
   itself. Say what stays: `AGENTS.md`,
   `CLAUDE.md`, `docs/`, `joycraft/` and `joycraft.yaml` are theirs.
3. Offer to remove the Joycraft lines from `AGENTS.md` and `CLAUDE.md` (the managed
   block, and the context map rows that point into `.joycraft/`). Show that diff
   separately.
4. Stop if `git worktree list` names a tree inside `.joycraft/`: it can hold unsaved
   work. On the user's yes, first run `node .joycraft/runtime/gate.mjs hook --off`. It
   removes Joycraft's Stop hook. Remove the `route-hint.mjs` entry. Then delete the files, then `.joycraft/`. Do not commit.
