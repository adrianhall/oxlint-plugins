---
title: cf/require-ai-gateway
navTitle: cf/require-ai-gateway
description: Configuration, supported call sites, valid and invalid examples, and static analysis limits for the cf/require-ai-gateway Oxlint rule.
section: Rules
order: 11
---

# `cf/require-ai-gateway`

Requires explicit Cloudflare AI Gateway configuration at recognized Workers AI and SDK call sites, regardless of file path. Routing model traffic through AI Gateway gives you centralized observability, rate limiting, caching, and cost control.

This rule does not require `gateway.metadata` and does not restrict which packages you import.

## Configuration

Enable the rule in `vite.config.ts`:

```ts
import { defineConfig } from 'vite-plus';

export default defineConfig({
  lint: {
    jsPlugins: ['@adrianhall/oxlint-plugins'],
    rules: {
      'cf/require-ai-gateway': 'error'
    }
  }
});
```

Or in `.oxlintrc.json`:

```json
{
  "jsPlugins": ["@adrianhall/oxlint-plugins"],
  "rules": {
    "cf/require-ai-gateway": "error"
  }
}
```

## Supported call sites

| Call | Required configuration |
| --- | --- |
| `env.AI.run(model, input, options)` | Third argument with `gateway: { id }` |
| `env.AI.gateway(id)` | Non-blank gateway ID as the first argument |
| `createAI()` from `agents/models/ai-sdk` or `agents/models/pi-ai` | `id`, a string `gateway`, or `gateway.id` |
| `createWorkersAI()` from `workers-ai-provider` | `gateway.id` |
| `createAiGateway()` from `ai-gateway-provider` | A string `gateway` or a configured `binding` (nested `AI.gateway()` calls are checked separately) |
| `new OpenAI()` from `openai` or `new Anthropic()` from `@anthropic-ai/sdk` | An AI Gateway `baseURL` on `https://gateway.ai.cloudflare.com/v1/<account>/<gateway>/...`, or a dynamic URL such as `env.AI.gateway(id).getUrl()` |

The rule rejects missing gateway IDs and values it can statically identify as `null`, `undefined`, or blank whitespace. It resolves object literals, local `const` bindings, and simple same-file helper returns.

## Invalid examples

```ts
// Missing third options argument with gateway.id
await env.AI.run('@cf/meta/llama-3.1-8b-instruct', { prompt: 'Hello' });

// Blank gateway ID
env.AI.gateway('   ');

// Missing gateway.id in createWorkersAI()
import { createWorkersAI } from 'workers-ai-provider';
const workersai = createWorkersAI({ binding: env.AI });

// Missing gateway or binding in createAiGateway()
import { createAiGateway } from 'ai-gateway-provider';
const gateway = createAiGateway({ accountId: env.CF_ACCOUNT_ID });

// Direct OpenAI client without an AI Gateway baseURL
import OpenAI from 'openai';
const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });

// Non-gateway static baseURL on Anthropic client
import Anthropic from '@anthropic-ai/sdk';
const anthropic = new Anthropic({
  apiKey: env.ANTHROPIC_API_KEY,
  baseURL: 'https://api.anthropic.com'
});
```

## Valid examples

```ts
// Explicit gateway.id on env.AI.run()
await env.AI.run(
  '@cf/meta/llama-3.1-8b-instruct',
  { prompt: 'Hello' },
  { gateway: { id: 'my-gateway' } }
);

// Dynamic gateway ID expression from environment
const gatewayId = env.AI_GATEWAY_ID;
const gatewayBinding = env.AI.gateway(gatewayId);

// Agents SDK createAI() with gateway.id
import { createAI } from 'agents/models/ai-sdk';
const ai = createAI({ gateway: { id: 'my-gateway' } });

// workers-ai-provider with gateway.id
import { createWorkersAI } from 'workers-ai-provider';
const workersai = createWorkersAI({
  binding: env.AI,
  gateway: { id: 'my-gateway' }
});

// ai-gateway-provider using a gateway binding
import { createAiGateway } from 'ai-gateway-provider';
const aigateway = createAiGateway({
  binding: env.AI.gateway('my-gateway')
});

// OpenAI client routed through Cloudflare AI Gateway
import OpenAI from 'openai';
const openai = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  baseURL: 'https://gateway.ai.cloudflare.com/v1/account-id/my-gateway/compat'
});

// Anthropic client using env.AI.gateway().getUrl()
import Anthropic from '@anthropic-ai/sdk';
const anthropic = new Anthropic({
  apiKey: env.ANTHROPIC_API_KEY,
  baseURL: await env.AI.gateway('my-gateway').getUrl('anthropic')
});
```

## Intentional exceptions

For a deliberate direct call, use an [Oxlint inline ignore comment](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html) on the reported line or immediately above it. Disable only `cf/require-ai-gateway` and include a reason:

```ts
// oxlint-disable-next-line cf/require-ai-gateway -- Gateway does not support this input format.
await env.AI.run(model, input);
```

## What this rule cannot verify

- **Runtime values of dynamic expressions:** Variables, function parameters, or `env.*` bindings (such as `env.AI_GATEWAY_ID` or dynamic `baseURL` values) are accepted statically, even if they evaluate to an empty string or non-gateway URL at runtime. Validate required environment variables in application startup code.
- **Deployed AI Gateway existence or settings:** The rule does not call the Cloudflare API, so it cannot verify that a gateway ID exists in your account, has logging enabled, or enforces rate limits.
- **Unrecognized SDKs and `@ai-sdk/*` providers:** `@ai-sdk/*` providers and arbitrary `fetch()` calls to model APIs are not checked.
- **Cross-file indirection:** Complex options objects constructed in another module or mutated after creation may not be statically resolvable.

See [FAQs](../faqs.md) for scoping rules and excluding tests, or browse the [Rules overview](./index.md).
