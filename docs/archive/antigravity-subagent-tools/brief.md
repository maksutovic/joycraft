# Antigravity Subagent Tools Fix

Path: small job

## User request

> fix anti gravity issues ASAP that is AWFUL wtf man i thought we confirmed this before shipping, then we need to do some micro trials to make sure this doesn't happen again before running the big trial

## Assumed

- Assumed: Antigravity `.agents/agents/*.md` defaults omitted `tools:` to read-only (confirmed live via `agy 1.5.27` `invoke_subagent` probe: omitted `tools:` grants only `read_file`/`send_message`/MCP, no file write or shell execution; explicit `tools: [read_file, edit_file, write_file, run_command, send_message]` grants full write & shell tools with zero hang).
- Assumed: Translate agents without an explicit Claude `tools:` line (`joycraft-implementer.md`, `joycraft-reviewer.md`) to include the default Antigravity write/shell tool list (`read_file`, `edit_file`, `write_file`, `run_command`, `send_message`), while preserving narrow explicit tool lists (`joycraft-look.md` keeps `tools:\n  - read_file`).
- Assumed: Keep `package.json` version unchanged (`1.14.0` on `main` auto-publishes `1.14.1`) and leave all 4 `REVIEWER_FILES` untouched byte-for-byte.

## Done when

- `init --harness antigravity --yes` and `filesForHosts(['antigravity'])` emit `tools:\n  - read_file\n  - edit_file\n  - write_file\n  - run_command\n  - send_message` on `joycraft-implementer.md` and `joycraft-reviewer.md`, while keeping `joycraft-look.md` restricted to `tools:\n  - read_file` (`test: tests/v1-install.test.ts`).
- `payload/scripts/export.mjs` matches `src/payload.ts` and `payload/PIN` matches `payload/` (`test: tests/package-acceptance.test.ts`).
- `CHANGELOG.md` documents the Antigravity subagent `tools:` fix under Unreleased (`test: tests/public-docs.test.ts`).
- `tests/update-open-queue.test.ts` locates the `## 1.14.0 — ` changelog entry instead of assuming it stays the top heading (`test: tests/update-open-queue.test.ts`).

## Look

Look: not needed: CLI installer, export script, tests, and Markdown docs only; no UI/render changes.
