# First-use project setup

Run this after every install from the prompt, when the user asks ("set up
Joycraft", "check the context map"), and whenever
`node .joycraft/runtime/wiring.mjs --root .` exits 2. The CLI knows nothing
about the project, so it writes nothing to `AGENTS.md` or `CLAUDE.md`; you build
the context map from the repository and a short interview with the user. The
interview is part of every setup. Work inside the current project. A
read-only request gets the findings reported, not written.

## Set up the context map

The context map in `AGENTS.md` is the index of project memory
([knowledge.md](knowledge.md)). Build it from the project, never from a template.

**Nothing new, nothing done.** When `wiring.mjs` exits 0, every doc worth
reading already has a row, and nothing the user told you or the audit found is
unrecorded, say in one line that Joycraft is already set up. Write nothing,
render nothing, ask nothing: a repeated setup must leave the project unchanged.

1. **Read and audit.** Read `AGENTS.md`, `CLAUDE.md`, the README and every doc
   they point to, then the other Markdown docs (skip dependencies, generated
   files, `.joycraft/` and installed skills). Run `joycraft-cleanup` steps 1–2
   (read and analyze) on what you read: it gives each doc a
   [kind](cleanup.md#kinds-of-page) and hands its findings back to you, with no
   report page and no stop of its own. Check claims in the entry files and the pages they require
   against the code; in other pages, check only the claims the interview or
   an audit finding touches. Inspect manifests, scripts and CI only to
   establish the stack and real commands; a declared command is unrun until
   executed. In a large repo, read the entry docs and their pointers first,
   then one area at a time; propose each area you did not read as an item of
   a `## Not yet mapped` list in `docs/context/project.md` (current areas
   only, no history), so a later session maps it when work reaches it. Do
   not scan neighboring projects or credential files, and do not run
   installs, deployments or destructive commands.
2. **Interview.** Ask only what the repository cannot tell you: purpose, users,
   who owns what, constraints, decisions already made and why, which docs are
   trusted, and each audit finding that needs a human. Ask in short rounds of
   at most three questions, each one that changes what you will write. Write
   each choice with options as a decision in a setup brief at
   `.joycraft/local/setup/brief.md` (format of `.joycraft/templates/brief.md`,
   `feature: setup`; give `.joycraft/local/` a `.gitignore` of `*` when it has
   none, so nothing there becomes a project change). First, when
   `node .joycraft/runtime/artifacts/cli.mjs questions` prints `unset: true`,
   ask how the user wants questions, as two decisions: pacing (one decision at
   a time with a short discussion after each answer, or a page of decisions)
   and surface (the decision page, or numbered prose in chat). Give an example
   of each. Ask only these two, in today's style (a page), and wait for the
   answer before you ask any other setup question. Record it with
   `questions --set pacing=...,surface=...` and say that the user can change it
   for one feature later. Never ask again when a style is recorded. Then ask the
   other setup decisions in that style ([asking questions](artifacts.md#asking-questions)).
   The brief is scratch:
   each answer then goes to its home in step 3. Stop when the user says enough. Never ask again
   what the user answered or a home already states. Keep the user's words apart
   from your observations and assumptions. On a bare project, offer the [kickoff](#kickoff-for-a-new-project)
   instead.

   **Git.** `node .joycraft/runtime/kickoff.mjs detect --root .` prints
   `"git"`. When it is false, settle Git here, one time. Submit and the
   small-job close need a commit. On a bare project, run `git init`, say so,
   and say that deleting the `.git` folder undoes it. On a project with
   files, ask once, yes or no: "Make this folder a Git repository?" On yes,
   run `git init`. On no, write `- No Git:` and the user's words under
   `## Rules` in `AGENTS.md`, and do not ask again. When the folder is bare
   or has an ignore file, commit what is there as `chore: set up Joycraft`.
   Otherwise, do not commit.
3. **Propose.** Draft every change:
   - **Joycraft's block** in `AGENTS.md`: when it is missing, put the output
     of `node .joycraft/runtime/entry-check.mjs block` there. It replaces
     older loose Joycraft lines.
   - **The map**: one `## Context Map` table. One
     row per real home: each required or reference doc, and each home you
     create. A read-when names the work that needs the doc ("Changing how counts
     are stored"), not its topic. Add a row for
     `.joycraft/references/artifacts.md`, read when "showing a document or
     questions to a person". A log (a decision log, an operations log) is a record: its row
     says "search when you need why or when, or to check a regression", below
     the guide rows. No row tells an agent to read a record
     at the start. History gets no row. In an existing file,
     keep the headings and the column order of the user's map, and add rows in
     that order below the user's rows; setup never edits, reorders or
     reformats theirs.
     Every row targets a file that exists after the write.
   - **Homes**, only with content, routed by [knowledge.md](knowledge.md).
   - **Promises**: propose a promise only for a guarantee the project states,
     or CI checks, that the test gate (`tests.gate`) does not cover, never a
     check the gate already runs; run each command on the current checkout
     before you propose it, and drop one that fails or needs local env or
     gitignored files; write the promises page and its map row only on a yes;
     with none left, propose none and say nothing about promises.
   - **Test commands**: beside the `AGENTS.md` Commands table, write
     `tests.focused` (with `{files}`), `tests.gate` and `tests.full` to
     `joycraft.yaml`. Time the gate once: over about 60 s, record
     `gateRuns: wave`, else `gateRuns: spec`.
   - **The testing page**, when the project has none: write
     `<context>/test-practices.md` from [the testing page template](testing-page.md),
     filled in for the project's stack, with the map row "A test run is slow or
     flaky". Explain its load order to the user in one line.
   - **Machine load**, when several agents will test on this machine: offer a
     worker cap in the project's own runner config, keyed on
     `JOYCRAFT_EVIDENCE` (set on every Joycraft test run), never on `CI`,
     which teammates and CI also set. Explain why in the same step: an
     overloaded machine makes slow and flaky runs that agents then rerun, and
     the reruns cost more time than the cap. The order is: run less (each
     spec runs its own tests), then cap workers per run (cores ÷ agents, computed from the core count at
     run time, never this machine's number), then
     a project-owned slot for broad runs, which Joycraft does not ship. When the runner
     config cannot hold a worker cap, put the runner's worker variable in the
     machine-local `.joycraft/local/evidence-env.json`, which `evidence.mjs`
     applies to every run, never in a tracked file.
   - **`CLAUDE.md`**, only when `.joycraft/installation.json` lists the
     `claude` host: missing → create it as `@AGENTS.md` followed by an empty
     `## Claude Code` section; present without an `@AGENTS.md` line → add
     `@AGENTS.md` as line 1; present with it → leave it alone. When `AGENTS.md`
     already imports or defers to `CLAUDE.md`, add no reciprocal import.
   - **Audit fixes** for docs that are not entry files: the findings the user
     agreed to in the interview. Setup adds to an entry file and does not
     clean it. When the audit found much, offer the cleanup pass afterwards.

   Add lines, rows and pages. Do not reword, reformat, reorder or delete user
   content: every line of the user in `AGENTS.md` and `CLAUDE.md` survives. With
   no `AGENTS.md`, create one in this order: identity (the purpose, or
   "unknown"), commands with their source (focused test, project gate, full
   suite), rules (established constraints), the
   managed block, and the map as `| Read when | Document |`. Keep
   generic coding advice and tentative product ideas out; feature intent stays
   in its brief. Respect symlinks and managed files.
4. **Show, then write.** Write the diff of every file you would change or
   create, audit fixes included, as `diff` blocks in one Markdown file
   under `.joycraft/local/setup/`. Render it with the artifact engine
   (`--doc`) and show it as [showing a page](artifacts.md#showing-a-page)
   says. Give its path, and write only on the
   user's yes; this page is setup's only approval stop. A request that
   already approves the files you propose counts as the yes.
5. **Check.** `wiring.mjs` exits 0. `node .joycraft/runtime/cleanup.mjs`
   reports no `missing-path`, `unmapped`, `orphan` or `broken-link` for the
   files you touched. Every line of the user in `AGENTS.md` and `CLAUDE.md` is
   still there. Fix what fails, then tell the user in a few lines which docs the
   map now reaches, which homes you created and what you have not read or do
   not know yet. Continue the original request.

When the work exposes an unclear state, data, or responsibility boundary,
inspect the owner and its actual counterparts before recording guidance; read
`architecture.md` for that focused check. Do not create an architecture phase,
architecture-complete marker, or empty map during setup.

## Kickoff for a new project

A bare project has no source outside `docs/`, `README*`, `LICENSE*`, host entry
files and dotfiles. The founder's context is then only in their head, so on first
entry offer a kickoff in one line, before any brief or scaffold:

```sh
node .joycraft/runtime/kickoff.mjs detect --root .
```

Offer it only when `offer` is true; on an existing codebase run it only when the
user asks ("kickoff", "let me tell you about this project", `--requested`). The
user can decline; then continue as usual. When `detect` prints `"git": false`,
run `git init` first, as [step 2](#set-up-the-context-map) says for a bare project.

1. `kickoff.mjs start --root .` records what exists, so the check can prove what
   the kickoff changed.
2. Ask the user to talk freely; voice-to-text dumps are fine. Pipe each message,
   verbatim, to `kickoff.mjs note --root .`. It appends to
   `docs/context/kickoff-notes.md`, so nothing is lost to summarizing.
3. Decide which topics the dump answered and run
   `kickoff.mjs round --root . --answered <topics>`. Ask only the topics it
   returns (at most 3 a round), each as one short question that would change a
   decision. Pipe each answer to `note`. Repeat until `done`; pass `--enough`
   when the user says enough or wants to start right away.
4. Write the knowledge homes, following the rules above: `AGENTS.md` (purpose,
   established constraints, stack and commands marked `decided`, `proposed` or
   `not established`, context map), the `CLAUDE.md` pointer, `docs/context/project.md`
   from `.joycraft/templates/project-context.md`, and, when there is a
   decision, `docs/context/decision-log.md` from `templates/decisions.md`, with
   reasons and rejected options. Keep the user's words apart from assumptions.
   A stated stack preference stays `proposed` until the user confirms it.
5. Run `kickoff.mjs check --root .` and fix every problem it reports: no
   scaffold, manifest or source file; no empty file; no dangling link; every
   existing guidance line kept. When Git is on, commit what is there as
   `chore: set up Joycraft`.
6. Show `kickoff.mjs summary --root .` and apply the user's corrections.
7. Follow `AGENTS.md` for the first outcome. Use native work for reversible
   edits. Start a feature for multi-session work or consequential choices.

## Review loop tools

The review loop needs tools that can show the work: a browser for a web app, a
simulator or emulator for a mobile app, an HTTP check for an API. At setup and
every upgrade, run the read-only plan:

```sh
node .joycraft/runtime/review-tools.mjs plan --root . --host-tools <observed host tools>
```

Pass `--host-tools browser`, `simulator` or `computer-use` only for tools the
active host actually reports; they can stand in for a missing install. The plan
detects each package from its manifests, probes versions read-only, and prints
one table and at most one question. It never installs. When it prints
`Review loop unchanged.`, ask nothing. Packages come from declared workspaces;
with none and no root manifest, from the manifests below the root that git does
not ignore. When it prints `No packages found`, ask the user once which folders
hold the apps and pass them as `--packages <dir,dir>` to `plan`, `install` and
`record`. When the user says there is no app to review (for example one script
with no manifest), record their words with `record --none "<reason>"`; a
repeated setup then prints `Review loop unchanged.` and asks nothing.

Show the table: what the plan found per package. Ask the user to confirm it or
name a tool the plan missed, together with its one question. For a gap, say
plainly that automated review of that package needs a tool that can show the
work. Recommend one from the hint list (`review-tools.json`), with its
trade-offs: size, what it can show, cost and licence. Say you are happy to
research other options. Explain what the install runs and where, then wait for
the user's yes in this conversation before you run
`review-tools.mjs install --root . --yes` (add `--tools <ids>` for a per-tool
choice or a hint the user picked). It adds project-local tools with the
project's own package manager and lockfile. It also runs a user-scope CLI
install (`npm install -g`, `brew install`) when the hint marks no `sudo`,
licence or sign-in. Never run `sudo`, a licence acceptance or a sign-in: give
the user the printed `steps`. Then record the choice:

```sh
node .joycraft/runtime/review-tools.mjs record --root . [--choose <package>=<tool>] [--command <package>=<command>] [--skip <tool>|<package>:<tool>|<package>] [--host <name> --host-tools <observed host tools>]
```

`--choose` records the tool the user picked for a package (a hint id, or a
found script with its `--command`); `'apps/*'=<tool>` records one shared harness
for those packages. `--skip <tool>` skips that missing tool in every package;
`--skip apps/lab:<tool>` or `--skip apps/lab` skips only that package. Repeat
`--command` per value. This writes or replaces only Joycraft's own range of
`AGENTS.md`, the `## Review loop` heading through its `<!-- joycraft:review-loop`
marker line: one row per package with its tool, what it can show, the command
that starts the app (`n/a` for a CLI or library) and the command that takes the
evidence. Text after the marker and examples in code fences stay. A
`## Review loop` section without the marker, or two of them, stops record with
nothing changed: show the user the lines it names and ask. Recording again
keeps earlier choices and skips for packages the call does not name. Host tools
go to the git-ignored `.joycraft/local/review-loop.json`, never `AGENTS.md`.
Worker packets carry both. A skipped package's row says it is not reviewed
(user skipped). With no network, the probes still run; offer the install later. For a CI-only project, record the CI job as the evidence
source when the user picks it.

**Change a tool.** Talk about the review loop only here: at install, at
setup and upgrade when the plan reports a change, and when the user asks to
try, switch, add or remove a tool ("try Maestro for the iOS app"). For a
request, confirm or research the tool, install it as above, and re-record only
that package with `--choose <package>=<tool>` (or `--skip` to remove one);
other rows stay. When the plan's `Changed since the recorded Review loop` names
a newly detected tool, offer to switch that package to it. When it reports
`recorded with v1; re-record to keep it`, confirm the table with the user and run
record again, repeating any `--choose` or `--skip` the table shows; a v1 record
does not carry them over. An unchanged project asks nothing.

`review-tools.json` also lists `optIn` tools that detection never plans. Offer
one only when it fits the project. Example: Doc Detective, for docs that are
step-by-step procedures. Say what it does not cover and that it is AGPL-3.0 with a
large browser download, and install nothing without the user's yes. Record an
accepted opt-in tool in the `## Review loop` section by hand, with its evidence
command.

## Project-owned worktrees

For an observed Git project with a parallel-worker preference, keep bootstrap
guidance in the existing `docs/context/worktrees.md` or another mapped
worktree/bootstrap home and its conventions. If neither exists, setup may create
`docs/context/worktrees.md` and add one `AGENTS.md` context-map link. Do not
create a worktree document for a non-Git or explicitly serial project, or use
it to turn setup into a questionnaire.

Create a worker worktree before setup. Its first action, before editing or UI
work, is to inspect the manifest, lockfile, and documented commands from inside
that new worktree. A manifest command or observed lockfile can identify a
dependency bootstrap such as `pnpm install --frozen-lockfile`. Run a dependency
command only when the current request authorizes it. Do not infer that a
package manager, cache, port, browser, or other host feature exists because
another worktree had one.

Use a gitignored file only when an explicit project allowlist names its
path. The project owner may authorize copying an allowed path from the
same project's coordinator through an explicit copy step. Do not copy files by default, including secrets,
credentials, browser profiles, or host configuration.

Keep each worker's `node_modules`, build caches such as `.next`, runtime state,
development-server port, and browser session separate. An immutable
package-manager download/store cache may be shared when the project allows it.
Before concurrent workers use a scarce project resource, follow the project's
resource-lease convention and record the owner, resource, and release condition.
If no lease convention or isolated alternative exists, treat the shared resource
as unavailable until the project owner establishes one.

## Knowledge grows with the work

Which home holds which kind of fact, and when to create one, is in
[knowledge guidance](knowledge.md). A current feature lives in
`docs/features/<slug>/brief.md` and its queue in `docs/features/<slug>/specs/`.

Optional project-owned `joycraft.yaml` sets folders, hooks, impact maps, tests, checks, and Antigravity `review:` tiers. Create from `.joycraft/templates/joycraft.yaml` only when asked; never overwrite. `node .joycraft/runtime/config.mjs` prints active settings.

Only the context homes are current project knowledge. `docs/features/` is working
material (a brief or spec there can be out of date until the feature is
archived) and `docs/archive/` is history: retrieval, wikis and doc audits treat
both as non-authoritative and never link to them as current truth.

The brief retains decision authority under `workflow.md`; the context document
and decision log must not become competing answer stores. Later accepted facts
update their existing home; [knowledge.md](knowledge.md) owns how each fact is
routed, changed in place and kept current. There
is no setup-complete sentinel: useful source content, not a flag, determines
whether context is available.

Outside setup's interview, ask only for missing human knowledge that materially
changes the next action. Prefer one short contextual question and continue
independent work while it is pending. Do not generate a questionnaire or start
building an imagined app.

Use the project’s existing interaction home for a choice. Ask a question with
options in the user's question style ([asking questions](artifacts.md#asking-questions)),
in the decision artifact or in chat. Retain a chat answer in
the owning brief and do not ask it again.

## Finish setup and continue

Step 5 of [Set up the context map](#set-up-the-context-map) is the finish
check; also check that command claims match their cited source. Setup does not
change credentials, install dependencies, or replace the user's workflow.
When `.joycraft/installation.json` lists the `claude` host, offer the [gates](gates.md) once, in one line; turn them on only on the user's yes.
When `.joycraft/installation.json` lists `antigravity`, note in one line that reviews default to `flash` with auto deep escalation on high-risk diffs ([settings](settings.md)).
When `node .joycraft/runtime/archive.mjs ignore --check` prints `missing`, ask once whether search should skip the archive; rerun it with `--apply` on a yes, `--decline` on a no.
When `node .joycraft/runtime/entry-check.mjs` reports `gate-rule` and `node .joycraft/runtime/cleanup.mjs gate-rule --check` prints `unset`, show the findings once with the before-and-after rewrite ([cleanup](cleanup.md)) as one question. Rewrite on a yes, and record the answer with `cleanup.mjs gate-rule --record rewritten` or `--record kept`.
When the project already uses a doc or code checker (vale, or knip through a wrapper that prints `path:line: message`), offer once to add it to `checks:` ([settings](settings.md)).
End setup in at most 120 words: what changed, what you assumed, what to say next.

## Upgrade and agent onboarding

Updates go through the Joycraft CLI; follow [update guidance](update.md). The
installation manifest `.joycraft/installation.json` records the installed bytes;
it is dispatch input, not proof that a review was independent.

A new worker reads `.joycraft/preferences.json` before work, reuses its
question-style choice, and inspects the host's available planner, implementer,
reviewer, testing, UI and fixture capabilities instead of assuming a model. It states unavailable roles plainly.
Setup and upgrade never change accepted queues, decision state, user guidance or
credentials.
