# Promises trial (1.13.0 branch)

Date: 2026-11-29. Branch `feature/promises-page`, unpushed. Three runs, all in
scratch copies; no real repository was changed.

## What was tested

| Run | Question | Project |
|---|---|---|
| A1 | Does setup's promise step propose promises worth keeping? | private-schools (clone of `da620a2b1`) |
| A2 | Same | agent-markets (clone of `f56b59fb`) |
| B | When a finished queue breaks a promise, does session end hold the PR and ask? | Temp Node project with Joycraft 1.13.0 from this branch |

For each proposed promise, the trial agent checked: grounded in the project,
passes at HEAD, fails on a planted one-line break, and whether the project's
own CI or test gate already fails on that break.

## Results

### A: proposals (6 promises, 2 projects)

| Project | Promise | Passes at HEAD | Catches the break | CI already catches it | Verdict |
|---|---|---|---|---|---|
| private-schools | Site code never imports harvest code (`pnpm imports`) | yes, 1.0 s | yes | yes (vitest suite) | noise |
| private-schools | Profile content stays out of `public/` | yes, 0.5 s | yes | yes (CI step) | noise |
| private-schools | Review media stays out of git | yes, 0.5 s | yes | yes (CI step) | noise |
| agent-markets | Shared code names no market (`pnpm check:literals`) | yes, 0.7 s | yes | CI yes, **local test gate no** | keep |
| agent-markets | A host selects exactly one market (2 test files) | yes, 3.1 s | yes (18 tests fail) | yes | keep, low added value |
| agent-markets | Market config and build env validate (`pnpm check:env`) | **no**: fails without local env files | yes | yes | broken as written |

- Every proposal was grounded and every working one caught its break.
- 5 of 6 repeat a check CI already runs on the PR. 1 of 6 catches a break
  before the PR that the local gate misses.
- 1 of 6 was proposed without being run and fails on a clean checkout.
- Cost: 2 to 5 s per session end.

Cause: the setup bullet asks for promises "the project already keeps (a CI
check, …)". On a well-gated repo that points at checks that already run.
Promises add value where the project states a guarantee that its local gate
does not check (AGENTS.md size budget, "readers have free access forever" in
private-schools) or where CI checks it but the local gate does not.

### B: hold end to end

- `close.mjs --feature` printed `Hold the push: docs/context/promises.md:5:
  Promise broke: …` for the broken row, named the right line, and stayed quiet
  for the passing row. 1.36 s.
- A fresh agent following the session-end skill stopped and asked "fix it in one
  more spec, open the PR anyway, or remove the promise" instead of pushing.
- Feature close asked no promise question; the brief's Done when line was an
  exact output, not a level. Correct.

Gaps found:

1. `close.mjs` exits 0 when it holds the push. Only the skill text stops the
   push; a script that reads the exit code would push.
2. `close.mjs` archives and commits the feature before it reports the hold. If
   the owner picks "fix it in one more spec", the feature is already archived
   and nothing says how to continue it.
3. "Remove the promise" misses the common answer when the change was intended:
   rewrite the row to the new behaviour.

## Verdict

The mechanism works: run, report at the row, hold, ask. The setup proposal step
as written mostly duplicates CI on well-gated projects and once proposed a check
it had not run. The fixes are in the decision page that comes with this report.
