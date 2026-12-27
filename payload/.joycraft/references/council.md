# Council and tournaments

A council is a panel of model CLIs reviewing one subject.
`council:` in `joycraft.yaml` sets members (`host`, `model`, `effort`), stages
(`spec`, `code`, `ui`: `off`, `high-risk` or `always`), `seats`,
`escalateAfterFailures` and `tournament` ([settings](settings.md)). The
person's words override them once ("tournament: 4 contestants, round robin").
The default reviewer stays.

`native` is the app you are in: its own subagents, on its own models. `seats: native`
(or per stage) seats it alone, on the model `members` gives that app; `--members
claude,codex,agy` still calls the others. With no council set up, `prepare` seats
three native members.

`node .joycraft/runtime/council.mjs check --stage spec|code|ui`, and
`escalate --queue <q> --spec <id>` after failed reviews, say when a stage runs
and print its steps. Run one on request too:

```sh
node .joycraft/runtime/council.mjs prepare --stage spec|code|ui|build --host <this app> [--members native,native] [--queue <q> --spec <id>] [--files a,b] [--rules <mapped design pages>] [--diff <base>] [--question "<the person's words>"]
```

Before a tournament, say in two lines what the versions may change (look, layout
or how it works) and what stays, and wait for a yes.
When they are away or already said it, state your assumption and go on.

Show the printed `plan` (members, models, files), then follow `next`.
If subagents stand in, or `run` exits 3, tell the person; on their yes, run
the consent command it prints. `collect` prints a `headline`: tell it whole. If a
member is missing, the result is incomplete: ask before going on with fewer.
Show `council-report.md` as an engine page (`--doc`). For `ui` the person picks first:
name no place, score or favorite, and recommend no version, before that.

## Saved councils

When the person wants to keep a council ("save this panel"), write it under
`council.saved`. When they describe the same one twice, offer to:

```yaml
council:
  saved:
    release-panel:
      about: Two reviewers look for what breaks in an update
      stage: code   # spec, code, ui, build
      question: Find what fails for a person who updates.
      members: [claude, codex]
```

It also takes `contestants`, `bracket` and `judge`. `council.mjs saved` lists
them. When the person names one, run `prepare --saved <name>` with its
`--files`, `--diff` or `--queue`. What differs goes in the flags, which win,
or in `--question`.

## Setup

When `council.mjs detect --host <host>` prints `ask: true`, offer the council
once in the question style, with the CLIs it found: off (default), spec and
code review on high-risk work, or custom. Write it under `council:` and
add a Context Map row for this page.
