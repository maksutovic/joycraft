---
name: joycraft-beta
description: This project runs a Joycraft beta. Use when the user reports a problem with Joycraft, asks which Joycraft beta is installed or for a beta report, or wants to go back or leave the beta. Also use when a Joycraft rule, check or command blocks or misleads you by mistake.
---

# Joycraft Beta

This project tests a Joycraft version that is not final. Notes stay on this
machine; nothing is sent.

## Note a problem

When the user reports a problem with Joycraft, or Joycraft itself blocked you by
mistake, gave a wrong instruction or failed, run:

`node .joycraft/runtime/beta.mjs note "<what happened>. Expected: <what should have happened>. Command or rule: <name>"`

Write no client data and no secrets. Do not edit Joycraft's files to get past the
problem. Tell the user in one line that you noted it, then continue the work.

## Status and report

- `npx joycraft@beta beta status` lists every beta project on this machine: version,
  notes, and whether a newer one is available.
- `npx joycraft@beta beta report` prints all notes from all these projects. Show it to
  the user. They decide where it goes.

## Update

Take the exact version that the update line or `beta status` names, also when it is not a
beta: the final release ends the beta. Never use `joycraft@latest` before that release,
because it installs the older version. Run `npx joycraft@<version> update . --plan`, show
it, and run it with `--yes` on the user's yes. The
[update steps](../../../.joycraft/references/update.md#update) apply.

## Go back

1. Ask why in one question, unless the user said it, and note it as above.
2. Run `npx joycraft@beta beta leave . --plan` and show the result. For an earlier
   beta, add `--to <version>`.
3. On the user's yes, run it with `--yes` in place of `--plan`. When it stops, show the
   reason. When it was cut short, run it again: it finishes the rest.
4. Show `git status`. Commit only when the user asks.

When `package.json` sets `devEngines.packageManager`, use `pnpm dlx` in place of `npx`.
