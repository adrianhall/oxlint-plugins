---
title: Quick start
navTitle: Quick start
description: Install @adrianhall/oxlint-plugins and its Vite+ peer, enable cf rules in Vite+ or standalone Oxlint, and run the linter.
section: Getting started
order: 2
---

# Quick start

Install `@adrianhall/oxlint-plugins` as a development dependency, register the plugin in Vite+ or standalone Oxlint, and enable the `cf` rules you want to enforce.

## Requirements

- **Node.js:** `24.11+` (on the 24.x line) or `26+`
- **Vite+:** `1.8.0` or later (`vite-plus` is a peer dependency even when running standalone Oxlint, because the plugin uses its rule definition API)

## Install

Using `pnpm`:

```sh
pnpm add -D vite-plus @adrianhall/oxlint-plugins
```

Using `npm`:

```sh
npm install --save-dev vite-plus @adrianhall/oxlint-plugins
```

## Configure with Vite+

Add `@adrianhall/oxlint-plugins` to `lint.jsPlugins` in `vite.config.ts` and opt in to the rules under `lint.rules`:

```ts
import { defineConfig } from 'vite-plus';

export default defineConfig({
  lint: {
    jsPlugins: ['@adrianhall/oxlint-plugins'],
    rules: {
      'cf/require-ai-gateway': 'error',
      'cf/no-overprovisioned-access-policy': 'error'
    }
  }
});
```

Run the linter with Vite+:

```sh
pnpm exec vp lint
```

Or run Vite+'s combined formatting, linting, and type-checking command:

```sh
pnpm exec vp check
```

## Configure with standalone Oxlint

Add the same `jsPlugins` and `rules` entries to `.oxlintrc.json` (keeping `vite-plus` installed as a peer dependency):

```json
{
  "jsPlugins": ["@adrianhall/oxlint-plugins"],
  "rules": {
    "cf/require-ai-gateway": "error",
    "cf/no-overprovisioned-access-policy": "error"
  }
}
```

Run standalone Oxlint:

```sh
pnpm exec oxlint
```

## Scoping rules and excluding tests

Neither rule filters by file path or skips test files automatically. Use Oxlint `overrides` to disable rules in test suites or restrict them to specific directories:

```json
{
  "overrides": [
    {
      "files": [
        "**/tests/**",
        "**/*.test.{js,jsx,ts,tsx}",
        "**/*.spec.{js,jsx,ts,tsx}"
      ],
      "rules": {
        "cf/require-ai-gateway": "off",
        "cf/no-overprovisioned-access-policy": "off"
      }
    }
  ]
}
```

See the [FAQs](./faqs.md#rule-scoping-and-excluding-files) for Vite+ `overrides` examples and inline suppression guidance.

## Package exports

The package root (`@adrianhall/oxlint-plugins`) exports:

- `default` and `cfPlugin`: the combined Oxlint plugin under the `cf` namespace.
- `requireAiGatewayRule`: the [`cf/require-ai-gateway`](./rules/require-ai-gateway.md) rule.
- `noOverprovisionedAccessPolicyRule`: the [`cf/no-overprovisioned-access-policy`](./rules/no-overprovisioned-access-policy.md) rule.

For custom plugin composition or unit testing, you can also import individual rules from subpath exports:

- `@adrianhall/oxlint-plugins/require-ai-gateway`
- `@adrianhall/oxlint-plugins/no-overprovisioned-access-policy`

## Next steps

- Review the [Rules overview](./rules/index.md) for detailed behavior and examples.
- Check the [FAQs](./faqs.md) for common configuration and suppression patterns.
