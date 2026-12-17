# Releasing @adrianhall/oxlint-plugins

Releases use an explicit release PR followed by an annotated `vX.Y.Z` tag. Pushing the tag triggers [`.github/workflows/release.yml`](./.github/workflows/release.yml), which publishes to npmjs.org using npm Trusted Publishing (OIDC) with provenance — there is no long-lived `NPM_TOKEN`, local publish script, or committed `dist/`.

This document is written so either a human maintainer or a coding agent (when explicitly asked to cut a release) can execute every step deterministically.

## Agent execution rules

- **Never start a release unprompted.** Only prepare a release PR or push a release tag when the maintainer explicitly requests a release.
- **Never run `npm publish` or `pnpm publish` locally** during normal releases or recovery. Publishing is CI-only (the sole exception is the one-time initial package reservation described under [One-time setup](#one-time-setup) if npmjs.org requires the package to exist before configuring Trusted Publishing).
- **Never tag an unmerged PR head commit.** The release workflow requires the tagged commit to be contained in `origin/main`; always tag the release PR's merge commit on `origin/main`.
- **Stop at human gates.** Opening the release PR requires human review and merge; pushing the tag triggers `validate`, and then the `publish` job waits for manual approval of the `release-gate` deployment in GitHub Actions.

## Release process

### Standard release (`major`, `minor`, or `patch`)

1. **Determine the semver bump.** Review `## Next release` in [`CHANGELOG.md`](./CHANGELOG.md) to confirm all user-facing changes are recorded and pick `major`, `minor`, or `patch`. Prerelease and build metadata are not supported by this pipeline.
2. **Prepare the release PR from a clean, up-to-date `main` checkout:**

   ```sh
   git checkout main
   git pull --ff-only origin main
   node scripts/release.ts <major|minor|patch>
   ```

   `scripts/release.ts` validates repository state (on `main`, synced with `origin/main`, clean worktree, `gh` authenticated, non-empty `## Next release` notes, no colliding `release-vX.Y.Z` branch or `vX.Y.Z` tag), creates a dedicated `release-vX.Y.Z` worktree and branch, updates `package.json#version`, promotes `## Next release` in `CHANGELOG.md` to `## X.Y.Z` with a fresh empty `## Next release` above it, commits `Release vX.Y.Z`, pushes the branch, and opens the release PR. It carries no other code changes.

   If any precondition fails, the script exits non-zero before mutating the repository. Make the equivalent edits manually on a `release-vX.Y.Z` branch only if you intentionally need to deviate from the script.

3. **Review and merge the release PR.** Wait for the `ci-pass` status check to go green, review the version bump and release notes, and merge the PR into `main`. (Clean up the temporary worktree in `~/.worktrees/` afterward if desired.)
4. **Tag the merge commit on `origin/main` and push the tag:**

   ```sh
   git fetch origin main
   git log -n 5 --oneline origin/main
   git tag -a vX.Y.Z <release-pr-merge-sha> -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```

   The tag **must** be annotated (`git tag -a`) and named exactly `v` plus `package.json#version`.

5. **Approve the `release-gate` deployment.** Open the triggered **Release** workflow run in GitHub Actions. Wait for `validate` to pass, then approve the `release-gate` environment gate so the `publish` job runs.
6. **Confirm completion.** Verify the workflow finishes in order:
   1. `validate` — tag, version, ancestry, changelog, npm registry monotonicity, build, checks, and tests pass.
   2. `publish` — fresh `pnpm run build` followed by `npm publish --access public --provenance` (or exact-version confirmation on reruns).
   3. `github-release` — creates GitHub Release `vX.Y.Z` using that version's `CHANGELOG.md` section.

### Initial `v1.0.0` release

Because the initial repository setup already sets `package.json#version` to `1.0.0` and populates `## 1.0.0` in `CHANGELOG.md`, no version-bump PR is needed after the initial PR lands on `main`:

1. Complete [One-time setup](#one-time-setup) on npmjs.org and GitHub.
2. Confirm the initial commit/PR containing `package.json` (`"version": "1.0.0"`) and `CHANGELOG.md` (`## 1.0.0`) is merged on `origin/main` with green `ci-pass`.
3. Create and push the annotated `v1.0.0` tag pointing at that commit on `origin/main`, then approve `release-gate`.

## Pipeline guarantees

`.github/workflows/release.yml` runs for tags matching `v*.*.*`, then enforces strict stable semver (`vX.Y.Z`, no leading zeroes, prerelease, or build suffix). Before `release-gate` approval, `validate` verifies:

- the tag is an annotated git tag matching `v${package.json#version}`;
- `package.json#name` is `@adrianhall/oxlint-plugins`;
- the tagged commit is an ancestor of `origin/main`;
- `CHANGELOG.md` contains a non-empty `## X.Y.Z` section;
- no newer stable version is already published on npm;
- `pnpm install --frozen-lockfile`, `pnpm run build`, `pnpm run check`, and `pnpm run test` all pass.

After approval, `publish` checks out the tag fresh, runs `pnpm install --frozen-lockfile` and `pnpm run build`, re-checks the npm registry immediately before publishing, and publishes with OIDC provenance (`id-token: write`). The `release` concurrency group (`cancel-in-progress: false`) prevents concurrent releases from racing.

## Recovery and reruns

Rerun the failed **Release** workflow for the same tag after fixing a transient or external configuration issue. Never move, delete, or recreate a tag whose version was already published to npm.

- **npm succeeded, but `github-release` failed:** rerun the workflow. `publish` detects the exact published version on npm, skips duplicate `npm publish`, and `github-release` creates the missing GitHub Release.
- **A newer stable version was published in the meantime:** reruns of older tags are rejected to prevent stale releases.
- **Validation failed before publication:** inspect npm first with `npm view @adrianhall/oxlint-plugins@X.Y.Z version`. Only if npm returns 404 (not published) and no GitHub Release exists may you delete the bad tag (`git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z`), land a fix PR on `main`, and tag the new merge commit.

## One-time setup

Maintain these external settings so they stay aligned with `.github/workflows/release.yml`:

- **Bootstrap package on npmjs.org (first time only):** npmjs.org attaches Trusted Publisher rules in a package's settings page (`npmjs.com → Packages → @adrianhall/oxlint-plugins → Settings → Trusted publishing`). If npmjs.org requires the package to exist before configuring Trusted Publishing, publish an initial placeholder `0.0.1` once (or create the package per current npm docs), then immediately configure the Trusted Publisher below and restrict token publishing so `1.0.0` and all future versions publish exclusively via OIDC.
- **npm Trusted Publisher** for `@adrianhall/oxlint-plugins`:
  - Provider: GitHub Actions
  - Organization/user: `adrianhall`
  - Repository: `oxlint-plugins`
  - Workflow filename: `release.yml` (case-sensitive)
  - Environment name: `release-gate` (case-sensitive)
  - Note: a newly created Trusted Publisher configuration must complete its first publish within 2 days or npm expires it.
- **GitHub environment `release-gate`:** create the `release-gate` environment with required reviewer `adrianhall` and deployment branch/tag policy permitting `v*.*.*` tags.
- **`main` repository ruleset:** require pull requests and the `ci-pass` status check before merge, blocking direct pushes and force-pushes.
- **Tag protection ruleset (recommended):** protect `v*.*.*` tags so only maintainers can create, update, or delete release tags.

## Troubleshooting

- **No workflow run appears:** confirm the pushed tag matches `v*.*.*`, GitHub Actions is enabled, and `.github/workflows/release.yml` exists on the tagged commit.
- **`validate` rejects the tag:** verify the tag is annotated (`git cat-file -t refs/tags/vX.Y.Z` outputs `tag`), matches `v${package.json#version}`, has a non-empty `## X.Y.Z` section in `CHANGELOG.md`, and is an ancestor of `origin/main`.
- **`release-gate` is blocked or rejected:** verify the `release-gate` GitHub environment allows `v*.*.*` tags and has `adrianhall` as required reviewer.
- **npm OIDC authentication fails:** confirm the Trusted Publisher settings match `adrianhall`, `oxlint-plugins`, `release.yml`, and `release-gate` verbatim, and that the configuration has not expired. Do not add an `NPM_TOKEN` secret to the workflow.
