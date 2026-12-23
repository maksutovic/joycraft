# Changelog

Joycraft releases automatically after merges to main. CI verifies the retained
package before publishing through npm Trusted Publishing. This file records the
releases that changed how Joycraft works, newest first. Unreleased entries do not
claim that a release has shipped.

---

## 2.0.0 — Project context with native everyday work

Earlier versions asked for a brief and close even on a small repair. Ordinary
questions and reversible edits now use the host, the project map and focused
checks. Ask for a recorded small job to keep the earlier brief and close workflow.
Multi-session, sensitive and queued changes keep independent review.

Separate live use from fallback in a spec and set a minimum execution count
when it matters. Captured passes need a matching, successful unpatched command.
Status and feature close flag earlier evidence when its inputs change. The
original acceptance stays in the record. A recorded job that becomes a queued
feature now requires feature closure.

Counted live paths require a `joycraft-count` line from the captured run. An
unreadable decision file now leaves other handoff warnings visible and withholds
archive readiness.

### What's new

- **Betas.** `npx joycraft@beta update .` installs the next version before it is final. A
  beta adds one skill: say "Joycraft problem: ..." and the agent keeps a note on your
  computer. `npx joycraft@beta beta status` lists every beta project on your computer with
  its version and notes, and `beta report` prints all notes. `beta leave` puts back the
  stable version you had (a project that had none gets the newest stable one). It shows a
  plan first, and when it was cut short, the same command finishes it. Only a project on a beta hears about newer betas. Nothing is sent.
- **The standing check.** `node .joycraft/runtime/standing.mjs` is one command for CI,
  before a deploy and at push. It also sees work that never used Joycraft. It stops
  when a row of the promises page fails, runs out of time or cannot run; when its
  command was changed or removed since the work started, without your words on that page; when a spec says done with
  no review; when a brief states a limit that no check keeps; and when a known problem
  is past its date. Its guide tells the agent how to write one test that opens every
  screen and counts outside calls, writes and database statements. Set `standing.stage`
  to `building` and it only warns; `released`, the default, stops. Nothing runs it until
  you add it to CI, the deploy or a hook; setup offers that. When a
  test file changed, it shows the changed lines and does not stop. A failed check shows the
  sentences that its test wrote. `standing.timeout` is the seconds one check may take (300);
  what a check started, such as a database or a server, is stopped when the check ends. Work
  added before the check came is not held against you. Without a readable Git history it stops,
  because it cannot see a removed check. It cannot see what no check covers, such as a slow browser.
- **Review copies go when the queue is done.** A reviewer breaks the code in a copy of the
  project. Now `node .joycraft/runtime/scratch.mjs take <feature>` gives it one: your current
  files, without ignored ones such as `.env`, and the installed JavaScript packages, so
  nothing is installed again. Each reviewer gets a new copy and removes it with
  `scratch.mjs release <path>`. The end of a feature or a small job removes what was
  forgotten. When a queue stopped halfway, a later session names copies older than a day and
  the command that removes them (`scratch.mjs clean --stale`). Only folders that Joycraft
  made for this project are removed.
- **Known problems have a date.** A promise row with `Known problem until <date>` and your
  words stays open until that date. Each session starts with one line that names it.
- **Someone uses the product before you do.** When a finished feature changes what people
  see or do, a fresh agent uses it as a person would, with its own words and with older
  data. Then the agent checks the work against every request you made. The final message
  says what is done, what nobody tried and what it needs from you.
- **You see the choices the agent made for you.** Before a queue starts, the agent lists each
  rule, limit, value or service that it chose and you did not. The final message lists them again.
- **Fewer stops while you are away.** A second failed review on the same point stopped a
  spec, also when it found a new, small defect. Now a new defect gets a normal fix. A spec
  stops when the same defect comes back or the review limit is reached.
- **You set the review limit.** Say "allow ten reviews per spec" (`review.rounds`). When
  your `AGENTS.md` says what to do after the last failed review, the agent does that and
  does not stop to ask.
- **No long wait at session start in large repositories.** The check for docs that name
  removed code took minutes in a repository with large data files. It now takes seconds.
- **One line for open features.** An update no longer repeats the same warning for each
  feature with open specs.
- **Preflight.** Before a queue starts, the agent tries each tool, MCP server, sign-in and
  variable that the specs need, while you are still there. If all work, you get one line:
  "Preflight: 9 of 9 work. You can walk away." If not, one message says what is broken,
  which spec waits for it, the one thing to do, and what runs meanwhile. Only a spec that
  names the broken tool waits. It also looks at disk space, sleep (on a Mac) and permission prompts,
  and at files of yours that are not committed: it says how many, where they are, and that the
  feature cannot be closed before they are saved. The agent starts the free spec in the background
  and ends its turn with the message, so that you see it. The end of the queue repeats what is still broken.
  The checks are rows of `preflight.md` in your context folder; setup writes a first version, and
  a small job tries only the tools it uses. The agent sees which commands ran; no output and no
  value of a variable is shown. An open question that holds a spec is in the same message.
  Without the page, or with a row that cannot be read, it does not say that you can walk away:
  the agent writes or corrects the page first. An existing project gets the page when its next
  queue starts. The result stays on your computer, in `.joycraft/local/preflight/`.
- **Council (experimental).** A panel of model CLIs (for example claude, codex and agy) can
  review specs before implementation, review a spec's change, and judge UI
  tournaments. Set it in `joycraft.yaml` under `council:`: members, each stage
  `off`, `high-risk` or `always`, and the number of failed reviews after which
  the council runs (default 2). It is off until you add members. Setup offers
  it once, with the CLIs it found.
- **Councils on the models of the app you are in.** Say "run a council on this change"
  in any app, with nothing set up: three subagents of that app review it, on its own
  models. With members set, `council.seats: { spec: native, code: native, ui: all }`
  lets the app you work in review specs and code with its own configured model, and
  keeps every member for tournaments and for when you name them.
- **Right in every app.** Pages are Claude artifacts only in Claude Code, and local
  pages elsewhere. The drafted `preflight.md` says which app has each MCP server, leaves
  out one that is turned off, and names Antigravity's servers too. Another app skips a
  row that it cannot have.
- **Fewer false alarms in a cleanup.** A folder that your project never had, such as one on
  an external drive, is no missing path. `cleanup.keepWorktrees` names the worktrees that
  you keep on purpose.
- **Your answer starts the agent again.** You no longer say "I answered". A
  local page (`serve --wait`) ends when its last question is answered, and a page
  published as a Claude artifact sends Claude a comment. The message holds no
  answer: the agent reads the brief.
- **A panel for Claude (first version).** `/plugin install joycraft --marketplace
  maksutovic/joycraft` adds a panel beside the chat, in the desktop app and the
  terminal: your waiting questions, your saved councils with a Start button, and
  your context map with what is wrong in each page. The same view for the ChatGPT
  and Antigravity desktop apps is in `plugins/desktop` (experimental).
- **Saved councils and tournaments.** Say "save this council". Later, start it by
  name with what is different this time: `/council release-panel only the login page`
  in the panel's terminal or app, or the same words to any agent. It is kept as
  `council.saved` in `joycraft.yaml`. A code review now needs only `--diff`.
- **Spec review against your own rules.** The council checks a spec against the
  design rules your project states, not against general practice, so an
  unusual design on purpose is not "fixed" back to the common one.
- **UI tournaments.** Members build several versions of one screen; the council
  scores them in a single-elimination or round-robin bracket, and one decision
  page shows them side by side with the ranking. The judge is the council then
  you (default), you alone, or the council alone for unattended runs. Say
  "tournament: 4 contestants, round robin" to change the defaults for one run.
- **Isolated outside members.** Only Claude Code, Codex and Antigravity can join
  from outside, and only on macOS. Elsewhere, subagents of the agent you are in
  stand in, and Joycraft says why. Before anything is sent, Joycraft prints each
  member's CLI, model, effort and vendor, and asks once per project for each vendor.
  A yes covers only the vendors that question named. It names the files it sends and new files Git does not track. Each member
  works on a copy with a temporary home folder and no MCP servers or connectors.
  Files with a name that looks like a secret are left out and named. [Security](SECURITY.md#the-council)
  says what a member can still reach.
- **A missing member never counts as agreement.** The council's result is then
  `INCOMPLETE`, and the headline names who is missing.

- **See which context pages agents use.** `node .joycraft/runtime/map-use.mjs`
  counts, from the Claude Code and Codex logs on your computer, how often agents
  opened each page that the Context Map names, and whether they opened it before
  they changed a file the page names. It prints counts and dates, sends nothing
  and changes nothing. `joycraft-cleanup` uses it to propose rows to cut.

### What changes for 1.x projects

- A promise that cannot run or runs out of time now holds the push at feature close, as a
  broken one does. Before, close only noted it.
- Everyday questions and reversible edits no longer get a brief, an independent
  look or a close. Say "recorded job" to keep the earlier small-job record.
- The decision-page rule applies inside features and recorded jobs. Everyday
  questions go to chat. Antigravity no longer prefers `joycraft-wave` by default.
- Update and doctor refuse install paths that pass through a symbolic link, such
  as a linked `.claude` or `.agents` folder, and name the link.
- `update --yes` across a major version prints the plan and these changes and
  stops. Rerun with `--major` after the user agrees. `--recover` refuses `--plan`.
- Update rewrites the marked block in `AGENTS.md` after a backup. The plan names
  each line in it that is not in the installed version's block. It leaves a
  block it cannot place safely, says why, and the agent asks before replacing it.
- A prompt hook for Claude Code and Codex is available, off by default. When a request
  names auth, payments, deployment, data migration, data deletion or an external API,
  the agent gets one line that names `joycraft-entry`. It never blocks a prompt, sends
  nothing and writes nothing. Say "Turn on Joycraft's prompt hook", or run
  `npx joycraft@latest update . --prompt-hook`. It adds one entry to
  `.claude/settings.json` or `.codex/hooks.json` and keeps your other hooks. Codex runs
  it after you trust it in `/hooks`. To turn it off, delete the entry.
- The `AGENTS.md` block now routes by an explicit list. Do directly: any work that
  fits one session, a new table or migration file included. Use `joycraft-entry`:
  setup, queues, multi-session work, and changes to auth, payment, deployment, live
  data or services.
- Before it builds a feature, the agent sends one message and waits: how each number
  and state you will see is worked out, and its questions with a suggested answer. It
  asks about records that repeat, change, move, disappear or lack a value. Earlier
  versions told it to assume and never ask.
- The rule to ask before a live database, deploy or external API change now
  yields to the project's own rules in `AGENTS.md`.
- `init` on an installed project works as `update`, with the same stop. No
  install writes anything before the user agrees. The printed `--major` command
  names the version the plan showed. A `--harness` list that drops an installed
  host stops under `--yes` unless `--remove-hosts` is given.
- `joycraft-wave` and `wave-ctl.mjs` install only for Antigravity. Its wave
  agents are now `joycraft-wave-implementer`, `joycraft-wave-reviewer` and
  `joycraft-wave-reviewer-deep`; its default implementer and reviewer follow the
  queue. `wave-ctl finalize` needs `--receipt` from verify, commits only the
  reviewed files, and refuses a slug in use or with capital letters.
- A recorded close counts a line only with passing tests or an existing render,
  and stops before any move on an archive path Git ignores. It stops once on
  unstaged changes, because they can be the user's; `--accept` closes without them.
  Review tools are recorded only inside their marked section of `AGENTS.md`.
- Before the first push or pull request, the agent asks once unless the project's
  rules already answer it.
- An approved queue commits its own files on the feature branch without asking.
  A reviewer follow-up outside the spec, or whose recommended answer keeps the
  request, is recorded with `follow-ups.mjs --deferred` and does not hold the
  queue.
- **An open question holds the feature.** `close` and the normal archive stop while the
  brief has an open decision, and `close` prints the question and its options for the
  agent's final message. An answer that comes later asks the agent to build the change, or
  to record that none is needed.
- A new session sees each question that still waits for you. When your message answers one,
  the agent continues that feature and does not start a new one.
- Recording a question or its answer in the brief needs no amendment record. A changed
  answer or other changed text still does. Answer before you squash-merge the branch: a
  squash drops the reviewed brief from the history.
- **A security or data-loss finding is fixed, not put off.** `--deferred` and
  `--dismissed` need `--risk`, and refuse `security` and `data-loss`, also for a problem that was there
  before the feature. The agent adds a fix spec to the queue. When no fix is safe
  without you, it asks, and the feature stays open until you answer. `close` names each
  finding with what became of it: fixed, decided, dismissed or not fixed.
- In a headless run (`CI`, `CODEX_CI=1`, `CLAUDE_CODE_SESSION_ATTENDED=0` or
  `JOYCRAFT_HEADLESS=1`), `artifacts serve` writes the page file and prints its path.
  A tool that shows the page itself, such as an editor panel, adds `--force-serve`
  to serve anyway. `serve --json` prints one JSON line: `{"url","port"}`, or
  `{"file"}` when it wrote a page file. `serve --port <n>` sets the port.
- `update-check.mjs status --json` reports the installed version, the cached
  latest version, whether an update or a new major is available and when the
  cache was checked. It writes no file.
- New guide for tool and plugin authors: `docs/guides/tool-integration.md` lists
  the stable files and JSON commands that a tool can read.
- When `update --yes` stops at a major, it prints the pinned `--major` command
  for an agent that already has the user's yes; a bare `--yes` never applies a
  major. The plan also says `joycraft-wave` installs only for Antigravity.
- A PASS test or command observation reaches `done` only when its receipt ends
  with the `joycraft-evidence:` footer of a green, unpatched run at the reviewed
  commit or later. Every other log the observation cites needs a footer at that
  commit or later too; the refusal names the receipt. Receipts captured without
  a footer must be run again. For a spec that is not done, each footer needs a
  `revision`. A report that cites both a failed and a passed run of one command on the same code is
  refused, unless the failed run is the deliberate one (`--patch`).
- An open-queue line and the major stop say that a user who already said to
  update now is not asked again. `doctor` says when the entry files are not
  wired up instead of a plain `ok`, and names `wiring.mjs`.
- The `AGENTS.md` block adds one line: get the user's yes before changing a live
  database, deploy or external API the agent did not create. Update, init and
  doctor report loose 1.x Joycraft lines as not wired up, and the agent that ran
  the update replaces them with the block as part of the approved update.
- GitHub Copilot CLI can start Joycraft's subagents when Claude Code is installed too: the
  agent files then leave out `model: inherit`. On Antigravity, the queue coordinator
  waits for each subagent's reply.
  A headless `agy` queue needs a long timeout: a 2-spec queue took about
  13 minutes in trials.
- `update --recover` keeps what you changed in a settings file after
  the install, and take out only Joycraft's part. `--recover` also covers
  `AGENTS.md` and `joycraft.yaml`. It first copies each file that changed in a way
  it does not recognize, and names the copies. It stops before any change when a file is
  missing from the backup or a folder it must change is in `paths.readOnly`.
- `init` and `update` stop before any write when `joycraft.yaml` is not valid or
  cannot be edited, when a file they must change is in a `paths.readOnly` folder, when
  a file of yours is in the place of a Joycraft runtime script, when another run or an
  interrupted one is open, and when anything in the plan changed before your yes.
  A file of yours that you save while an update runs is not overwritten: the update stops
  and names the recovery command.
  They also stop when an older 2.x command runs in a project that a newer Joycraft
  installed. The message names what to change.
- `joycraft rollback` is gone. It only undid the move from 0.7. That move is now one way:
  the 0.7 files stay in `.joycraft-backups/`, and `update --recover` still puts back a
  migration that stopped partway.
- The folder move stops in a sparse checkout that leaves its folders off the disk, and
  names the command that brings them back.
- `doctor --json` has a `newer` field when a newer Joycraft installed the project.
- Files that are not UTF-8 are edited without a change to your other bytes, or left
  alone with a message.
- When a later spec changes a file that an accepted spec declared, the agent finishes
  the queue first and reopens that spec once at the end.
- Close stops before the archive when a file changed while its checks ran.
- In a read-only folder, `status.mjs --fix` reports the drift and writes nothing.
- Closing a feature prints each deferred reviewer finding in full, and
  counts them in its first line. It names specs accepted without a PASS review.
  A finding you accepted with a spec, or one from before a reopen, prints as
  `Open at review`, because Joycraft does not record whether a later spec fixed it.
- The push check no longer refuses a line of `=` signs, or comments in `tsconfig.json`,
  `jsconfig.json` and `.vscode/` files.
- A changed review report in another feature is a note at close, not a stop. A report
  whose only change is Windows line endings still counts as accepted.
- A `seen:` line counts only for an image, PDF or HTML file. Close names new files it
  left out and files you had already staged.
- `doctor` fails when `joycraft.yaml` is not valid. On an older major version it
  checks the files and names `update`. It no longer calls files edited when only
  their line endings changed.
- `init` and `update` stop in your home folder, unless Joycraft is installed there.
- A crafted link in Markdown can no longer run a script in a page Joycraft builds.
- With `--json`, `init` and `update` print one JSON object for every stop, with
  `status` and `exitCode`.
- A new install keeps Joycraft's working files in `joycraft/features`,
  `joycraft/archive` and `joycraft/context`, not in `docs/`. Install writes
  these three paths in `joycraft.yaml`, so other tools that read the file find them.
- Update moves no file. When `joycraft.yaml` has no paths, update writes the
  folders the project uses now (for a 1.x project, `docs/features`,
  `docs/archive` and `docs/context`), with a backup. A project with no
  `joycraft.yaml` and these `docs/` folders keeps them.
- The update plan offers the move to `joycraft/` as a separate step. It lists the
  `git mv` commands and the files it rewrites: `joycraft.yaml`, the lines in
  `AGENTS.md` and `CLAUDE.md` that name the folders, and links in the context
  pages. After an applied update, the output ends with one question about the
  move, for the agent to ask word for word. `layout.mjs move --yes` moves;
  `layout.mjs move --decline` stops the offer. The move refuses while a feature
  has a spec queue, here or on an unmerged branch. Update does not offer it while this checkout has one. The preview also lists
  the other files that name the old folders, for example tests and tool
  settings. The move does not change those files. In the context pages that move,
  relative links to pages that stay are updated.
- The move checks everything before it writes. It refuses, and says why, when a
  destination is taken, a folder on the path is linked or is its own Git
  repository, a file it must edit is linked or is not UTF-8, or a read-only
  folder overlaps, or a link such as `AGENTS.md` points into a folder that moves. A
  failure on the way is undone, and so is a move after which a Context Map link no
  longer resolves. Paths with backslashes are listed for you, not rewritten.
- Cleanup has fewer false alarms. A page that a mapped page links to counts as
  mapped. `missing-path` skips a "do not create" rule and sections headed Proposed,
  Deferred or Open. Tidy reports a finding in a section headed Proposed, Deferred
  or Accepted and does not edit it. Tidy shows how many findings it left out, for
  each check.
- For scripts that read finding ids: a linked `AGENTS.md` is `entry-file-linked`,
  and loose 1.x lines are `loose-joycraft-lines`. Both were `managed-block`.
- `paths.readOnly` in `joycraft.yaml` lists folders that people keep by hand,
  for example `[Wiki]`. It cannot name `.joycraft-backups`. Joycraft reads and maps their pages. It never edits,
  moves or deletes them: tidy and cleanup report a stale page there for the
  owner, `tidy --verify` refuses an edit there, close refuses a staged one and
  names a queue commit that has one, no Joycraft script writes its output there, age-out and archive
  links skip them, and the context helper marks their results and writes no
  report there. `config.mjs --writable <path>` tells an agent if it may edit a page.
  Links and letter case are followed. A hard link to such a page is not detected.
- The context skill writes a decision you state at once and says where. Before, it
  showed a diff and asked first, and a decision was lost when you moved on. Facts from
  notes and screenshots still wait for your yes.
- Decision pages show paragraphs, lists, `code` and bold text in a question's
  context. A page with a long document keeps a link to its questions in view.
- `wave-ctl verify` runs the project's recorded test command, and stops when there
  is none. It no longer assumes Vitest.
- Setup asks once whether the project has a folder of hand-kept docs and records
  it in `paths.readOnly`. Setup creates `project.md` only when `AGENTS.md` or a
  read-only page does not already state the project's purpose.
- To go back, take `paths.readOnly` and any `council:` or `standing:` section out of
  `joycraft.yaml`, because the 1.14.3 scripts stop on them. They also stop on a `deferred` entry in the
  `follow-ups.json` of an open feature: close the feature first. With a customized 0.7
  skill kept by `--keep-custom`, move that skill away first. Then run
  `npx joycraft@1.14.3 update . --yes`. If you turned on the prompt hook, delete the entry that names `route-hint.mjs`. 1.x receives no more releases.
  In a project whose `package.json` sets `devEngines.packageManager`, npm 11 refuses
  `npx`: use `pnpm dlx joycraft@1.14.3 update . --yes`.
- To stay on 1.x with no notice, say "Turn off Joycraft update checks". With "Stay on
  this version", 1.14.3 still names 2.0 in each session.

Only 0.7 needs migration.

## 1.14.3 — Tunable & risk-escalated Antigravity reviewer (`joycraft.yaml` `review:`, `joycraft-reviewer-deep`)

### Added
- **Per-repo reviewer configuration (`joycraft.yaml` `review:`).** Projects can set `review.model` (`auto` | `flash` | `inherit` | `pro`, default `auto`), `review.escalateTo` (`inherit` | `pro`, default `inherit`), and `review.highRiskPaths` globs validated by `.joycraft/runtime/config.mjs`.
- **Deep cold reviewer & deterministic risk escalation (`joycraft-reviewer-deep`, `wave-ctl.mjs review-tier`).** Installs `.agents/agents/joycraft-reviewer-deep.md` (with omitted frontmatter `model:` so runtime `Model` controls the tier) alongside fast `model: flash` `joycraft-reviewer.md`. `wave-ctl.mjs` (`init`, `review-tier`, `verify`) keeps standard diffs on `flash` and escalates deterministically on high-risk paths (`auth`, `security`, `crypto`, `migrations`, `billing`, `payments`, `rls`, `permissions`, `.sql`, or `highRiskPaths`), `securityFlags`, `--deep`, or repeated failures (`--failed` >= 2).

---

## 1.14.2 — Antigravity native wave execution and read-only flash reviewer

### Added & Changed
- **Antigravity wave runtime and skill (`wave-ctl.mjs`, `joycraft-wave`).** Single-session Antigravity features can now run `node .joycraft/runtime/wave-ctl.mjs` (`init`, `verify` with deterministic typecheck/build/test/security/anti-tautology/mutation checks + `--delta`, and `finalize` with `Joycraft-Wave` and `Joycraft-Receipt` git trailers) alongside `joycraft-wave` parallel worker orchestration.
- **Antigravity-native subagent templates (`payload/.joycraft/templates/antigravity/`).** `joycraft init`, `joycraft update`, and `payload/scripts/export.mjs` for `antigravity` now emit Antigravity-native `.agents/agents/joycraft-implementer.md` (`model: inherit`) and strictly read-only `.agents/agents/joycraft-reviewer.md` (`model: flash`, `read_file`/`run_command`/`send_message` with no write/edit tools). Other host installs (Claude Code, Codex, Pi, Oh My Pi, Copilot, OpenCode) do not change.

---

## 1.14.1 — Antigravity custom subagent write and shell tools

Antigravity custom subagents under `.agents/agents/*.md` default to read-only permissions when the `tools` frontmatter field is omitted, so `joycraft-implementer` and `joycraft-reviewer` installed by `1.14.0` lacked file-write and shell-execution tools and forced the coordinator to redefine them at runtime. `joycraft init`, `joycraft update`, and `payload/scripts/export.mjs` for `antigravity` now emit explicit `tools` (`read_file`, `edit_file`, `write_file`, `run_command`, `send_message`) on agents without a restricted tool list, while keeping `joycraft-look` restricted to `read_file`. Existing installs for other hosts do not change.

---

## 1.14.0 — Update names unfinished queues

### Added

- **Update names unfinished queues.** `update` now lists each feature whose queue
  has specs that are not done: "2 specs in search are not done. If you update now,
  they follow Joycraft 1.14.0 rules. You can update after the queue." `update --plan
  --json` gives the same facts as `openQueues: [{ feature, notDone }]`. In a
  terminal the question becomes "Update now? (No waits until the queue ends)".
  The agent's update steps ask once when `openQueues` is not empty, and automatic
  updates wait until the queue ends. Before, an update in the middle of a queue made
  the remaining specs follow new rules without a word.

### Changed (this repository only)

- The Joycraft repository runs the newest published release, not the branch build.
  The `joycraft: link:` devDependency from 1.13.1 is removed: `npx joycraft@latest`
  updates the repository's own install, and `pnpm jc` runs the branch build on
  purpose. Nothing changes for projects that install Joycraft.

---

## By 1.14.0 — Harden runtime YAML, redaction, artifact emphasis, and brief parsing

- `config.mjs`: handle backslash escapes (`\"`) and doubled single quotes (`''`) inside YAML flow lists (`splitFlow`) and comment stripping (`stripComment`), and define map keys with `Object.defineProperty` so `__proto__` keys do not mutate object prototypes.
- `redact.mjs`: redact `Authorization` headers inside JSON/quoted strings (in addition to raw headers) idempotently.
- `artifacts/document.mjs`: prevent overlapping inline emphasis tags (`*__*__`) from emitting crossing `<strong>`/`<em>`/`<del>` HTML tags.
- `close.mjs`: skip fenced code blocks in `doneWhenLines` and `lookResult`, and stop `doneWhenLines` before `Look:` lines and blank-separated trailing prose.

---

## 1.13.4 — Antigravity custom subagents

`joycraft init --harness antigravity` previously installed `.agents/skills/` and `.joycraft/`, while exporting the `joycraft-implementer`, `joycraft-reviewer`, and `joycraft-look` custom subagents only for Claude Code under `.claude/agents/`. Antigravity discovers custom subagents under `.agents/agents/`, so Antigravity sessions did not receive Joycraft's built-in implementer, reviewer, or look subagent definitions. `joycraft init`, `joycraft update`, and `payload/scripts/export.mjs` for `antigravity` now also install translated custom subagents into `.agents/agents/joycraft-{implementer,reviewer,look}.md` with Antigravity YAML frontmatter (`subagent: true`, `mainAgent: false`, `read_file` tool mapping, `flash` model mapping for `joycraft-look`, and `.agents/skills/` paths). Existing installs for other hosts do not change.

---

## 1.13.2 — Antigravity host support

Running `joycraft init` inside Antigravity previously rejected `--harness antigravity` and fell back to `claude` when no `--harness` flag was passed, installing skills into `.claude/skills/` where Antigravity does not discover them. Joycraft now registers `antigravity` (with alias `agy`) as a first-class host, auto-detects it from `ANTIGRAVITY_*` environment variables, and installs skills into `.agents/skills/` alongside `.joycraft/`. No existing host installs change.

---

## 1.13.1 — npx joycraft works inside the Joycraft repository

Inside the Joycraft repository, `npx joycraft` used to fail with "command not
found" (or run an old global copy): npm treats the repository's own package as
the one to run, and the repository never linked its own CLI. A `link:.`
devDependency now links it, so `npx joycraft update . --yes` there runs the
repository's build. Nothing changes for projects that install Joycraft.

---

## 1.13.0 — Promises a project keeps, checked at every session end

### Added

- **Tidy runs the promises page.** When `<paths.context>/promises.md` holds a
  `| Promise | Check | Why |` table, `cleanup.mjs tidy` runs each row's
  backticked command from the project root through the same runner as
  `checks:`. A non-zero exit is one `promise` finding at the row:
  `Promise broke: <promise> (<command> exit <n>)`. A row with no command is a
  `Promise has no command` finding. A command that is not installed or runs past
  120 seconds is listed under `skipped`. Start advice and the plain
  `cleanup.mjs` report run no promise command, and with no page tidy prints
  what it printed before. `cleanup.mjs --checks` lists `promise`.
- **A broken promise holds the PR.** Session end stops before its one push when
  tidy reports a `promise` finding. `close.mjs --feature` runs the promises
  before the archive: on a broken one it prints a `Hold the push` line for each,
  archives nothing and exits 3. The agent asks the person to fix it in one more
  spec, change or remove the promise, or open the PR anyway, then runs the close
  again. `--accept-promise <page>:<line>` (repeatable) opens anyway
  past that row and prints a note naming it.
- **Setup and feature close propose promises.** The knowledge reference routes
  a standing guarantee and the command that checks it to the promises page,
  with the table format, one example row and the map row "Changing anything a
  promise covers, or adding a promise". Setup proposes a promise only for a
  guarantee the project states or CI checks that the recorded test gate does
  not cover. It runs each command on the current checkout first and drops one
  that fails or needs local env files; with none left it says nothing about
  promises. It writes the page only on a yes. A promise command must pass on a
  clean checkout with no local env files. At feature close, session end proposes one promise row for each brief
  `Done when` line that sets a level that should keep holding, with its command
  and the measured value; a feature with no such line gets no question. `init`
  writes no promises page.

### Fixed

- **No more update offer for the version you have.** An `update` that changes no
  file now records the running version in `.joycraft/installation.json`. Before,
  a release that changed no installed file left the old version there, and the
  session-start check kept offering it.
- **tidy no longer flags a mapped new page.** `new-doc` skips an added page that
  `AGENTS.md` or `CLAUDE.md` links, names in backticks or @-imports, as the
  `unmapped` check reads them; other new pages still count.


## 1.12.0 — Ask only real choices on a page, and a measured reviewer effort

The open items of the Lance Martin talk panel on 1.11.0: rules that asked for more
than they meant, pointers to settings nothing records, and a reviewer that ran
at whatever effort the session had.

### Changed

- **Only a choice between options needs a decision page.** The managed ask line
  in `AGENTS.md` now says a choice between options goes through Joycraft's
  decision artifact, and one quick yes/no or an open question with no options
  stays in chat. Before, it said to answer or approve anything only through the
  artifact. The references no longer keep their own copies of the exception.
- **A small job with no output a person reads skips the Look.** A refactor, or a
  flag with no output change, writes `Look: not needed: <why>`, and `close.mjs`
  accepts it. A `Look:` line is still required, and `not needed` without a
  reason is refused. The managed Work line is reworded to say so and stays
  inside its word cap.
- **The reviewer runs at medium effort.** The reviewer agent now sets
  `effort: medium`. Before, it set none and ran at the session's effort. A
  sweep at low, medium and high effort (3 runs each) found that low missed more
  defects, and high gained in no judged group by more than the run-to-run
  tolerance, at 1.5 times the cost. The Agent tool's `effort` parameter and
  `CLAUDE_CODE_EFFORT_LEVEL` still override it.

### Removed

- **Pointers to model and effort choices that nothing records.** The entry
  skill, `setup.md` and the verify skill no longer tell the agent to reuse
  model, effort, role or concurrency choices from preferences. Question style
  and inspecting the host stay.

### Update notes

- `update` rewrites the managed block in `AGENTS.md`: the ask line now limits
  decision pages to choices between options, and the Work line has the
  `Look: not needed: <why>` case.

---

## 1.11.0 — Restate before the brief, and six runtime fixes

A panel applied Lance Martin's talk "Your Old Prompts Are Making Claude Worse"
(Anthropic, AI Engineer NYC) to Joycraft 1.10.3. Each fix below was reproduced
before it was made.

### Added

- **Entry restates a long request before the brief.** When a request is a long
  context dump, or the agent assumed something that changes scope, entry restates
  it in chat (goals, constraints, assumptions, open questions) and writes the
  brief only after the user confirms or corrects it. The confirmed restatement
  goes into the brief. A short request with nothing assumed skips it.

### Fixed

- **Worker trees start from the coordinator's tree.** A coordinator in a linked
  worktree gave workers main's HEAD as their base, could not create a tree when
  the queue existed only on its branch, and never pruned finished trees.
- **Dispatch checks only the role's files.** An edit to an unrelated skill, or a
  CRLF checkout, no longer refuses every dispatch. An edited role file still does.
- **Test commands start on Windows.** `evidence.mjs` and the small-job close run
  `.cmd` shims (`pnpm`, `npm`, `npx`) through `cmd.exe` with quoting. In
  `evidence.mjs`, a timeout stops the whole process tree.
- **The Stop hook no longer loops on problems only a person can settle.** On a
  repeated stop where every problem needs the user (a pending completion journal,
  a missing or changed legacy decision file), the gate lets the agent stop and
  shows the problems to the user. Every other problem still blocks. The gate also
  no longer lists worktrees on each stop.
- **Update-check settings hold across worktrees.** A policy, pin, snooze or cache
  set in the main checkout holds in its linked worktrees when Joycraft is
  installed there; a subfolder install and a plain repo behave as before.
- **Changed-file lists keep non-ASCII names** (`git diff -z`), so a declared
  input such as `src/café.ts` is no longer listed as outside the spec.

### Changed

- **Implementers start lighter.** Implementer startup prints the spec's own
  queue entry, and the implementer agent no longer loads the whole implement
  skill and `dispatch.md`. It carries the worker rules itself, skips the update
  check, and names a cross-boundary counterpart in its final message for the
  coordinator to add.

### Update notes

- Entry now asks one extra chat question after a long request: the agent's
  restatement, which you confirm or correct before the brief is written.

---

## 1.10.3 — Fixes from the 1.9.3 and 1.9.4 review follow-ups

The 1.9.3 and 1.9.4 features still held 35 review follow-ups. Most needed no work;
these four were real.

### Fixed

- **An amendment for a commit with no brief on one side can be recorded.** When a
  brief commit's first parent has no brief (a merge from a branch without it),
  archive's refusal prints `fromSha256 null` instead of the hash of empty content,
  which no record could match. A `brief-amendments.json` entry with `null` for that
  side passes; `archive.md` says so.
- **Reopen and submit say when an accepted report is missing.** `reopen` on a done
  spec whose accepted report file is missing or not valid JSON names that path and
  says to restore it from Git, instead of "no input changed". `submit` lists such a
  spec in its warnings with `git checkout HEAD -- <path>`.
- **A reviewer in a worker tree gets a fresh report path.** Reviewer startup skips
  a report path that exists in the coordinator's tree as well as its own.
- **The isolation warning reads all of `.claude/agents`.** `worktrees.mjs create`
  no longer fails on a directory whose name ends in `.md`, and it warns about an
  `isolation: worktree` agent file in a subfolder, which Claude Code also loads.
- **`dispatch.md` gives the reason for the `cd <worker-root> &&` form**, as the
  implementer agent does.

## 1.10.2 — Review follow-ups that are handled stop being questions

Field use of 1.10.0 showed reviewers filing checks that passed, other specs' files
and archived test tags as follow-ups, and status asking about each one with no way
to answer it, so a feature could not close.

### Fixed

- **A `note` class for findings that need no work.** A reviewer files a passed
  check, another spec's file, an archived feature's tag, a "Deferred until deploy"
  item or log noise as a `note`. A note never blocks completion, and status never
  asks about it.
- **Reviewers are not shown other work as their own.** Reviewer startup lists
  changed files of sibling specs as `siblings` and tags from archived features as
  `archivedTags`; reviewers do not file them. A tag that names a criterion of the
  current queue is never an archived tag.
- **Handled follow-ups are recorded.** Each feature may hold `follow-ups.json`, and
  `follow-ups.mjs` records a follow-up as fixed (by a spec), decided (by a brief
  decision) or dismissed (with a reason). Status and `close.mjs --feature` stop
  asking about handled follow-ups, and a malformed `follow-ups.json` fails the gate.
- **The implement skill triages follow-ups after each review wave.** A defect gets
  a fix spec in the same queue without a question, a scope change becomes a brief
  decision, and the rest are dismissed. The skill again states the `isolated` mode
  and owner-acceptance rules that an earlier trim weakened.
- **A test that cannot fail blocks the spec.** The reviewer's definition of a
  blocking finding now names a test shown unable to fail, even when the code is
  right.
  The reviewer benchmark reviews its seeded test that cannot fail 5 times and needs
  a 40% catch rate, since one review was a coin flip.
- **Startup works in a linked worktree.** The default expected manifest is the
  coordinator tree's install (its worker record or the queue lease), not the main
  checkout's, which may be another branch with no install.
- **The `AGENTS.md` size budget counts only the project's own text.** Joycraft's
  managed block and review-loop section are not counted. The check stays advisory.

### Update notes

- **Leftover 1.10.0 follow-ups can be dismissed.** A feature that cannot close
  because of noise follow-ups closes after you record each one with
  `follow-ups.mjs --dismissed <reason>`; the records go in the feature's
  `follow-ups.json`. New reviews file such findings as `note`.

## 1.10.1 — The AGENTS.md block names no fixed doc pages

A field report against 1.10.0 showed a project guard, which checks that every page
named in `AGENTS.md` exists, fail right after the update: the block named a brief
path with a placeholder and a fixed traps page that the project keeps elsewhere.
The same report showed `update --plan` say the block would not change before
`update --yes` rewrote it.

### Fixed

- **The block names no fixed doc pages.** The small-job lines name the brief as a
  `brief.md` in a slug folder under the features folder (`paths.features`), and add
  a trap to the page that the Context Map names for traps. Only when the map names
  none does the agent make `traps.md` in the context folder, with a map row. The
  look renders go under `.joycraft/local/looks/`, with no placeholder path.
- **`update --plan` tells the truth about the block.** When the project's block
  differs from the one the update writes, `--plan --json` reports
  `managedBlock.updated: true` and the backup folder, and the plain plan says it
  will update the block. A current block still reports no change.
- **The agent reconciles a rewritten block.** After an update rewrites the block,
  the update guide says to run the project gate, read the new block against the
  Context Map and map or make any page it names that the project lacks, then tell
  the user what changed. `entry-check.mjs` reports such a page as `block-page`, and
  `update` prints a line for it.

## 1.10.0 — A short path for one-session work

Trials showed that a small change paid for the whole feature loop: setup and meta
questions, a spec, a reviewer and several close steps. This release gives work that
fits one session a short path of its own, makes feature runs ask less and say the
next command, and makes the reviewer test what it reviews.

### Changed

- **One-session work takes a short brief path.** Joycraft's block in `AGENTS.md`
  has a Work line. Work that fits one session, where every open choice has a safe
  default and nothing touches auth, payment, deploy or a data migration, gets a
  brief with "Done when" lines, a build, a look and one close command
  (`close.mjs`). The close runs the tests the brief records, marks each line and
  makes one commit. Other work, or a job that needs an owner answer or fails the
  same check twice, becomes a feature. The reply starts with a `Path:` line.
- **A fresh agent looks at the result.** Before the close, a look agent (Claude
  Code: `joycraft-look`, a small read-only agent) gets only the user's words and
  renders of the default state and of a state where the inputs disagree, and
  quotes any two statements on the screen that disagree.
- **Feature runs ask fewer questions.** A feature session asks no setup or meta
  question. A brief with no open decision gets no decision page, and a project
  with no recorded question style gets a page of decisions with one line on how
  to change it.
- **The runtime prints the next command.** Startup, the coordinator claim,
  `submit` and `finalize-review` print `next`. `dispatch-start.mjs` fills missing
  flags from the current folder and the coordinator lease, and names every flag
  still missing in one refusal. A claim records `baseRevision`.
- **One close command for a finished queue.** `close.mjs --feature <slug>` runs
  the records, tidy, prune and archive steps of session end in order.
- **`joycraft update` refreshes Joycraft's block in `AGENTS.md`.** When the text
  between the `<!-- joycraft:managed -->` markers differs from the current block,
  `update` rewrites only that text, saves the previous file under
  `.joycraft-backups/update-<stamp>/files/AGENTS.md` and prints one line with the
  backup path. It also does this when no Joycraft file changed. Every byte outside
  the markers stays. With no markers, one marker or markers in a code fence, and on
  `init`, it does nothing; `--plan` says it will update the block.
- **The reviewer probes the change.** Green tagged tests alone pass no criterion.
  The reviewer tries input the change trusts in tampered form, breaks the code a
  test covers in a scratch copy to see that the test can fail, and checks changed
  docs against the code. A test that stays green or a false doc line is
  `blocking`, and a reproduced defect is never a `follow-up`. The reviewer reads
  only `AGENTS.md`, the map pages and the verify skill at start.
- **The update notice is one line.** For a patch or minor release, the
  session-start check prints one plain statement and does not repeat it for 7
  days. Automatic updates and migrations keep the full flow.

### Added

- **Git is settled at setup.** Setup runs `git init` on a bare project, asks once
  on a project with files and records a no. Submit and startup stop early with a
  plain message when the folder has no Git commit.
- **Reviewer agent ID bound at finish.** A Claude Code reviewer child cannot see
  its own agent ID; the coordinator now passes it to `finalize-review
  --reviewer-agent`, and `completion.mjs bind-reviewer` does the same for a FAIL
  or UNVERIFIED report. The ID is written only after every check passes.
- **A look before submit** on a spec that changes what a user sees.
- **Maintainer tools (not shipped):** a trial breakdown analyzer, a look-agent
  evaluation and a reviewer benchmark. The recorded benchmark run caught 5 of 18
  replayed defects (floor 4), found 5 of 8 seeded ones, raised no false finding on
  the controls and found the vacuous test.

### Fixed

- Smaller queue fixes: `evidence` accepts an argv as `run` emits it, one queue
  refusal names every bad input kind, `status` accepts `--queue` and lists briefs
  with no queue, and packets read only `AGENTS.md` and the role skill first.

### Update notes

- **Run `joycraft update` to get the new Work line.** It rewrites only the text
  between the managed markers in `AGENTS.md` and keeps a backup.
- **sl3-06 (a batch-end reviewer for a run of small jobs) is not in this
  release.**

## 1.9.4 — Field follow-ups for queue runs

A field project's four-spec queue showed what happens when a later spec has to
change an accepted spec: nothing warned, the accepted spec could not be reviewed
again, and a re-review overwrote the earlier report. This release adds a supported
path for that, and closes smaller gaps from the same run.

### Update notes

- **`completion.mjs reopen` moves a done spec back to review.** When a later spec
  changes a done spec's accepted code, check or fixture input, `submit` now warns
  and prints the command. Run it, review that spec again, and accept the new report
  with `finalize-review`. The old report stays on record in the queue.
- **Each review gets its own report path.** When `review-<id>.report.json` already
  exists, reviewer startup gives `review-<id>-r2.report.json` and so on. Use the
  path startup prints, even if the project names another one.

### Added

- **Reopen a done spec.** `reopen --reason` works only for a spec accepted by a
  PASS review whose bound code, check or fixture input changed. It keeps the old
  accepted report in `reopened`, and the spec's review rounds count afresh.
- **A warning for host worktree isolation.** `worktrees.mjs create` names each
  project agent type whose frontmatter sets `isolation: worktree` and says to
  launch the worker as one without it.

### Fixed

- **A re-review no longer overwrites the earlier report.** Before, a second review
  wrote to the same path, and the review-round count fell back to 1.
- **Clearer rules for queue runs.** The implement skill reruns a spec's focused
  tests after any integration edit and names agent types with `isolation`
  frontmatter. The update guide says to update only between specs, while no
  implementer or reviewer runs.

## 1.9.3 — Parallel worker dispatch fixes

A coordinator that ran two specs in parallel hit three problems in 1.9.2: its
implementer could not reach its worker tree, startup refused the first spec, and
the coordinator said the same thing twice. A second trial showed reviewers losing
time on startup and on two refusals that did not say what to fix. This release
fixes both.

### Update notes

- **A coordinator no longer passes workspace flags or host worktree isolation
  for parallel specs.** Create each worker tree with `worktrees.mjs create`, launch
  the worker as a plain agent (in Claude Code, no `isolation` on the Agent call)
  and name the printed `workerRoot` in its task.

### Fixed

- **A parallel implementer starts without hand-added workspace flags.**
  `worktrees.mjs create` records the coordinator's root, and `dispatch-start.mjs`
  reads it, else the coordinator lease, for a spec marked `execution.parallel:
  true`. When neither names it, the refusal prints the same startup with
  `--coordinator`, `--parallel` and `--access` added.
- **One worker home.** The implement skill, `worktrees.md` and `dispatch.md` no
  longer offer the host's own worktree isolation next to the Joycraft worker
  tree. Used together, the worker's sandbox could not reach its tree, and the host
  deleted its own empty tree. The implementer runs each command in a named worker
  root with one `cd <worker-root> && ` prefix.
- **Each stage update is said once.** The implement skill tells the coordinator
  not to repeat its before-dispatch text after the dispatch.
- **A reviewer starts on the first try.** `dispatch-start.mjs --help` prints the
  startup command with placeholders instead of refusing. The reviewer agent
  points to that command and runs commands in its named worker root, and
  `dispatch.md` says the coordinator sends a Claude Code child its agent ID,
  which the child cannot see itself.
- **Two refusals say what to fix.** `check-report` shows the `receipts` field an
  observation needs. Archive's refusal of a brief that changed after acceptance
  names `brief-amendments.json`, each later commit with the hashes its entry
  needs, and `archive.md`. A brief edit after acceptance still needs that record.

## 1.9.2 — Fixes from the 1.9.1 reviews

Reviewers of 1.9.1 left a few small gaps open in the review gate, cleanup, archive
and delivery. None blocked 1.9.1; this release fixes them.

### Update notes

- **More manifests under the docs root need the gate again.** `jsconfig*.json` and
  `deno.json` now need a fresh gate run before push anywhere under the docs root,
  and `pnpm-workspace.yaml` now also in feature and archive folders. `deno.jsonc`
  is now named as a manifest; it already needed the gate.

### Fixed

- **A report that ran one part of a chained gate is refused.** When the recorded
  gate chains commands with `&&`, `||` or `;`, a spec review that ran only one of
  them is refused like one that ran the whole gate.
- **Cleanup skips a check as "Command not found" only for its own command.** The
  shell's not-found line must name a word of the check's `run`; a not-found line
  for a tool the check calls inside its own script no longer skips the check.
  `new-doc` and age-out skip a backlog folder in any case (`Backlog/`).
- **Archive reads every line ending.** When it looks for files that name the
  feature folder, it splits lines on CRLF, LF, a lone CR, U+2028 and U+2029. A
  blank `--owner-instruction` now gets a plain message that it needs the owner's
  words; only a value starting with `--` is told it cannot start with `--`.
- **`setup.md` gets back two phrases** a 1.9.1 trim dropped, and the payload guard
  records why `testing-review.md` stays on-demand (decision `word-cap-split`).

## 1.9.1 — Fixes from the 1.9.0 reviews

Reviewers of 1.9.0 left small gaps open: two in the gate matchers that a user can
hit, a few in archive and cleanup, and reference text that said less than the code
does. None blocked 1.9.0; this release fixes them.

### Update notes

- **Manifests under the docs root need the gate again.** `package.json`,
  `tsconfig*.json` and lockfiles under the docs root now need a fresh gate run
  before push, in feature and archive folders too. Before, `package.json`,
  `tsconfig*.json`, `package-lock.json` and `npm-shrinkwrap.json` counted as records
  anywhere under the docs root, and `pnpm-lock.yaml` in feature and archive folders,
  so an older gate receipt still let the push through. `yarn.lock`, `bun.lock`,
  `bun.lockb` and `deno.lock` already needed the gate.
- **Save a kept probe script as `.mjs.txt`.** A probe script kept as a receipt in a
  feature folder is named like `probe.mjs.txt`, so it stays a record and needs no
  new gate run.
- **Cleanup and archive find the project root from a subfolder.** With no `--root`,
  `cleanup.mjs` and `archive.mjs` start from the nearest folder up that holds
  `.joycraft/`, so tidy run from `docs/guides` reads the project's `joycraft.yaml`
  and runs its `checks:`.

### Fixed

- **Chained gates are caught.** `gate-in-spec` now finds the recorded gate before
  `&&`, `||`, `|` or `2>&1`, and also reads the spec's Implementation and
  verification scope section.
- **Runner aliases are caught.** The report gate check drops a leading `npx`,
  `pnpm exec`, `npm exec` and the `run` of `pnpm run`, `npm run` or `yarn run`
  before it compares, so `npx vitest run` matches a `vitest run` gate. A focused
  run still passes. Re-checking a spec that is already done no longer refuses the
  report it accepted before `tests.gate` was recorded.
- **Archive relinks Markdown in any case.** `.MD` and `.markdown` files that link
  into the feature folder are rewritten like `.md` files.
- **Archive's next step skips comment-only tests.** It names a listed test only
  where the test names the feature folder outside a comment, and calls a line a
  comment only when it surely is one: any doubt counts as code. When every listed
  test names the folder only in comments, it says no path change looks needed and
  still tells the agent to run the gate.
- **As-is archive lists an in-review spec's receipts.** With no acceptance record
  naming a report, it reads the spec's latest review report and lists each receipt
  that is missing or changed.
- **A blank `--owner-instruction` is refused plainly:** the message says it needs
  the owner's words.
- **Cleanup fixes.** `new-doc` skips backlog files; age-out lists a doc whose name
  holds a tab or a quote; a docs root whose case differs from the one Git tracks is
  named as such; a `checks:` command whose missing tool hides behind a pipe is
  skipped with "Command not found".

### Changed

- **Reference text says what the code does:** the `--checks` list (kind and gate),
  knip's `path:line: message` wrapper, the reviewer's pinned fault list, "a new or
  changed test file", the archive relink scope, and the record extensions in
  `delivery.md`.
- **The payload guard pins the 12 every-spec paths,** so dropping one fails the
  guard instead of moving its words to the on-demand budget.

## 1.9.0 — Drift tidy, and tests that cost less time

Two features ship together. Drift tidy: guides kept naming code a session had
removed, and new working docs piled up between cleanup passes, so a power user ran
commit, cleanup, commit, audit, commit by hand. Testing: a field project spent 48
hours on slow and flaky agent-written tests, with many agents sharing one machine
and every spec running the whole project gate. Field feedback, a research swarm and
a review panel led to this release. Joycraft still names no test runner: its text
says "the runner's own flag".

### Update notes

- **A second marker.** `CI=1` stays set, and test commands now also get `JOYCRAFT_EVIDENCE=1`; a local limit that reads `CI` should check it too.
- **The project testing page is now `<context>/test-practices.md`.** Setup and the
  test review write it from a shipped template, titled "Test practices", so it
  cannot be confused with `.joycraft/references/testing.md`.
- **The docs root must be one visible folder.** `joycraft.yaml` now refuses (exit 1)
  a docs root that is the project root or a hidden folder: `paths.features`,
  `paths.archive` and `paths.context` must share one visible parent folder, such as
  `docs/`. If yours do not, move the three folders under one folder and update
  `paths` in `joycraft.yaml`.
- **The managed block has one new line.** `update` reports the `managed-block`
  finding and replaces the block.

### Added

- **Tidy.** `cleanup.mjs tidy` reports drift that the current range caused: on a
  branch, from the merge base to HEAD; on the default branch, the last 7 days or 100
  commits (labelled approximate); `--base <ref>` overrides; a shallow clone gives one
  `skipped` line. `gone-symbol` finds backticked names in context pages and entry
  files that the range removed from code; `new-doc` counts the Markdown files the
  range added, by folder. It shows at most 10 findings, context pages first.
- **`tidy --verify` and one commit.** Session end may fix only a line a finding
  names, in a context page. `--verify` measures again, refuses a diff that touches
  an entry file or any unlisted file or line, and on a pass prints one commit
  message with a `Joycraft-Tidy: <base>..<head>` trailer. "Tidy now" mid-session
  uses the same command.
- **Your own checkers.** An optional `checks:` list in `joycraft.yaml` (`name`,
  `run`) runs during tidy. Each `path:line: message` output line becomes a finding;
  a missing command gives `skipped`, never a stop.
- **Session start warns** in up to 3 lines when mapped pages name removed code.
- **`cleanup.mjs --checks`** lists every check, one line each.
- **Archive hides from search on request.** Setup and update ask once;
  `archive.mjs ignore --check | --apply | --decline` writes `paths.archive` to the
  project's `.ignore`, once.
- **Archive as is.** `archive.mjs archive --as-is --owner-instruction "<text>"`
  archives a feature whose acceptance is incomplete and writes `unverified.md`
  naming each unfinished spec, each missing receipt and the instruction. The default
  archive is unchanged.
- **Age-out.** In an attended cleanup, `cleanup.mjs age-out --days 14` lists
  working docs with no commit for 14 days and, on a yes, moves them under
  `<archive>/working/`.
- **Test tiers in `joycraft.yaml`.** A `tests:` section records `focused`, `gate`,
  `full` and `gateRuns` (`spec` or `wave`). Setup records them and times the gate
  once: over about 60 seconds it records one gate run per integrated wave.
- **Specs name their own tests.** `queue-check.mjs` reports `gate-in-spec` when a
  spec's acceptance names the recorded gate or full command. Task startup prints
  the focused command built from the spec's check inputs, and the worker's commands
  ready to paste. A focused command with shell syntax runs as `sh -c`. `check-report` refuses a review report that ran the gate.
- **The coordinator runs the gate.** `coordinator.mjs gate-plan` prints the gate
  points; `gate-owner` names the spec whose inputs hold a failing file, or
  `bisect`. With `tests.gate` recorded, `delivery.mjs push` needs
  `--gate-receipt`: a green gate run on a clean tree at the HEAD being pushed, or at
  an older commit when only record files changed since. Receipts must be
  git-ignored or inside a feature folder.
- **Run facts.** Every `evidence.mjs run` receipt ends with one footer line: wall
  time, 1-minute load at start and end, cores, `loaded` (load above the core
  count). On a red run the result JSON also carries the failing tail of the
  output. Session-end status
  prints one `load` line only when runs started loaded.
- **Saved faults.** `evidence.mjs run --patch <fault>.diff` refuses a dirty tree,
  applies the fault, runs, reverses it and checks the restore (`patch.restored`):
  the touched files by hash, and the status, HEAD and stash unchanged. A test-only spec proves each changed test file this way, and
  the reviewer reruns one saved fault plus one of its own.
- **Declared test changes.** Specs carry a `## Test changes` section (path, class,
  requiring line; default "none"). `test-changes.mjs` and reviewer startup list the
  declared and undeclared changed test files; the reviewer blocks only an
  undeclared change that no line requires.
- **A machine-local environment map.** `evidence.mjs` applies
  `.joycraft/local/evidence-env.json` and refuses it unless Git ignores it.
- **Archive lists what names the folder.** The archive preview's `namedFiles`
  lists tracked non-Markdown files that name the feature folder, tests first.
  Session end changes the path in those tests after the move, runs the gate and
  commits the edits with the move; on red it moves the folder back.
- **Cleanup flags owner rule lines that name the gate** ("run `pnpm verify` after
  every change"), outside the Commands table, and offers a before-and-after rewrite
  as one decision. `cleanup.mjs gate-rule --record rewritten|kept` keeps your
  answer and `--check` reads it, so `update` shows the finding once.

### Changed

- **Archive rewrites live links.** When a feature moves, links to it in live
  Markdown under the docs root point to the archive. Other mentions are listed, not
  edited.
- **The managed block** adds: "Search the mapped pages first. A doc that no map row
  reaches is working material, not current truth."
- **Session end rides the PR.** It starts with a clean-tree check and commits
  nothing of yours on a dirty tree. Then records, one tidy commit, worktree prune,
  archive last and one push. After merge, the next session start checks, read-only,
  that the change deployed and works.
- **Fewer, sharper tests.** One test may cover several checks; extend an existing
  file first; a new acceptance test must fail before the code exists; each user-flow
  check names the real boundary it crosses. A new skip counts as a removal.
- **Parallel runs share the machine.** With N workers, each test run gets at most
  cores ÷ N workers, set with the runner's own flag; this replaces "rerun once,
  alone". Specs that delete tests or change shared test tooling take the one lane.
  Setup offers a worker cap keyed on `JOYCRAFT_EVIDENCE`, never on `CI`.
- **CI is read once,** on the PR, after session end's push.
- **The test review is the cleanup path for an existing suite:** measure once, rank
  by what every run pays, find controls keyed on `CI`, and write each approved
  change as a test-only spec.
- **Agent files name the forbidden shell forms** (heredoc, `source`, `cd` out) and
  point to the printed commands.
- **Joycraft writes less.** The cleanup check table is gone, and the knowledge
  table labels each kind of fact as domain, explanation, how-to or reference. The payload guard
  counts every-spec and on-demand words separately.

### Fixed

- `joycraft-verify` takes runtime evidence from the spec's own tests, so it no
  longer contradicts itself, and the implementer agent no longer runs the project
  gate; the coordinator does.
- Cleanup checks ignored paths with one `git check-ignore --stdin` call, not one
  process per path.

### Maintainers

- A push to main that changes no product path publishes nothing. This landed on
  main after 1.8.1 and first ships in this release.
- Release proof receipts for this release are in the test-release feature folder.

## 1.8.1 — Archive accepts a merge that keeps the brief

Session-end archive failed for a feature whose brief changed after acceptance and
whose branch then reached main through a merge commit. The merge's first parent has
no brief, so the check `Brief amendment <merge> does not match its commit's brief
bytes` could never pass, whatever `brief-amendments.json` said.

### Fixed

- **A merge that keeps a parent's brief needs no amendment.** `archive.mjs` skips a
  merge commit whose brief equals one of its parents' briefs. Every other commit
  after acceptance still needs its own entry, and the preview's `laterCommits` still
  lists the merge. A merge that changes the brief still needs an entry.

## 1.8.0 — Tests in three tiers, and an opt-in test review

On 1.7.0 the implementer ran the project's whole test, typecheck and lint set
for every spec and every review fix, and nothing told an agent which tests to
run while it worked. A field report from a project that runs many agents in
parallel, research on published practice and a review panel led to this
release.

### Changed

- **Three test tiers.** While it works, an agent runs only the tests for the
  code it changed. It runs the project gate one time on a spec's final commit;
  a review fix runs focused tests only. The full suite runs one time on the
  final integrated revision: in CI, or locally before the final push when the
  project has no CI. A commit that changes only Joycraft records needs no run.
- **Reviewers read test edits.** A removed assertion, a new skip or a changed
  expected value with no reason in the spec is a blocking finding. A test that
  looks wrong is reported as a spec gap, never edited to pass.
- **Flaky is not a pass.** A pass on a rerun is FLAKY: the agent records a
  follow-up and continues, unless the test covers the spec's criterion.
- **One PR per queue.** Unless `AGENTS.md` says otherwise, the agent pushes
  after each accepted spec, opens one PR when no spec can start, reads CI after
  each push and stops after a second red run.
- **Opt-in test review.** After a cleanup you ask for, `joycraft-cleanup`
  offers to review your tests and CI: tests of code that does not ship,
  change-detector tests, slow files, flaky tests, duplicate CI runs and missing
  test commands. It recommends, and changes only what you approve. Ask for it
  directly with "review our tests". Unattended cleanup never touches a test.
- **Setup** records the focused-test, project-gate and full-suite commands in
  `AGENTS.md`.

### Fixed

- Worker-tree prune keeps a tree when the accepted report or a waiver report
  cites a receipt that exists only there. Gitignored screenshots were lost.
- `evidence.mjs run` refuses a raw receipt named `.json` or `.jsonl` (use
  `.log`), which `delivery.mjs check` could not parse, and prints the
  `revision` (HEAD and dirty state) the command ran on.
- The delivery lock records its holder. A later push takes it only when that
  process is gone, instead of stopping until a person removes the lock.

### Removed

- The package no longer exports a library entry point (`main`). Its four 0.7
  modules had no use in 1.x. The `joycraft` CLI is unchanged.

### Maintainers

- The 0.7 code, skill and template trees, generators and their 129 test files
  are gone; the suite went from 162 files and 133 s to 27 files and about
  10–20 s. The 0.7 migration keeps its inventory and gains 0.7.0 and
  mixed-version fixtures.
- This repo runs its own current Joycraft install.
- `release-gates.yml` folded into the Test workflow. A PR also runs main's
  release gates on its tarball and an upgrade from the published release.
- The scenario dispatch workflows and `autofix.yml` are removed.
- `payload/` is a product path for release preparation and the docs-sync gate.

---

## 1.7.0 — Claude artifact pages, and one page for a document and its questions

On 1.6.1 an agent showed its findings on one page and the questions about them
on a second page. Pages also always ran on a local server, although Claude can
publish a private page that its owner can share.

### Changed

- **One page.** A document that has questions now shares a page with them:
  the document first, then the decisions. The entry skill and the artifacts
  reference say so.
- **Claude artifacts by default on Claude.** When the agent has Claude's
  artifact tool, it builds the page with `build --mode claude`, publishes it
  as a private Claude artifact and gives you the link. Answers save in the
  artifact's storage; the agent imports them into the brief when you say you
  are done. Other hosts keep the local page.
- **A setting to switch back.** Ask your agent to show pages locally, or run
  `node .joycraft/runtime/artifacts/cli.mjs pages --set local`. `pages` alone
  prints the current choice.
- **Import takes a list.** `import --responses` accepts the per-decision
  answers that Claude artifact storage keeps, as one JSON array, and refuses a
  decision named twice.

### Maintainers

- `payload/` is now the source of the installed skills, runtime and
  references. `scripts/pin-payload.mjs` replaces `scripts/vendor-payload.mjs`
  and rewrites `payload/PIN`; joycraft-prototype is retired.

---

## 1.6.1 — Update asks about the old 0.7 shell guard

On 2026-11-19 a field project followed a vendor's agent handoff. The vendor
documents one install command, `curl -fsSL <installer> | bash`, with a one-time
code. The 0.7 shell guard blocked it, although the owner asked for the install,
and the code expired before the install ran. 0.7 `harden` wrote that guard.
1.x kept it after migration but never maintained it, and nothing said it was safe
to remove. No payload change.
Payload: joycraft-prototype `field-26`.

### Changed

- **One question about the guard.** `update` and `update --migrate` find
  `.claude/hooks/joycraft/block-dangerous.sh`, its `deny-patterns.txt`, or a
  settings entry that runs it, and ask once: remove or keep. Remove moves all
  three to the update backup and takes the guard's hook out of
  `.claude/settings.json`; other hooks and settings stay. `update --recover` and
  `rollback` put them back. Keep changes nothing, is recorded in
  `.joycraft/installation.json`, and update does not ask again.
- **No answer without a person.** Without a terminal, answer with
  `--legacy-guard remove` or `--legacy-guard keep`. `--yes` alone keeps the guard
  for that run and asks again next time.
- The migration no longer always keeps the guard; it asks the same question.

To remove the guard now: `npx joycraft@latest update --legacy-guard remove --yes`.

---

## 1.6.0 — One-pass cleanup of AGENTS.md, an entry check, and document pages

A cleanup run on a field project on 2026-11-17 asked its owner 9 questions about
one `AGENTS.md`, most of them about shape and placement. Trials on that project
showed two more things: an entry file cannot be cleaned without the pages behind its
map, and a question for each line makes the owner do the research. This release
rebuilds the cleanup as one pass over the entry file and its pages. It also adds a
check for entry files and makes the artifact engine render documents.
Payload: joycraft-prototype `field-26`.

### Added

- **An entry check.** `node .joycraft/runtime/entry-check.mjs` reports on
  `AGENTS.md` and `CLAUDE.md` and never edits them. On clean files it prints
  nothing. `--ci` prints one line for each gate finding and exits 2. The gate
  findings are a dead path, a broken link, a package script that no `package.json`
  defines, and an `@` import or an `AGENTS.override.md`. `AGENTS.md` files over the
  Codex limit of 32,768 bytes are a gate finding too. A date in an entry file, a
  context page with no map row and a Joycraft block that differs are advisories.
  They do not fail CI.
- **Joycraft's block.** Joycraft's own lines in `AGENTS.md` are between
  `<!-- joycraft:managed -->` markers. `entry-check.mjs block` prints them. Setup
  places the block, and after an update the agent replaces only the block and
  removes an older loose Joycraft line beside it. The block has two new lines. One
  says that a context-map row that matches the next step binds. The other says that
  a fact yields to the code where they disagree, but a rule does not.
- **Lost lines.** `entry-check.mjs lost --base <rev>` lists each line that a change
  to the docs dropped, so each drop is a choice.
- **Document pages.** `artifacts/cli.mjs serve --doc <file.md>` and `build --doc`
  render a Markdown file as a page: a report, a plan, a spec set or a setup diff. A
  fenced `diff` block shows added and removed lines in color. A Markdown image
  embeds its project file (PNG, JPEG, WebP or GIF). A fenced `mermaid` block draws a
  diagram, also in the details of a decision.
- **Change answer.** On a served decision page, **Change answer** replaces a saved
  answer. Before, a saved answer needed a reopen by the agent.
- **A prompt.** "Clean up my AGENTS.md and context pages" is in the README and in
  `docs/prompts.md`.

### Changed

- **Cleanup is one pass, and a dialogue.** The agent reads the entry file and every
  page behind its map together. It gives each statement two verdicts: is it true
  now, and is it in the right place. Each page is a guide or a record, and the
  agent looks for seven things on each page. It fixes the pages first and writes
  the entry file last, with half the words as its aim.
- **Few questions, by theme.** The agent asks at most eight questions in one round,
  on the decision page. Each is about one policy and not about one line. Stops and
  holds are always two of them. Every other choice is a recommendation that the
  owner can veto.
- **A permission ledger.** Before the commit, the agent lists each line that
  permits, forbids, stops or holds and that the pass changed. Each line shows the
  old text, the new text and the answer that decided it. The agent puts back a
  change that no answer decides.
- **The pass closes its own loop.** Each finding gets a final status. A false
  statement is fixed in each place that states it. An agent that wrote no edit
  checks the changed guides against the code. On request, the agent checks again,
  or fixes one named line and each copy of its claim.
- **Nothing temporal in an entry file or a guide.** A date, a status or a finished
  plan moves to the record that owns it. The agent asks about holds and does not
  drop one on its own recommendation. A hold that the owner keeps is one rule, in
  the entry file or on the guide that owns its item.
- **The map has two parts.** A guide has a "read when" row. A record (a decision
  log, an operations log) has a "search when" row. No row tells an agent to read a
  record at the start of a session.
- **Session end only reports.** It lists the findings and makes the mechanical
  fixes: Joycraft's block, and a dead path with one unique Git rename. Before, it
  ran the full doc audit and asked for approval of each fix.
- **Workers get the entry file.** The worker packet lists `AGENTS.md` first for the
  implementer and the reviewer.
- **One engine for each page.** Each page for a person comes from the artifact
  engine. The agent no longer writes its own HTML page for a setup diff or a report.
- **The shipped text did not grow.** The shipped skills, agent files and references
  have 29,915 words. The limit is the 29,919 words of the last release.

### Measured

On the last trial run, on a clean clone of a field project:

- The cleanup asked 8 questions in one round. The owner was not able to answer one
  of them from its page.
- No permission changed without an answer or a recommendation that the owner did
  not veto. A recommendation decided 8 changes. The ledger did not mark 2 lines
  where the agent read an answer onto a line that the owner did not name.
- Of 134 known false or stale statements, 81% were fixed before the closing loop
  and 84% (113) after it.

In the run before that one, an update from 1.5.4 left no old Joycraft line beside
the block.

A review found two sentences missing from the cleanup reference, and they were
added after these runs: the sentence about a hold that the owner keeps, and the
rule for a host with no subagents. No run measured the text with them.

### Not verified

- No cleanup result was checked by the field project's own test gate.
- No worker test on three harnesses compared the cleaned files with the old files.
- On a small second repository, an earlier skill text made the entry file longer:
  292 to 473 words, 162 of them Joycraft's block. That run asked 5 questions. The
  final text was not run there.
- Mermaid rendering was not checked inside a live Claude artifact.
- Most specs of this feature have no independent review. One spec has a review
  that passed. One has a review that failed on one check, and the owner accepted
  it. The owner approved the others as they are.

The owner accepted these results on 2026-11-18. A break in the field becomes a
brief for 1.6.1.

### Known limits

- One pass does not fix every false statement. The repeat on request is the way to
  the rest.
- A page with a diagram loads the Mermaid script from cdnjs, pinned by an integrity
  value. With no network, the page shows the source text of the diagram.
- The cleanup is a method that the agent follows. No script enforces the eight
  questions or the ledger.
- `now.md`, rule markers with a byte pin, and an `entry.tidy` setting were built and
  cut before this release. No released version had them.

---

## 1.5.4 — Archive finds a dated feature folder

Session-end archive could not run on a common folder shape. A feature in
`docs/features/2026-11-17-corpus-report` whose queue says `"feature": "corpus-report"`
failed both ways: `--feature corpus-report` found no folder, and
`--feature 2026-11-17-corpus-report` did not match the queue. A field trial on
2026-11-17 found this in two agent runs. No shipped text said the two names must be
equal. Payload: joycraft-prototype `field-24`.

### Fixed

- **A dated folder archives.** A feature folder is named for its queue `feature`,
  optionally after a date: `<feature>` or `YYYY-MM-DD-<feature>`. `archive.mjs
  --feature` takes the queue's `feature` or the folder name and finds the folder. The
  archive keeps the folder name: `docs/archive/2026-11-17-corpus-report`.
- **Your records do not change.** No folder is renamed and no queue field is
  rewritten. The queue's `feature` stays the name in the archive record. An archive
  made before 1.5.4 still replays.
- **Two matches stop.** When two dated folders match one feature name, the command
  stops, names both and moves nothing. Give it one folder name. A folder with the
  exact name is used before a dated one, as before.
- **The queue check reports a wrong folder name.** `queue-check.mjs` reports a queue
  whose folder is not its `feature`, with or without a date. You see it before the
  first dispatch and not at session end.
- **The shipped text did not grow.** The shipped skills, agent files and references
  stay at 29,919 words.

### Known limits

- After `docs/features/example` is archived, `--feature example` finds a finished
  `docs/features/2026-11-17-example` that is still in the working folder and archives
  it. To repeat the first archive, wait until the second folder is archived too.
- The queue check does not look one folder deeper (`docs/features/group/x/specs/`),
  and it skips the folder check when `joycraft.yaml` cannot be read.
- `workflow.md` and the decompose skill still say only `docs/features/<slug>/`. The
  queue check line states the rule.

---

## 1.5.3 — The release check waits for npm

1.5.3 changes nothing in an installed project. Its payload and its update summary
are those of 1.5.2, and the 1.5.2 entry below describes what you get.
Payload: joycraft-prototype `field-23`.

### Fixed

- **The release run failed although the release was fine.** `npm publish` returns
  before the registry lists the new version. The registry recorded 1.5.0 and 1.5.2
  7 min 11 s after the publish, and the check stopped after five minutes. Each time
  the GitHub release waited for a manual re-run. The check now waits up to 20
  minutes, with intervals from 5 to 30 seconds. It still requires the published
  name, version, integrity and `latest` tag before it creates the GitHub release.
  When it does expire, it says that the publish succeeded and how to re-run.

---

## 1.5.2 — Accept specs that were done before the gates

In 1.5.1, turning on the gates sent every spec marked done with no review on record
back to `in-review`. The agent did this itself. A project that used Joycraft before
the gates has such specs, and they shipped long ago. Now you choose.

### What's new

- **Turning on the gates asks one question.** The agent names each spec marked done
  with no review on record. It asks you: accept them as they are, or send them back
  for review? If you send them back, the agent sets them back to `in-review`, as
  before.
- **Your words are the record.** If you accept, the agent writes a decision file in
  the feature folder beside the queue. The file holds your words exactly as you said
  them, the date, the spec ids and the reason. Commit the file. The agent then runs
  `completion.mjs accept-owner --legacy`. The specs stay done, and each one records the
  file and its hash. The same file again changes nothing.
- **Reviewed specs are refused.** A spec that was submitted for review or has a
  review report makes the command refuse the whole call. Nothing is written. The
  command also refuses a decision file that git ignores.
- **A changed file is a problem.** `status.mjs` and the gate check report a decision
  file that is missing or changed. The message says to restore it from git.
- **Unattended stops do not change.** When the Stop hook blocks a stop, no user is
  there. The message still tells the agent to set the spec back to `in-review` without
  asking.
- **Shorter shipped text.** The shipped skills, agent files and references went from
  29,922 to 29,919 words.

### Known limits

- The runtime checks only the record. It cannot tell an old done spec from one that
  an agent set to done today. It cannot check who said the words in the file. Your
  words are the whole guard.
- Only Claude Code's turn-on offers the question. On other agents, session end does
  not offer it.
- An untracked decision file passes. In a project that is not a Git repository,
  nothing checks whether git ignores the file.

Payload: joycraft-prototype `field-23`.

---

## 1.5.1 — Gates that turn on safely, and fixes from the live check

In 1.5.0, "Turn on Joycraft's gates" did not run the gate check first. It added the
Stop hook over any open problem. In a project with old specs marked done and no
accepted review, that hook stopped Claude Code from ending a reply. A live Claude Code
run found a second problem: with a spec hand-edited to `done`, the agent asked the
user what to do, and the hook blocked it nine times in a row. This release fixes both,
and five smaller problems.

### What's new

- **Turning on the gates checks first.** `gate.mjs hook --on` runs the gate check
  first. While the check finds a problem, it writes nothing, exits 2 and prints each
  problem with its next step. `hook --plan` lists the same problems. The agent clears
  what it can itself: it sets a spec marked done with no accepted review back to
  `in-review`, tells you what it changed and plans again. It stops and asks you only
  about a file that does not parse.
- **The gate message says to act, not to ask.** The message names a `done` spec with
  no accepted review. It tells the agent to set the spec back to `in-review` without
  asking you. This only restores the true status. When the hook blocks the same stop
  again, the message adds one line: do the step now and do not ask the user again.
  Every stop is still checked.
- **No command for you on other agents.** On another agent, `hook --on` says that the
  hook is for Claude Code only for now. It also says that session end runs the same
  check. It no longer tells you to run a command. On Claude Code, the success message
  gives the phrase "Turn off Joycraft's gates" instead of a command.
- **A failed test run exits 1.** A command that fails, is killed or times out now
  makes `evidence.mjs run` exit 1. Before, it exited 0. It still writes the receipt,
  and `command.exitCode` still holds the real exit code. Exit 2 is still only for a
  refusal before the command starts.
- **At queue end.** Sometimes no spec in the queue can start, because each remaining
  spec is held or waits on a held spec. Then the agent runs session end without
  waiting for you. Session end writes down each answer you give to a follow-up
  question: a decision goes to the decision log, a requested change goes to a new spec
  or the held spec. It does not archive a feature whose question you asked to wait.
- **Rollback removes the gate hook.** "Undo this project's upgrade to Joycraft 1.0"
  (`joycraft rollback`) now removes Joycraft's gate Stop hook from
  `.claude/settings.json`. Two conditions apply: rollback removes runtime files that
  the hook needs, and no settings backup replaces the file. Before, the hook stayed
  and ran a missing file at each stop.
- **`hook --off` tells the truth.** When `--on` created `.claude/settings.json`, `hook
  --off` deletes the file and now says so.
- **One copy of each prompt.** The wiki, settings, gate and update prompts in the
  README now match `docs/prompts.md` word for word, and a test fails when they differ.
- **Shorter shipped text.** The shipped skills, agent files and references went from
  29,941 to 29,922 words.

### Checked live

In a real Claude Code 2.1.325 session with the gates on, a spec hand-edited to `done`
blocked every stop. The agent received the gate message. With the spec at `in-review`,
the session ended normally.

### Known limits

- If an edited `gate.mjs` cannot run `hook --off`, rollback refuses. Remove the hook
  from `.claude/settings.json` by hand, then run the rollback again.
- Rollback can leave `.joycraft/local/.gitignore` behind.

Payload: joycraft-prototype `field-22`.

---

## 1.5.0 — Queues that run while you are away

People start a queue and leave. Up to 1.4.0, the agent did three steps by hand. It
set a spec to `in-review` with two edits. It built each test receipt itself. It held
a spec for each case that the spec did not decide. This release moves these steps
into the runtime. Work now stops only for an answer that must come from you or for a
broken project.

### What's new

- **Questions before the queue starts.**
  `node .joycraft/runtime/queue-check.mjs --queue <queue>` finds four kinds of gaps
  before the first dispatch. An acceptance
  bullet has no `Check:` in plain text. An input file is missing and is not planned
  work. A dependency names a spec that is not in the queue, or makes a cycle. An open
  brief decision affects a queued spec. The command exits 2 and names each gap. Each
  message tells the agent to add the gap to the brief as an open decision and to ask
  you now. The command only reports. The decompose skill runs it before it hands on
  the queue. The implement skill runs it before the first dispatch.
- **A follow-up does not block.** A review report can carry an optional `findings`
  list. Each finding has a class: `blocking`, `decision-needed` or `follow-up`. A
  follow-up does not block a PASS. A blocking or decision-needed finding refuses
  completion and names the finding. A case that the spec does not decide is a
  follow-up. The reviewer takes the reading closest to the brief's intent and records
  it as `assumption`. A decision-needed finding is only for two readings that give
  opposite verdicts on a stated criterion, or for a guess that cannot be undone. It
  holds that spec and its dependents, not the queue. A report with no `findings`
  completes as before.
- **Questions at session end.** `status.mjs` lists the follow-up findings of accepted
  reports and the decision-needed findings of current reports, each with its spec.
  The session-end skill tells the agent to ask you each one.
- **One command sends a spec to review.**
  `completion.mjs submit --queue <queue> --spec <id>` sets the queue entry and the
  spec frontmatter to `in-review` in one journaled write. It warns about each criterion with no `[AC:<id>]` test and still
  exits 0. It refuses a `done` spec and a spec with a dependency that is not done.
  The implement skill and the implementer agent use it instead of two hand edits.
- **One command runs a test and writes its receipt.**
  `evidence.mjs run --receipt <path> -- <command>` runs the project's command once
  with no shell, `CI=1` and a 300000 ms limit. It saves the raw output to a new receipt. It prints
  the observation's `command` (argv and real exit code) and `receipts` (path and
  SHA-256). At the limit, it ends the command and records `exitCode: null`. The run
  rule is now in `references/testing.md` only. The skills and agent files name the
  command.
- **More refusals exit 2.** Every `completion.mjs submit`
  refusal exits 2. A malformed finding or a `blocking` or `decision-needed` finding
  makes `completion.mjs finalize-review` and `dispatch-preflight.mjs check-report`
  exit 2, not 1. Their other refusals still exit 1.
- **A submit record in the queue.** `submit` adds an optional `submitted: {at}`
  record to the queue entry. Queue validation accepts only an `at` time. Subject
  bindings leave it out, like `status`.
- **No stale journal after an early failure.** When a completion write fails before
  it writes either status file, the runtime removes the completion journal. The
  error says that neither status file was written. Before, the kept journal blocked
  the queue until a recovery.
- **"Deferred until deploy" items are follow-up findings.** The reviewer lists each
  item as a `follow-up` finding. Before, the report listed them as open for the
  owner. They now come back as questions at session end.
- **Shorter shipped text.** The shipped skills, agent files and references went from
  30,033 to 29,941 words, with the gates reference counted.
- **README: Running a queue while you are away.** A new section under "The review
  loop" says what you see now and gives two prompts. The prompts are also in
  [Prompts](docs/prompts.md).

### What it does not do

- No test-sensitivity check. A criterion can still pass on a test that only the
  implementing agent wrote. This check is first in the backlog.
- `evidence.mjs run` exits 0 after it records the run. A failed command does not
  change that exit code. Read the outcome in `command.exitCode`. The exit code is 2
  only for a refusal before the command starts.
- The queue check finds only the gaps that a program can find. The agent still reads
  each spec for the rest. The check does not stop a dispatch.
- After a feature is archived, `status.mjs` no longer lists its follow-up questions.
- Submit does not stop a hand edit of a status. The gate check still finds the
  drift.

Payload: joycraft-prototype `field-21`.

---

## 1.4.1 — The gates release, on npm

1.4.0 was merged but was not published: its release run failed on a test race.
1.4.1 is the first version on npm that has the gates. Its payload and its update
summary are those of 1.4.0, and the 1.4.0 entry below describes what you get.
Payload: joycraft-prototype `field-20`.

### Fixed

- **A test race stopped the 1.4.0 release.** Two tests run
  `scripts/generate-bundled-files.mjs` in the repository, and each run wrote
  every generated skill file again. A test in a second worker read
  `src/claude-skills/joycraft-decompose.md` while it was empty. The generator now
  writes a file only when its content changes, and replaces it in one step. This
  changes nothing in an installed project.

---

## 1.4.0 — Gates that hold

Joycraft's rule is that only an accepted review completes a spec. Up to 1.3.0 that
rule was a sentence in a skill. It held only for an agent that followed it. A prompt
is not a guarantee, least of all in a long or unattended session.

### What's new

- **Gate check.** `node .joycraft/runtime/gate.mjs check` finds three problems. A
  spec is marked `done` with no accepted report, owner acceptance or waiver. A
  spec's queue status and frontmatter status disagree. A queue file or spec file
  does not parse. The check exits 2 and names each problem on stderr. A spec held
  at `in-review` is never a problem.
- **Stop hook on request (Claude Code only).** Say "Turn on Joycraft's gates". The
  agent shows the change to `.claude/settings.json` on a page. On your yes, it adds
  one Stop hook that runs the gate check. Claude Code then sends the agent back
  before it stops. Say "Turn off Joycraft's gates" to remove only that hook.
  Install does not add the hook. Setup offers it once.
- **Session end runs the check on every harness.** The session-end skill runs the
  gate check after `status.mjs --fix` and does the step each message names.
- **A fourth review is refused.** Reviewer startup prints `reviewRound` and
  `reviewLimit: 3`, and refuses a fourth review of one spec. A round is one distinct
  set of reviewed inputs. A fresh review of the same inputs does not use up a round.
  A commit that changes none of the inputs also does not use up a round. The agent
  then records `## Decision needed`.
- **Each gate message names its next step.** It names the completing command or the
  `status.mjs --fix` repair. For a pending journal, it names the
  `completion.mjs recover` step and says to stop on a conflict. Otherwise it names a hand repair to
  report to you.
- **Shipped text names only shipped parts.** Skills and references no longer name
  files that are not shipped. They no longer describe the unshipped hooks and the
  Jev ranker. Seven dead paths are gone: `hooks-runtime.md`, `hooks-install.md`,
  `hooks-claude.md`, `routing.md` and three `runtime/hooks/` scripts. The existing
  shipped skills, agent files and references went from 30,434 to about 29,500 words.
  The new gates reference adds about 500 words. A test in this repository now guards
  the shipped links and terms.
- **Removing Joycraft turns the gate hook off first.** On "Remove Joycraft from this
  project", the agent lists the hook among what goes. It removes the hook before it
  deletes any file. No hook is left that runs a deleted script.
- **README: The gates.** A new section under "The review loop" says what the gate
  stops and why you want it. It says what the gates do not do, and gives both
  prompts. The prompts are also in [Prompts](docs/prompts.md).

### Before you turn on the gates

A project from 1.3.0 or earlier can already have specs marked `done` with no
accepted review. After the update, session end runs the gate check on every harness.
The check names each of these specs. The agent is told to set each one back to
`in-review` and get a review. With the hook on, Claude Code does not let the agent
end a reply until these problems are cleared. First ask your agent to run the gate
check and show you what it names.

### What it does not do

- No CI check. Pull requests are not checked.
- The hook is Claude Code only for now. On Codex, Pi, Oh My Pi, GitHub Copilot CLI
  and OpenCode the check runs at session end. The agent can still skip that step.
- The hook is not a sandbox. A shell command can still write the queue file. The
  check finds the result at the next stop.

Payload: joycraft-prototype `field-20`.

---

## 1.3.0 — Ask, don't run

Joycraft should feel agent-driven: you say what you want, and the agent runs the
commands. The docs still asked you to copy YAML and run scripts by hand.

### What's new

- **Settings by request.** Say "keep Joycraft's specs in working/features", "run our
  wiki sync after each archive" or "flag this page when src/auction changes". The
  agent writes `joycraft.yaml`, shows you the change first, and checks it. Ask
  "What are my Joycraft settings?" to see what is in effect.
- **Your wiki.** Tell the agent where your wiki is. It links it from the context map
  and can update it each time a feature is archived.
- **Remove Joycraft.** Say "Remove Joycraft from this project". The agent shows
  which files go and which stay, and deletes on your yes.
- **Prompts for every step.** README, install guide and migration guide give a
  prompt in place of each command: update, check the install, undo the 1.0
  upgrade, stay on 0.7, clean up, uninstall. The CLI commands moved to a reference
  table in the install guide.
- **0.7 guides archived.** Setup walkthrough, upgrading, git tracking, per-feature
  layout migration, platform support, Level 5 and tuning described 0.7 commands.
  They moved to `docs/archive/guides-0.7/`.

Payload: joycraft-prototype `field-18`.

---

## 1.2.2 — The README catches up

1.2.0 changed the review loop, but the README still described the old one, and an
update did not tell existing users what was new.

### What's new

- **README: The review loop.** A new section: setup finds each package's own review
  tool, a gap gets one recommendation, agreed limits are not `UNVERIFIED`, "skip
  review" waives one feature, and a broken tool holds one spec.
- **Install prompt step 4** shows the review loop that setup found, and runs the
  plan only if setup did not.
- **Updates name what is new.** After a minor or migration update, the agent names
  what you can now do, one line per release, and asks for your question style when
  none is recorded.

Payload: joycraft-prototype `field-17`.

---

## 1.2.1 — Questions your way

David Moshal's `questions-dm` skill asks one question at a time, gives the context
first, and never assumes you remember what the agent remembers. Joycraft now asks
that way when you want it to.

### What's new

- **Your question style.** Setup asks once how you want questions: one decision at
  a time with a short talk about each answer, or a page of decisions; on the
  decision page or as numbered prose in chat. Say "ask me one at a time for this
  feature" to change it for one feature only. With no style recorded, Joycraft asks
  as before. Every answer still goes into the brief.
- **Questions you can answer without remembering.** A consequential question gives
  the context, one question, two to four options each with an example and a
  trade-off, then the agent's recommendation and its reason. On the decision page
  the context shows before the options, and the recommended option comes first with
  a badge.
- **Plain words.** Questions use Simplified Technical English and your project's
  `GLOSSARY.md` terms. Say "wait, what?" and the agent explains it again with the
  context you were missing, after Matt Pocock's
  [`wait-what`](https://github.com/mattpocock/skills/tree/main/skills/productivity/wait-what).
- **No repeated review-loop question.** A project with no app package can record
  that once (`review-tools.mjs record --none "<reason>"`), so a repeated setup asks
  nothing.

Payload: joycraft-prototype `field-16`.

---

## 1.2.0 — The review loop uses your tools

Issue #88 (David Moshal): checking a web UI in review meant adding
`@playwright/test` and a Chromium download to every web package. Joycraft now owns
the evidence contract and the project owns the tool.

### What's new

- **Discovery from a hint list.** Setup finds the review tool each package already
  has (Playwright, Cypress, WebdriverIO, Maestro, Newman, an e2e script, a CI job and
  more) and records one row per package in AGENTS.md, with what the tool can show.
  This machine's own tools, such as a built-in browser, go to `.joycraft/local/`.
- **Talked about at setup only.** A gap gets one recommendation with its trade-offs
  and an offer to research others. Installs run only on your yes, never with `sudo`,
  a licence or a sign-in. Feature interviews stay quiet unless a feature needs
  something the recorded tools cannot show.
- **Agreed limits are not UNVERIFIED.** A claim beyond the recorded tool's reach, or
  a package you skipped, is a limit you agreed to. `UNVERIFIED` now means a check
  that should have run and did not.
- **Per-feature waiver.** Say "skip review" in the interview and the feature's
  `waiver.json` records your words. Reviewers are then never dispatched for it. A
  waiver never covers a FAIL. Install defaults keep every gate on.
- **Tool breaks hold one spec.** The agent repairs once (restart the server, free the
  port, relaunch the browser), then holds that spec as `UNVERIFIED` with
  `cause: 'tool-break'`, keeps the queue going and tells you right away.

Payload: joycraft-prototype `field-15`.

---

## 1.1.2 — The agent builds and keeps the context map

Since 1.0, installing into an existing project left AGENTS.md and CLAUDE.md as they
were, so the agent never learned about the context map or the skills. From Max's and
David Moshal's field feedback.

### What's new

- **Setup after every install.** The install prompt's step 3 now has the agent read
  your docs, give each a role, audit them, interview you for what the repo cannot
  tell it, and propose the context map, the Joycraft lines in AGENTS.md and the
  `@AGENTS.md` import in CLAUDE.md. It shows the changes on a page and writes them
  only on your yes. Your existing map rows and rules are kept byte for byte. A large
  project is mapped area by area.
- **Wiring report.** `init` and `update` end by checking AGENTS.md and CLAUDE.md with
  `.joycraft/runtime/wiring.mjs`. When the project is not wired up, they list what is
  missing and print the sentence to give the agent: "Set up Joycraft's context map".
  They never edit those files. `doctor` lists the same findings as advice; its exit
  code still reflects only install problems. `--plan --json` has a `wiring` field.
  The entry skill runs the same check and sets up first. The CLI always runs its own copy of the
  check, never the project's, and `--plan` checks CLAUDE.md for the hosts you chose.
- **The map grows and stays current.** New `.joycraft/references/knowledge.md`: one
  home per fact; a changed fact is rewritten in place; the reason goes to the
  decision log; history stays out of live pages. Session end adds a map row for each
  new home.
- **Add or remove context by asking.** `joycraft-context` now also adds, changes and
  removes project context ("add this to the project context", "remove that rule",
  meeting notes), and shows the change first.
- **Doc audit from doc-cleanup.** `joycraft-cleanup` follows
  [doc-cleanup](https://github.com/aka-luan/doc-cleanup) by aka-luan (MIT, notice in
  `.joycraft/references/doc-cleanup-LICENSE.md`), brought in by David Moshal: inventory,
  diagnose against the code, report and stop, apply only what you approve, verify.
  It trims a long AGENTS.md into linked pages and never moves or rewords a rule.
  Session end runs the audit without being asked: on what the session touched, and
  on the whole project after a feature is archived. The findings go on the
  session-end page, and only the fixes you approve are applied.
  `cleanup.mjs` adds `missing-path`, `unmapped` and `entry-size` (1,000 words by
  default, `cleanup.entryWords` in `joycraft.yaml`), and runs in linear time.
- **Update prompt.** It says `patch`, `minor` or `migration` correctly (1.0.0 → 1.1.1
  used to say "patch"), lists each release since yours with its summary, and links
  this changelog. Automatic updates apply only patches. The check now reads npm's
  package document (about 25 KB compressed) once a day.
- **Decision page.** Every question offers "Something else" with a required note. A
  saved answer keeps its note box. When the brief changes under an open page, the
  page names the changed questions, keeps your other answers, and says why a save
  button is disabled.
- **Review loop finds undeclared packages** ([#89](https://github.com/maksutovic/joycraft/issues/89),
  from David Moshal). In a repo with no workspaces and no root manifest,
  `review-tools.mjs plan` printed an empty table. It now finds the manifests below
  the root that git does not ignore. `--packages <dir,dir>` names the folders on
  `plan`, `install` and `record`. When nothing is found it says so, and `record`
  refuses to write an empty table.
- **Pages show where you work.** A page you must read or answer opens in the host's
  own viewer when it has one (the Claude Code desktop app's browser pane or
  artifacts), in the system browser at a terminal, and nowhere in a non-interactive
  run (`claude -p`, `codex exec`, CI), where the agent prints the path.

### Note

This release changes what an install leads to: after `init`, the agent proposes
edits to AGENTS.md and CLAUDE.md. Nothing is written without your yes, and the CLI
itself still writes neither file.

## 1.1.1 — Fixes from the re-reviews

An independent re-review of the 1.0.1 and 1.1 fixes found these. Each has a test.

- **Cleanup and code fences.** Links inside a fence are ignored when the fence is
  indented (as in a list item), uses four or more backticks, or is never closed. A
  line that starts with an inline ```` ```code``` ```` span is not a fence.
- **Trace and folder names.** A declared check folder such as `tests/[slug]` is read
  as a plain path, not a glob.
- **`joycraft.yaml` errors.** A bad escape in a quoted value names the line.
- **Worktrees.** `status` counts as prunable only the trees `prune` would remove.
  `prune` run from inside a worker tree never lists or forgets that tree.
- **Locks.** A lock records its holder. Another process takes it over only when the
  holder has exited, through a guard so two waiters cannot both take it. A holder
  removes only its own lock.

## 1.1.0 — Settings, cleanup and test tracing

From David Moshal's field feedback, decisions D1, D3, D4 and D6.

### What's new

- **`joycraft.yaml`.** An optional project-owned file at the root. `paths` moves the
  working, archive and context folders; `hooks.afterArchive` runs a command after a
  feature is archived; `cleanup.impact` maps code to the context pages that describe
  it. Joycraft only reads it. With no file, nothing changes. Template:
  `.joycraft/templates/joycraft.yaml`; `node .joycraft/runtime/config.mjs` prints the
  settings in effect.
- **After-archive hook.** Gets `JOYCRAFT_FEATURE`, `JOYCRAFT_ARCHIVE_PATH` and
  `JOYCRAFT_SOURCE_PATH`. Use it to update a wiki or run a doc audit such as
  docaudit. A failing hook does not undo the archive; the archive CLI exits 3.
- **`joycraft-cleanup`.** A new skill and `cleanup.mjs` report. It finds:
  - finished features that are not archived
  - context pages that link to working or archive material
  - broken links and orphaned context pages
  - context pages whose mapped code changed after the page last changed
  - passed OKF `stale_after` dates and links to deprecated pages
  - worktrees Joycraft did not create

  It never edits. The skill shows proposed fixes and applies only the ones you approve.
- **Criterion tags.** Tests name the acceptance criterion they check with
  `[AC:<criterion-id>]`. `trace.mjs` lists each criterion with its tests; reviewer
  startup includes the trace, and untraced criteria become review findings. A
  missing tag never fails a spec by itself.
- **Doc Detective, opt-in.** `review-tools.json` lists it under `optIn` for projects
  whose docs are step-by-step procedures. Setup offers it only when it fits, and
  never installs it without your yes. It is AGPL-3.0 with a large browser download.

### Limits

- `paths.context` tells cleanup where the context home is; a new-project kickoff
  still writes `docs/context/`.
- The optional hook runtime, which 1.x does not ship, still assumes the default folders.

## 1.0.1 — Cleanup after the first field test

Fixes from David Moshal's field test of 1.0.0 on Codex and Claude Code.

### Fixed

- **Worker worktrees are cleaned up.** New `.joycraft/runtime/worktrees.mjs`
  (`create`, `list`, `prune`). Worker trees get one home,
  `.joycraft/local/worktrees/`, and an owner ledger. `prune` removes a tree only
  when its spec is done, the tree is clean and its branch is merged; it never
  forces. Session end runs it. Before, nothing removed worker trees, and agents
  invented their own folders.
- **One coordinator per queue.** New `.joycraft/runtime/coordinator.mjs`. A
  session claims a queue; while the lease exists, `dispatch-start.mjs` starts a
  task only with a matching `--coordinator-session` and names the coordinator in
  its output. Workers ignore instructions from other sessions. Before, parallel
  sessions on Codex could mix instructions across worktrees.
- **Status drift is reported.** New `.joycraft/runtime/status.mjs` lists specs
  whose frontmatter disagrees with the queue, finished features not yet archived,
  and worktree counts. `--fix` repairs only the frontmatter of accepted done specs.

### Changed

- Setup now writes a rule into the project's `AGENTS.md`: every document a person
  must read, review or answer is shown as a rendered page (the decision artifact,
  or HTML), never only as Markdown in chat, with a context-map row for
  `.joycraft/references/artifacts.md`. Existing projects get it on the next entry.
- The README and setup reference say what in `docs/` is current: `docs/context/`
  is; `docs/features/` is working material and `docs/archive/` is history.
  Joycraft ships no wiki.

## 1.0.0 — The field build becomes Joycraft

Joycraft 1.0 is the build that ran in the field trial: one entry skill, a spec
queue with independent review, and a small runtime that guards completion. It
replaces the 0.7 skill set.

### Breaking

- The 0.7 skills are gone. `update --migrate` archives them; see
  [Migrating from 0.7](docs/migrating-from-0.7.md).
- The `telemetry`, `check`, `upgrade`, `migrate` and `init-autofix` commands are gone.
- 0.7 spec queues are read-only history. 1.0 does not convert them.
- 1.0 installs no hooks. The 0.7 version-check hook is removed.

### What's new

- **New install.** `npx joycraft@latest init` installs for Claude Code, Codex,
  Pi, Oh My Pi, GitHub Copilot CLI and OpenCode. Claude Code reads
  `.claude/skills/`; the other hosts read `.agents/skills/`. The runtime lives in
  `.joycraft/`. An agent can drive it: `--harness`, `--yes`, `--plan --json`;
  without a terminal or `--yes` it prints the plan and exits 1.
- **0.7 projects are never changed by surprise.** `update` on a 0.7 install
  prints the migration plan and exits 1. `update --migrate` moves the 0.7 files
  to `.joycraft-backups/`, keeps your knowledge files, settings and safeguard,
  and installs 1.0 in one recoverable step. `joycraft rollback --yes` restores
  the project byte for byte. To stay on 0.7: `npx joycraft@0.7.17 update`.
- **Updates keep your edits.** An edited Joycraft file is backed up before it is
  replaced; a file Joycraft did not install is never replaced.
- **No data collection, no model calls.** 1.0 ships no telemetry and no Jev
  runtime.
- **Update check at session start, with no hooks.** Your agent checks npm at most
  once a day, tells you what changed and updates for you on a yes. It sends no
  project data. `node .joycraft/runtime/update-check.mjs policy off` turns it off.
- **Questions go on a decision page.** When the agent asks you to choose
  between options, it uses the decision artifact instead of chat, and saves your
  answers to the brief.
- **Artifact colors.** `node .joycraft/runtime/artifacts/cli.mjs colors --set
  <colors.json>` sets the decision page's colors, for example from your design
  system; `--reset` restores the defaults. Hard-to-read palettes are refused.
- **Live host evidence.** Claude Code, Codex, Pi and Oh My Pi each passed a
  live run: implement a spec in one process, review and complete it in another.

---

## Before 1.0.0 — Upgrades that just upgrade

`npx joycraft@latest upgrade` used to end with `Joycraft update: conflict.` and
exit code 2 whenever a file differed from what Joycraft expected, and it did
that again on every later run. The only way out was `--replace-customized`,
which threw the edit away. Now an upgrade installs the latest Joycraft and
reports exit 0. It never loses an edit.

- **Your files stay yours.** `.claude/hooks/joycraft/deny-patterns.txt` and
  `docs/templates/evals/example-task.json` are now user-owned, like `CLAUDE.md`
  and `AGENTS.md`. Joycraft creates them once and never changes them again.
  Before this change, a deny pattern added by the harden or lockdown skill
  turned every later upgrade into a permanent conflict. Existing installs move
  to the new ownership on their next update, with no action needed.
- **Joycraft's files get the latest version.** When you edited a skill,
  template, hook, or script and the new release changes it, the update installs
  the new version. In the same transaction, it saves your edited copy under
  `docs/.joycraft/local/replaced/<timestamp>/` with a `.bak` suffix. The output
  lists these under "Replaced your edited copies", and `--json` adds a
  `replaced` field. `--rollback` restores the edited copy. Automatic
  (`auto-safe`) updates still refuse to replace an edited file.
- **Output that says what happened.** The first line now reads `Joycraft
  updated to <version>.`, `Joycraft is up to date (<version>).`, or `Joycraft
  update needs your review.`, instead of a bare status word. "Preserved
  customizations" is now "Kept your versions".

## Before 1.0.0 — Interactive checkpoints

Gate questions can now be answered on one web page instead of one chat prompt
at a time. A gate skill renders
`docs/templates/CHECKPOINT_TEMPLATE.html`, publishes it with the Artifact db
capability, the human answers at their own pace with every click saved, and
Claude reads the answers back with the artifact data tool before stamping.

- **One home for the protocol.** `docs/templates/reference/interactive-checkpoint.md`
  holds the loop, the page anatomy, the data contract, the read-back rules, and
  the lessons from the first run. Decide, interview, new-feature, design,
  research, and decompose cite it by path on the Claude harness only.
- **Every harness, two transports.** On Claude the page saves to the artifact
  store on every click. On Codex, Pi, omp, and Copilot the same page runs in
  local mode: answers persist in the browser, Submit becomes Copy answers, and
  the human pastes a marked, parseable block into chat. All eight gate skills
  (tune and optimize included) build a checkpoint when a gate needs a human
  judgment.
- **Fixed: the safeguard hook never blocked.** The generated
  `.claude/hooks/joycraft/block-dangerous.sh` read the tool name from a
  command-line argument Claude Code never passes, so it always exited 0. It now
  reads `tool_name` and `tool_input.command` from the hook's stdin JSON and
  writes its reason to stderr. Run `npx joycraft update` to receive the fix.
- **Decide's capture rule changed on Claude.** The dossier stays display-only;
  the checkpoint is the capture surface for two or more questions, and the
  AskUserQuestion tool remains the surface for one question and the re-prompt.

## Before 1.0.0 — Fable-native SDLC harness

Joycraft now steers Claude Fable 5.1 through one model-profile reference doc,
`docs/templates/reference/model-profile-claude-fable-5-1.md`. It carries the
guide's tested prompt blocks under stable headings, and skills cite them by
block name instead of copying their prose.

- **Harness-gated reference docs.** A template can declare which harnesses
  receive it. The profile doc installs for Claude Code, Pi, and omp, and never
  for Codex.
- **Memory-file pointer.** A fresh install writes one Context Map row pointing at
  the profile. `update` inserts the same row into an existing CLAUDE.md or
  AGENTS.md and changes nothing else. A file with no Context Map section gains
  the section plus that row. A second run is a no-op.
- **Intent inbox.** Install creates `docs/intent/` with a README that maps
  intent, spec, and plan to Joycraft's names, plus an intent template. Intents
  accept any `source:`, such as `human`, `interview`, or `linear:<id>`.
- **Interview emits and triages intents.** Interview writes an intent before any
  draft brief. When the inbox holds untriaged intents, it offers triage first.
  The agent proposes tags and priority, and the human routes each intent.
- **Intent consumers.** `/joycraft-new-feature` and `/joycraft-bugfix` accept an
  intent path, pre-fill from it, and stamp `intent:` in their frontmatter. The
  intent file stays in place with its status updated.
- **Hook recipes.** Four unregistered hook recipes ship under
  `docs/templates/hooks/`: plan sync on completion, a protected-path guard, a
  test-file lock during a bugfix, and an allow, ask, or block exit-code gate.
  The installer registers none of them.
- **Evals scaffold.** Inert evals-in-CI files ship under `docs/templates/evals/`
  for you to copy in. Install never writes to `.github/workflows/`.
- **Model-superseded rules.** `/joycraft-optimize` gains a `MODEL_SUPERSEDED`
  evidence label. It flags anti-formatting and hand-holding rules that the
  installed model profile contradicts, as advisory RETIRE or PROBATION rows.
  `/joycraft-tune`'s roadmap tells users with a pre-Fable memory file to run it.

## Before 1.0.0 — Recover publication verification

A successful npm publication no longer fails verification after one stale `latest`
lookup. The workflow polls registry metadata within a five-minute deadline and
reports the expected and observed state. It still stops on conflicting package
identity or a newer release. Retrying a failed publish job reuses the retained
tarball and a validated compatibility report from the successful producer attempt.

## Before 1.0.0 — Restore automatic releases

- Fix release upgrade verification for 0.7.13, whose init command predates the non-interactive flag.

Merging to main once again starts an automatic npm release. The additional manual
release PR and separate promotion-token requirement have been removed. CI still
verifies the exact retained package with fresh install/update checks and the full
required compatibility matrix before publishing it to `latest` through OIDC.

## Before 1.0.0 — Reliable updates

Windows installs and updates now flush transaction files through writable handles. Compatibility failures retain the CLI diagnostic, and all platform lanes finish even when another lane fails.

Before this update path, `init` and `upgrade` had separate behavior and npm's
own stale metadata could fail before Joycraft started. A declined customization
could be mistaken for a new vendor baseline, automatic checks had scattered
policy, and a release could reach `latest` before a fresh consumer proved that
the published bytes installed correctly.

Now `npx joycraft@latest update` is the single public install and update path.
`init` and `upgrade` remain aliases. A fresh interactive run selects harnesses;
an unattended fresh run names them with `--harnesses`. The planner preserves
custom files, unknown state, selected harnesses, and unrelated project content.
`--preview`, `--recover`, `--rollback`, `--replace-customized`, `--repair`, `--json`, and
stable exit codes make review and recovery explicit. `--yes` applies safe
actions and never becomes blanket permission to replace a customized file.

Update checks use project-local settings and cache state. `notify`, `auto-safe`,
and `off` are explicit policies; the cache is bounded to 24 hours and offline
or unavailable checks stay quiet. Acknowledgement is per conversation, while
postponement is a separate release-wide choice. `auto-safe` remains a local
opt-in and requires an exact reviewed descriptor plus every safety gate. After
an update, the active skill is reinvoked or the agent session is restarted so
the new instructions load. Old installations need one manual bridge update
before their old skills can discover this mechanism. Manual documentation
migrations remain separate operations.

Maintainers now publish one retained tarball under npm's `candidate` tag from
the reviewed immutable SHA. The workflow keeps OIDC for candidate publication,
uses a Joycraft-scoped write credential only for promotion to `latest`, and
creates the GitHub release after fresh verification. Retries reuse the retained
tarball and rerun readiness; they never rebuild or republish a different copy.

Side effects: consumers may see a preserved conflict with exit code `2` and
must review it explicitly. Docs-only changes do not cut a package version.
See [Installing and updating](docs/guides/upgrading.md) and [Releasing](docs/guides/releasing.md).

---

## Before 1.0.0 — omp Support

Joycraft installed to four harnesses: Claude Code, Codex, Pi, and GitHub
Copilot. A developer working in omp got nothing from `npx joycraft init`. omp
(Oh My Pi, binary `omp`, npm package `@oh-my-pi/pi-coding-agent`) is a
Bun-based fork of Pi with its own config directory — it does not read the
`.pi/` tree at all, so a Pi install left it empty-handed.

**Now:** omp is a fifth first-class harness. `init` offers it in the harness
selection, skills generate into `.omp/skills/<name>/SKILL.md` in omp's own
invocation form (`/skill:joycraft-*`, `/new` to clear), `upgrade` manages that
tree, and the `private` gitignore profile scopes to `.omp/`. `joycraft
telemetry` reads omp session transcripts from
`~/.omp/agent/sessions/<encoded-cwd>/`, reusing the Pi JSONL parser, so omp
sessions count alongside Claude, Pi, and Codex. Every skill's harness blocks
were audited for omp rather than inherited from Pi: omp gets Pi's invocation
syntax but the no-headless-loop runtime text that Codex and Copilot carry.

**Side-effects:**

- **Existing installs gain omp on upgrade.** Projects whose state predates
  harness selection resolve to "all available" harnesses, which is now five
  rather than four. Such a project upgrading will find a new `.omp/skills/`
  tree. Remove it if unwanted; a recorded harness selection (any install from
  0.6.x forward) is unaffected.
- **The headless runtime did not ship.** omp gets skills, not Pi's
  `joycraft-implement-loop` pipeline, and no omp deny patterns from `harden` or
  `lockdown`. Both are captured at
  `docs/backlog/2026-09-02-omp-headless-runtime.md` and
  `docs/backlog/2026-09-02-cross-harness-deny-patterns.md`.

**Maintainer-facing (no user impact):**

- `docs/guides/platform-support.md` and `docs/guides/agent-compatibility.md`
  both described the harness set as it stood before GitHub Copilot shipped in
  0.7.5. Refreshed to five harnesses: install-path table, variable-lookup
  table, generated-dirs list, block usage count, and the frontmatter-stripping
  and boundary-file rules.
- Two properties of the skill-transform parser are now written down, having
  been learned the hard way during the block audit. Harness blocks are
  **allow-lists** — adding a harness to `HARNESSES` without auditing every
  existing block ships variants silently missing content. And harness blocks
  **do not nest**: the parser matches an open tag to the first close tag with
  no depth counter, so a nested block leaks its gated content into harnesses
  meant to exclude it *and* emits raw comment markup into shipped files, in
  every variant, with a green suite. Flatten into siblings instead. See
  `docs/discoveries/2026-09-03-harness-blocks-do-not-nest.md`; the parser
  itself is unchanged and still accepts nesting without complaint.

---

## 0.7.11 — Curated Harness (2026-09-03)

The knowledge layer had no read evidence: optimize's Reaper judged docs by
judgment alone, discoveries sat forever once written, the generated
CLAUDE.md/AGENTS.md carried a hand-maintained architecture tree that only
drifted, and fact capture routed to prose first.

**Now:** a `joycraft telemetry` subcommand scans Claude and Pi session
transcripts (and Codex best-effort, labeled `fidelity: "degraded"`) into a
gitignored, machine-local `docs/.joycraft/telemetry.json` — paths and counters
only, never transcript content. `session-end` runs the scan at wrap-up and
`optimize`'s Reaper cites the counts under pre-committed thresholds, with the
evidence vocabulary grown to exactly seven labels. Discoveries get a 7-day
advisory staleness rule, defined once in `knowledge-lifecycle.md` and invoked
by citation. `add-fact` rejects three decay categories up front and escalates
check-shaped facts to `harden` *before* doc classification. The generated
architecture section becomes a check-shaped folder map — regenerated from the
real tree at init/upgrade, drift-diffed by `tune` — and both generators can
emit an elicit-first `## Product Identity` section fed by `gather-context`.
`init` gains an interactive, guarded offer to set `autoMemoryEnabled: false`
in the project's `.claude/settings.json`, and `tune` raises a
graduate-then-archive auto-memory finding (always sparing `joycraft-owner.txt`).

Side-effects on upgrade: an existing folder-map block is regenerated in place
(structure from the machine, your wording preserved); a project with no
architecture section gets the map appended. All skill copies regenerated.

## 0.7.10 — Quiet the stale-CLI upgrade nudge (2026-08-11)

A stale cached CLI that re-exec'd `joycraft@latest upgrade` (the 0.7.x
self-update guard) still printed "Joycraft X available (you have Y)" from the
outer stale process after the delegated run finished — reading as if the
upgrade had failed.

**Now:** `upgrade()` reports when the stale-CLI guard handled the run, and the
CLI suppresses its post-command update nudge in that case. The guard's own
messages are unchanged; all other commands nudge as before.

## 0.7.9 — STE Human Output (2026-08-11)

The house style doc gave positive rules but no controlled language, so gate
prose still drifted into jargon and slop, and no mechanical check held the
shipped templates to their own contract.

**Now:** `docs/templates/reference/output-style.md` is rewritten as one
integrated Simplified Technical English (ASD-STE100, pragmatic mode) rule set —
11 rules merging the prior 8 with STE sentence mechanics, the doc itself
written in STE, governing all human-facing output (gate artifacts, PR bodies,
session-end summaries, interview playback, gate dialogue). Users get a manual
two-tier self-check (fix-to-zero on contractions, semicolons, banned modals,
Latin abbreviations, slop words; advisory on sentence length and synonym
rotation) — no script obligation. Maintainer-side, `scripts/ste-lint.py` is
vendored from SimpleEnglish `evals/ste_lint.py` at v1.2.0 (MIT, commit
`dfd0ca7`, retrieved 2026-08-11) — Python stdlib only, `--self-test` flag, ten
comparative violation classes, not a compliance verdict — and
`tests/ste-lint.test.ts` holds this repo's shipped template prose to zero
fix-to-zero violations (skipping legibly without python3). The interview
playback gate regains its one-line style citation (D6).

**Side effects:** this is the repo's first vendored code, so the file carries
an SPDX + upstream + retrieval-date header and the rule that fixes go upstream
rather than into the copy. The script is maintainer tooling only — `scripts/`
is absent from package.json `files`, so it reaches no npm consumer or
scaffolded project, and no dependency was added. Gate-contract group 7 now
permits a tone-only citation under the playback heading.

## 0.7.8 — Team-Ready Gates (2026-07-31)

The gates became the team surface: PRDs drafted across many projects, shared
into Notion, answered by people who aren't in the session, and handed to an
engineer with a paste-ready prompt. Six things stood in the way — the question
picker appeared only intermittently, a question could only be answered or
parked, output structure was fixed, the agent prompt was hand-built per PRD,
stale gate tabs were indistinguishable, and auto-open was forced on.

**Now:** every gate question routes through the harness-native question UI
(AskUserQuestion on claude; structured chat on codex/pi/copilot) with ≥2 real
options and Pattern B rationale. "Defer to <name>" is a first-class answer:
questions terminate `assigned`, the artifact ends with an "Open Questions —
Assigned" section, and the gate HTML tags the assignee on the existing
question cards. A team's own PRD template dropped into `docs/templates/output/`
shapes brief output (exact filename match, machine-required sections always
appended). Briefs end with a fenced "Prompt for the implementing agent"
briefing block. Every render carries a timestamp + revision stamp in the
existing slots (revision read from the previous footer — no new state), and
auto-open persists as `autoOpen` in `docs/.joycraft/state.json` (unknown keys
now survive state rewrites; tune offers the toggle). Tune's execution-profile
offer asks model and effort as their own enumerated questions — the bundled
prose block that silently dropped them is gone, and the CLI's interview no
longer hangs when stdin ends mid-offer.

**Side effects:** `REVIEW_GATE_TEMPLATE.html` now actually ships to
`docs/templates/` (the path the skills always cited); the README is
install-first with a TOC and a thin `SECURITY.md` points at the harness
vendors' security docs.

## 0.7.7 — Interview Joins the Gate Set (2026-07-29)

Succinct Gates (0.7.6) covered seven approval bookends but skipped
`/joycraft-interview`, the skill most sessions start with. A same-day field
test showed the cost: the human had to ask "where's my artifact?", the draft
brief's content crossed the chat three times (playback wall, file, recap),
and the confirmation gate self-approved — playback and file-write landed in
the same turn.

**Now:** interview is the eighth gate skill. The draft brief renders as an
auto-opened `brief.html` from the shared `REVIEW_GATE_TEMPLATE.html` (open
questions as cards; the markdown stays the canonical agent-readable record),
the post-write chat is the ~10-line slot template with an explicit "the
artifact is the summary" rule, the playback is a fixed four-slot shape that
blocks the file write until the human confirms or corrects, and questions are
numbered for the session — referenced by number afterward, never re-listed.
There is deliberately no per-turn question cap: the field failure was
repetition, not batching.

**Side effect:** an adversarial review panel drove the changes and its
refuted over-corrections are recorded as MUST NOTs in the two follow-on specs
under `docs/features/2026-07-29-succinct-gates/specs/`, so future edits don't
resurrect one-question-per-turn serialization or a ban on invited pushback.

## 0.7.6 — Succinct Gates + One-Command Upgrade (2026-07-29)

Every approval bookend (new-feature, design, decompose, research, decide, plus
the tune and optimize reports) delivered its content as chat prose of whatever
length the agent felt like; the 0.7.2 pointer mechanism meant to cap it failed
live on 2026-07-29. And `npx joycraft upgrade` on a stale npx cache detected
its own staleness and bailed with a two-step "npm install -g, then re-run"
instruction.

**Now:** gates render an auto-opened HTML artifact from one generic
`REVIEW_GATE_TEMPLATE.html` (the markdown stays the canonical agent-readable
record), chat messages are capped by a fixed ~10-line slot template inline in
each skill, decide fires before presentation, handoffs are fenced briefing
prompts, and an `## Execution Profile` section in AGENTS.md (captured at init,
inserted by upgrade, offered by tune) flows into those briefings as an
`Execution:` line that implement-feature maps onto subagent model/effort. All
of it is enforced by `tests/gate-contract.test.ts`.

**Side effect:** a stale CLI now re-executes the upgrade through the pinned
latest version via npx (with `--yes` or an interactive confirmation), so
upgrade is one command again; the fallback message recommends
`npx joycraft@latest upgrade`, which bypasses the npx cache that caused the
staleness in the first place.

## 0.7.5 — GitHub Copilot Support (2026-07-27)

Joycraft installed to three harnesses: Claude Code, Codex, and Pi. A maintainer
or user on GitHub Copilot had nothing to install.

**Now:** Copilot is a fourth first-class harness. `init` offers it in the
harness selection, skills generate into `.github/skills/<name>/SKILL.md`, and
the `private` gitignore profile scopes to `.github/skills/joycraft-*/` rather
than `.github/` — Actions workflows and issue templates stay tracked.

The harness plumbing came from a community contribution
([#61](https://github.com/maksutovic/joycraft/pull/61), thanks
[@admhn](https://github.com/admhn)), which also carried two harness-agnostic
Windows fixes: the template engine now normalizes CRLF before parsing, and the
generator writes native line endings so regenerated files stop showing as
spuriously modified on Windows checkouts. Both benefit Claude, Codex, and Pi
equally.

**Also fixed — `joycraft-optimize` audited the wrong directories.** It
hardcoded a "Claude Code Path" globbing `.claude/skills/**` and a "Codex Path"
globbing `.agents/skills/**`, with no harness conditional. Pi shipped those
wrong paths since Pi support landed; Copilot inherited them. The failure was
quiet rather than loud — the audit globbed a directory the project didn't have,
found nothing, and reported clean. It now resolves per harness, and the plugin,
MCP, and hook steps carry real per-harness branches.

**Side-effects:**

- **Existing installs gain Copilot on upgrade.** Projects whose state predates
  harness selection resolve to "all available" harnesses, which is now four
  rather than three. A Claude-only project upgrading will find a new
  `.github/skills/` tree. Remove it if unwanted; a recorded harness selection
  (any install from 0.6.x forward) is unaffected.
- Twelve Copilot skills shipped stale in 0.7.3 — generated before 0.7.2's
  output-style pointers landed, and merged without a textual conflict. Fixed in
  0.7.4. If you installed Copilot skills from 0.7.3, run `npx joycraft upgrade`.

---

## 0.7.2 — Human-Readable Output Style (2026-07-27)

Skills produced correct output that read like machine transcripts — dense
tables, status glyphs, and enumerated findings where prose would communicate
better.

**Now:** a shared style contract lives at
`docs/templates/reference/output-style.md`, and twelve skills point at it
rather than restating terseness rules inline. The reference is the one home for
the guidance; skills cite it.

**Side-effects:** the scenarios starter ships as
`example-scenario.test.ts.template` rather than `.test.ts`, so it stays out of
your main project's test, lint, and build globs when scaffolded. Rename it on
first use.

---

## 0.7.1 — Pilot Ring Graduates (2026-07-23)

0.7.0 split the release into a product ring (shipped) and a pilot ring (Joycraft's
own repo only). 0.7.1 graduates the entire pilot ring into the npm package — the
pilot needs real external projects to iterate against, and the only way to learn
what helps is to ship it.

**Now shipped (previously pilot-only):**

- **Two new skills.** `joycraft-decide` — the deposition checkpoint at the design
  bookend: open questions become a decision dossier, the human answers
  forced-choice questions with typed rationale, and every decision terminates
  clarified / backlogged / discarded. `joycraft-harden` — converts eligible
  prose boundaries into machine-checked deny patterns with your approval on an
  exact diff, stamping provenance + a probation marker.
- **Retrieve before you reason.** Research, design, and decompose open with a
  bounded grep pass (3–6 terms, ≤5 files) over your knowledge layer and must
  cite what they reused ("Prior knowledge reused: …") or state that nothing
  relevant exists. Contradictions between a brief and a recorded decision are
  surfaced, never silently resolved.
- **Decision gate + provenance-cited specs.** Decompose refuses to run while a
  brief has an unresolved `status: open` decision, and every constraint /
  acceptance criterion in a generated spec carries a cite (`[src: D3]`,
  `[src: design §2]`, `[src: brief "Scope"]`) or is stopped at the INVENTED
  review gate before any spec file is written.
- **Confidence anchors.** Design and new-feature self-score load-bearing claims
  against a fixed anchor set (0/25/50/75/100); decide audits the scores and
  blocks any load-bearing claim at ≤50 from propagating. The anchor definitions
  ship as `docs/templates/context/anchors.md` — skills seed
  `docs/context/anchors.md` from it on first use.
- **`joycraft-optimize` v2 + the Reaper.** The overhead audit became a semantic
  self-audit: every control gets one of six dispositions (KEEP / ONE_HOME /
  LOAD_LATER / MAKE_A_CHECK / PROBATION / RETIRE) with an honest evidence
  label, advisory only. Its Reaper pass is the single place feature folders
  die: shipped folders are deleted only after `gh` confirms the PR merged
  (ledger row + reap marker + merge = three legs), undead drafts are
  archive-moved to `docs/archive/features/`, never deleted — all per-run
  human-approved.
- **Verifier oracle widening.** `joycraft-verify` now gathers the brief's Hard
  Constraints, its stamped `decisions:`, and your project boundaries alongside
  the spec, and reports spec-vs-brief drift as a distinct finding instead of
  rubber-stamping the spec as the oracle.
- **One home per fact.** Add-fact runs an overlap grep before writing;
  time-ordered docs (decision log, shipped ledger) are newest-first,
  prepend-only, with a 200-line budget and a rotation procedure — shipped as
  `docs/templates/reference/knowledge-lifecycle.md`.
- **Full `entry:` taxonomy.** Every skill now declares
  `entry: human | agent | situational`; internal skills carry terse
  "invoked by X" descriptions so they stop being auto-invoked by accident.
- **Referenced docs now actually ship.** `docs/templates/reference/spec-status-lifecycle.md`
  (referenced by shipped skills since 0.7.0) and
  `docs/templates/DECISION_DOSSIER_TEMPLATE.html` (decide's locked dossier
  skeleton) are in the package.

*Side effects:* upgrade adds the two new skills and four new template files;
skills you customized prompt before overwrite as usual. The graduated gates are
new behavior — decompose blocking on open decisions and the INVENTED review are
the two you'll feel first.

## 0.7.0 — The Living Harness (2026-07-21)

0.6 made the workflow excellent at writing things down. 0.7 makes the harness
**accountable for what it wrote down**: every claim an agent propagates now has
a source, a confidence score, or a machine check behind it — and the harness
audits, prunes, and hardens itself instead of only growing.

This release lands in two rings. The **product ring** ships in the npm package
today. The **pilot ring** runs in Joycraft's own repo harness first (marked
with `PILOT` comments) and graduates into the package once it survives real
use — the same discipline Joycraft asks of your projects.

**To upgrade:** `npx joycraft@latest upgrade` — or hand your agent the
ready-made upgrade prompt in the README's
[Upgrading to 0.7](README.md#upgrading-to-07) section, which walks any harness
(Claude Code, Codex, Pi) through upgrading, explaining the diffs, and leaving a
reviewable commit.

### Shipped in the npm package

**Session-end now extracts before you delete.**
- *Before:* `joycraft-session-end` consolidated discoveries, validated,
  graduated specs, and pushed — but a shipped feature's folder just sat there
  forever, and deleting it meant losing the story.
- *Now:* when a feature reaches `done`, session-end runs an extraction step: it
  prepends a one-line row to a `docs/context/shipped.md` ledger (what/where/PR/
  who), verifies the feature's decisions actually landed in the decision log,
  and stamps the brief `reap: eligible`. Deletion itself is reserved for a
  separate Reaper pass that first confirms via `gh` that the PR really merged.
- *Side effects:* a new `docs/context/shipped.md` file appears in your knowledge
  layer; brief frontmatter gains a `reap:` key. Session-end never deletes
  anything itself — if you don't run the Reaper, the only change is the marker.

**Skills declare what kind of door they are.**
- *Before:* all skills looked alike; agents (and humans) had no signal for
  which skills are entry points versus internal machinery, and skill
  descriptions competed for the same always-loaded context budget.
- *Now:* skills carry `entry: human | agent | situational` frontmatter
  (shipping first on decompose, implement, spec-done, and session-end; the full
  set follows the pilot). Human doors keep rich, discoverable descriptions;
  internals get terse "invoked by X" descriptions so they stop being
  auto-invoked by accident.
- *Side effects:* internal skills become less visible in skill listings — by
  design. If you invoked an internal skill directly by habit, it still works;
  it just no longer advertises itself.

**Docs layout and state file.**
- *Before (≤0.6.x):* upgrade state lived at `.claude/.joycraft/state.json`.
- *Now:* state lives harness-neutrally at `docs/.joycraft/state.json`
  (gitignored), beside a committed `docs/.joycraft/config.json` (piloted) for
  shared harness configuration.
- *Side effects:* upgrade migrates the state file automatically; nothing to do.

### Piloted in the Joycraft repo (graduates after pilot survival)

**Half A — kill silent variance before it propagates:**

- **Retrieve before you reason.** Research, design, and decompose open with a
  bounded grep pass (3–6 terms, ≤5 files) over your knowledge layer and must
  cite what they reused — "Prior knowledge reused: …" — or state that nothing
  relevant exists. *Before:* agents re-derived (or contradicted) decisions your
  project had already made. *Side effect:* contradictions between a brief and a
  recorded decision are surfaced to you instead of silently resolved.
- **Provenance-cited specs.** Every constraint and acceptance criterion in a
  decomposed spec carries a cite — `[src: D3]`, `[src: design §2]`,
  `[src: brief "Scope"]` — or is flagged `[src: INVENTED]` and stopped at a
  human review gate before any spec file is written. *Before:* decompose could
  quietly invent numbers and conventions that looked authoritative by the time
  they reached implementation. *Side effect:* decompose refuses to run while a
  brief has an unresolved `status: open` decision.
- **Confidence anchors.** Design and new-feature self-score load-bearing claims
  against a fixed anchor set (0/25/50/75/100 defined in
  `docs/context/anchors.md`); decide audits the scores and blocks any
  load-bearing claim at ≤50 from propagating — deepen it or turn it into a
  dossier question. *Side effect:* design artifacts sprout `(anchor: N)`
  annotations; the deposition step gets slightly longer and much more honest.
- **One home per fact.** New skills and docs run an overlap grep before writing;
  time-ordered context docs (decision log, shipped ledger) are newest-first,
  prepend-only, with a 200-line budget and a defined rotation procedure
  (`docs/reference/knowledge-lifecycle.md`).

**Half B — keep the installed harness true:**

- **`joycraft-harden`** (new, agent-invoked): converts eligible prose
  boundaries ("NEVER push to main") into machine-checked deny patterns, with
  your approval on an exact diff, and stamps each converted rule with
  provenance + a probation marker naming the model that hardened it. *Before:*
  boundaries were prose an agent could drift past. *Side effect:* converted
  rules are actually blocked at the hook layer — including for you.
- **`joycraft-optimize` v2 + the Reaper**: the overhead audit became a semantic
  self-audit — every control (rule, skill, hook, permission) gets one of six
  dispositions (KEEP / ONE_HOME / LOAD_LATER / MAKE_A_CHECK / PROBATION /
  RETIRE) with an honest evidence label, advisory only. Its Reaper pass is the
  single place folders die: shipped feature folders are deleted only after
  `gh` confirms the PR merged (ledger row + reap marker + merge = three legs),
  and undead drafts are archive-moved to `docs/archive/features/`, never
  deleted. *Before:* nothing ever got smaller. *Side effect:* deletion commits
  ride the next feature branch, so they still pass through PR review.
- **Gate evals.** The three new gates were evaluated with N=3 fresh-context
  subagent runs each, graded from tool-call timelines rather than self-report.
  Results: decompose refusal 3/3, INVENTED flagging 3/3, session-end extraction
  3/3, optimize table 1/3 → a real vocabulary gap was found in the skill, fixed,
  and re-run to 3/3. The eval fixtures and results live in
  `docs/features/2026-07-21-living-harness/`.

### Under the hood

- Skill sources were consolidated: `src/skills/*.md` is the single canonical
  source; `src/claude-skills/`, `src/codex-skills/`, and `src/pi-skills/` are
  generated per-harness variants. (Contributors: never edit the generated
  dirs — see AGENTS.md.)

## 0.6.x highlights (2026-06 → 2026-07)

- **Per-feature docs layout** (0.6.0): `docs/features/<slug>/{brief, research,
  design, specs/}` replaced the flat `docs/briefs|research|designs|specs`
  layout; upgrade migrates automatically.
- **Harness selection** at init: choose any combination of Claude Code, Codex,
  and Pi; single-harness installs carry no footprint from the others.
- **Headless Pi pipeline**: `joycraft-implement-loop` runs a whole spec queue
  as one fresh `pi -p` process per spec — fail-fast, session-end once.
- **`/joycraft-implement-feature`** for Claude Code: one invocation runs the
  whole queue in-session; the `todo → in-review → done` spec lifecycle with a
  light per-spec `joycraft-spec-done` and session-end as the single
  validation/push/PR gate.
- **AGENTS.md as the shared instruction file**: multi-tool installs write
  CLAUDE.md as an `@AGENTS.md` import so nothing drifts.
- **Gitignore profiles** (`--gitignore=shared|private`) and
  `.gitattributes` `linguist-generated` marking so PRs collapse workflow
  exhaust and show reviewers only code + durable knowledge.
