# Council and tournaments

A council is a panel of model CLIs reviewing one subject.
`council:` in `joycraft.yaml` sets members (`host`, `model`, `effort`), stages
(`spec`, `code`, `ui`: `off`, `high-risk` or `always`),
`escalateAfterFailures` and `tournament` ([settings](settings.md)). The
person's words override them once ("tournament: 4 contestants, round robin").
The default reviewer stays.

`node .joycraft/runtime/council.mjs check --stage spec|code|ui`, and
`escalate --queue <q> --spec <id>` after failed reviews, say when a stage runs
and print its steps. Run one on request too:

```sh
node .joycraft/runtime/council.mjs prepare --stage spec|code|ui|build --host <this host> [--queue <q> --spec <id>] [--files a,b] [--rules <mapped design pages>] [--diff <base>] [--question "<the person's words>"]
```

Show the printed `plan` (members, models, who gets files), then follow `next`.
If subagents stand in, or `run` exits 3, tell the person; on their yes, run
`council.mjs consent --yes`. `collect` prints a `headline`: tell it whole. If a
member is missing, the result is incomplete: ask before going on with fewer.
Show `council-report.md` as an engine page (`--doc`).

## Setup

When `council.mjs detect --host <host>` prints `ask: true`, offer the council
once in the question style, with the CLIs it found: off (default), spec and
code review on high-risk work, or custom. Write it under `council:` and
add a Context Map row for this page.
