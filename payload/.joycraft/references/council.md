# Council and tournaments

A council is a panel of model CLIs that review one subject on their own.
`council:` in `joycraft.yaml` sets members, stages (`spec`, `code`, `ui`:
`off`, `high-risk` or `always`), `escalateAfterFailures` and `tournament`
([settings](settings.md)). The person's words override them for one run
("tournament: 4 contestants, round robin"). The default reviewer stays.

`node .joycraft/runtime/council.mjs check --stage spec|code|ui`, and
`escalate --queue <q> --spec <id>` after failed reviews, say when a stage runs
and print its steps (`then`). Run one on request too:

```sh
node .joycraft/runtime/council.mjs prepare --stage spec|code|ui|build --host <this host> [--queue <q> --spec <id>] [--files a,b] [--rules <mapped pages>] [--diff <base>] [--question "<the person's words>"]
```

Pass with `--rules` the mapped pages that state the project's design rules.
Follow the printed `next` steps: members on your host are your subagents
(with their model); `run` starts the outside CLIs, read-only and isolated.
When `prepare` says subagents stand in, or `run` exits 3 with a question, tell
the person; on their yes, run `council.mjs consent --yes`. Show
`council-report.md` from `collect` as an engine page (`--doc`).

## Setup

When `council.mjs detect --host <host>` prints `ask: true`, offer the council
once, in the question style, naming the CLIs it found: off (default), spec and
code review on high-risk work, or custom. Write the answer under `council:`
and add a Context Map row for this page, read when the person says "council",
"panel" or "tournament".
