# Contributing to @adrianhall/oxlint-plugins

We welcome third-party contributions via pull requests. We only accept pull requests from developers who use the plugins.

We do not accept documentation pull requests, including spelling and grammar corrections.

## Before opening a pull request

- Find or open a [GitHub issue](https://github.com/adrianhall/oxlint-plugins/issues) describing the problem before starting work. Link that issue in your pull request and explain how your change addresses it.
- Follow the development and testing guidance in [AGENTS.md](./AGENTS.md). Run `pnpm run build`, `pnpm run check`, `pnpm run test`, `pnpm run docs:build`, and `pnpm run docs:check` before submitting.
- Update the documentation site (`docs/site/`) and [README.md](./README.md) in the same pull request as any functional change or new rule.
- Record user-facing changes under `## Next release` in [CHANGELOG.md](./CHANGELOG.md).

## Code review

All code goes through strict review, and the `ci-pass` status check must pass before a pull request can be merged. We try to work with contributors to address review feedback before rejecting a pull request, but we will reject changes that do not meet the project's quality bar.
