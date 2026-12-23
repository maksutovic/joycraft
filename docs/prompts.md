# Prompts

Paste one of these into your coding agent, in your project. Most of them have the
agent look first, report to you, and change nothing until you say so. "Start a queue
and leave" is different: the agent builds the queue and commits its work while you
are away, but not to the default branch. You never need to run a Joycraft command
yourself. Your agent runs them.

## Install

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

## Upgrade from 0.7

```text
Upgrade this project from Joycraft 0.7 to the latest version. Go one step at a time.
1. Run `git status`. If there are uncommitted changes, tell me and stop, so I can
   commit them first.
2. Run `npx joycraft@latest update .`. On a 0.7 project this changes nothing. It shows
   the migration plan. Show me the plan in short lists: what it will archive, which
   Joycraft files I changed, and what stays.
3. If I changed any Joycraft files, ask me one question: keep them in place, or
   archive them? Archived files are moved to a backup folder, not deleted.
4. Tell me that this move is one way: the old files stay in a backup folder, but no
   command goes back to 0.7. Wait until I say go. Then run
   `npx joycraft@latest update . --migrate --keep-custom --yes` if I chose keep, or
   `npx joycraft@latest update . --migrate --archive-custom --yes` if I chose archive
   or changed no files.
5. Run `npx joycraft@latest doctor .` and tell me the result.
6. Run `node .joycraft/runtime/review-tools.mjs plan --root .`. Tell me which tools
   you need to check your own work, which ones I have, and which ones are missing.
   Ask me before you install anything.
7. Tell me where the backup folder is.
Do not commit, publish, or ask me for API keys.
```

## Stay on 0.7

```text
Keep this project on Joycraft 0.7. Update it to the newest 0.7 release only
(`npx joycraft@0.7.17 update`), show me what changed, and do not migrate past 0.7.
Do not commit, publish, or ask me for API keys.
```

## Update

```text
Check for a Joycraft update. If this project runs a Joycraft beta, use the
joycraft-beta skill and not the next command. If there is an update, run
`npx joycraft@latest update . --plan --json`, show me what changes, and update on my yes.
Do not commit, publish, or ask me for API keys.
```

To stop or change the daily update check, say "Turn off Joycraft update checks",
"Update Joycraft patches automatically" or "Stay on this Joycraft version".

## Try the beta

A beta is a version that is not final yet. It installs like any other version, keeps a
note of each problem on your computer, and goes back when you say so.

```text
Put this project on the Joycraft beta.
1. Run `git status`. If there are uncommitted changes, tell me and stop.
2. Run `npm view joycraft dist-tags`. If there is no `beta`, or `latest` is newer than
   it, say so and stop. Then run `npx joycraft@beta update . --plan` (`init` in place of
   `update` in a project without Joycraft) and show me what changes.
3. On my yes, run the command that the plan names, and `npx joycraft@beta doctor .`.
Do not commit, publish, or ask me for API keys.
```

After that, use these words, and not the prompts on this page that name
`joycraft@latest`: until the final release, that is the older version.

- "Update Joycraft." The agent installs the newest beta, or the final release.
- "Joycraft problem: it stopped on a docs edit." The agent writes a note.
- "Show my Joycraft betas." Every beta project on this computer: version, notes and
  whether a newer one is available.
- "Make a Joycraft beta report." All notes of all these projects in one text. Nothing is
  sent; you decide where it goes.
- "Leave the Joycraft beta." The agent shows a plan and, on your yes, puts back the
  version you had. A project that had no Joycraft, or 0.7, gets the stable version. Your
  code, briefs, archive, context pages and notes stay.

## Check the install

```text
Check my Joycraft install. Run `npx joycraft@latest doctor .` and
`node .joycraft/runtime/wiring.mjs --root .`, tell me the result in plain words, and
offer to fix what is wrong.
Do not commit, publish, or ask me for API keys.
```

## Change settings

Joycraft works with no settings. Say what you want and the agent edits
`joycraft.yaml`, shows you the change, and checks it. Keep the lines you want:

```text
Change these Joycraft settings, and show me the change before you write it:
- Keep Joycraft's briefs and specs in joycraft/working/features, and finished features in joycraft/working/archive. (If our Joycraft pages are in docs/, use docs/working/ in both.)
- Whenever a feature is archived, run our wiki sync script.
- The page joycraft/context/auction-rules.md describes src/auction. Flag it when that code changes.
- On Antigravity, escalate reviews on src/payments/** to deep review (or always use deep reviews).
Do not commit, publish, or ask me for API keys.
```

Ask "What are my Joycraft settings?" to see what is in effect.

## Connect your wiki

```text
We keep a wiki in <where>. Link it from the context map, and keep it up to date
each time a feature is archived.
Do not commit, publish, or ask me for API keys.
```

## Clean up the workspace

```text
Clean up the docs and the workspace: stale specs, unarchived features, old worktrees
and context pages that no longer match the code. Show me the findings before you change anything.
Do not commit, publish, or ask me for API keys.
```

## Clean up AGENTS.md

The agent cleans `AGENTS.md` and the pages behind its context map in one pass. It
asks at most eight questions on one page, and it shows you each changed permission
before the commit. See [Keeping AGENTS.md current](../README.md#keeping-agentsmd-current).

```text
Clean up my AGENTS.md and context pages.
Do not commit, publish, or ask me for API keys.
```

## Start a queue and leave

The agent asks its questions before the queue starts. While you are away, work
stops only for an answer that must come from you or for a broken project. A broken
tool that the agent cannot repair holds its spec, not the queue. A case
that a spec does not decide becomes a follow-up with the assumption the reviewer made. See
[Running a queue while you are away](../README.md#running-a-queue-while-you-are-away).

```text
Build <what you want> with Joycraft. I will be away while the queue runs.
Before you start the queue, check it for gaps and ask me every question now.
While I am away, stop only for an answer that must come from me or for a broken project.
At session end, ask me each follow-up question with the assumption the reviewer made.
Do not archive a feature until I have answered its follow-up questions.
Do not commit to the default branch, push, publish, or ask me for API keys.
```

## Get the follow-up questions

The questions stay available until the feature is archived. Use this before the
archive. After the archive, session end no longer lists its follow-up questions.

```text
Run Joycraft's session end. Before you archive a feature, ask me each follow-up
question from its reviews, with the spec and the assumption the reviewer made, and
each question that holds a spec.
Do not commit, publish, or ask me for API keys.
```

## Check the gates

This is optional. Turning on the gates runs the same check first. Use this prompt to
look at the problems before you turn the gates on, and after you update an older
project to 1.4.1 or later. The check names each spec that is marked done with no
accepted review.

```text
Run Joycraft's gate check with `node .joycraft/runtime/gate.mjs check` and show me
what it names. Change nothing yet. For each spec it names, tell me what you recommend.
Do not commit, publish, or ask me for API keys.
```

## Turn on the prompt hook

Optional, for Claude Code and Codex. [What it does](../README.md#optional-hooks).

```text
Run `npx joycraft@latest update . --prompt-hook --yes`. Tell me which settings file changed.
If I use Codex, remind me to open /hooks once and trust the hook. My teammates need Node.js
on their PATH if we commit that file.
Do not commit, publish, or ask me for API keys.
```

## Turn on the gates

With the gates on, Claude Code runs Joycraft's gate check each time the agent tries
to stop. A spec marked done with no accepted review sends the agent back, and the
agent sets that spec back to `in-review` without asking you. Turning on the gates runs
the check first. For specs marked done with no review on record, the agent asks you one
question: accept them as they are, or send them back for review. If you accept, the
agent records your words exactly in a decision file beside the queue. Commit that
file. The agent fixes the other problems itself and tells you what it changed. Then
it shows you the change. The hook is for Claude Code only for now. On the other
agents, the session-end skill runs the check. See [The gates](../README.md#the-gates-no-spec-is-done-without-an-accepted-review).

```text
Turn on Joycraft's gates. Show me the change to .claude/settings.json on a page,
and write it only on my yes.
Do not commit, publish, or ask me for API keys.
```

## Turn off the gates

```text
Turn off Joycraft's gates. Remove only Joycraft's hook, and tell me what you removed.
Do not commit, publish, or ask me for API keys.
```

## Uninstall

```text
Remove Joycraft from this project. Show me which files go and which stay, and wait
until I say go.
Do not commit, publish, or ask me for API keys.
```

## Send feedback

```text
Help me send feedback about Joycraft.
1. Run `npx joycraft@latest doctor .` and note the Joycraft version.
2. Ask me what happened, what I expected, and which host I use.
3. Draft a short GitHub issue for https://github.com/maksutovic/joycraft/issues with
   those facts and no private project details. Show it to me; I will post it myself.
Do not post anything, commit, or ask me for API keys.
```
