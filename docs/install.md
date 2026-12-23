# Install Joycraft

Paste the [install prompt](prompts.md#install) into your coding agent. It runs the
steps below for you; you never run them yourself. This page explains each step.

## 1. See the plan

The agent asks which coding agents you use, then runs
`npx joycraft@latest init . --harness claude,codex --plan --json` with your answer.
This changes nothing. It lists the files Joycraft would add and the lines it would add to `.gitignore` (`.joycraft/local/`
and `.joycraft-backups/`).

If the project has Joycraft 0.7, `init` and `update` print the migration plan and exit 1
instead. See [Migrating from 0.7](migrating-from-0.7.md).

## 2. Install for your hosts

On your yes, the agent runs `npx joycraft@latest init . --harness claude,codex --yes`.
`--harness` takes any of `claude`, `codex`, `pi`, `omp`, `copilot`, `opencode`, `antigravity`, comma
separated. Without it, Joycraft reuses the hosts it recorded last time, or asks, with
the host you are running inside as the default. `--harness` names every host to
keep: an installed host that it leaves out is removed. With `--yes`, that removal also
needs `--remove-hosts`. In a project that has Joycraft, `init` works as `update` and
asks for the same consent.

| Host | What Joycraft adds | Your step |
|---|---|---|
| Claude Code | `.claude/skills/joycraft-*` and `.claude/agents/joycraft-implementer.md`, `joycraft-reviewer.md` and `joycraft-look.md` | Trust the folder when Claude Code asks |
| Antigravity | `.agents/skills/joycraft-*`, `.agents/agents/joycraft-*.md` (the queue's `joycraft-implementer` and `joycraft-reviewer`, plus `joycraft-wave-implementer`, `joycraft-wave-reviewer` and `joycraft-wave-reviewer-deep` for the optional `joycraft-wave` skill), and `.joycraft/runtime/wave-ctl.mjs` | Trust the folder when Antigravity asks (tune wave reviewer model/paths via `joycraft.yaml` `review:`) |
| Codex, Pi, Oh My Pi, GitHub Copilot CLI, OpenCode | `.agents/skills/joycraft-*` | Trust the folder when the host asks |
| All | The runtime in `.joycraft/` and `.joycraft/installation.json` | Commit them with your project |

Joycraft changes no agent settings by default. You can ask for two hooks later: see
[Optional hooks](../README.md#optional-hooks).

**If your linter or formatter runs on the whole project** (`eslint .`,
`prettier --check .`, a format step in a commit hook), add `.joycraft/`,
`.joycraft-backups/`, `joycraft/`, `.agents/`, `.claude/skills/joycraft-*` and
`.claude/agents/joycraft-*` to its ignore list before you commit the install. If not, its
check fails on Joycraft's own files, and each update reports them as edited.

### Antigravity review tiers

Antigravity uses the Joycraft queue by default, with the same implementer and
reviewer as the other hosts. In the optional `joycraft-wave` workflow, standard
diffs run through the fast read-only `joycraft-wave-reviewer` (`flash` tier)
backed by deterministic checks in `wave-ctl.mjs verify`. High-risk
paths (`auth`, `security`, `crypto`, `migrations`, `billing`, `payments`, `rls`,
`permissions`, `*.sql`), security flags, repeated review failures, or explicit
deep-review requests automatically escalate to `joycraft-wave-reviewer-deep`
(`inherit` by default, or `pro`). Customize `review.model` (`auto`, `flash`,
`inherit`, or `pro`), `review.escalateTo` (`inherit` or `pro`), and extra
`review.highRiskPaths` globs in `joycraft.yaml` by asking your agent (for
example: *"Use deep reviews on this repo"* or *"Escalate `src/payments/**` to
deep review"*).

## 3. First use

Ask your agent to set up the project with `joycraft-entry`. It writes a concise `AGENTS.md`
(and a `CLAUDE.md` pointer) from what your repository shows.

On a **new or empty project**, it offers a **kickoff** first: you talk freely about what
you want to build, it asks a few short rounds of questions, and it writes
`joycraft/context/project.md` and a decision log. During kickoff it leaves the
stack and files alone. The first outcome follows the rules in `AGENTS.md`.

## 4. The review loop's tools

During setup the agent runs the review-loop plan
(`node .joycraft/runtime/review-tools.mjs plan --root .`). It detects the project type (web, iOS, Android, Flutter, React Native, Expo, Electron,
API, CLI or library) and shows each verification tool the review loop needs as present,
missing or not needed. It asks one question before installing anything. It installs
tools only after your yes, and says what it runs. Most are local to the project (for
example Playwright with your package manager); some need a global `npm` or `brew` install. Xcode, simulators and the Android SDK are steps for you. The choice is
recorded in the `Review loop` section of `AGENTS.md`. If you skip a UI tool, UI claims
stay unverified in reviews.

## Update, check, remove

Ask your agent; each has a prompt in [Prompts](prompts.md):

- **Update.** "Check for a Joycraft update." A Joycraft file you did not edit is
  replaced. An edited one is copied to `.joycraft-backups/update-<time>/` first. A file
  outside the install stays yours, except what the plan lists: Joycraft's marked block
  in `AGENTS.md`, the folder names in `joycraft.yaml`, and its lines in `.gitignore`. An update backs up `AGENTS.md` before rewriting a single
  intact block. Resolve ambiguous markers by hand. Review the plan before moving from
  1.x to 2.0, which uses the normal update command. If an update is interrupted, the agent
  puts the files back.
- **Update checks.** Your agent checks for a new version at the start of a session. It
  asks npm once a day, and again after an hour when the request fails. It reads the version from npm, sends no project data, and asks
  before it updates. Say "Turn off Joycraft update checks" to stop it.
- **Check the install.** "Check my Joycraft install."
- **Remove Joycraft.** "Remove Joycraft from this project." The agent removes the
  files listed in `.joycraft/installation.json` and then `.joycraft/`, after you see
  the list. It first removes Joycraft's hooks from `.claude/settings.json` and
  `.codex/hooks.json`, if you turned them on.
  Your `AGENTS.md`, `CLAUDE.md`, project pages, `joycraft.yaml`, `.gitignore` lines and
  `.joycraft-backups/` stay.

## CLI reference

Your agent runs these. They are here for reference and for CI:

| Command | Does |
|---|---|
| `npx joycraft@latest init . --harness claude,codex --yes` | Install |
| `npx joycraft@latest update . --yes` | Update; backs up files you edited first. A new major version prints its plan and stops |
| `npx joycraft@<version> update . --yes --major` | Update to a new major version, after you agreed to its plan |
| `npx joycraft@latest update . --recover` | Put files back after an interrupted update |
| `npx joycraft@latest update . --prompt-hook --yes` | Turn on the optional prompt hook (Claude Code and Codex) |
| `npx joycraft@latest doctor .` | Check the install |
| `npx joycraft@beta update . --plan` | Show what the beta changes; run it with `--yes` (and `--major` when it asks) to install the beta |
| `npx joycraft@beta beta status` | List the beta projects on this computer: version, problem notes, newer beta |
| `npx joycraft@beta beta report` | Print all problem notes |
| `npx joycraft@beta beta leave . --yes` | Go back to the version before the beta; `--to <version>` names another, `--plan` only shows it |
| `npx joycraft@latest update . --migrate --archive-custom --yes` | Move a 0.7 project to the current version |
| `node .joycraft/runtime/update-check.mjs policy off` | Turn off update checks |
| `node .joycraft/runtime/config.mjs` | Show the settings in effect |

In a project whose `package.json` sets `devEngines.packageManager` to pnpm, npm refuses
`npx`. Use `pnpm dlx` in place of `npx` in each command.

Use `--plan --json` with `init` or `update` to preview the install. Run
`--recover` separately. It restores an interrupted operation and refuses
`--plan`. It copies any file it does not recognize before it restores it, and prints
where the copy is. If a file path passes through a symbolic link or a recovery record
names an unexpected file, inspect the affected paths before retrying.
