---
id: 7
status: in-review
---
# 1.12.0 carries its release fields and a CHANGELOG entry

Parent: [brief](../brief.md), section `release`.

## acceptance

- Release fields: `package.json` `version` and `joycraft.release` are `1.12.0`; `joycraft.summary` is one line of at most 300 characters; `src/joycraft-release.json` `releaseVersion` is `1.12.0`. Check: `tests/public-docs.test.ts` [AC:release-fields] titles gain `[AC:spec-7-1]`. Check: `tests/public-docs.test.ts` `[AC:spec-7-1]`.
- CHANGELOG: a `## 1.12.0 — <title>` entry above 1.11.0 states each user-visible change of specs 1-3 and 6 truthfully, with an `### Update notes` line about the managed ask line; repo-only changes (specs 4, 5) are not described as product changes. Check: `tests/public-docs.test.ts` `[AC:spec-7-2]`.

## Test changes

- `tests/public-docs.test.ts` class 1: tags only.

## Not covered

Anything in the brief's Scope and limits. Specs other than this one.

## Implementation and verification scope

- Run `pnpm build` before the gate (package-acceptance reads dist).
- Files: `package.json`, `src/joycraft-release.json`, `CHANGELOG.md`. Edit `payload/`, then run `node scripts/pin-payload.mjs`; keep every cap in `tests/payload-guard.test.ts`, `tests/text-worker-commands.test.ts` and `tests/text-small-job.test.ts` (every-spec total is at 12,192 of 12,192; entry skill at 1,239 of 1,240): an addition there needs an equal cut that keeps every rule.
- Tests: `tests/public-docs.test.ts`. Run the recorded gate once, before review.
