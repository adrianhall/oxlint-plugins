# Working on @adrianhall/oxlint-plugins

This repository owns opt-in Oxlint rules focused on ensuring anti-patterns are not used when developing for Cloudflare. The npm package name is `@adrianhall/oxlint-plugins`; the Oxlint rule namespace is `cf`. Keep the plugin usable in both demos and ordinary applications. [README.md](./README.md) defines the consumer-facing contract, [CONTRIBUTING.md](./CONTRIBUTING.md) covers the PR process, and [RELEASING.md](./RELEASING.md) defines the release procedure.

## Development

Use the Node version in `.nvmrc` and the pnpm version in `package.json`. Commit `pnpm-lock.yaml` and do not introduce another lockfile. Keep the seven-day dependency age policy in `pnpm-workspace.yaml`; use stable dependencies and tilde ranges for third-party development tools.

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm run check
pnpm run test
```

- `pnpm run build` uses Vite+ Pack to generate ESM and declarations in `dist/`. Do not commit `dist/`, `dist-docs/`, coverage output, or npm tarballs.
- `pnpm run check` runs Vite+ formatting, type-aware lint, type checking, Markdown lint, and `npm pack --ignore-scripts --dry-run`. Use `pnpm run fix` for automatic fixes.
- `pnpm run test` builds `dist/` first (`pretest`) and runs both Vitest projects (`tests/unit` and `tests/package`) with Istanbul coverage. Include valid and invalid `RuleTester` cases for changed rule behavior, and keep `tests/package/exports.test.ts` verifying built `dist/` exports and real `vp lint` plugin loading. Test the public seam, not visitor internals, and keep tests offline.
- `pnpm run docs:build` and `pnpm run docs:check` generate the GitHub Pages site (HTML, plain Markdown URLs, `llms.txt`, and `sitemap.xml`) from `docs/site/` into `dist-docs/` and validate internal routes, anchors, assets, Markdown counterparts, base-path links, and external links. Use HTTP(S) or relative links in the site; `mailto:` and `tel:` are allowed but are not probed. Update `docs/site/` and `README.md` in the same PR as any functional change or new rule.
- Use strict TypeScript ESM and document public symbols with JSDoc. Put lint, formatting, build, and test defaults in `vite.config.ts`; do not add standalone Oxlint, Oxfmt, or tsrs development dependencies.

## Package boundaries

- `src/index.ts` is the combined plugin and public barrel; `src/rules/` contains individual rules and `src/lib/` contains their helpers. Keep the existing rule names, exports, option defaults, and diagnostic IDs stable unless making an intentional compatibility change.
- Use Oxlint's AST rather than custom source parsers. Keep rules deterministic and do not call live Cloudflare APIs. Document what the rules cannot verify.
- The published package has no regular runtime dependencies; Vite+ supplies the plugin API as a peer. Test changes to package exports or build configuration against the packed package.
- Ordinary PRs do not change `package.json`'s version. Add user-facing changes under `## Next release` in `CHANGELOG.md`. When explicitly asked to cut a release, follow [RELEASING.md](./RELEASING.md) (which uses `node scripts/release.ts <major|minor|patch>` for subsequent releases); stop before tagging or publishing unless the maintainer explicitly requests it.
