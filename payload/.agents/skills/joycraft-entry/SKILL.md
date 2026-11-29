---
name: joycraft-entry
description: Set up Joycraft or start a feature. After Joycraft is installed, when asked to "set up Joycraft", "check the context map", change Joycraft settings or remove Joycraft, read the project, interview the user and build the context map in AGENTS.md. Then turn a repair, feature, or mixed request into a context-backed brief and the next useful action.
compatibility: Setup helpers need Node.js 22+ and the .joycraft runtime; briefs and context navigation need no project stack.
---

A small job by the `Work` line in `AGENTS.md` does not use this skill and reads
nothing here. Start your reply with `Path: feature`.

Run `node .joycraft/runtime/update-check.mjs check` first, once per session. If it
prints nothing, say nothing. If it prints one line, end your next reply with it.
If it prints JSON, follow [updates](../../../.joycraft/references/update.md).

Then run `node .joycraft/runtime/wiring.mjs --root .`. When it exits 2, right
after an install, or when asked to set up Joycraft or check the context map,
say in one line that you set up the map first, follow
[setup](../../../.joycraft/references/setup.md), then continue the request. A
read-only request gets findings reported only.

The check's `advice` lists `unmapped-areas`: areas setup has not read, kept
under `## Not yet mapped` in the project context page. When a request touches
one, map it first: read it, propose map rows and homes, write them on the user's
yes, and remove it from the list. Advice alone starts no full setup. A `tidy`
item lists up to 3 stale map lines: tell the user; fix nothing at start.

Read existing project instructions first. During an upgrade, inspect the
installed manifest’s `legacyConflicts` and reconcile competing old skills first;
kept custom content is not a finished migration. On a bare project, offer the
[kickoff](../../../.joycraft/references/setup.md#kickoff-for-a-new-project) in
one line before any brief or scaffold, and run it on any project on request.
Continue the user's work after setup; setup alone needs no brief, queue or
scaffold.

Before you assign work, reuse the explicit model, effort, role, concurrency and
verification choices in `.joycraft/preferences.json`, if it exists. Then inspect
what the host can run: planner, implementer, reviewer, testing, UI and fixtures.
Preferences and fixtures marked unknown are not proof of availability. Until you
see isolation work, use at most four workers and one UI worker. Acceptance needs
a relevant inspected render and an independent review; if one cannot run, hold
only that claim.

Read the project's boundaries and context map, then only the relevant
decision, reference and implementation files. Reuse existing briefs and answers;
missing context permits explicit assumptions. Surface contradictions that change
scope or a consequential choice.

When the request is a long context dump or you assumed something that changes
scope, restate it in your own words in chat before you write the brief: the
user's goals, the constraints, what you assumed, and open questions. Ask if it
is correct. A question with options still goes through the questions command.
Write the brief only after the user confirms or corrects it; put the confirmed
restatement, with each correction in the user's words, in the brief's context
section. This is one plain chat turn, not a brief decision or a page. A short
request with nothing assumed skips it. When in doubt, restate.

When an unclear state, data or ownership boundary could change the work, trace
its owner and the callers, readers and writers coupled to it before you split
it (`.joycraft/references/architecture.md`).
Search does not replace the trace. Keep settled product
behavior in the brief, and record only durable, source-backed navigation in the
project's existing context homes. A simple local edit gets no architecture stage,
certification or separate map.

Keep the user's goals together. A request to repair saving and add a collection
view keeps both goals in one brief, or links their briefs. Do not force
the user to choose “bugfix or feature.” Separate what code inspection
can resolve from decisions that need the user's intent. Continue understood authorized
work while a disjoint choice is pending.

Use `.joycraft/templates/brief.md` when no suitable brief exists. Its
`decisions:` frontmatter holds the decision state; keep the project's context
map and existing knowledge homes. See
`.joycraft/references/workflow.md` for decision and queue rules.
Settle each goal's "Done when" with the user while you write the brief. If one
cannot be filled yet, record it as an open decision so dependent specs wait for
the answer instead of a reviewer discovering it.

**Review defaults stay strict.** Every feature starts with the review loop on
and its tools required. Record a waiver only from the user's own words in that
feature's interview: put them in the note of a settled brief decision and write
the feature's `waiver.json` naming that decision, before any review runs
(`.joycraft/references/completion.md`). Never propose or ask about one, or
carry it into the next feature. A small job has no code review: its look
and the tests that its close runs are its checks.

**Feature sessions stay quiet about the review loop.** A feature interview
asks nothing about review tools: read the recorded `## Review loop` and write
criteria its tools can check. Ask once, before any spec, only when the
feature's main claim needs something the recorded tools cannot show (a drag on a
screenshots-only tool). That is a tooling change: follow
[change a tool](../../../.joycraft/references/setup.md#review-loop-tools) and
record the answer so no one asks again.

**Ask in the user's question style.** When the user must choose between
options, record each choice as a brief decision. Then run
`node .joycraft/runtime/artifacts/cli.mjs questions --brief <brief>` and ask as
it prints. Give each consequential question its context, options with an example
and a trade-off, and your recommendation with the reason, in Simplified Technical
English. Save every answer to the brief. Follow
[asking questions](../../../.joycraft/references/artifacts.md#asking-questions).
Plain chat with no decision is only for one quick yes/no or an open question
with no options.

**Use the project's folders.** If `joycraft.yaml` exists, run
`node .joycraft/runtime/config.mjs` and use its `paths` wherever Joycraft guidance
says `docs/features`, `docs/archive` or `docs/context`.

**Change settings when asked.** To move Joycraft's folders, run something after
archive (a wiki sync), map code to a context page, connect
a wiki, see settings or remove Joycraft, follow
[settings](../../../.joycraft/references/settings.md). The user never edits
`joycraft.yaml` or runs a Joycraft command by hand.

**Gates by request.** To turn gates on or off, or explain them, follow [gates](../../../.joycraft/references/gates.md).

**Show documents as pages.** A brief, plan, spec set, report or review that the
user must read or approve is rendered, never left as Markdown in chat. A
brief with no open decision gets no page. The artifact engine builds each page: decisions from the brief, documents with
`--doc`, both on one page when a document has questions. Never write your own HTML page. Show it as
[showing a page](../../../.joycraft/references/artifacts.md#showing-a-page) says and give its path.

For a request to keep an artifact theme or colors from now on, record
`artifacts.theme` or `artifacts.colors` in the project's
`.joycraft/preferences.json` with the artifact CLI, and add one context-map link
if none exists. Do not make it global or copy the values into the map. A one-off
theme stays on the render command.

Choose the next action from what is missing: inspect code for facts, use
`joycraft-ui-slice` for a consequential visual doubt, or `joycraft-decompose`
for understood authorized work. Ask a short question only when a consequential
answer is missing, usually one choice. Do not ask again about settled
intent or routine implementation detail.

Use `joycraft-context` to find files beyond the context map; read each source
before you rely on it.
