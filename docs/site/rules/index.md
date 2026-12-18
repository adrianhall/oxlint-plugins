---
title: Rules
navTitle: Rules overview
description: Overview of all public cf/* Oxlint rules exported by @adrianhall/oxlint-plugins and their design principles.
section: Rules
order: 10
---

# Rules

All rules in `@adrianhall/oxlint-plugins` are opt-in and registered under the `cf` namespace. No rule runs unless you explicitly enable it in your Vite+ or Oxlint configuration.

## Public rule catalog

| Rule | Subpath export | Summary |
| --- | --- | --- |
| [`cf/require-ai-gateway`](./require-ai-gateway.md) | `@adrianhall/oxlint-plugins/require-ai-gateway` | Requires explicit AI Gateway configuration on Workers AI (`AI.run()`, `AI.gateway()`) and supported SDK call sites. |
| [`cf/no-overprovisioned-access-policy`](./no-overprovisioned-access-policy.md) | `@adrianhall/oxlint-plugins/no-overprovisioned-access-policy` | Rejects `include: ['everyone']` on Cloudflare Access `allow` policies and requires non-empty `allowedIdps` on authenticated `@alchemy.run/cloudflare` applications. |

## Shared design principles

- **Deterministic static analysis:** Rules inspect the Oxlint AST only. They do not read environment files, inspect Wrangler deployment state, or call Cloudflare APIs.
- **No hidden path filtering:** Rules inspect all linted files regardless of directory or filename. Use Oxlint `overrides` to scope rules or exclude tests.
- **Native Oxlint suppressions:** Intentional exceptions use standard [Oxlint inline ignore comments](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html) rather than custom rule options.
- **Zero options:** Both current rules take no rule-specific options (`schema: []`), keeping configuration predictable across repositories.

See [Quick start](../quick-start.md) to enable these rules, or read the [FAQs](../faqs.md) for scoping and troubleshooting tips.
