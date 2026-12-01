# Antigravity Host Support

Path: small job

## User request

> I'd like to add AntiGravity (google's desktop harness) to joycraft -- we are in antigravity right now! i am trying it with another project and it looks like it works perfectly out of the box which is super exciting, but i'd like you to confirm with running some trials and then if everything passes update github README that we support antigravity -- otherwise have you brief out and implement any necessary antigravity fixes

## Trial findings

Live trials inside Antigravity showed the Joycraft runtime and skill loop work out of the box once `.agents/skills/` and `.joycraft/` are installed:
- Skill frontmatter: all 10 skills under `.agents/skills/joycraft-*/SKILL.md` have valid `name` + `description` frontmatter for Antigravity workspace discovery.
- Two-agent loop: coordinator (`ANTIGRAVITY_CONVERSATION_ID`), implementer subagent (distinct `ANTIGRAVITY_CONVERSATION_ID`), and independent reviewer subagent (third distinct `ANTIGRAVITY_CONVERSATION_ID`) completed `coordinator.mjs claim`, `dispatch-start.mjs` (implementer + reviewer), `completion.mjs submit`, `dispatch-preflight.mjs check-report`, `completion.mjs finalize-review`, `gate.mjs check`, `status.mjs`, and `artifacts/cli.mjs build --mode portable`.
- Gaps found:
  1. `joycraft init . --harness antigravity` fails with `Unknown host: antigravity`.
  2. `detectHost()` does not recognize `ANTIGRAVITY_AGENT` / `ANTIGRAVITY_*`, so `joycraft init . --yes` inside Antigravity falls back to `claude` (`.claude/skills/`), which Antigravity does not discover.
  3. `payload/scripts/export.mjs`, `scripts/validate-package.mjs`, `.github/release-required-checks.json`, and docs (`README.md`, `docs/install.md`, `AGENTS.md`, `SECURITY.md`, `.github/ISSUE_TEMPLATE/1-0-feedback.yml`) do not include `antigravity`.

## Assumed

- Assumed: Branch from `main` as `feature/antigravity-support` so this change stays isolated from unrelated in-progress branches.
- Assumed: Canonical host ID is `antigravity` with alias `agy`, label `Antigravity`, detected when `ANTIGRAVITY_AGENT` or any `ANTIGRAVITY_*` env var is set, installing `.agents/skills/` and `.joycraft/` (shared host layout).
- Assumed: Keep `package.json` version unchanged per `docs/context/production-map.md`.

## Done when

- `detectHost({ ANTIGRAVITY_AGENT: '1' })` and `detectHost({ ANTIGRAVITY_CONVERSATION_ID: 'x' })` return `'antigravity'` (`test: tests/v1-install.test.ts`).
- `parseHosts('antigravity')` and `parseHosts('agy')` return `['antigravity']`, and `init --harness antigravity --yes` installs `.agents/skills/` and `.joycraft/` without `.claude/` (`test: tests/v1-install.test.ts`).
- Missing or unknown `--harness` input continues to reject with the updated host list (`test: tests/v1-install.test.ts`).
- `payload/scripts/export.mjs` accepts `antigravity` without hooks and `payload/PIN` is updated via `node scripts/pin-payload.mjs` (`test: tests/package-acceptance.test.ts`).
- `scripts/validate-package.mjs` and `.github/release-required-checks.json` include `antigravity` (`test: tests/release-validation.test.ts`).
- `README.md`, `docs/install.md`, and `AGENTS.md` list Antigravity (with `Tested: Yes` in `README.md`), passing public-doc checks (`test: tests/public-docs.test.ts`).

Look: not needed: CLI host registration, detection, tests, and Markdown docs only; no UI/render changes.
