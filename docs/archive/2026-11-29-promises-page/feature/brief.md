---
feature: promises-page
decisions: [
 {
  "id": "run-where",
  "status": "clarified",
  "answer": "hold",
  "question": "At the end of a queue, before the PR opens, what happens when a promise is broken?",
  "context": "Your note asked: \"can't it run after end of spec queue prior to PR?\" Yes: that is where the recommended answer already put it. When every spec is done, close.mjs --feature runs the session-end steps (records, tidy, prune, archive), and only then does session end push and open the PR. Promise checks run inside that tidy step, so they run once per queue, after the last spec, before the PR. Plain session ends with no queue run them too. The open choice is what a broken promise does at that point.",
  "options": [
   {
    "value": "hold",
    "label": "Hold the PR and ask",
    "recommended": true,
    "description": "Session end does everything else, then stops before the push. It shows the broken promise and asks: fix it in one more spec, open the PR anyway, or remove the promise.",
    "example": "\"Promise broke: payload/PIN matches payload/ (`node scripts/pin-payload.mjs --check` exit 1). Fix, open the PR anyway, or drop the promise?\"",
    "tradeoff": "An unattended queue waits for you at its very end; nothing else is lost."
   },
   {
    "value": "report",
    "label": "Open the PR, list it in the report",
    "description": "The PR opens as usual; the broken promise is a finding on the session-end page and in the private report.",
    "example": "The PR is up, and the report's first line is the broken promise.",
    "tradeoff": "A PR that breaks a promise can be merged by someone who did not read the report."
   }
  ],
  "recommendation": "A broken promise is the \"broken\" case of the queue rule (stop only for mandatory or broken work). The stop costs nothing because the queue is already finished, and it keeps a broken guarantee out of a PR.",
  "affected": [
   "run-promises"
  ],
  "note": "Answered in chat: \"Hold the PR, ask\""
 },
 {
  "id": "source",
  "status": "clarified",
  "answer": "page",
  "question": "Where does each promise's command live?",
  "context": "tidy already runs commands listed under checks: in joycraft.yaml. A promise also needs words a person and the reviewer read: what is promised and why.",
  "options": [
   {
    "value": "page",
    "label": "One table in docs/context/promises.md",
    "recommended": true,
    "description": "Each row: the promise, its check command, why it matters. cleanup.mjs reads the table itself; joycraft.yaml gets nothing new.",
    "example": "| AGENTS.md stays under 32 KB | `test $(wc -c < AGENTS.md) -lt 32768` | Codex drops the file past 32,768 bytes |",
    "tradeoff": "A new built-in check in cleanup.mjs (about 40 lines plus tests)."
   },
   {
    "value": "yaml",
    "label": "Words on the page, commands in joycraft.yaml checks:",
    "description": "No new runtime code: each promise is a checks: entry, and the page links to its name.",
    "example": "checks: - name: promise-codex-bytes  run: test $(wc -c < AGENTS.md) -lt 32768",
    "tradeoff": "Two places to keep in step; a renamed check silently orphans its row, and the user must never edit joycraft.yaml by hand, so every edit goes through an agent."
   }
  ],
  "recommendation": "One source of truth that a person can read and edit; the finding points at the exact row that broke.",
  "affected": [
   "run-promises",
   "promises-page"
  ]
 },
 {
  "id": "offer",
  "status": "clarified",
  "answer": "close-and-setup",
  "question": "Where do promises come from?",
  "context": "Your note asked whether this is a project thing or a brief thing (example: a brief to improve performance by 22%). Both, at different times. A brief goal is a change: \"make search 22% faster\" is a Done when line, checked once by that feature's specs. A promise is what must keep holding after any feature ships: \"search p95 stays under 180 ms\". So the 22% goal belongs to the brief while it is drafted, and once it ships, the result it reached can become a project promise so later features cannot undo it. The promises page stays project-level; the question is which moments add rows.",
  "options": [
   {
    "value": "close-and-setup",
    "label": "Feature close proposes, setup seeds",
    "recommended": true,
    "description": "At feature close, for each Done when line that sets a level that should keep holding, the agent proposes one promise row with its command; it writes rows only on a yes. Setup also proposes up to three promises the project already keeps.",
    "example": "Close of the search feature: \"Done when 'search is 22% faster' now measures p95 = 176 ms. Keep it as a promise: search p95 stays under 180 ms (`pnpm bench search --max 180`)?\"",
    "tradeoff": "One more question at close, only for features that set a level."
   },
   {
    "value": "interview",
    "label": "The interview asks while the brief is drafted",
    "description": "When a brief is written, the interview asks which Done when lines should become promises after shipping.",
    "example": "Interview: \"After this ships, should 'search 22% faster' become a standing promise?\"",
    "tradeoff": "Asked before the level is known; the number to keep is a guess until the specs measure it."
   },
   {
    "value": "setup-only",
    "label": "Setup only",
    "description": "Only setup proposes promises; features never add any.",
    "example": "",
    "tradeoff": "New guarantees from features are never recorded."
   }
  ],
  "recommendation": "Close is the first moment the real level is known and measured, so the promise records a fact, not a target.",
  "affected": [
   "promises-page"
  ]
 },
 {
  "id": "dogfood",
  "status": "clarified",
  "answer": "yes",
  "question": "Does Joycraft's own repo get a promises page in this feature?",
  "context": "The dogfood rule says the repo runs what it ships. Candidate promises here: AGENTS.md stays under the Codex 32 KB limit (8,277 bytes today), and payload/PIN matches payload/ (`node scripts/pin-payload.mjs --check`).",
  "options": [
   {
    "value": "yes",
    "label": "Yes, in the same feature",
    "recommended": true,
    "description": "A last spec writes docs/context/promises.md for this repo with 2-3 rows and its map row.",
    "example": "Session end of the next feature runs those checks for real.",
    "tradeoff": "A small extra spec."
   },
   {
    "value": "later",
    "label": "Later, as its own small job",
    "description": "Ship the mechanism first.",
    "example": "",
    "tradeoff": "The mechanism ships without a real user."
   }
  ],
  "recommendation": "The first real run should be ours, before any user's.",
  "affected": [
   "dogfood-page"
  ]
 }
]
---
# Feature intent

Add a project-level promises page: standing guarantees about the product, each
with one command that checks it, re-checked as a whole product rather than per
spec. Source: Justin McCarthy, "Brownfield Factories", AI Engineer Code Summit
(5:12–5:37: write down the promises a product keeps and keep them in a loop).
Maintainer request, 2026-11-29: "Yes, draft spec".

## Context and authorization

- Today Joycraft's checks are per spec: acceptance `Check:` lines, `[AC:id]`
  tracing, invariants in `joycraft-decompose`, testing tiers. No page records
  what the product as a whole must keep.
- Existing parts to reuse: `cleanup.mjs tidy` runs at every session end
  (`payload/.agents/skills/joycraft-session-end/SKILL.md`); its `customChecks`
  already turns a non-zero exit with no `path:line:` output into a finding
  (`payload/.joycraft/runtime/cleanup.mjs`, `customChecks`). The reviewer already
  reads every page whose Context Map row matches the change
  (`payload/.claude/agents/joycraft-reviewer.md:12`).
- The talk gives no measured data; this is a cheap, opt-in page, not new
  machinery. The 24/7 background loop from the same talk is out of scope (core
  loop refocus).
- Authorization: draft the brief and specs. Nothing is built until the
  decisions above are answered.

## Goals

### promises-page

**Done when**
- A project with `docs/context/promises.md` (or `<paths.context>/promises.md`)
  holds a table `| Promise | Check | Why |`; each Check is one backticked command
  run from the project root.
- The page's Context Map row reads "Changing anything a promise covers, or
  adding a promise", so the reviewer reads it for a matching change.
- Rows are added per decision `offer`: the page is project-level; a brief's
  goal is a one-time change, and a level it reaches can become a promise.

### run-promises

**Done when**
- Promises run in tidy, once after the last spec of a queue and before the PR
  (`close.mjs --feature`), and at any other session end. A broken one acts per
  decision `run-where`. With every command passing, tidy adds no finding.
- A command that exits non-zero yields one finding at the promise's row:
  `promises.md:<line>: Promise broke: <promise> (<command> exit <n>)`.
- A command that is not installed, or runs past 120 s, is listed under
  `skipped`, not as a broken promise.
- With no promises page, tidy output is unchanged.

### dogfood-page

**Done when**
- Per decision `dogfood`: this repo has a promises page with 2–3 rows whose
  commands pass on main, and a map row.

## Agent work and pending choices

`source` = `page` and `dogfood` = `yes` are settled. Spec 1 waits on
`run-where`; spec 2 on `offer`; spec 3 on specs 1–2. The specs are drafted
with the recommended answers.

## Scope and limits

- No scheduler, cron or background loop.
- No per-tool-call checks.
- Promise commands are the project's own; Joycraft ships no promise content.
