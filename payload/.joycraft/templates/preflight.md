# Preflight

What the work needs, tried before a spec or queue starts, while the user is still
there. Git, the test command, disk space, sleep, permission prompts and the recorded
review tools are tried without a row.

Map row: "Before starting a spec or queue, or when a tool fails".

- Queue: `node .joycraft/runtime/preflight.mjs --queue <queue>`.
- Small job that uses a tool below: `node .joycraft/runtime/preflight.mjs --tools <a,b>`.
- A tool failed in the middle of work: add or correct its row here.

A check only reads: it never sends, writes, pays, deploys or installs, and holds no
secret. It must fail when the tool does not work: some commands exit 0 when nobody is
signed in, so try it with an empty HOME, or name what you must see. One code span runs
in a shell. `env NAME` looks whether a variable is set, here or in a `.env` file of the
root or the row's package, and never shows it. `port 3000` looks whether a port is free.
Other text is a step for the agent: an MCP server, a browser, a simulator. The agent
uses only the host's connection or the CLI's own sign-in, and never looks for a token or
another way in. Add a `Package` column (`apps/web`) when only one package needs a row.
When only some apps have a tool, write `only in Claude Code` or `only in Codex and
Antigravity` under For: another app then tries it only for a spec that names it.

| Tool | For | Check | When it fails |
|---|---|---|---|
| gh | pull requests | `gh auth status` | Run `gh auth login`. |
