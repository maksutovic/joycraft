# Antigravity Custom Subagents

Path: small job

## User request

> ah so in reality we actually need some trials to see what the differences are, both from quality, test coverege, copletion rate, time, tokens, cost etc... it could be that swarm is better than joycraft but i have no data to back that up, and wow it does sound like that is a massive gap we have with antigravity, and antigravity is my daily driver now, let's get taht in ASAP, then please tell me the order of the pending PRS i need to merge and work to get us to parity -- so first, fix the antigravity bug you found, get a PR, then tell me what order of current PRS to merge, what needs to wait and pull to main etc... then i'll merge all pending work, then lets setup a trial of joycraft in antigravity vs. vanilla antigravity with swarm

## Assumed

- Assumed: Derive Antigravity agent files dynamically from `payload/.claude/agents/joycraft-*.md` in `src/payload.ts` and `payload/scripts/export.mjs` so `payload/.claude/agents/` stays the single source of truth and `REVIEWER_FILES` (`scripts/trial/reviewer-bench.mjs`) / `tests/payload-guard.test.ts` word caps remain untouched.
- Assumed: Translate Claude-specific frontmatter (`tools: Read` -> `tools:\n  - read_file`, `model: haiku` -> `model: flash`, drop `effort`, add `subagent: true` and `mainAgent: false`) and rewrite `.claude/skills/` -> `.agents/skills/` in the agent body; throw on invalid frontmatter or unmapped Claude tool/model names to avoid Antigravity's documented hang on invalid tool names.
- Assumed: Keep `package.json` version unchanged per `docs/context/production-map.md`.

## Done when

- `init --harness antigravity --yes` and `filesForHosts(['antigravity'])` install `.agents/agents/joycraft-implementer.md`, `joycraft-reviewer.md`, and `joycraft-look.md` with Antigravity frontmatter (`subagent: true`, `mainAgent: false`, `read_file` tool mapping, `flash` model mapping, no `effort:`) and `.agents/skills/` body paths (`test: tests/v1-install.test.ts`).
- `renderAntigravityAgent` throws on missing frontmatter and unmapped tool or model names, and non-Antigravity hosts do not receive `.agents/agents/` (`test: tests/v1-install.test.ts`).
- `payload/scripts/export.mjs` exports translated `.agents/agents/joycraft-*.md` for `antigravity` and `payload/PIN` matches `payload/` (`test: tests/package-acceptance.test.ts`).
- `scripts/validate-package.mjs` verifies `.agents/agents/joycraft-*.md` presence for `antigravity` and absence for non-Antigravity selections (`test: tests/package-acceptance.test.ts`).
- `README.md`, `docs/install.md`, and `CHANGELOG.md` document Antigravity `.agents/agents/` support and pass public-doc checks (`test: tests/public-docs.test.ts`).

## Look

Look: not needed: CLI installer, export script, tests, and Markdown docs only; no UI/render changes.
