---
title: Contributing
navTitle: Contributing
description: Issue-first pull request process, contribution policy, pinned toolchain, test and check commands, and changelog expectations for @adrianhall/oxlint-plugins.
section: Reference
order: 21
---

# Contributing

We welcome third-party pull requests from developers who actively use `@adrianhall/oxlint-plugins`.

## Contribution policy

- **Issue-first workflow:** Find or open a [GitHub issue](https://github.com/adrianhall/oxlint-plugins/issues) describing the problem or proposed rule before starting work. Link that issue in your pull request and explain how your change addresses it.
- **No standalone documentation PRs:** We do not accept documentation-only pull requests, including spelling and grammar fixes. Documentation updates belong in the same pull request as the functional change or new rule they describe.
- **No version bumps in ordinary PRs:** Do not modify `package.json#version` or already-released changelog entries. Releases follow the maintainer release workflow documented in the repository's `RELEASING.md`.

## Pinned toolchain and dependencies

- Use the Node.js version pinned in `.nvmrc` and the `pnpm` version declared in `package.json#packageManager`.
- Commit `pnpm-lock.yaml` and never introduce another package manager lockfile (`package-lock.json`, `yarn.lock`, `bun.lock`).
- Preserve the seven-day dependency age policy (`minimumReleaseAge: 10080`) in `pnpm-workspace.yaml`, and use stable dependencies with tilde (`~`) ranges for third-party development tools.
- Keep the published package free of regular runtime dependencies (`vite-plus` is supplied as a peer dependency).
- Keep lint, formatting, build, and test defaults in `vite.config.ts`; do not add standalone Oxlint, Oxfmt, or tsrs dev dependencies.

## Development workflow

Install dependencies with a frozen lockfile, then build, verify, and test locally:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm run test
```

What each command verifies:

- `pnpm run build`: Uses Vite+ Pack to generate ESM bundles (`.mjs`) and TypeScript declarations (`.d.mts`) in `dist/`. Never commit `dist/`, `dist-docs/`, `coverage/`, or `.tgz` tarballs.
- `pnpm run check`: Runs Vite+ formatting, type-aware Oxlint, TypeScript type checking, Markdown linting (`markdownlint-cli2`), and `npm pack --ignore-scripts --dry-run`. Use `pnpm run fix` for automatic fixes.
- `pnpm run test`: Rebuilds `dist/` via `pretest` and runs both Vitest projects (`tests/unit` and `tests/package`) with Istanbul coverage.

To build and validate this documentation site locally:

```sh
pnpm run docs:build
pnpm run docs:check
```

## Testing and documentation expectations

- **Rule tests:** Include both valid and invalid `RuleTester` cases in `tests/unit/` for any new or changed rule behavior. Test the public rule contract rather than AST helper internals, and keep all tests deterministic and offline.
- **Package tests:** Keep `tests/package/exports.test.ts` verifying built `dist/` exports, `package.json` entrypoints, and real `vp lint` plugin loading.
- **Documentation in the same PR:** Every functional change or new rule must update the documentation in the same pull request — including the rule's dedicated page under `docs/site/rules/`, the [Rules overview](./rules/index.md), [Quick start](./quick-start.md) or [FAQs](./faqs.md) if applicable, and `README.md`. Always document what a rule cannot verify statically.
- **Strict TypeScript and JSDoc:** Use strict TypeScript ESM, use Oxlint's AST rather than custom source parsers, never call live Cloudflare APIs, and document public symbols with JSDoc.

## Changelog expectations

Record user-facing changes (new rules, bug fixes, behavioral changes, or support-matrix updates) as concise bullets under `## Next release` in `CHANGELOG.md`.

## Code review and CI gate

All pull requests go through strict review, and the **`ci-pass`** status check must pass before merge. `ci-pass` aggregates:

- `check` (formatting, type-aware lint, type checking, Markdown lint, and package dry-run)
- `test` (unit and package Vitest suites with coverage)
- `check-docs` (documentation build plus internal, base-path, anchor, asset, Markdown counterpart, `llms.txt`, sitemap, and external link validation)
