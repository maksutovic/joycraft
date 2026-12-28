---
last_updated: 2026-12-28
last_updated_by: Codex
---

# Dangerous Assumptions

> Things the AI agent might assume that are wrong in this project.

## Assumptions

| Agent Might Assume | But Actually | Impact If Wrong |
|-------------------|-------------|----------------|
| Two matching marker lines prove that an update owns the text between them | A fence within a Markdown list can make a later example look like a real block. Check the plan and the resulting bytes for both examples and owner text. | An update can remove project rules while returning success. |
| A green fallback test proves an optional runtime path ran | A separate observation and a positive count on the live path are necessary when use matters. The count must match one measured line in a single captured run. A nested failed run can appear inside TAP output. The reviewer still checks where the counter increments. | A feature can appear verified on a machine that cannot run it. |
| A red gate receipt with every test passing means a real failure | On a loaded Mac the suite can end with `Errors 1 error` (`[vitest-worker]: Timeout calling "onTaskUpdate"`) while every test passes; main does it too. Rerun the gate once with a new receipt name | A clean branch is held, or someone hunts a defect that is not there |
| Rerunning `evidence.mjs run --receipt <path>` overwrites the old receipt | It refuses an existing receipt path (exit 2) and leaves the old one, so a later read shows the old result. Use a new path for each run | A stale red or green receipt is trusted |
| `delivery.mjs push` refusing `tracked-or-index-not-clean` means uncommitted work | A test can touch a tracked file's timestamp; `git diff-index` then reports it until `git update-index -q --refresh` runs | A clean tree cannot be pushed |
| A red local `pnpm test` after a version bump is a real failure | `tests/package-acceptance.test.ts` reads the built `dist/`; after `package.json` or `src/joycraft-release.json` changes it fails with "Release descriptor version … does not match" until `pnpm build` runs. Under heavy load, the archive and report-gate runtime tests also time out at 5 s and pass alone | A queue holds a release spec or bisects a fix for a failure that is not there |
| This repo's queues run the payload being changed | They run the installed `.joycraft/`, which lags until updated. Update it to the newest npm release right after each release (`npx joycraft@latest update . --yes`); never install the branch build here (decision log 2026-11-29). The branch's rules are first used in the fixture project (`node scripts/trial/fixture.mjs`) | The 1.10.2 queue ran on a 1.9.2 install: reviewers could not file `note`, and the verify-skill regression showed only in the benchmark |
| A bare `npx joycraft` in this repo runs the npm release | npm resolves a package with the project's own name to the project, so it runs this checkout's `dist/cli.js` with or without a dependency link. Use `npx joycraft@latest` for the published release and `pnpm jc` for the branch | The repo's install silently gets the branch build, and its rules mix with the release (decision log 2026-11-29) |
| A PR that changes only `payload/` releases | Until 1.8.0, release preparation and the docs-sync gate ignored `payload/`; check `isProductPath()` in `scripts/release-preparation.mjs` before trusting it | A payload fix merges and never reaches npm |
| Main blocks a red PR | Branch protection on main requires no status checks; a red PR can merge, and a merge publishes. The suite runs again on main and in publish as the only guard | Removing a main or publish suite run lets a broken build ship |
| An example path in a docs page is harmless | `tests/public-docs.test.ts` resolves every Markdown link in `docs/guides` and `docs/reference`; an installed-skill path such as `../../../.joycraft/...` fails there | CI fails on a docs-only PR |
| A Claude Code hook gets the tool name as an argument | Claude Code passes no argument; a hook reads `tool_name` and `tool_input` from the stdin JSON and reports its reason on stderr | A hook that reads `$1` silently allows everything |
| A hook exit code of 1 asks the user | Exit 1 is a non-blocking warning; an ask is exit 0 plus a JSON `permissionDecision` | A recipe meant to pause silently continues |
| A spec's Affected-Files table is the full blast radius | It's a hand-written hint; for a path/constant rename, `grep -rln` is authoritative. A relocated path often has silent readers (existence-gates, `try/catch` reads) the table omits | Feature quietly dies (no crash, no failing test) for those readers |
| Test fixtures are stubs | Fixtures should mirror real-world manifest files (real package.json structures) | False confidence — tests pass but detection fails on real projects |
| CLAUDE.md and AGENTS.md carry equivalent instructions | They drift. Keep `CLAUDE.md` as `@AGENTS.md` plus Claude-only lines; `AGENTS.md` is the single source | Codex, Pi and the other hosts run without the real rules |
| A successful `npm publish` means `npm view joycraft@<version>` sees it seconds later | npm returns before the registry lists the version. The registry recorded 1.5.0 and 1.5.2 7 min 11 s after `+ joycraft@<version>` (packument `time` field); a cache-bypassing read sees nothing sooner | A short verification deadline fails a good release and holds back the GitHub release; `scripts/verify-publication.mjs` waits 20 minutes |
| A test that names a feature folder only cites it | Some tests read files in the feature folder, so archiving the folder breaks them; the archive preview's `namedFiles` lists them | A session-end archive turns the suite red after the move |
| `pnpm typecheck` checks the test files | `tsconfig.json` covers only `src/`; vitest does not type-check | Type errors in `tests/` pass the gate unseen |
| The reviewer bench's vacuous floor (3 per run) no longer catches drops at medium effort | That held on 2026-11-29 before `claude-opus-5-6`. In `scripts/trial/reviewer-bench.json` (2026-12-23, `claude-opus-5-6`, `medium`), candidate caught `[11, 14, 15]` of 20 and baseline caught `[16, 16, 16]` of 20 (0.8), so the 3-per-run floor (`VACUOUS_RUNS = 20`) catches drops again | A stale assumption causes future runs to ignore a real vacuous-test regression |
