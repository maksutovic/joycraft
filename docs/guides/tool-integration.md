# For tool and plugin authors

This page is for tools that read a Joycraft project from outside an agent: an
IDE side panel, a dashboard, a CI report. It lists the files and commands that
Joycraft keeps stable, and their shapes. The interface on this page is
**read interface 1**, from Joycraft 2.0.0. A change that breaks it needs a new
major version of Joycraft and an update of this page.

Everything else (other runtime scripts, references, skills, the AGENTS.md
block text) can change in any release. Do not parse it.

A test (`tests/tool-integration-doc.test.ts`) fails when the status words,
decision states, queue name or schema versions on this page differ from the
code.

## Rules for a host

- **Read folder paths from `joycraft.yaml`.** Never assume `docs/features`.
  New installs write `paths.features`, `paths.archive` and `paths.context`
  explicitly. When the file or a key is missing, the folders depend on
  the project (a 1.x project keeps `docs/`), so ask the runtime:
  `node .joycraft/runtime/config.mjs` prints the active settings as JSON.
- **Start each script with an absolute path to Node** (for example the output
  of `which node`, or `process.execPath` when your host is Node). Some hosts
  run plugins with a `PATH` that has no `node`, or with an `execPath` that is
  not Node (Bun AOT runtimes).
- **Run scripts from the project root**, or pass `--root <root>` where the
  script accepts it.
- **Treat the files as read-only.** Change state only through the commands
  that the agent uses, never by an edit to a queue or a brief.

## Files

### `joycraft.yaml` (project root, optional)

```yaml
paths:
  features: joycraft/features   # one folder per feature: <features>/<slug>/
  archive: joycraft/archive     # archived features: <archive>/<slug>/
  context: joycraft/context     # current project knowledge
```

The three folders are project-relative and different from each other.

`joycraft.yaml` gains keys over time, for example `paths.readOnly` (folders
that people keep by hand) and `council:` (the model panel). Read only the keys
you need and ignore every key you do not know. Do not refuse a file because it
has an unknown key, and do not write the file back without it.

### Feature brief: `<paths.features>/<slug>/brief.md`

YAML frontmatter with `feature: <slug>` and one `decisions:` key, whose value
is a JSON flow array (JSON between `[` and `]`, one object per decision):

```markdown
---
feature: collection-cards
decisions: [
  {"id":"presentation","status":"open","question":"Which presentation fits?","answer":null,"options":[{"value":"rows","label":"Compact rows"},{"value":"cards","label":"Visual cards"}]}
]
---
# Feature intent
```

Each decision has a unique `id` and a `status`. Optional fields: `question`,
`answer`, `context`, `why`, `details`, `recommendation`, `note`, `affected`
and `options` (`value`, `label`, `description`, `example`, `tradeoff`,
`recommended`).

Decision states: `open`, `clarified`, `backlogged`, `discarded`, `assigned`.

Only `open` blocks the feature. A finding that waits for a decision also needs its
`answer`. A small job has a brief and no queue.

### Spec queue: `<paths.features>/<slug>/specs/.joycraft-spec-queue.json`

The queue is the authority for spec status. Spec frontmatter (`id`, `status`)
mirrors it; `status.mjs` reports where the two differ.

```json
{
  "schemaVersion": 1,
  "feature": "collection-cards",
  "specs": [
    { "id": 1, "file": "01-outcome.md", "depends_on": [], "status": "todo", "mode": "batch" }
  ]
}
```

Queue schema version: `1`. `file` is relative to the `specs/` folder. Other
keys in a spec entry (`verification`, `execution`, acceptance records) are
internal.

Spec statuses: `todo`, `in-review`, `done`.

`in-review` means the work is built and waits for independent review. `done`
means a review accepted it, or the owner accepted or waived it. The acceptance record
in the spec entry says which.

### Archive: `<paths.archive>/<slug>/`

When a small job closes, its folder moves from `<paths.features>/<slug>/` to
`<paths.archive>/<slug>/`, with the same files. When the full workflow archives a
feature, its files are in `<paths.archive>/<slug>/feature/`, and
`archive-replay.json` is beside that folder. The archive folder name can start with a
date. A feature folder never
exists in both places.

### `.joycraft/installation.json`

Written by `npx joycraft init|update`. Read only these keys:

```json
{
  "schemaVersion": 1,
  "joycraft": "2.0.0",
  "harness": "claude",
  "hosts": ["claude", "codex"]
}
```

`joycraft` is the installed version. `files` (installed paths and hashes),
`tag` and `sourceRevision` are internal.

### `.joycraft/local/update-check.json` (git-ignored, may be absent)

The cache of the daily update check. Prefer `update-check.mjs status --json`
(below) to a direct read.

```json
{
  "fetchedAt": 1766300000000,
  "version": "2.0.1",
  "summary": "One line from the release notes.",
  "autoSafeEligible": false,
  "releases": [{ "version": "2.0.1", "summary": "One line." }],
  "failedAt": 1766300000000
}
```

`fetchedAt` and `failedAt` are milliseconds since the epoch. `failedAt` is
present only after a failed registry read.

## Commands

Each command prints JSON on stdout. Exit codes: `0` clean, `2` findings, `1`
the script stopped (message on stderr).

### Project status

`node .joycraft/runtime/status.mjs --root <root>` (optional `--queue <path>`).
Do not pass `--fix`: it writes. Exit 2 when `drift`, `problems` or
`legacyDecisions` is not empty.

```json
{
  "features": [{
    "feature": "collection-cards",
    "queuePath": "docs/features/collection-cards/specs/.joycraft-spec-queue.json",
    "pendingJournal": false,
    "specs": [{ "id": 1, "file": "docs/features/collection-cards/specs/01-outcome.md", "queue": "in-review", "frontmatter": "in-review" }],
    "next": "node .joycraft/runtime/dispatch-start.mjs --queue … --spec 2 --role implementer …"
  }],
  "drift": [{ "feature": "…", "specId": 1, "file": "…", "queue": "done", "frontmatter": "in-review", "fixable": true, "reason": "…" }],
  "fixed": [],
  "readyToArchive": [{ "feature": "…", "folder": "docs/features/…", "openDecisions": [] }],
  "notReadyToArchive": [{ "feature": "…", "folder": "…", "openDecisions": ["presentation"], "blockers": ["open decision presentation"] }],
  "worktrees": { "owned": 0, "prunable": 0, "unknown": 0 },
  "problems": [{ "queuePath": "…", "problem": "…" }],
  "questions": [],
  "unreadReports": [],
  "legacyDecisions": [],
  "openBriefs": [{ "folder": "docs/features/fix-login", "brief": "docs/features/fix-login/brief.md" }]
}
```

`notReadyToArchive`, `unreadDecisions`, `recheck` and `deferred` are present
only when not empty. A feature also has `load` (one sentence) when its test
runs started on an overloaded machine. `next` is a shell command line or `null`.
`openBriefs` lists brief-only features (small jobs not yet closed).

### Wiring

`node .joycraft/runtime/wiring.mjs --root <root>`. Exit 2 when `wired` is
false.

```json
{
  "wired": false,
  "findings": [{ "check": "no-claude-import", "path": "CLAUDE.md", "detail": "…", "fix": "…" }],
  "advice": [{ "check": "no-git", "path": ".", "detail": "…", "fix": "…" }]
}
```

### Cleanup report

`node .joycraft/runtime/cleanup.mjs --root <root>`. Read-only. Exit 2 when
`findings` is not empty.

```json
{
  "config": "joycraft.yaml",
  "paths": { "features": "docs/features", "archive": "docs/archive", "context": "docs/context" },
  "counts": { "broken-link": 1 },
  "findings": [{ "check": "broken-link", "path": "AGENTS.md", "detail": "…", "fix": "…" }],
  "skipped": []
}
```

`config` is `"defaults"` when there is no `joycraft.yaml`.
`node .joycraft/runtime/cleanup.mjs --checks` lists every `check` name.

### Map use report

`node .joycraft/runtime/map-use.mjs [--root <root>] [--since <YYYY-MM-DD>]`.
Read-only: it reads the Claude Code and Codex session logs on this computer,
prints counts and dates, keeps no text, and sends nothing. It can take a minute.

```json
{
  "sessions": 40, "editing": 22, "editingAfterAPage": 9, "from": "2026-10-01T08:00:00.000Z",
  "pages": [{ "page": "docs/context/data.md", "record": false, "words": 900, "mappedSince": "2026-09-01", "names": 4, "sessions": 40, "opened": 12, "beforeFirstEdit": 8, "changedItsFiles": 6, "hadReadIt": 2, "last": "2026-12-20" }],
  "proposals": [{ "page": "docs/context/data.md", "check": "changed-unread", "detail": "…" }],
  "limits": "…"
}
```

`names` counts the project files that the page names. `changedItsFiles` counts
the sessions that edited one of them, and `hadReadIt` those that had opened the
page first. A proposal (`never-opened`, `too-long`, `changed-unread`) is a
question for a person, never an order. The counts are a floor. When no edit was
seen, the counts about edits are `null`: the report cannot tell.

### Update status

`node .joycraft/runtime/update-check.mjs status --json`. It writes no file and
reads no network. Add `--refresh` to read the registry when the cache is more
than a day old; that writes only the cache file. Do not call `check` from a
host: it writes a 7-day snooze when it prints a notice.

```json
{"schemaVersion":1,"installed":"1.14.3","latest":"2.0.0","updateAvailable":true,"kind":"migration","major":true,"summary":"One line.","checkedAt":"2026-12-20T09:00:00.000Z","policy":"notify","pinned":false,"snoozedUntil":null}
```

`kind` is `patch`, `minor`, `migration` (a new major version) or `null`.
`latest`, `summary`, `checkedAt` and `snoozedUntil` are `null` when unknown.

### Decision and document pages

`node .joycraft/runtime/artifacts/cli.mjs serve --brief <brief> --json --force-serve`
(or `--doc <file.md>`, repeatable). Add `--port <n>` for a fixed
`127.0.0.1` port; the default is a free port.

The first stdout line is one JSON object:

```json
{"url":"http://127.0.0.1:53211","port":53211}
```

The page refuses to load inside an iframe (`frame-ancestors 'none'`): open the URL in
its own window or tab. The server runs until you stop the process. Answers on a brief page save to
the brief.

Without `--force-serve`, `serve` does not start a server when the environment
looks headless (`CI`, `JOYCRAFT_HEADLESS=1`, `CLAUDE_CODE_SESSION_ATTENDED=0`
or `CODEX_CI=1`). It writes a page file and exits 0. With `--json` it then
prints:

```json
{"file":".joycraft/local/artifacts/collection-cards.html"}
```

The path is relative to the project root. A host that shows the page itself
passes `--force-serve`. Always pass it when your environment may look headless
to `serve`, for example when you start the agent with `CI` or `CODEX_CI` set:
without it, you get a file and no server.

With `--wait`, the process ends with exit code 0 when no question on the page is
open. With `--json`, the last line is then:

```json
{"brief":"docs/features/collection-cards/brief.md","answered":["presentation"]}
```

`answered` holds decision IDs, never answers: read the brief.

### Open questions and answers

For a host that asks the person on its own screen.
`node .joycraft/runtime/artifacts/cli.mjs open` prints every feature brief with
open questions; `--brief <brief>` prints one:

```json
{
  "briefs": [{ "brief": "docs/features/collection-cards/brief.md", "revision": "…", "questions": [{ "id": "presentation", "status": "open", "question": "…", "answer": null, "options": [{ "value": "rows", "label": "Compact rows" }], "affected": [] }] }],
  "problems": [{ "brief": "docs/features/fix-login/brief.md", "problem": "…" }]
}
```

`node .joycraft/runtime/artifacts/cli.mjs answer --brief <brief>` reads the
person's answers on stdin and saves them:

```json
{ "revision": "…", "answers": [{ "id": "presentation", "answer": "rows", "note": "Their exact words." }] }
```

It prints `saved` (the IDs), the new `revision` and the `questions` still open.
It exits 1 and saves nothing when the brief changed after `revision`: read it
again. The answer `custom` needs a note. To replace a saved answer, mark it
`"change": true` and pass `--change`, only after the person changed it on
your screen.

### The context map

`node .joycraft/runtime/map-view.mjs` prints the Context Map of `AGENTS.md` for a
screen that shows it. It only reads:

```json
{
  "entry": { "path": "AGENTS.md", "title": "Shop", "words": 640, "changed": "2026-12-01", "findings": [], "hasMap": true },
  "pages": [{ "path": "docs/context/billing.md", "when": "Changing prices", "title": "Billing", "words": 300, "findings": [{ "check": "broken-link", "detail": "…", "line": 4, "fix": "…" }] }],
  "others": []
}
```

A row can have a `group` (the bold line or heading above its table). A page can
be `missing` or a `folder`. `others` holds findings for files that no row names.
`--page <path>` prints `{ "path", "text" }` for `AGENTS.md` or a mapped page, and
refuses each other file.
