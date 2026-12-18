# @adrianhall/oxlint-plugins

Two opt-in [Oxlint JavaScript rules](https://oxc.rs/docs/guide/usage/linter/js-plugins.html) for Cloudflare applications. Use them in development and CI, not in Worker or browser bundles. They check source code, not deployed policy or runtime behavior.

**Documentation:** Read the canonical guides, per-rule references, FAQs, and contributing instructions at **[adrianhall.github.io/oxlint-plugins](https://adrianhall.github.io/oxlint-plugins/)** (plain Markdown pages are indexed at [`llms.txt`](https://adrianhall.github.io/oxlint-plugins/llms.txt) for coding agents).

## Install

Requires Node.js 24.11+ (on the 24.x line) or 26+, and Vite+ 1.8 or later. Vite+ is a peer dependency even when using standalone Oxlint; the plugin uses its rule API.

```sh
pnpm add -D vite-plus @adrianhall/oxlint-plugins
```

With **Vite+**, add the plugin to `vite.config.ts` and run `vp lint` or `vp check`:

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

With **standalone Oxlint**, add the same settings to `.oxlintrc.json` and run `oxlint`:

```json
{
  "jsPlugins": ["@adrianhall/oxlint-plugins"],
  "rules": {
    "cf/require-ai-gateway": "error",
    "cf/no-overprovisioned-access-policy": "error"
  }
}
```

## Rules

### `cf/require-ai-gateway`

Requires explicit AI Gateway configuration at supported call sites, regardless of the file path. It does not require `gateway.metadata` or restrict imports.

| Call | Required configuration |
| --- | --- |
| `env.AI.run(model, input, options)` | `options.gateway.id` |
| `env.AI.gateway(id)` | A gateway ID as the first argument |
| `createAI()` from `agents/models/ai-sdk` or `agents/models/pi-ai` | `id`, a string `gateway`, or `gateway.id` |
| `createWorkersAI()` from `workers-ai-provider` | `gateway.id` |
| `createAiGateway()` from `ai-gateway-provider` | A string `gateway` or a configured gateway binding |
| `new OpenAI()` from `openai` or `new Anthropic()` from `@anthropic-ai/sdk` | An AI Gateway `baseURL`, e.g. `https://gateway.ai.cloudflare.com/v1/account/gateway/compat` or one returned by `env.AI.gateway(id).getUrl()` |

The rule rejects missing IDs and values it can identify as `null`, `undefined`, or blank. It can resolve object literals, local constants, and simple same-file helpers. It accepts dynamic ID and URL expressions but cannot verify their values at runtime; validate environment configuration in application code. `@ai-sdk/*` providers are not checked.

For a deliberate exception, use an [Oxlint inline ignore comment](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html) on the reported line or immediately above it. Disable only this rule and leave a reason:

```ts
// oxlint-disable-next-line cf/require-ai-gateway -- Gateway does not support this input format.
await env.AI.run(model, input);
```

### `cf/no-overprovisioned-access-policy`

Inspects files that import `@alchemy.run/cloudflare` (or `@alchemy.run/cloudflare/access`) regardless of file path, checking `Access.Application` and `Access.Policy` definitions. It rejects `allow` policies whose `include` array contains `'everyone'` or `{ everyone: {} }`, and requires every `Access.Application` to specify a non-empty `allowedIdps` list with no blank or nullish entries unless all of its inline policies are explicitly `bypass`. This is a static check: it resolves object literals and local `const` bindings, but cannot verify identities or policies assembled dynamically at runtime.

## Scoping and excluding files

Neither rule filters by filename or skips test files automatically. Use Oxlint `overrides` under `lint` in `vite.config.ts` (or at the root of `.oxlintrc.json`) to scope rules to specific directories or turn them off for tests:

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

## Package exports

The root exports the combined plugin as `default` and `cfPlugin`, plus `requireAiGatewayRule` and `noOverprovisionedAccessPolicyRule`. For custom composition or testing, import `requireAiGatewayRule` from `@adrianhall/oxlint-plugins/require-ai-gateway` or `noOverprovisionedAccessPolicyRule` from `@adrianhall/oxlint-plugins/no-overprovisioned-access-policy`.

Originally extracted from `demos-v3`. See [AGENTS.md](./AGENTS.md) for development and [RELEASING.md](./RELEASING.md) for publishing. Licensed under [MIT](./LICENSE).
