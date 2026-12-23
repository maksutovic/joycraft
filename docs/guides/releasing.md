# Automatic npm releases

Updated: 2026-11-21.

Every push to `main` starts `.github/workflows/publish.yml`. Merging the product
PR is the release authorization; there is no second release PR to approve.
The workflow uses npm Trusted Publishing through GitHub OIDC. No separate npm
promotion token or GitHub environment approval is required by the workflow.

## Every release sets its own notes

For a deliberate minor or major release, set `package.json` `version`,
`joycraft.release` and `joycraft.summary` together, plus `releaseVersion` in
`src/joycraft-release.json` and a matching `## <version> — ` section in
`CHANGELOG.md`.

For a normal feature or fix PR that leaves `package.json` at the previous
version and puts its notes under `## Unreleased — <Title>` in `CHANGELOG.md`,
`scripts/automatic-release.mjs` (via `prepareReleaseFiles`) advances the patch
version in the runner, promotes `## Unreleased — ` to `## <version> — `, and
sets `joycraft.release` and a one-line `joycraft.summary` from that section (or
a maintenance summary when there is no `Unreleased` entry). That keeps
`tests/public-docs.test.ts` green on both the PR and the publish run without
forcing feature PRs to pick a version number ahead of merge.

## Before a release PR: run the fixture

This repository runs the newest published release, never the branch build
(decision log 2026-11-29). The branch's rules get their first real use in a
throwaway fixture instead:

```bash
node scripts/trial/fixture.mjs
```

It builds and packs the branch and makes `joycraft-fixture-<version>/` in the
temp folder with two Git projects on a tiny sample app: `fresh/` (the branch
installed with `init`) and `upgrade/` (the published release, then updated to the
branch). It prints a checklist: one small job in `fresh/`, one short feature in
`upgrade/`, check each new rule from the release notes, note problems in the
brief, then delete the folder. A second run for the same version stops and names
the folder. It needs the network for `npx joycraft@latest`.

## Before a release that changes entry-file text

- Read the Claude Code memory docs and the Codex `AGENTS.md` docs again. When they
  changed, change Joycraft's managed block or an entry check to match.

## A push that changes no product file publishes nothing

The `gate` job runs `node scripts/release-preparation.mjs publish-gate`. It compares
the pushed commit with the newest `v*` release tag in its history and publishes only
when a product path (`isProductPath`: `src/`, `payload/`, `scripts/`, `package.json`,
the lockfile and the build configs) differs. Otherwise `pack`, `compatibility` and
`publish` are skipped and the run ends green: a docs-only merge needs no release
fields. The comparison is with the last release, not the previous push, so a product
change whose publish failed still publishes on the next merge. With no release tag,
and for a `workflow_dispatch` retry, the gate always publishes. Before this gate,
docs-only merges (PRs #107, #109, #110) ran `pack` with stale release fields and
failed `[AC:release-fields]`.

## Betas

A push to the `beta` branch publishes a beta through the same workflow:

```bash
git push origin <branch>:beta
```

When Git refuses the push, the branch lacks the last beta's commits: merge
`origin/beta` into it first.

- The version comes from `package.json` and npm: 2.0.0 gives `2.0.0-beta.1`, then
  `-beta.2`. `package.json` keeps `2.0.0`; the runner sets the beta version. When npm
  already has that stable version, the run stops.
- The version decides the npm tag. A version with `-beta.` goes to `beta`, so
  `npx joycraft@latest` never gives a beta. The GitHub release is a prerelease.
- The tests run on the source before the beta version is set, because they pin messages
  of the source version. The release gates, the consumer check and the compatibility
  matrix run on the packed beta.
- A beta installs one more skill, `joycraft-beta`, and `.joycraft/runtime/beta.mjs`. A
  stable version leaves them out, so the first stable update removes them. The word cap
  for that skill is its own, in `tests/payload-guard.test.ts`.
- `.joycraft/installation.json` records the version before the beta, so
  `npx joycraft@beta beta leave .` works in every clone. When a version adds a setting
  that an older one stops on, add it to `NEW_SECTIONS` in `src/beta.ts`.
- The release to `main` publishes the stable version. The publish gate does not count
  beta tags there.

To see how the betas do on this machine: `npx joycraft@beta beta status`, and
`npx joycraft@beta beta report` for all problem notes. Nothing is sent.

## What runs automatically

1. Check out the exact event commit and verify it belongs to `main`. Stop here,
   green, when the gate finds no product change since the last release tag.
2. Read published npm versions and select an unused version. A deliberate higher
   source version is preserved; otherwise advance the highest published patch.
3. Prepare package and release-descriptor versions in the runner, build, test,
   typecheck, and pack one retained tarball with source SHA and integrity.
4. Verify fresh installation and previous-version update against that tarball,
   then run the required packaged compatibility matrix across all configured
   operating systems, Node runtimes, project stacks, and harnesses.
5. Validate the complete matrix report against the same SHA, version, and
   integrity. Publish that exact tarball to npm `latest` using OIDC. Verify registry
   visibility before creating the GitHub release targeting the reviewed source commit.

The release metadata is generated during CI; the workflow does not push version
commits back to `main`. npm and the retained release manifest record the shipped
version. The source `package.json` version can therefore lag npm until a deliberate
version change. Builds embed the prepared version in both the package and descriptor.

Publication is serialized and active runs are not cancelled. Registry lookup
failures stop version selection. Existing versions are never overwritten: a retry
must match the retained integrity. Failed package checks prevent publication.

## Recovery

After packing, the tarball and integrity manifest are retained for 90 days.
When only publication or GitHub release creation fails, re-run failed jobs to reuse
the retained artifact and the successful compatibility report. The publish job
downloads reports from the same run and selects the newest producer attempt.
It validates the complete report against the retained SHA, version, integrity,
and current required checks. An invalid newer report cannot fall back to an older success.

For a failure inside the compatibility matrix, re-run all jobs so every matrix
cell produces a report for the new attempt. For an explicit retry, dispatch
`publish.yml` with the original `release_sha`, exact `version`, `artifact_run_id`,
and optional artifact name. A missing or inconsistent artifact fails closed;
manual retry does not rebuild a different package under the original identity.

If failure occurred before an artifact was retained, diagnose that build first;
an artifact-based retry cannot recover nonexistent bytes. A subsequent reviewed
fix merged to main starts a fresh automatic release.

If npm accepted the tarball but the job failed afterward, a retry verifies the
registry integrity and skips republishing. Publication verification polls exact-version
metadata for up to 20 minutes, with online revalidation. The first interval is five
seconds; each next one is 1.5 times longer, up to 30 seconds. Each read is limited to
30 seconds or the remaining deadline, whichever is shorter. The logs record the
elapsed time, expected and observed `latest` values and integrity status.

`npm publish` returns before the registry lists the new version. The registry's
`time` field recorded 1.5.0 and 1.5.2 7 min 11 s after `npm publish` printed
`+ joycraft@<version>`, and 1.5.1 after 2 min 8 s. Until then `npm view` answers
E404 "No match found for version", from every read path. The old five-minute deadline
failed the 1.5.0 and 1.5.2 runs although both releases were fine.
Only matching package identity, integrity, and `latest` permit GitHub release creation.
Identity mismatches and unsupported tags stop verification immediately.
If another release has advanced `latest`,
inspect the registry rather than moving the tag backward.

Deadline expiry means verification is incomplete. It does not mean npm rejected
the publication. Run `npm view joycraft@<version> version dist.integrity dist-tags.latest --prefer-online`.
When it shows the version, re-run the failed publish job: it skips the publish
and creates the GitHub release. If you re-run before the registry shows the version,
the job tries `npm publish` again with the same tarball. npm never replaces a
published version, so expect that attempt to fail; wait and re-run again.
Reruns use the original commit's workflow and helpers. These retry fixes apply to
runs started from the commit that contains them; older failed runs need all jobs rerun.

The older preparation and candidate-promotion helpers remain tested utilities;
they are not on the automatic production path. Post-publication cold/warmed
registry-cache readiness is no longer a promotion gate. Fresh install/update and
packaged compatibility checks run before the single OIDC publish to `latest`.
The post-publication metadata check confirms identity and visibility. It does not
replace those consumer tests with another package installation.

### Previous-version update fixture

The update check installs the current npm `latest` into an empty consumer project
with plain `init . --yes`, then runs the candidate's
`update . --migrate --archive-custom --yes --major` on it: the fixture gives the yes that
a major version needs. The consumer holds only files the
previous package generated, so archiving custom files changes nothing a user wrote.
Real projects keep the default ownership-conflict check and need a person's review
before an edited Joycraft file is replaced.
