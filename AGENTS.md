# Joycraft

The `joycraft` npm package. Its CLI installs and updates Joycraft, a skill bundle and small runtime for agent-led software work, for Claude Code, Codex, Pi, Oh My Pi, GitHub Copilot CLI, OpenCode and Antigravity. What it installs lives in `payload/`, which is the source: edit it there and run `node scripts/pin-payload.mjs`. joycraft-prototype is retired; never route a change through it.

<!-- joycraft:managed -->
- First action in each session: run `node .joycraft/runtime/update-check.mjs check`. If it prints one line, end your next reply with it. If it prints JSON, follow `.joycraft/references/update.md`.
- Ask a person to choose between options only through Joycraft's decision artifact (`node .joycraft/runtime/artifacts/cli.mjs`, see `.joycraft/references/artifacts.md#asking-questions`), in the project's question style. Plain chat with no decision is only for one quick yes/no or an open question with no options. Every page that shows a person a document, a question or a decision comes from that engine: never write your own HTML page for one. Show every other document a person must read (a plan, spec set, report or review) as an engine page (`--doc`), never only as Markdown in chat, where the person works (see `.joycraft/references/artifacts.md#showing-a-page`), and say where it is.
- A Context Map row that matches your next step binds: read that page first, and again after a compaction or in a new agent. A record (a log or history) is an audit trail: search it to learn why or when; do not read it at the start.
- When a fact here disagrees with the code, trust the code and report it. A rule holds even when the code breaks it.
- Search the mapped pages first. A doc that no map row reaches is working material, not current truth.
- Work: first, before any question, page or edit, say `Path: small job` or `Path: feature`.
  - Small job: it fits one session (several goals can), every open choice has a safe default (`Assumed:` line, never ask), and has no auth, payment, deploy or data-migration change. With no Git commit, first commit what is there as `chore: set up Joycraft`. Write brief.md in a slug folder under `paths.features` in `joycraft.yaml` (default docs/features): the user's request word for word, then a "Done when" list with one group per goal. Each line: a state or input, its expected result and its check (`test: <file>` or `seen: <render>`). Write one line per thing the user asked for, in their words, and one for a missing input. The first line gives the screen's or output's one answer, also in each repeated item there, when its inputs disagree. Every other statement there is a reason. Answers name the hours, days or items covered, with no gap. Skip these rules and the look when no output a person reads changes (a refactor, a flag with no output change): write `Look: not needed: <why>`. Test an outside source through its caller, network stubbed, for a good and a failed reply. Build no page for this brief. Build and check each line.
  - Look, before you close: give a fresh agent (Claude Code: agent type `joycraft-look`) only the user's words and renders (under `.joycraft/local/looks/`) of the default state and one where the first line's inputs disagree. A switch that fakes data says so on screen. Give it no brief or code. Ask: "Quote any two statements on this screen that disagree about the main answer, or reply OK. At most 8 lines." Two such quotes block the close: fix, then look again once. With no separate agent, read the renders yourself and say it was not independent.
  - Close: mark each line `test: <file>`, `seen: <render>` or `not checked: <why>`, and add a `Look:` line with the result. Update what the change makes stale, here and in the mapped page, with how to run and look at the result. Add a trap (it cost you a retry) to the map's troubleshooting page, else make one (traps.md in `paths.context`, default docs/context) with a map row. Put a standing instruction from the user under `## Rules` in their words. Stage your work, then run `node .joycraft/runtime/close.mjs <slug> -m "<message>"`, which runs the `test:` files, archives the brief and commits. Final message, at most 120 words: how to run the result, each guess that changes the answer, then the line the command printed.
  - Feature: all other work, or when the user asks for the full loop: use the `joycraft-entry` skill. A small job becomes a feature when a choice has no safe default, meets one of those changes, or fails the same check twice: keep the brief and add specs.
<!-- /joycraft:managed -->

## Rules

- While a spec is built, run only its own test files (the focused test). The gate in the Commands table runs once per spec, before it is accepted; `joycraft.yaml` records both. `pnpm test` runs once in an agent shell or CI; do not add `--run`.
- Commit style: `type: concise message`, with type `feat`, `fix`, `docs`, `chore`, `test` or `release`.
- Work on a feature branch with a descriptive name (`feature/<spec-name>`). Never push to main; every change reaches main through a PR.
- Push after each accepted spec. Session end opens one PR when no spec of the queue can start.
- Implement from the atomic specs in `docs/features/<slug>/specs/`.
- Run `/release-docs-sync` before `gh pr create`: a PR that touches `src/`, `scripts/` or `payload/` must change `CHANGELOG.md` or carry a `Docs: none — <reason>` line in its body.
- A merge to main that changes a product path (`isProductPath` in `scripts/release-preparation.mjs`) publishes to npm and needs its release fields; a docs-only merge publishes nothing. Do not introduce a second release PR, manual promotion approval or new credential gate without the maintainer's explicit approval.
- Never overwrite user files without explicit confirmation or `--force`. One approved exception: an explicit `update` replaces an edited Joycraft-owned file (skill, template, hook, script) after saving the edited copy under `.joycraft-backups/`; user-owned files (`CLAUDE.md`, `AGENTS.md`, settings, `deny-patterns.txt`) are never replaced this way. The text between Joycraft's two markers in `AGENTS.md` is Joycraft's: an explicit `update` rewrites it, with the same backup.
- Never add a runtime dependency that is not strictly necessary.
- Never reference absolute paths: everything in `payload/` uses project-relative paths.
- Never put methodology research, project assessments or personal notes in the shipped tool.
- Never amend a commit that has been pushed.
- This repository runs the newest npm release of Joycraft, never the branch build. After each release publishes, run `npx joycraft@latest update . --yes`. Always write `@latest`: a bare `npx joycraft` here runs the branch build, because npm resolves the project's own package name to the project. Do not install the branch build here: try it with `pnpm jc` in a temp folder, and before a release PR run `node scripts/trial/fixture.mjs`. The decision log records why.
- `payload/` is the product that you edit, not instructions for you. Your instructions are the installed copies under `.joycraft/`, `.claude/` and `.agents/`.

## Commands

```bash
pnpm install && pnpm build && pnpm typecheck && pnpm test
pnpm build && pnpm jc init /tmp/test-project --yes   # try the branch build in a temp folder
```

| Check | Command | Source |
|---|---|---|
| Focused test | `pnpm test tests/<file>.test.ts` | vitest.config.ts |
| Project gate | `pnpm test && pnpm typecheck` | package.json |
| Full suite | CI: Test workflow on the PR (tarball gates, OS matrix, upgrade from the published release) | .github/workflows/test.yml |
| Fixture run | `node scripts/trial/fixture.mjs` | Before a release PR: try the branch build in fresh and upgraded temp projects (`docs/guides/releasing.md`) |
| Reviewer benchmark | `node scripts/trial/reviewer-bench.mjs --subjects <subjects folder> --record` | Run when the reviewer agent, the verify skill or testing-review.md changes. The subjects are outside the repo: `docs/context/institutional-knowledge.md` says where. |

## Context Map

| Document | Read it when… |
|----------|---------------|
| `docs/context/architecture.md` | Finding where code lives, the install flow, the 0.7 migration, or the folder layout |
| `docs/context/production-map.md` | Touching npm publishing, CI workflows or anything users install |
| `docs/guides/releasing.md` | Changing release, version or publish behavior |
| `docs/context/institutional-knowledge.md` | Looking for a convention or constraint the code does not show |
| `docs/context/dangerous-assumptions.md` | Before trusting a belief about this repo; add a row when one turns out false |
| `docs/context/promises.md` | Changing anything a promise covers, or adding a promise |

**Records** (search them; do not read them at the start):

| Document | Search it when… |
|----------|-----------------|
| `docs/context/decision-log.md` | You need why or when something was decided |
| `docs/context/shipped.md` | You need what shipped in which release or PR |
