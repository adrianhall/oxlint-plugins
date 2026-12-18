---
title: FAQs
navTitle: FAQs
description: Common setup, rule scoping, inline exception, peer dependency, and static analysis questions for @adrianhall/oxlint-plugins.
section: Reference
order: 20
---

# Frequently asked questions

Answers to common setup, configuration, and troubleshooting questions when using `@adrianhall/oxlint-plugins`.

## Rule scoping and excluding files

### Why are rules firing on my test files?

Neither `cf/require-ai-gateway` nor `cf/no-overprovisioned-access-policy` filters by file path or skips tests automatically. Keeping path matching out of the rules ensures consistent behavior and avoids surprising silent skips when projects use custom folder layouts.

Use Oxlint `overrides` in `vite.config.ts` to scope rules or turn them off in tests:

```ts
import { defineConfig } from 'vite-plus';

export default defineConfig({
  lint: {
    jsPlugins: ['@adrianhall/oxlint-plugins'],
    rules: {
      'cf/require-ai-gateway': 'error',
      'cf/no-overprovisioned-access-policy': 'error'
    },
    overrides: [
      {
        files: [
          '**/tests/**',
          '**/*.test.{js,jsx,ts,tsx}',
          '**/*.spec.{js,jsx,ts,tsx}'
        ],
        rules: {
          'cf/require-ai-gateway': 'off',
          'cf/no-overprovisioned-access-policy': 'off'
        }
      }
    ]
  }
});
```

With standalone Oxlint, place the same `overrides` array at the root of `.oxlintrc.json`.

### How do I run a rule only on infrastructure or Worker directories?

Set the rule to `'off'` at the top level and enable it inside an `overrides` block matching your target globs (for example `src/worker/**` or `infra/**`).

## Intentional exceptions

### How do I suppress a rule for one specific call site?

Use an [Oxlint inline ignore comment](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html) on the reported line or immediately above it, scoped to the single rule with a reason:

```ts
// oxlint-disable-next-line cf/require-ai-gateway -- Direct call required for streaming binary input.
await env.AI.run(model, input);
```

Run `vp lint --report-unused-disable-directives` (or `oxlint --report-unused-disable-directives`) in CI so stale suppressions are caught if the code is later fixed.

## Setup and dependencies

### Why do I need `vite-plus` installed if I run standalone Oxlint?

`@adrianhall/oxlint-plugins` defines its plugin and rules using the `vite-plus/lint/plugins` API and declares `vite-plus` (`>=1.8.0`) as a peer dependency. Keep `vite-plus` in `devDependencies` even when invoking `oxlint` directly.

### Should I import this package in Worker or browser code?

No. `@adrianhall/oxlint-plugins` is a development and CI linter plugin only. Do not import it into Cloudflare Worker handlers, Durable Objects, or client-side bundles.

### Can I import a single rule for a custom plugin or unit test?

Yes. The package exports individual rules both from the root (`requireAiGatewayRule`, `noOverprovisionedAccessPolicyRule`) and from dedicated subpaths:

- `@adrianhall/oxlint-plugins/require-ai-gateway`
- `@adrianhall/oxlint-plugins/no-overprovisioned-access-policy`

## Limits of static analysis

### Do these rules check my deployed Cloudflare account or Wrangler configuration?

No. All rules run strictly offline against the Oxlint AST. They cannot verify whether an AI Gateway ID exists in Cloudflare, whether an environment variable is populated at runtime, or whether deployed Cloudflare Access policies match your source code. Pair these lint checks with startup validation and deployment-time reviews.

### Why does `cf/require-ai-gateway` not check `@ai-sdk/*` providers?

`@ai-sdk/*` providers do not share a single uniform Cloudflare AI Gateway configuration surface that the rule can verify without high false-positive rates. See [`cf/require-ai-gateway`](./rules/require-ai-gateway.md#supported-call-sites) for the exact list of supported APIs.

### Where can agents fetch raw Markdown documentation?

Every documentation page has a plain Markdown counterpart linked from its header, footer, and `<link rel="alternate" type="text/markdown">` tag. Start at [`llms.txt`](./llms.txt) for the complete index.
