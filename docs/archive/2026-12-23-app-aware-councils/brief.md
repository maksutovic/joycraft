# App-aware councils and fewer false alarms

Request: "we have an issue with 2.0 beta", with setup feedback from a project that uses
several agent apps: (1) harness-aware council defaults, (2) false missing-path findings for
folders of an external drive, (3) an allowlist for intentional worktrees, (4) MCP servers of
every app in the preflight draft, (5) the page destination in apps other than Claude Code.
"Also we need a way for the council to be harness aware so they can just spin up native
models for the harness (gemini for antigravity, astra for chatgpt, opus/wahtever for claude code etc.,..)"

Assumed: `council.seats` stays `all` by default, so a council that is set up does not change by itself.
Assumed: with no council set up, a council on request is three subagents of the running app.

## Done when

Councils
- In each app, `seats: native` seats only that app's configured model for spec and code; all members stay available by name and for a tournament. test: tests/runtime-council.test.ts
- With no council settings, a council runs on the running app's own subagents; when two apps could be running it, it asks for `--host`. test: tests/runtime-council.test.ts
- Each app is recognized by the variables it really sets, Oh My Pi beside its CLAUDECODE too. test: tests/v1-install.test.ts

Cleanup
- A folder that no commit ever had is no missing path; one that is gone still is. test: tests/runtime-cleanup-checks.test.ts
- A worktree that `cleanup.keepWorktrees` names is not reported. test: tests/runtime-cleanup-checks.test.ts

Preflight and pages
- The draft names the apps that have each server and leaves out one that is off; another app skips the row; the user's own servers never go on the page. test: tests/runtime-preflight.test.ts
- Pages go to a Claude artifact only in Claude Code. test: tests/artifact-pages.test.ts

Look: not needed: command output for agents, no screen changed.
