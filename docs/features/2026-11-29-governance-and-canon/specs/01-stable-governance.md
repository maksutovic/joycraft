---
id: 1
status: in-review
---
# Outcome

This repository runs the last published Joycraft release, never the branch
build. Brief: `../brief.md#stable-governance`. Settled rulings:
`governing-version` = published ("This repository runs the newest npm release.
Update it right after each release ships, never to the branch build.");
`npx-link` = remove-add-script ("Delete the link. Add `pnpm jc` for the times you
want the branch build on purpose.").

## acceptance

- `package.json` has no `joycraft` entry in `devDependencies`, and the lockfile
  has no `link:` entry for `joycraft`. `scripts.jc` is `node dist/cli.js`.
  Check: `tests/repo-governance.test.ts` reads `package.json` and `pnpm-lock.yaml`.
- AGENTS.md `## Rules` no longer tells the agent to run `node dist/cli.js update`
  here. The dogfood line says, in STE: this repository runs the newest npm release;
  after each release publishes, run `npx joycraft@latest update . --yes`; never
  install the branch build here; try the branch build with `pnpm jc` in a temp
  folder or with the fixture script (spec 02). Check: `tests/repo-governance.test.ts`
  fails when the Rules section contains `dist/cli.js update` and passes when it names
  `npx joycraft@latest update`.
- AGENTS.md says that the text under `payload/` is the product being edited, not
  instructions for the agent working here; the installed `.joycraft/` copy is the
  agent's instructions. Check: `tests/repo-governance.test.ts` finds that sentence
  under `## Rules`.
- The Commands block uses `pnpm jc init /tmp/test-project --yes` in place of
  `node dist/cli.js init ...`. Check: `tests/repo-governance.test.ts`.
- `docs/context/decision-log.md` has a new top row dated 2026-11-29 that supersedes
  the 2026-11-27 row: what (published release governs this repo; branch tested in a
  fixture), why (one rule version per run; a queue that edits rules was reviewed
  under mixed rules; a field user saw the same problem in his own tool), rejected
  (branch build before each queue), revisit (a rule bug reaches users that a fixture
  run would have caught). The 2026-11-27 row stays and gets `Superseded 2026-11-29`
  in its revisit column. Check: `tests/repo-governance.test.ts` finds both.
- Rules warn that a bare `npx joycraft` in this repository runs the branch build
  (npm resolves a package with the project's own name to the project itself; review-1
  `npx-runs-branch`), so every update here uses `npx joycraft@latest`.
  `docs/context/dangerous-assumptions.md` has the same trap as a row.
  Check: `tests/repo-governance.test.ts` finds both. Correction 2026-11-29: the first
  version of this bullet claimed bare `npx joycraft` runs the npm release; that is
  not possible in a package's own repository.

## Test changes

- `tests/repo-governance.test.ts` class 1: new file; acceptance bullets 1–5 state
  each value.

## Not covered

- The installed `.joycraft/` version compared with npm at test time: it needs the
  network, and the session-start update check already reports it.
- Payload or product behavior: nothing under `payload/` or `src/` changes here.

## Implementation and verification scope

- `package.json`, `pnpm-lock.yaml` (`pnpm install` after removing the link).
- `AGENTS.md` (`## Rules`, `## Commands`), `docs/context/decision-log.md`.
- `docs/context/institutional-knowledge.md` if it states the old dogfood rule
  (search for `dist/cli.js update` and `branch's rules` across `docs/context/` and
  `docs/guides/`).
- New `tests/repo-governance.test.ts`.
