# Repository setup for @adrianhall/oxlint-plugins

Complete these one-time steps when creating a new repository from this project, or when rebuilding the publishing pipeline. They are ordered so that every dependency exists before the step that needs it. [RELEASING.md](../RELEASING.md) covers ongoing releases and assumes this setup is already in place.

Steps 1–4 can be done at any time. Steps 5–7 must run in order, and step 6 must finish within two days of step 5.

## Prerequisites

- npm account with permission to create packages in the `@adrianhall` scope, with two-factor authentication enabled.
- npm CLI 11.5.1 or later on Node.js 22.14 or later for Trusted Publishing support.
- GitHub repository admin access.
- `gh` CLI authenticated locally.

## Step 1: Protect `main`

Create a branch ruleset so every change, including release metadata, lands through a reviewed pull request with passing CI.

1. Open **Settings → Rules → Rulesets → New ruleset → New branch ruleset**.
2. Name it `Protect main` and set **Enforcement status** to **Active**.
3. Under **Target branches**, choose **Include default branch**.
4. Leave the **Bypass list** empty so the rules apply to maintainers too.
5. Enable **Require a pull request before merging**. Set **Required approvals** to `0` for a single maintainer, or `1` to require an independent reviewer.
6. Enable **Require status checks to pass** and add **`ci-pass`** from GitHub Actions. The check only appears in the list after the [CI workflow](../.github/workflows/ci.yml) has run once; `ci-pass` already depends on the `check`, `test`, and `check-docs` jobs, so do not add those separately.
7. Enable **Block force pushes** and **Restrict deletions**. Leave **Restrict updates** off; it would block normal merges.
8. Save the ruleset.

## Step 2: Protect release tags

Create a tag ruleset so only maintainers can create, move, or delete release tags.

1. Open **Settings → Rules → Rulesets → New ruleset → New tag ruleset**.
2. Name it `Protect release tags` and set **Enforcement status** to **Active**.
3. Under **Target tags**, select **Include by pattern** and enter **`v*.*.*`**. GitHub uses `fnmatch` syntax, so this is the closest match to stable `vX.Y.Z` tags; [the release workflow](../.github/workflows/release.yml) separately rejects anything that is not strict stable semver.
4. Under **Bypass list**, add **Repository admin** with **Always allow**. Add the **Maintain** role only if other maintainers should manage tags.
5. Enable **Restrict creations**, **Restrict updates**, and **Restrict deletions**.
6. Save the ruleset.

## Step 3: Create the `release-gate` environment

The release workflow and the npm Trusted Publisher both bind to this exact environment name, so it must exist before either can succeed.

1. Open **Settings → Environments → New environment**.
2. Enter **`release-gate`** (case-sensitive) and select **Configure environment**.
3. Under **Deployment protection rules**, enable **Required reviewers**, add **`adrianhall`**, and save.
4. Under **Deployment branches and tags**, select **Selected branches and tags**, add a **Tag** rule for **`v*.*.*`**, and save.
5. Leave **Environment secrets** empty. Do not add an `NPM_TOKEN`; publishing uses OIDC.

## Step 4: Enable GitHub Pages for release deployments

The [release workflow](../.github/workflows/release.yml) builds and publishes the documentation site to GitHub Pages automatically after npm publish and GitHub Release creation succeed. Complete this one-time setup before running a release so the `deploy-docs` job can deploy from `v*.*.*` tags:

1. Open **Settings → Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Open **Settings → Environments → `github-pages`** (created automatically when GitHub Actions Pages is enabled).
4. Under **Deployment branches and tags**, add a **Tag** rule for **`v*.*.*`** so release tags are allowed to deploy to `github-pages` (by default GitHub only permits the `main` branch).
5. Save the environment settings.

### First Pages deployment without an npm release

While the temporary **Publish docs** workflow is available, allow the `main` branch in the `github-pages` environment. After the workflow lands on `main`, open **Actions → Publish docs → Run workflow**, select `main`, and start the run. It builds, validates, and deploys only the site. Once the site is live, remove the temporary workflow in a follow-up pull request. Keep the release tag rule for future Pages deployments.

## Step 5: Bootstrap the package on npmjs.org

npm only exposes Trusted Publisher settings for packages that already exist, so publish a throwaway placeholder first. Never publish the real release version locally; the first real version must come from CI.

```sh
mkdir -p "$TMPDIR/bootstrap-oxlint-plugins"
cd "$TMPDIR/bootstrap-oxlint-plugins"
cat <<'EOF' > package.json
{
  "name": "@adrianhall/oxlint-plugins",
  "version": "0.0.1",
  "description": "Bootstrap placeholder for npm Trusted Publishing",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/adrianhall/oxlint-plugins.git"
  }
}
EOF
npm publish --access public --tag bootstrap
```

Approve the browser-based two-factor prompt when the CLI asks. Use `--tag bootstrap` so the placeholder does not become `latest`; npm still records `latest` at `0.0.1` for a brand-new package until the first real release replaces it. Delete the temporary directory afterward.

If npm returns `E404` for the `PUT`, the authenticated account cannot create packages in the `@adrianhall` scope. Confirm the account with `npm whoami`, check its role in the npm organization, and ask an organization owner to grant publishing rights before retrying.

## Step 6: Configure the npm Trusted Publisher

Do this only when you are ready to release: a new Trusted Publisher configuration expires unless it completes its first successful publish within two days.

1. Open **npmjs.com → Packages → `@adrianhall/oxlint-plugins` → Settings → Trusted publishing → Add trusted publisher**.
2. Select **GitHub Actions** and enter:

   | Field | Value |
   | --- | --- |
   | Organization or user | `adrianhall` |
   | Repository | `oxlint-plugins` |
   | Workflow filename | `release.yml` |
   | Environment name | `release-gate` |
   | Allowed actions | Enable `npm publish`; leave `npm dist-tag` disabled |

   Every value is case-sensitive and must match `.github/workflows/release.yml` verbatim. npm does not validate the connection when you save it, so mistakes only surface on the first publish.

3. Under **Publishing access**, select **Require two-factor authentication and disallow tokens** so future releases can only publish through OIDC.
4. Optionally grant the `developers` team package access to match other `@adrianhall` packages.

## Step 7: Publish the first release

The first release validates the Trusted Publisher connection and replaces the placeholder as `latest`.

1. Confirm the release commit is merged on `origin/main` with a green `ci-pass` check, and that `package.json#version` matches the `## X.Y.Z` entry in [CHANGELOG.md](../CHANGELOG.md).
2. Create and push an annotated tag at that commit:

   ```sh
   git fetch origin main
   git log -n 5 --oneline origin/main
   git tag -a vX.Y.Z <merge-sha> -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```

3. Approve the `release-gate` deployment in the triggered **Release** workflow run.
4. Confirm the workflow completes `validate`, then `publish`, then `github-release`, then `deploy-docs`.

For every later release, follow [RELEASING.md](../RELEASING.md).

## Step 8: Post-release hardening

- Confirm the published version reports **GitHub Actions** as its publisher and shows a provenance attestation: `npm view @adrianhall/oxlint-plugins@X.Y.Z dist.attestations`.
- Deprecate the placeholder: `npm deprecate @adrianhall/oxlint-plugins@0.0.1 "Bootstrap placeholder; use 1.0.0 or later"`.
- Verify token publishing is still disallowed in the package's **Publishing access** settings.

## Optional: repository security settings

These settings are not required by the release pipeline but are recommended:

- **Dependency graph** and **Dependabot alerts** — enable so vulnerability reports arrive automatically.
- **Dependabot security updates** — enable; version updates are already configured in [`.github/dependabot.yml`](../.github/dependabot.yml) with a seven-day cooldown that mirrors `minimumReleaseAge` in `pnpm-workspace.yaml`.
- **Secret scanning** and **Push protection** — enable to block accidental credential pushes.
- **CodeQL default setup** — enable, then add **Require code scanning results** to the `Protect main` ruleset only after the first scan on `main` completes.
