# Security

Joycraft is a CLI that installs agent skills and a small set of scripts into a
project. This page says what it executes, how it keeps an AI agent in bounds,
and where to report a problem.

## What Joycraft executes

The CLI (`npx joycraft init`, `update`, `doctor`) reads and writes
files. It never runs your code: no build, test, lint or install of your project.

- It **reads** your manifest files (`package.json`, `pyproject.toml`,
  `Cargo.toml`, `go.mod` and others), your `AGENTS.md` and `CLAUDE.md`, and its
  own install manifest.
- It **writes** skills to `.claude/skills/` or `.agents/skills/`, scripts and
  templates to `.joycraft/`, the folder names to `joycraft.yaml`, and lines to
  `.gitignore`. If you ask for the prompt hook, it adds one entry to
  `.claude/settings.json` and `.codex/hooks.json`. Your agent, not the CLI, adds the
  context map to `AGENTS.md` and `CLAUDE.md`, after your yes.
- In `AGENTS.md`, the text between Joycraft's two markers is Joycraft's. An update
  rewrites it after a backup, and names each line of yours that it removes there. It
  does not change the text outside the markers.
- It **overwrites nothing of yours.** `init` and `update` show a plan first and
  apply it only after a yes in the terminal or with `--yes`. When `update` replaces a Joycraft file that you
  edited, it saves your copy under `.joycraft-backups/` first.
- Its only runtime dependency is
  [commander](https://www.npmjs.com/package/commander). By default its only network
  use is the npm version check, once a day (again after an hour when it fails), which
  sends no project data.
  A decision page with a diagram loads one Mermaid script from cdnjs in your browser.
- **The council is experimental and off by default.** If you turn it on, it starts the model CLIs you
  chose (Claude Code, Codex or Antigravity). They send the review material, which
  includes project files, to their vendors under your own accounts. See
  [The council](#the-council).

The installed scripts in `.joycraft/runtime/` run when your agent calls them.
They run the commands the agent passes (for example your test command through
`evidence.mjs`), and `delivery.mjs` pushes to Git only when the agent asks it to
and its verifier passed. They run with the agent's permissions, inside your
agent's own permission model.

## How Joycraft keeps the agent in bounds

- **Rules in `AGENTS.md`.** Setup records your project's rules: what the agent
  must always do, ask first about, or never do. A cleanup changes a rule only on
  your answer, and lists every changed rule in a permission ledger before the
  commit.
- **Questions go to you.** A choice that changes what you asked for is a decision you
  answer. In a queue you approved, the agent does not ask before it fixes a gap inside
  your brief's intent, or a security or data-loss problem, also an old one. It tells you
  at the end.
- **Independent review.** A second agent that did not write the code checks
  each spec. A spec is done only with an accepted review or your explicit
  acceptance.
- **The gate hook.** On Claude Code you can turn on one Stop hook that stops
  the agent while a spec is marked done with no accepted review. A spec that waits for
  review, or for a person's answer, does not stop it.
- **The prompt hook.** It is off by default. On Claude Code and Codex you can turn on a
  local script that reads each prompt and adds one line for the agent when the prompt names a sensitive area. It blocks
  nothing, sends nothing and writes nothing. To turn it off, delete the `route-hint.mjs` entry.
- **Git authority is yours.** The agent pushes only where your project permits
  it, and Joycraft never merges for you.
- **Permission modes.** You do not need `--dangerously-skip-permissions` to run
  Joycraft's workflow. See [Permission modes](docs/guides/permission-modes.md).
- **Rules are guidance, not a sandbox.** They guide a cooperative agent. They do
  not protect you from untrusted code or a compromised model. Review what an
  agent changes; Joycraft makes that review cheap, it does not remove it.

## The council

The council asks other model CLIs to review work. It is off until you add members.
Joycraft prints each member's CLI, model, effort and vendor before anything is sent,
and asks for your consent once per project for each vendor. A new vendor is asked again.

What limits an outside member:

- It runs only on macOS. Elsewhere, or where macOS cannot start a sandbox, subagents of
  the agent you are in stand in, and Joycraft says why.
- It works on a copy, with a temporary home folder that is deleted after its run. It
  gets no MCP servers or connectors, and no secrets from your environment. A review
  member has no working write tool.
- Claude Code and Antigravity run inside a macOS sandbox. They cannot open files in your
  home folder, your project, other drives or another member's folder, except their own
  program and sign-in. They connect only to port 443 and name lookup, so Docker,
  database sockets and local ports are out of reach.
- Codex runs in its own sandbox, not Joycraft's. The commands its model runs have no
  network and cannot write during a review.
- Files that look like secrets by name are left out, and the plan names them. Joycraft
  does not search file contents for secrets, so a key in an ordinary source file is sent.

What it can still reach:

- Claude Code can read and write your login keychain file, because it renews its sign-in
  there. Codex can renew its own sign-in file. Antigravity gets a copy of its token, and
  can search the web through Google.
- Port 443 is open to any address, not only the vendor's.
- System files outside your home folder (`/etc`, `/Library`, `/opt`) stay readable.
- `kill -9` on the council's runner does not stop its members. Ctrl-C does.

## Your AI tool's own safety model

Joycraft runs inside Claude Code, Codex, Pi, Oh My Pi, GitHub Copilot CLI, OpenCode or
Antigravity. Each has its own permission and sandbox model, and that model is the
layer that enforces. Read your tool's documentation for what it blocks:

- Claude Code — https://code.claude.com/docs
- Anthropic trust and safety — https://www.anthropic.com/trust

## Reporting a vulnerability

Report security issues privately via
[GitHub security advisories](https://github.com/maksutovic/joycraft/security/advisories/new)
rather than a public issue. Include the version, the commands you ran, and what
was written or read that should not have been. Expect an initial response within
a few business days.

Supported versions: the latest published release on npm. Fixes ship forward —
there are no long-term maintenance branches.
