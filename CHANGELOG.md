# Changelog

## Next release

- Publish an agent-ready GitHub Pages documentation site (`https://adrianhall.github.io/oxlint-plugins/`) with Quick start, per-rule guides, FAQs, Contributing docs, equivalent plain Markdown URLs, `llms.txt`, and `sitemap.xml`, validated in CI and deployed automatically on release.

## 1.0.1

- Simplify the GitHub release workflow by moving validation and publishing logic into tested scripts. No changes to the plugin or its rules.

## 1.0.0

- Initial release of `@adrianhall/oxlint-plugins`: the `cf` Oxlint plugin, published as ESM with TypeScript declarations.
- `cf/require-ai-gateway` requires explicit AI Gateway configuration at Workers AI (`AI.run()`, `AI.gateway()`) and supported SDK call sites (`createAI`, `createWorkersAI`, `createAiGateway`, and OpenAI/Anthropic `baseURL`). Missing, blank, `null`, or `undefined` gateway IDs are rejected. `@ai-sdk/*` providers are not checked.
- `cf/no-overprovisioned-access-policy` inspects `@alchemy.run/cloudflare` Access resources, rejecting `include: ['everyone']` on `allow` policies and requiring a non-empty `allowedIdps` list without blank or nullish entries unless every inline policy is `bypass`.
- Both rules leave file scoping and test-file exclusions to Oxlint configuration overrides, and suppressions use Oxlint's native disable directives.
- Exports the combined plugin as `default` and `cfPlugin`, plus `requireAiGatewayRule` and `noOverprovisionedAccessPolicyRule` from the root and from package subpaths.
