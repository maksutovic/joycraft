---
last_updated: 2026-12-19
last_updated_by: Codex
---

# Architecture

> Where the code for each job lives. The code is the authority; fix this page when they disagree.

## The code

The package ships `dist/cli.js` (`bin`, built from `src/cli.ts`) and `payload/`. It has no library export (`main`). `src/` holds only the CLI: `cli`, `install-v1`, `payload`, `layout` (the work folders in `joycraft.yaml` and the opt-in move offer), `legacy-07`, `legacy-guard` and `route-hook`, plus the release descriptor `joycraft-release.json`. The 0.7 updater, its skill and template trees and their generators were removed; they are in the 0.7 git tags.

## Install flow

```
npx joycraft@latest init|update            (src/cli.ts)
  → a 0.7 install? print the migration plan and exit 1 (src/legacy-07.ts)
      --migrate: archive known 0.7 files, keep knowledge, install the selected release, recoverable
  → else choose or reuse hosts; plan per file against .joycraft/installation.json
  → back up edited Joycraft files, never replace foreign ones, write the manifest last (src/install-v1.ts)

payload/  ← the source of the installed skills, runtime and references; edit here, then node scripts/pin-payload.mjs
```

## Everyday work and feature evidence

The candidate's managed instructions come from `payload/.joycraft/runtime/wiring.mjs`.
Project knowledge applies even to native edits. Look in `payload/.joycraft/templates/recorded-job.md` for the opt-in job and its visual check.
The repo's own instructions follow the installed release until publication.

The updater filters stale inventory by payload location and checks directory
components for links before reading or installing files. Entry file ownership
is separate from payload inventory. Only an unambiguous managed range can
be refreshed in place.

For scoped verification, `identity.mjs` normalizes declared inputs.
`evidence.mjs` checks coverage and reported execution counts. `completion.mjs`
compares captured command results and controls acceptance. `status.mjs`
reports current differences from accepted inputs. `close.mjs` summarizes
them separately from historical acceptance. An unchanged digest says nothing
about an undeclared dependency or the truth of a reported observation.

Tools outside an agent (editor panels, dashboards) read a project only through
the files and JSON commands in `docs/guides/tool-integration.md`. Keep that page
true when a queue, brief, status, wiring, cleanup, update-check or serve shape
changes; `tests/tool-integration-doc.test.ts` checks its status words.

## Key files

| File | Purpose |
|------|---------|
| `src/payload.ts` + `src/install-v1.ts` | The payload, host mapping, install/update plan and apply, doctor |
| `src/route-hook.ts` | Joycraft's prompt hook entry in `.claude/settings.json` and `.codex/hooks.json`: add, remove, and the manifest's `routeHooks` record. The hook itself is `payload/.joycraft/runtime/route-hint.mjs` |
| `src/legacy-07.ts` + `src/legacy-guard.ts` + `src/data/install-inventory.json` | 0.7 detection, migration, and the old shell guard; known 0.7 bytes from every published release (`scripts/build-install-inventory.mjs`) |
| `scripts/pin-payload.mjs` + `scripts/release-gates.mjs` | Rewrite `payload/PIN` after a payload edit (`--check` verifies it); G10 gates against the packed tarball |
| `scripts/automatic-release.mjs` + `scripts/release-preparation.mjs` + `scripts/release-verification.mjs` | Version preparation, retained tarball, and consumer verification (the previous version's `init` runs with `--yes`) |
| `scripts/verify-publication.mjs` + `scripts/release-report.mjs` | Registry visibility checks and report reuse across publish attempts |
| `.claude/skills/release-docs-sync/` + `.agents/skills/release-docs-sync/` | Repo-local maintainer skill, committed by hand (keep both copies identical); never shipped |
| `payload/.joycraft/runtime/council.mjs` + `council-config.mjs` | Council and UI tournaments: `council:` settings (`native` seats are subagents of the running app, which `host.mjs` finds from its variables), packets, isolation for claude, codex and agy only (scratch HOME, no MCP; a macOS sandbox for claude and agy, Codex's own sandbox for codex), reports, brackets, tournament view data |
| `payload/.joycraft/runtime/scratch.mjs` | Review copies: a new one per `take`, in the system temp folder, with a record in `.joycraft/local/copies/`. `release` removes it; `close.mjs` (small job) and `archive.mjs` (feature) remove what was forgotten. `update-check.mjs` names those older than a day |
| `payload/.joycraft/runtime/map-use.mjs` | Local, read-only count of which mapped pages agents opened, from the session logs on this computer; `joycraft-cleanup` runs it |
| `plugins/claude/` + `.claude-plugin/marketplace.json` | The Claude panel. People install it from this repository's default branch, not from npm, so a merge publishes it. `plugins/claude/hooks/register.tsx` draws and wakes the agent; `plugins/claude/bridge.mjs` runs the project's own Joycraft: `artifacts/cli.mjs open` and `answer`, `council.mjs saved` and `map-view.mjs`. Test: `claude plugin test plugins/claude` (needs Claude Code, not in CI) and `tests/claude-plugin.test.ts`. |
| `plugins/desktop/` + `.agents/plugins/marketplace.json` | The same view for the ChatGPT and Antigravity desktop apps: `server.mjs` (a local MCP server, no dependency) and `page.html` (an MCP App). `bridge.mjs` is a copy of the Claude one, because each app copies only the plugin folder: change both. Keep the wake-up texts the same in `page.html` and `plugins/claude/hooks/register.tsx`. Test: `tests/desktop-plugin.test.ts`. |
| `.claude/`, `.agents/`, `.joycraft/` | This repo's own Joycraft install, at the newest npm release: `npx joycraft@latest update . --yes` after each release, never the branch build and never by hand |
| `docs/features/<slug>/specs/` | Atomic specs for building Joycraft itself |

## Folders

| Folder | What lives here |
|--------|-----------------|
| `payload/` | The skills, runtime, references and templates (source; see above) |
| `src/` | The CLI (TypeScript) |
| `scripts/` | Release, payload pin, 0.7 inventory builder, docs-sync gate, `ste-lint.py` |
| `tests/` | Test suite; `tests/fixtures/` holds real stack manifests and real 0.7 installs (`tests/fixtures/v07/`) |
| `docs/context/` | Current project knowledge (see the context map in `AGENTS.md`) |
| `docs/features/` | Working material: one folder per feature with brief, specs and queue |
| `docs/discoveries/` | Session surprises worth remembering |
| `docs/backlog/`, `docs/bugfixes/` | Deferred work; per-area bugfix specs |
| `docs/guides/`, `docs/reference/` | How-to guides; contributor reference (spec status lifecycle, skill authoring). 0.7 guides are in `docs/archive/guides-0.7/` |
| `docs/context/reference/` | Model profiles and other reference pages the context map links |
| `docs/research/`, `docs/vision/`, `docs/plans/` | Research notes, north-star vision, planning docs |
| `docs/specs/` | Legacy flat specs from before feature folders |
| `keller-coders-meetups/` | Meetup notes; not part of the tool |

## Gotchas

1. **Payload files use project-relative paths.** They are copied into user projects, where `/Users/...` or Joycraft repo paths do not exist.
2. **Check owner files before updates.** Setup belongs to the agent. An explicit update can rewrite Joycraft's marked range in `AGENTS.md` with a backup. It never rewrites `CLAUDE.md`. Nested Markdown examples can fool both the preview and the updater. Compare the planned range with the original file.
3. **Payload skills link their references.** They read `.joycraft/references/` in the user's project rather than inlining context.
4. **Fixtures mirror real projects.** Files in `tests/fixtures/` are real-world manifests, not minimal stubs.
