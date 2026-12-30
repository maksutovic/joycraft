# Production Map

> What's real, what's staging, what's safe to touch.

## Services

| Service | Environment | URL/Endpoint | Impact if Corrupted |
|---------|-------------|-------------|-------------------|
| npm registry (joycraft) | Production | https://www.npmjs.com/package/joycraft | Published package used by all users — bad publish requires emergency unpublish/patch. A new version can take minutes to appear after `npm publish` returns (over 7 minutes measured) |
| npm registry (joycraft `@beta`) | Pre-release | https://www.npmjs.com/package/joycraft | Pushing to branch `beta` publishes `X.Y.Z-beta.N` to the npm `beta` tag for external testers via `.github/workflows/publish.yml`; maintainer dogfooding happens locally first |
| GitHub repo | Production | https://github.com/maksutovic/joycraft | Public repo, PRs and issues visible to users |

## Secrets & Credentials

| Secret | Location | Notes |
|--------|----------|-------|
| npm OIDC | GitHub Actions | Trusted publishing via OIDC — no token to leak, but workflow file controls publish |
| GITHUB_TOKEN | GitHub Actions | Auto-provisioned, scoped to repo |

## Safe to Touch

- Feature branches (anything not main)
- `/tmp/test-project` and similar temp dirs for local testing
- Test fixtures in `tests/fixtures/`
- `docs/` directory (all documentation)

## NEVER Touch Without Explicit Approval

- `main` branch directly (always use PRs)
- `package.json` version field directly on `main` (agents update `package.json` version and release fields in explicit minor/major release PRs; CI auto-bump handles patch merges)
- `.github/workflows/publish.yml` (controls automated publishing)
- The suite runs in `publish.yml` for every main push that changes a product path since the last `v*` tag (a docs-only push skips it and publishes nothing): branch protection requires no status checks, so the PR's Test run and this run are the only guards before npm
