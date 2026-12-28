---
last_updated: 2026-12-28
last_updated_by: Maximilian Maksutovic
---

# Institutional Knowledge

> Unwritten rules and context that AI agents can't derive from code.

## Team Conventions

- Commit style is `type: concise message`, with type `feat`, `fix`, `docs`, `chore`, `test` or `release`, as `git log` on main shows; a release commit is `release: <version>`
- A feature lives in `docs/features/<slug>/` (optionally prefixed `YYYY-MM-DD-`): `brief.md`, and a specs folder with numbered specs and `.joycraft-spec-queue.json` (the status of record; the completion and archive runtime refuse a feature without one)
- Skills are namespaced `joycraft-*` to avoid collisions with other plugins
- Discoveries are logged in `docs/discoveries/` — capture surprises, not routine work
- Editing a PR body: `gh pr edit` fails in this repo (GraphQL Projects-classic deprecation error, edit silently not applied). Use `gh api repos/<owner>/<repo>/pulls/<N> -X PATCH -F body=@<file>` and verify with `gh pr view <N> --json body`
- A command quoted in `README.md`, `docs/prompts.md` or the guides must also run in `scripts/release-gates.mjs`, or the "Release gates" step of the Test workflow fails ("Documented but never run"). Every `docs/prompts.md` block must say "Do not commit" (or "Do not post") and "API keys" (`tests/public-docs.test.ts`)
- The gate can go red with every test passing: vitest's `Timeout calling "onTaskUpdate"` worker error appears when the machine is loaded (Spotlight, rsync, other agents; load average over about 15 on 14 cores). It happens on main too. Check the load (`uptime`) and rerun the gate when it drops; it is not a test failure. Spotlight (`mds_stores`) indexing the suite's temp projects can drive the load up during the run itself (7 at start, 35 at the end); excluding the temp folder from Spotlight is the owner's machine setting. Since 1.14.0, `vitest.config.ts` caps `maxWorkers` at 4, which kept the full suite green under that load; with the default (cores minus one) the last files went unreported.
- A Claude Code session started in the parent `Joycraft/` folder does not load this repo's `.claude/agents/`, so the `joycraft-reviewer` agent type is missing. Launch a general-purpose agent that reads `.claude/agents/joycraft-reviewer.md` first, and pass the agent ID from its launch result as `--reviewer-agent`.
- PR descriptions, commit messages, and PR comments on this public repository must stay neutral and professional; keep maintainer notes, spend figures, or open questions in a private report artifact rather than GitHub text.
- Run `joycraft-session-end` automatically when a queue finishes, and prune clean linked worktrees whose branch is fully merged into `main` (verify `git log origin/main..HEAD` and open PRs first).
- Product design principles: design for the usual user rather than rare edge cases (prefer agent judgment and plain yes/no over rigid guard machinery); never disable an owner-facing check solely because a checkout is a linked Git worktree (identify workers by role, not checkout type); judge changes by built-software outcomes (defects, performance), not bookkeeping; ship no telemetry or field data collection in releases.
- Harness-aware escalation: escalate stuck specs or reviews at extra-high (`xHigh`) effort on the active harness — Antigravity uses Neon `xHigh`, ChatGPT/Codex uses Astra 6.3 `xHigh`, and Claude uses Opus 5.6 `xHigh`. Never use Fable 5.2.

## Organizational Constraints

- Single maintainer (Maximilian Maksutovic) — all publishing goes through npm trusted publishing via GitHub Actions
- Every merge to main that changes a product path since the last `v*` tag publishes to npm (a docs-only merge skips `pack` and ends green): the workflow keeps a higher source version, else takes the next unused patch, and pushes no commit back to main (`docs/guides/releasing.md`)
- Public open-source project — all code, issues, and PRs are visible
- Users run this via `npx` — no guarantee they have Joycraft installed globally

## People & Ownership

- Maximilian Maksutovic — sole maintainer, handles all publishing, reviews all PRs
- Praful Mathur — cofounder, primary power user, drives feature requirements from real autonomous development experience (hardware/firmware stack)
- The "craft" metaphor is intentional — Joycraft enables human contextual stewardship of AI-assisted development

## Feature Runs With Worktree Swarms

- A fresh worktree needs `pnpm install --frozen-lockfile` and `pnpm build` before `tests/package-acceptance.test.ts` passes.

## Reviewer Benchmark Subjects

- The maintainer's subjects folder for `scripts/trial/reviewer-bench.mjs --subjects` is `/Users/compiler/Developer/ride-trial/loop/checks` on the maintainer's machine. It is outside the repo, the bench only reads it, and the script must not name it (`tests/trial-reviewer-bench.test.ts`).
- It holds: `replay/` (`replay-catalogue.json` and the scorer prompt `replay/score-prompt.md`, whose sha256 a record keeps as `scorerSha256`), `r6/` (R6 subjects, request prompt, seed list), `control/` (control subjects and `control/part2/`, the vacuous-test subjects), plus earlier trial runs in `bench/`, `diagnose/` and `routing/` that the bench does not read.
- A default run reviews each subject with this tree's reviewer text and with main's (r6 and controls three times each, the vacuous subject 20 times in each of three runs, replay once: 228 subject reviews) and prints its expected cost before it starts (about $205 at medium effort); tests use the stub fixtures in `tests/fixtures/reviewer-bench/` instead.
- Reviews are blind: each runs in its own temporary folder outside `--out`, holds only its own subject and inputs, and is not told its arm, run or subject; `<out>/jobs.json` maps each job once the run has ended. `--out` cannot be inside the system temp folder. The header of the script lists what this does not close (a search of the disk or the process list). More runs per arm (`--reps`) do not make the verdict sharper, because main's spread widens with more runs; the vacuous reviews per run do (the comments on `VACUOUS_RUNS` and `FLOOR` in the script give the simulated rates).
- Record (`--record`) only after the project gate is green: the record pins the sha256 of the four reviewer files, so any later byte change there, frontmatter and a word-cap trim included, needs a new two-arm run (about $190, two hours). In 1.12.0 the reviewer's word cap counted the new `effort:` line and forced a second run.
