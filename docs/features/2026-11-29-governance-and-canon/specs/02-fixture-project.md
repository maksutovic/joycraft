---
id: 2
status: in-review
---
# Outcome

One command sets up a throwaway fixture project that runs the branch build, so a
new rule is used for real before it ships. Brief: `../brief.md#fixture-test`.
Settled ruling: `fixture-test` = script ("A repo script packs the branch, installs
it into a fresh temp project (and upgrades a copy of a project on the last
release), then prints the steps for one small job and one short feature queue to
run there.").

## acceptance

- `node scripts/trial/fixture.mjs` builds and packs the branch (`pnpm build`,
  then `npm pack`), and creates `<tmp>/joycraft-fixture-<version>/` with two Git
  projects:
  - `fresh/`: a small sample app (a `package.json`, one source file and one
    test), with the branch tarball installed by `init --yes --harness claude`.
  - `upgrade/`: the same sample app, first installed with the published release
    (`npx joycraft@latest init . --yes --harness claude`), committed, then updated
    from the branch tarball with `update . --yes`.
  Check: `tests/trial-fixture.test.ts` runs the script with the published-install
  step replaced (below) and finds `.joycraft/installation.json` in both projects,
  with the branch version in `fresh/` and in `upgrade/` after the update.
- The published-install step runs through one function that the test replaces with
  a stub that installs the branch tarball as if it were the release (no network).
  A failed published install stops the script with exit 1 and one line naming the
  command; `fresh/` stays usable. Check: `tests/trial-fixture.test.ts`, good and
  failed stub.
- At the end the script prints the fixture path and a checklist of at most 8
  lines: open an agent in `fresh/`, run one small job; in `upgrade/`, run one short
  feature (brief, 2 specs, review, session end); compare with the release notes;
  delete the folder. Check: `tests/trial-fixture.test.ts` matches the path line
  and counts the checklist lines.
- `--keep` is not needed: the folder stays until the person deletes it; a second
  run with the same version stops and names the existing folder.
  Check: `tests/trial-fixture.test.ts`.
- `docs/guides/releasing.md` has a section "Before a release PR: run the fixture"
  with the command and the checklist summary. AGENTS.md Commands table gets one
  row: `Fixture run | node scripts/trial/fixture.mjs | Before a release PR`.
  Check: `tests/trial-fixture.test.ts` greps both files.

## Test changes

- `tests/trial-fixture.test.ts` class 1: new file; acceptance bullets 1–5.

## Not covered

- Running an agent session inside the fixture: a person or a later agent does it
  from the checklist.
- Hosts other than Claude Code in the fixture.
- CI: the script is a local release step, not a workflow job.

## Implementation and verification scope

- New `scripts/trial/fixture.mjs` (Node built-ins only, no new dependency). Reuse
  the pack step style of `tests/package-acceptance.test.ts`.
- `docs/guides/releasing.md`, `AGENTS.md` (Commands table only; spec 01 owns the
  Rules).
- New `tests/trial-fixture.test.ts`; the test uses a temp dir and stubs the
  published install.
