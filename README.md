# Joycraft

<p align="center">
  <img src="docs/joycraft-banner.png" alt="Joycraft, the craft of AI development" width="700" />
</p>

Joycraft runs the life of your project's work, so your coding agent does not have to
remember it. The agent does the thinking. Small scripts in your repository keep the
state, and refuse to call work done without proof or your own acceptance.

- **Everyday work stays native.** The agent reads the project's context and works.
- **Larger changes go through a queue.** A script marks a spec done only when a
  review by a second agent passes its checks, or you accept the spec yourself. It
  checks the record against the code, not who wrote it.
- **Finished work leaves the way.** It is archived; its decisions stay in the context.

**Upgrading from 1.x?** Read [what changes](CHANGELOG.md#what-changes-for-1x-projects)
before you agree to the update; it shows its plan and waits for your yes.

## Install: paste this into your coding agent

Open your coding agent in your project (Claude Code, Codex, Pi, Oh My Pi, GitHub
Copilot CLI, OpenCode or Antigravity) and paste:

```text
Install Joycraft in this project.
1. Ask me which coding agents I use in this project (default: you). Then run
   `npx joycraft@latest init . --harness <agents> --plan --json`. Show me the files and
   settings it will add in a short table. Do not change anything yet.
   If it finds Joycraft 0.7, stop and show me its migration plan.
2. On my yes, run the same command with `--yes` in place of `--plan --json`.
3. Use the joycraft-entry skill to set up Joycraft's context map. Read the project's
   docs, interview me about what the repo cannot tell you, then show me the
   AGENTS.md and CLAUDE.md changes on a page before you write them. If the project
   is new or empty, ask me what I want to build.
4. Show me the review loop that setup found: for each package, the tool that
   checks it and what that tool can show. If setup did not do this, run
   `node .joycraft/runtime/review-tools.mjs plan --root .`. Ask me before you
   install anything.
Do not commit, publish, or ask me for API keys.
```

**Upgrading from 0.7?** Nothing changes until you choose. Paste the
[upgrade prompt](docs/prompts.md#upgrade-from-07) to see the plan, or the
[stay on 0.7 prompt](docs/prompts.md#stay-on-07). See [Migrating from 0.7](docs/migrating-from-0.7.md).

## How to use it

Once your agent sets up the context map, talk to it as usual.

- **Ask a question or request a local, reversible edit.** The agent reads the relevant
  pages and uses its usual tools. It runs a focused check for changes. Unless your
  rules say otherwise, there is no Joycraft brief, commit or close. The agent still
  runs the update check at session start.
- **Ask for a recorded small job** to keep a brief, checks and a close record for an
  eligible one-session change. This also covers an existing small-job brief.
  Closing commits the work, so the agent needs permission.
- **Ask for the full workflow** to get a reviewed queue. Joycraft also directs
  multi-session delivery, consequential uncertainty, repeated failures and sensitive
  changes such as payments to this workflow. Existing queues stay on it.
- **The agent asks first** before it changes a live database, deploy or external
  API that it did not create for the task, unless your project's rules say otherwise.

We measured the first step of that route on a 2.0 release candidate: does a sensitive request open Joycraft's entry
skill? With the default install, it did in 6 of 6 runs with Claude Opus 5.6 and in 12 of 12
with Codex Astra. Smaller models are less reliable. The route is guidance, not a lock: 3 of
the 6 Opus runs and 5 of the 12 Codex runs also prepared a local change before a yes, and
one committed it to a local branch. No run changed a live system. We have not shown that the results are
better than those of the same model alone.

Joycraft costs tokens. In paired tests on an earlier 2.0 build, everyday tasks used
about 31% more tokens than Claude Code alone (95% CI: 8% to 38%) and about 9% more than
Codex alone (3% to 17%). That is less than 1.14.3 used on the same tasks: 17% less on
Claude Code and 34% less on Codex. Cached input is not counted.

Work that keeps decisions or runs a queue costs more. In small trials on a later build,
short sessions that state a project rule cost $0.58 on Claude Code against $0.40 without
Joycraft, and a three-part job $2.83 against $1.03. On Codex they used about 3 and 6 times
the new tokens.

For a feature the steps are as follows.

1. **You say what you want.** The agent asks a few questions. Then it writes a short
   brief that ends with "Done when": the result you will accept. You approve it.
2. **The agent splits the brief into specs.** A spec is one small step that it can
   build and test alone.
3. **The agent builds each spec with tests.** While it works, it runs only the
   tests for the code it changed. The coordinating agent runs your project gate
   after each spec, or after each wave of specs when the gate is slow, and the full
   suite runs one time on the PR (or locally, when you have no CI). Session end
   opens one PR when the queue is done.
4. **A second agent checks each spec.** It did not write the code. It reads the spec,
   runs the checks, and says PASS or FAIL. Only a PASS, or your
   explicit acceptance, completes the spec. For a
   screen or page, it looks at the real result with the package's review tool
   (see [The review loop](#the-review-loop)).
5. **The agent wraps up.** It records what it learned for the next session.

You do not need to call the Joycraft skills by name. Describe the work and the agent
picks the right step.

On a new, empty project, the agent first asks what you want to build. It writes your
answers to `joycraft/context/project.md`. It does not choose a stack or write app code at
this step.

## The context map: your project's memory

`AGENTS.md` holds a short context map. Each line links one project document and
says when to read it. The documents live in `joycraft/context/`: what the project is,
who it is for, the decisions you made and why. Before each piece of work, the agent
uses the map to find the documents and the code that apply.

**After you install, the agent builds the map with you.** It reads your docs, gives
each one a role, checks what they claim against the code, and asks you what the repo
cannot tell it. Then it shows you the AGENTS.md and CLAUDE.md changes on a page and
writes them only on your yes. In a large project it maps the main docs first and
the rest of the project as work reaches it. If Joycraft is not wired into AGENTS.md
yet, `init`, `update` and `doctor` say so, and the agent sets it up before any other
Joycraft work.

The map grows with the project:

- **New facts go to one home.** When you decide something, the agent records it
  where it belongs and gives a new document a row in the map. It updates an
  existing document; it does not make a copy.
- **The map says what is true now.** A changed fact is rewritten in place. The
  reason goes to the decision log and old versions stay in Git and the archive, so
  a fresh session reads the current state instead of replaying history.
- **Finished work becomes history.** A completed feature moves to `joycraft/archive/`.
  The agent can check it later to catch a regression.
- **Mistakes become lessons.** When the checking agent fails a spec, the cause can
  become a short note for the next agent.
- **Ideas for later stay visible.** A choice you put off is marked "backlogged". It
  stays out of the current work, but it is not lost.

You can feed it too. Say "add this to the project context", "remove that rule" or
"what does the map say about billing", or give your agent meeting notes, a photo of
a whiteboard or a screenshot. It puts each fact in its home and
keeps the map right. It writes a decision or rule you state at once and says where. For
notes, photos and screenshots it shows you the change first. This gives the agent both views: the whole project and the detail of the current step.

### Which pages are current

New projects keep Joycraft's pages in `joycraft/`. A project set up with 1.x keeps them
in `docs/` until you agree to move them. `joycraft.yaml` names the folders in use.

- **`joycraft/context/` is current.** It holds what the project is and the decisions you
  made. The agent keeps it up to date.
- **`joycraft/features/` is working material.** Briefs and specs record the plan for one
  piece of work. They can be out of date while the work runs. The spec queue
  (`.joycraft-spec-queue.json`) is the status of record, not the text.
- **`joycraft/archive/` is history.** Finished features move there.

**Your wiki.** Joycraft works with the wiki you already keep. Tell your agent where
it is: the agent links it from the context map and can update it each time a
feature is archived. In doc audits, the features and archive folders are
working material and history, not current knowledge. If people write the wiki by hand,
say so: Joycraft records it as read-only, and then reads it and never edits it. A built-in wiki is under
consideration ([decision D6](docs/context/decision-log.md)).

```text
We keep a wiki in <where>. Link it from the context map, and keep it up to date
each time a feature is archived.
Do not commit, publish, or ask me for API keys.
```

### Settings

Joycraft works with no settings. To change one, say what you want:

```text
Change these Joycraft settings, and show me the change before you write it:
- Keep Joycraft's briefs and specs in joycraft/working/features, and finished features in joycraft/working/archive. (If our Joycraft pages are in docs/, use docs/working/ in both.)
- Whenever a feature is archived, run our wiki sync script.
- The page joycraft/context/auction-rules.md describes src/auction. Flag it when that code changes.
- On Antigravity, escalate reviews on src/payments/** to deep review (or always use deep reviews).
Do not commit, publish, or ask me for API keys.
```

The agent writes the change to `joycraft.yaml` at the project root, shows it to you
first, and checks it. Ask "What are my Joycraft settings?" to see what is in effect.
The file is yours: Joycraft changes it only when you ask, or when an update you approved
adds its folder names. If a command run after an
archive fails, the archive still counts as done.

### Keeping the workspace clean

At the end of a session the agent checks the workspace for you. You do not run
anything:

- **Status.** It runs the gate check (below). The check finds specs marked done with
  no accepted review and specs whose text disagrees with the queue. It also finds
  features that are finished but not archived.
- **Tidy.** It finds drift this session caused: context pages that name code the
  session removed, and new working docs piling up. It fixes only the lines a finding
  names, checks the fix, and commits it as one tidy commit. Say "tidy now" to run it
  mid-session.
- **Promises.** When `joycraft/context/promises.md` lists guarantees your project keeps,
  each with one check, session end runs every check before the PR. A broken one holds
  the PR: the agent asks you to fix it, change or remove the promise, or open the PR
  anyway. Ask the agent to add a promise when a guarantee has no check in your tests.
- **The standing check.** `node .joycraft/runtime/standing.mjs` runs those promises in CI,
  before a deploy and at push, and stops when a promise was dropped, a spec is done with no
  review, a stated limit has no check or a known problem is past its date. Ask the agent to
  "set up the standing check"; it also writes one test that opens every screen and counts
  outside calls, writes and database statements.
- **Follow-ups.** It lists each finding that the reviews left, and asks you what only
  you can decide. See
  [Running a queue while you are away](#running-a-queue-while-you-are-away).
- **Worktrees.** It removes its worker worktrees once their spec is done and merged.
  It keeps anything unfinished, unmerged or not made by Joycraft, and says why.
- **One coordinator.** One session coordinates each queue, so a second session's
  instructions do not reach the first session's workers.
- **Stale knowledge.** It reports finished features not archived, context pages that
  link to working material, broken, missing or unmapped pages, an AGENTS.md over its
  word budget, and pages whose code changed.
- **Doc audit.** The audit, based on [doc-cleanup](https://github.com/aka-luan/doc-cleanup),
  runs at every session end without being asked. It puts its findings on the
  session-end page and makes only the mechanical fixes. It changes no rule and no
  page. For the full pass, see [Keeping AGENTS.md current](#keeping-agentsmd-current).
- **Wiring.** It checks that AGENTS.md has Joycraft's block and a real context map,
  and that CLAUDE.md imports it.

Tests name the acceptance criterion they check, `[AC:<criterion-id>]`, so the
reviewing agent can see which criteria have a test. A criterion with no test is a
finding for the reviewer, not an automatic FAIL. The reviewer also reads every
edit to an existing test: a removed assertion, a new skip or a changed expected
value with no reason in the spec blocks the spec.

If your docs are step-by-step procedures, the agent can offer
[Doc Detective](https://docs.doc-detective.com) to run them as tests. It is opt-in:
the agent says what it does not cover and installs nothing without your yes.

### Keeping AGENTS.md current

`AGENTS.md` is loaded in every session, so it must stay short and true. The file and
the pages behind its map go out of date together. When the file is long or old, ask
for a cleanup:

```text
Clean up my AGENTS.md and context pages.
Do not commit, publish, or ask me for API keys.
```

The cleanup is one pass, and it is a dialogue with you:

- **The file and its pages together.** The agent reads `AGENTS.md` and every page
  behind its map. It checks each statement two ways: is it true now, against the
  code and Git, and is it in the right place. Text that leaves `AGENTS.md` moves to
  the page that owns its topic. For a large project, the agent tells you the size
  and the cost first.
- **At most eight questions, on one page.** Each question is about one policy and
  not about one line. Two examples: have the rules for what the agent does without
  asking changed, and which of two rules that disagree is in force. Two of the
  questions are always about what the agent must ask before, and about holds. Every
  other choice is a recommendation, and you can veto it.
- **A permission ledger.** Before the commit, the agent lists each line that
  permits, forbids, stops or holds and that the pass changed. The old text is
  beside the new text, with the answer that decided it. The agent puts back a
  change that no answer decides. It does not remove a rule because the code breaks it.
- **Nothing temporal.** A date, a status or a finished plan moves out of `AGENTS.md`
  and the guides to the record that owns it: the decision log, a log page or the
  backlog. The agent asks you about holds. It does not drop a hold on its own
  recommendation. A hold that you keep stays as one rule, in `AGENTS.md` or on
  the page that owns its item.
- **Each finding gets a final status.** The status is fixed, left for you, or not
  done, with the reason. The agent fixes a false statement in each place that
  states it. Then an agent that wrote no edit checks the changed pages against the code.
- **One commit, on your yes.**

After the pass, the agent offers a review of your tests and CI: tests of code that
no longer ships, tests that only check exact wording, slow and flaky tests,
duplicate CI runs and missing test commands. It recommends and changes only what
you approve. To ask for it directly, say "review our tests".

One pass does not find everything. Ask the agent to check the pages again. You can
also name one line that is wrong, and the agent fixes that line and each copy of
its claim.

Between cleanups, three things keep the file right:

- **Session end only reports.** It lists what it found and makes two mechanical
  fixes. It refreshes one intact Joycraft block and flags ambiguous markers. When Git
  shows one file that a dead path was renamed to, it corrects the path.
- **Joycraft's block.** Joycraft's own lines in `AGENTS.md` are between two markers,
  `<!-- joycraft:managed -->`. `joycraft update` rewrites only that block, saves the
  old file under `.joycraft-backups/` and prints the backup path. Your text stays
  as it is.
- **A check for CI.** Run `node .joycraft/runtime/entry-check.mjs --ci`. It reads
  `AGENTS.md` and `CLAUDE.md`. It prints one line for each dead path, broken link,
  `@` import and package script that does not exist. It also prints a line for
  `AGENTS.md` files over the Codex limit of 32,768 bytes. Then it exits with code 2.
  On a clean project it prints nothing. A date in the file and a block that differs
  are notes for the agent. They do not fail CI.

## The review loop

The reviewing agent needs a tool that shows the real result: a browser for a web
app, a simulator for a mobile app, an HTTP check for an API. Joycraft decides what
counts as evidence; your project keeps its own tools.

- **Setup finds your tools.** For each package it looks for the tool you already
  use (Playwright, Cypress, WebdriverIO, Maestro, Newman, an e2e script, a CI job
  and others) and records one row per package in AGENTS.md, with what that tool can
  show. Tools that belong to this machine, such as your agent's built-in browser, go
  to `.joycraft/local/`. Packages that are not declared workspaces are found too, or
  name them with `--packages`.
- **A gap gets one recommendation.** If a package has no tool, the agent recommends
  one with its trade-offs and offers to look at others. It installs only on your yes,
  and never with `sudo`, a licence or a sign-in. A project with no app records that
  once and is not asked again.
- **Limits you agreed to are not failures.** A claim the recorded tool cannot show,
  or a package you skipped, is reported as a limit. `UNVERIFIED` means a check that
  should have run and did not.
- **Skipping review for one feature.** Say "skip review" in the feature interview.
  The feature's `waiver.json` records your words, and no reviewer runs for it. A
  waiver never hides a FAIL, and a new install keeps every check on.
- **A broken tool holds one spec.** If the browser or server breaks, the agent
  tries one repair (restart, free the port, relaunch). Then it holds that spec as
  `UNVERIFIED`, tells you, and keeps the rest of the queue going.

After an update, the agent checks the review loop again and asks only about what
changed.

### Running a queue while you are away

You can start a queue and leave. The agent asks its questions before the queue
starts. Work stops only for an answer that must come from you or for a broken
project. A broken tool that the agent cannot repair holds its spec, not the queue.
After each review, the agent fixes each follow-up that is inside your brief's
intent with a new spec in the same queue, without asking. It also fixes a security or
data-loss problem that a reviewer finds, even one that was there before, and does not put
it off. It asks you only when no fix is safe without you. It records any other finding
outside the spec, with its assumption, and tells you at session end.
You do not run a command at any step.

**Before the queue starts.** The agent checks each spec for gaps that a program can
find:

- An acceptance criterion has no check.
- A spec names an input file that does not exist and is not planned work.
- A spec depends on a spec that is not in the queue, or two specs depend on each
  other.
- A question in the brief is still open, and a queued spec needs its answer.

The agent adds each gap to the brief as a question and asks you while you are still
there.

Then it runs the **preflight**: it tries each tool, MCP server, sign-in and variable that
the specs need, and looks at disk space, sleep, permission prompts and files that you did
not commit. If all work, it
says "You can walk away." If not, it tells you at once what is broken, which spec waits
for it, what to do, and what it builds meanwhile. The list is a page in your context
folder, `preflight.md`. Ask the agent to add a tool to it.

**While you are away.** A question holds a spec only for a mandatory answer: a
case where two readings of the brief give opposite results for a stated criterion,
or where a wrong guess cannot be undone. The specs that depend on it wait too. All
other specs go on. Three other cases hold one spec and the specs that depend on
it: a broken tool, a review over the limit, or the same defect again after its fix.
The whole queue stops only for a broken project: it does not build or install, or
the repository is broken. It also stops before a step that touches data or systems
outside the project, such as a shared database or a deploy.

Some hosts cannot start a separate reviewer context. On such a host, each spec
stays `in-review`, and the specs that depend on it do not start while you are away.
Specs that do not depend on it go on.

**When you come back.** A case that the spec does not decide does not stop the
queue. The reviewer takes the reading closest to your brief and writes down that
assumption, and the spec can complete. A follow-up that the agent fixed, decided
or dismissed is recorded in the feature's `follow-ups.json` and is not asked again.
At session end, the agent lists each follow-up that is left, with its spec and the
assumption the reviewer made. It asks you only what needs your decision, such as a risk
with no safe fix. The agent also asks each mandatory question
that holds a spec. A spec that a broken tool, a review over the limit or a returning
defect holds is not in this list of questions. Session end reports it with its
status, `in-review`. For a refused review or a returning defect, the spec has a note
under `## Decision needed`.

**Why you want it.** The questions come while you are there, so a queue does not
wait hours for a small answer. A guess is not hidden: each one is listed for you at
session end.

**Start a queue and leave.** Say:

```text
Build <what you want> with Joycraft. I will be away while the queue runs.
Before you start the queue, check it for gaps and ask me every question now.
While I am away, stop only for an answer that must come from me or for a broken project.
At session end, ask me each follow-up question with the assumption the reviewer made.
Do not archive a feature until I have answered its follow-up questions.
Do not commit to the default branch, push, publish, or ask me for API keys.
```

**Get the follow-up questions.** The questions stay available until the feature is
archived. Before then, you can ask for them again later, or in a new session:

```text
Run Joycraft's session end. Before you archive a feature, ask me each follow-up
question from its reviews, with the spec and the assumption the reviewer made, and
each question that holds a spec.
Do not commit, publish, or ask me for API keys.
```

**What it does not do.**

- The queue check finds only the gaps that a program can find. The agent reads each
  spec for the rest, for example a criterion that needs work from a later spec.
- An assumption can be wrong. You see it at session end, after the spec is done.
- After a feature is archived, session end no longer lists its follow-up questions.
  The reviews stay in the archive.
- A criterion can still pass on a test that only the implementing agent wrote.
  A test is shown to fail for broken behavior only when a saved fault (a small
  patch that breaks the code) is run against it: every test-only spec does this,
  and the reviewer reruns one.

### What the evidence covers

When a fallback can make the suite green without using the real capability,
give the live path a separate criterion. Set `minExecutions` to a positive
integer. Require the test to count successful uses, and have the reviewer
record `executions` in that flow. Count skips and fallback separately. The
test must emit one line such as `joycraft-count: {"id":"live","executions":2}`
using its criterion ID and measured count. Joycraft checks the count against the
captured command output. The reviewer checks which path the test exercised.

At a handoff, status lists `recheck` for accepted specs whose declared files
changed or became unavailable. Rerun the affected checks before relying on
the earlier result. A comment edit can trigger this reminder. An undeclared
dependency can change without one. A warning alone leaves historical acceptance
intact and does not prevent archiving.

### The gates: no spec is done without an accepted review

Joycraft's rule is that only an accepted review, or your own acceptance or waiver, completes a spec. Without the
gates, this rule is an instruction in a skill. An agent can forget the rule or skip
it, for example late in a long session. The gates make the rule a check.

**What the gate stops.** The gate check finds five problems:

- A spec is marked done with no accepted review, no acceptance from you and no waiver.
- A spec has one status in the queue and a different status in the spec file.
- Joycraft cannot read a queue file or a spec file.
- You accepted old specs as they are, and the file with your words is missing or changed.
- An accepted review report was changed after its acceptance.

It sends the agent back with the spec or file name and the next step. A spec that waits at
`in-review` is not a problem.

**Why you want it.** Use the gates for long sessions and for sessions that you do
not watch. A prompt tells the agent what to do, but a prompt is not a guarantee.
With the gates on, Claude Code runs the check each time the agent tries to stop. The
agent is sent back to fix the problem. When only you can fix it, the agent tells you and
stops. The hook can stop the agent at a spec
marked done with no accepted review. Then the agent sets the spec back to `in-review`
without asking you.

**Before you turn them on.** An older project can have specs marked done with no
review on record, from the time before the gates. Turning on the gates runs the check
first. The hook goes in only after a clean check. The agent names these specs and asks
you one question: accept them as they are, or send them back for review.

- If you accept them, the agent writes your words, exactly as you said them, in a
  decision file beside the queue. Commit that file. The agent then accepts the specs
  with one command. The specs stay done.
- If you send them back, the agent sets each spec back to `in-review`.

The command refuses a spec that was submitted for review or that has a review report.
The runtime checks only the record. It cannot check that you said the words in the
file. The agent fixes the other problems itself, tells you what it changed, and checks
again. It stops and asks you only about a file that it cannot read. A look at the
problems first is optional. To see them, say:

```text
Run Joycraft's gate check with `node .joycraft/runtime/gate.mjs check` and show me
what it names. Change nothing yet. For each spec it names, tell me what you recommend.
Do not commit, publish, or ask me for API keys.
```

Do this also after you update an older project to 1.4.1 or later, because session
end now runs the same check.

**Turn them on.** Say:

```text
Turn on Joycraft's gates. Show me the change to .claude/settings.json on a page,
and write it only on my yes.
Do not commit, publish, or ask me for API keys.
```

The agent shows you the change to `.claude/settings.json` on a page. It writes the
change only on your yes. The change adds one Stop hook and no other line. Setup
also offers the gates one time.

**Turn them off.** Say:

```text
Turn off Joycraft's gates. Remove only Joycraft's hook, and tell me what you removed.
Do not commit, publish, or ask me for API keys.
```

The agent removes Joycraft's hook. Your own hooks stay. If you remove Joycraft from
the project, the agent removes this hook first.

**What the gates do not do.**

- The hook is for Claude Code only for now. On the other agents, the session-end
  skill runs the check. That step is an instruction, so the agent can still skip it.
- There is no CI check. Joycraft does not check your pull requests.
- The hook is not a sandbox. A shell command can still change the queue file. The
  check finds the result at the next stop.

**A review over the limit is refused.** On every agent, one spec in a queue gets at most three
reviews. Say "allow ten reviews per spec" to change that number. A round is one set of reviewed inputs, so a new review of the same code
does not count again. Reviewer startup prints the round and refuses one over
the limit. When your `AGENTS.md` says what to do then, such as a panel that finds the
fix, the agent does that. That fix still needs a review, so set a limit that leaves room for it. Otherwise it records `## Decision needed` in the spec and holds that spec.
The specs that do not depend on it go on.

## Answering questions: the decision page

When the agent needs you to choose between options, it asks in your question
style. Setup asks for it once: one decision at a time with a short talk about each
answer, or a page of decisions; on a decision page or as numbered prose in chat.
To change it for one feature, say:

```text
Ask me one question at a time, in chat, for this feature.
```

A consequential question gives the context, the question, two to four options each
with an example and a trade-off, and the agent's recommendation with its reason. On
the decision page, you pick an answer, or "Something else" and say what you want,
add a note if you want, and save. You can add or change a note after saving. To
change a saved answer, use **Change answer** on the page. If the
brief changes while the page is open, the page names the questions that changed and
keeps your other answers. In chat or on the page, the answers go into the brief, so
the agent does not ask again. If a question is not clear, say "wait, what?" and the
agent explains it again with more context.

You do not have to tell the agent that you answered. A saved answer starts it again.
If nothing happens, send any message: the agent looks for your answer first.

### Councils

A council is a second look by several agents. It works in every app with nothing set up:

```text
Run a council on this change.
```

The agents are subagents of the app you are in, on its own models: Gemini in Antigravity,
GPT in Codex, Claude in Claude Code. For the views of several companies, ask for it once:

```text
Use claude, codex and agy as a council. Review specs and code with the app I am in, and use all three for UI tournaments.
```

The agent shows who reviews and which files they get before it sends anything.

### The Claude panel

A panel beside the chat in Claude Code, in the desktop app and in the terminal. It
has three tabs. **Questions** shows what waits for you. **Councils** shows the councils
and tournaments that you saved, each with a Start button. **Map** shows what agents
read, when they read it, and what is wrong with those pages. Questions that belong to
a document stay on a page with that document.

Install it once, in a terminal session of Claude Code:

```text
/plugin install joycraft --marketplace maksutovic/joycraft
```

In the desktop app: **+** beside the message box, **Plugins**, **Add marketplace**,
`maksutovic/joycraft`, then add `joycraft`. Then type `/joycraft`, or say "open the
Joycraft panel". When your session is in a folder above the project, name the project:
`/joycraft apps/shop`. The project needs Joycraft 2.0 or later.

To fill the Councils tab, tell the agent after a council that you like:

```text
Save this council as release-panel.
```

Next time, start it with one line and say what is different:

```text
/council release-panel only the update command
```

The panel runs the Joycraft in your project, and only after you open it or the agent
asks you something. An answer settles its own question. It never approves a push, a
payment or a deletion.

**In the ChatGPT and Antigravity desktop apps (experimental).** The same three tabs,
from `plugins/desktop`. Tests cover its server, and its page was checked in a stand-in
app, not yet inside the two real apps. For ChatGPT and Codex:

```bash
codex plugin marketplace add maksutovic/joycraft && codex plugin add joycraft@joycraft
```

For Antigravity, from a clone of this repository:

```bash
agy plugin install plugins/desktop
```

Start the app again and say "open the Joycraft panel for this project". In a terminal
there is no page: the agent asks the questions in the chat.

**One engine for every page.** Each page that shows you a document, a question or a
decision comes from Joycraft's artifact engine. The agent does not write its own
HTML page. A report, a plan, a spec set or a setup diff is a Markdown file that the
engine renders as a document page. A document page shows a diff in color, images
from your project (PNG, JPEG, WebP or GIF) and Mermaid diagrams. A page with a
diagram loads the Mermaid script from cdnjs, and only that exact file. With no
network, the page shows the source text of the diagram.

**Colors.** The page uses a light or dark theme. To match your project, ask:

```text
Use our design system's colors for Joycraft artifacts.
```

The agent reads your project's color tokens and saves them in
`.joycraft/preferences.json`. You can also give it your own colors. Joycraft
refuses colors that make text or buttons hard to read.

## What Joycraft is

Joycraft is a set of agent skills and a small set of scripts. It installs into your
project:

- Skills in `.claude/skills/` (Claude Code) or `.agents/skills/` (all other agents)
- Scripts and templates in `.joycraft/`
- Project notes in `AGENTS.md`, `CLAUDE.md` and `joycraft/`. These are yours. In
  `AGENTS.md`, only the text between Joycraft's two markers is Joycraft's: an update
  rewrites it, after a backup.

All of it lives in your repository. Joycraft collects no data. By default its only
network use is the version check below. If you turn on the council, Joycraft starts the
model CLIs that you chose, and they send the review material to their vendors. A command
after an archive runs only if you asked for one.

### Optional hooks

Joycraft adds nothing to your agent's settings by default. You can ask for two hooks:

- **The prompt hook** (Claude Code and Codex). When a prompt names a sensitive area, such
  as payments or a data migration, a local script adds one line for the agent that points
  to the full workflow. It blocks nothing, sends nothing and writes nothing. In our
  trials, Claude and Codex chose the full workflow just as often without it. Say "Turn on
  Joycraft's prompt hook". In Codex, open `/hooks` once and trust it. To remove it,
  delete the entry that names `route-hint.mjs`.
- **The gate hook** (Claude Code). See
  [The gates](#the-gates-no-spec-is-done-without-an-accepted-review).

## Updates

**Moving from 1.x to 2.0.** Review the update plan and any unfinished queues.
An approved update backs up a changed, marked Joycraft block in `AGENTS.md`
before replacing it. Your rules and map remain. Resolve ambiguous markers by
hand. No legacy migration flag is needed for 1.x.

**Betas.** [Try the beta](docs/prompts.md#try-the-beta) installs the next version before
it is final. Say "Joycraft problem: ..." and the agent keeps a note on your computer. Say
"Leave the Joycraft beta" and you are back on the stable version you had.

At the start of a session, your agent checks for a newer Joycraft. It asks npm
once a day, or again after an hour when the request fails. The check sends no
project data. For a new patch or minor release, the agent
ends its reply with one line that says so, and does not repeat it for 7 days. For a
major release, it shows the latest releases since yours and asks: update now, not now, or
turn off. Automatic updates apply only
patches. On a yes, it does the update
for you, checks the result, and tells you what is different. After a minor release
it names what you can now do, and asks how you want questions if you have not said
yet. A new major version is
always your choice.

This is an instruction the agent follows, so it can forget. To check yourself, ask:

```text
Check for a Joycraft update. If this project runs a Joycraft beta, use the
joycraft-beta skill and not the next command. If there is an update, run
`npx joycraft@latest update . --plan --json`, show me what changes, and update on my yes.
Do not commit, publish, or ask me for API keys.
```

## Hosts

| Host | Skills | Tested |
|---|---|---|
| Claude Code | `.claude/skills/` | Yes |
| Codex | `.agents/skills/` | Yes |
| Pi | `.agents/skills/` | Yes |
| Oh My Pi | `.agents/skills/` | Yes |
| GitHub Copilot CLI | `.agents/skills/` | Installs; the one full run, on an early 2.0 build, did not pass |
| OpenCode | `.agents/skills/` | Yes |
| Antigravity | `.agents/skills/`, `.agents/agents/` | Yes |

"Tested" means: we installed Joycraft in a test project, one agent built a spec, and
a second, separate agent checked it and passed it. Those runs used 2.0 release
candidates, not the final build. Pi, Oh My Pi and OpenCode were last run on an early one.

Building a tool or an editor plugin that reads a Joycraft project? Use the stable
files and JSON commands in [For tool and plugin authors](docs/guides/tool-integration.md).

## Everything else: ask your agent

You never need to run a Joycraft command yourself. Each of these is a short prompt
in [Prompts](docs/prompts.md). A project from 1.x can have `docs/` where these say `joycraft/`:

| You want to | Say |
|---|---|
| Update Joycraft | "Check for a Joycraft update." |
| Check the install | "Check my Joycraft install." |
| Change a setting | "Keep Joycraft's specs in joycraft/working/features." |
| Tune Antigravity reviews | "Use deep reviews on this repo." / "Escalate src/payments/** to deep review." |
| Connect your wiki | "Link our wiki and keep it up to date." |
| Clean up | "Clean up the docs and the workspace." |
| Start a queue and leave | "Build <what you want> with Joycraft. I will be away while the queue runs." |
| Get the follow-up questions | "Run Joycraft's session end and ask me each follow-up question." |
| Turn the prompt hook on | "Turn on Joycraft's prompt hook." |
| Turn the gates on | "Turn on Joycraft's gates." |
| Turn the gates off | "Turn off Joycraft's gates." |
| Remove Joycraft | "Remove Joycraft from this project." |

The CLI commands behind them are in the [install guide](docs/install.md#cli-reference).

More: [Install guide](docs/install.md) · [Migrating from 0.7](docs/migrating-from-0.7.md) ·
[Prompts](docs/prompts.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) ·
[Contributing](CONTRIBUTING.md) · [License](LICENSE)

## Acknowledgments

These people shaped how Joycraft decides what an agent should keep and what it
should forget:

- **Mario Zechner** (creator of [Pi](https://github.com/earendil-works/pi-coding-agent)) and **Armin Ronacher** (creator of Flask): "code is truth". Do not keep a separate memory of what the code already says.
- **Theo Browne** ([t3.gg](https://t3.gg)): measure which notes an agent actually reads, and keep `AGENTS.md` short and directional.
- **Lauren** (Cursor): prefer fixes in this order: architecture, then lint and CI, then skills and rules, then asking a human.
- **Robert C. Martin**: impose values, not disciplines.
- **aka-luan** ([doc-cleanup](https://github.com/aka-luan/doc-cleanup), MIT), brought to Joycraft by **David Moshal**: Joycraft's doc audit follows its method. Treat every doc claim as a hypothesis and the code as the evidence.
- **David Moshal**, with his `questions-dm` skill: ask one question at a time, give the context first, and never assume the user remembers what the agent remembers. **Matt Pocock** ([`wait-what`](https://github.com/mattpocock/skills/tree/main/skills/productivity/wait-what), MIT): when a message does not land, say it again in plain words with the missing context.

The levels this project aims at are Dan Shapiro's. See [The levels](docs/guides/levels.md).

## License

MIT. See [LICENSE](LICENSE).
