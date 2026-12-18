---
title: cf/no-overprovisioned-access-policy
navTitle: cf/no-overprovisioned-access-policy
description: Configuration, checked Access resources, valid and invalid examples, and static analysis limits for the cf/no-overprovisioned-access-policy Oxlint rule.
section: Rules
order: 12
---

# `cf/no-overprovisioned-access-policy`

Prevents overly broad Cloudflare Access definitions in files that import `@alchemy.run/cloudflare` or `@alchemy.run/cloudflare/access`, regardless of file path.

Specifically, the rule enforces two invariants on `Access.Application` and `Access.Policy` calls:

1. **`allow` policies must not include `everyone`:** Rejects `decision: 'allow'` policies whose `include` array contains `'everyone'` or `{ everyone: {} }`. Reserve `everyone` strictly for intentional public `bypass` policies, and scope `allow` policies to an explicit email domain, identity-provider group, or service token.
2. **Authenticated applications must specify `allowedIdps`:** Every `Access.Application` must declare a non-empty `allowedIdps` array with no blank, `null`, `undefined`, or `void` entries, unless every inline policy in `policies` has `decision: 'bypass'`.

## Configuration

Enable the rule in `vite.config.ts`:

```ts
import { defineConfig } from 'vite-plus';

export default defineConfig({
  lint: {
    jsPlugins: ['@adrianhall/oxlint-plugins'],
    rules: {
      'cf/no-overprovisioned-access-policy': 'error'
    }
  }
});
```

Or in `.oxlintrc.json`:

```json
{
  "jsPlugins": ["@adrianhall/oxlint-plugins"],
  "rules": {
    "cf/no-overprovisioned-access-policy": "error"
  }
}
```

## Recognized imports

The rule inspects `Access.Application` and `Access.Policy` imported through any of these forms:

- Named namespace import: `import { Access } from '@alchemy.run/cloudflare'`
- Direct subpath imports: `import { Application, Policy } from '@alchemy.run/cloudflare/access'`
- Namespace subpath import: `import * as Access from '@alchemy.run/cloudflare/access'`

It resolves inline object literals and local `const` bindings for policy definitions, `include` lists, and `allowedIdps` arrays.

## Invalid examples

```ts
import { Access } from '@alchemy.run/cloudflare';

// Overly broad standalone allow policy using 'everyone'
await Access.Policy('PublicAllow', {
  decision: 'allow',
  include: ['everyone']
});

// Overly broad inline allow policy using { everyone: {} }
await Access.Application('AdminApp', {
  domain: 'admin.example.com',
  allowedIdps: ['idp-okta-123'],
  policies: [
    {
      name: 'AllowAll',
      decision: 'allow',
      include: [{ everyone: {} }]
    }
  ]
});

// Authenticated application missing allowedIdps
await Access.Application('InternalApp', {
  domain: 'internal.example.com',
  policies: [
    {
      name: 'Employees',
      decision: 'allow',
      include: [{ emailDomain: { domain: 'example.com' } }]
    }
  ]
});

// Empty or blank allowedIdps entries
await Access.Application('BrokenIdpApp', {
  domain: 'broken.example.com',
  allowedIdps: ['']
});
```

## Valid examples

```ts
import { Access } from '@alchemy.run/cloudflare';

// Scoped allow policy with explicit email domain and approved IdP
await Access.Application('InternalApp', {
  domain: 'internal.example.com',
  allowedIdps: ['idp-okta-123'],
  policies: [
    {
      name: 'Employees',
      decision: 'allow',
      include: [{ emailDomain: { domain: 'example.com' } }]
    }
  ]
});

// Pure bypass application does not require allowedIdps
await Access.Application('HealthcheckApp', {
  domain: 'status.example.com',
  policies: [
    {
      name: 'PublicStatus',
      decision: 'bypass',
      include: ['everyone']
    }
  ]
});

// Standalone scoped allow policy
await Access.Policy('EngineeringPolicy', {
  decision: 'allow',
  include: [{ emailDomain: { domain: 'example.com' } }]
});
```

## Intentional exceptions

If an application intentionally deviates from the static check, disable only this rule on the exact line with an [Oxlint inline ignore comment](https://oxc.rs/docs/guide/usage/linter/ignore-comments.html) explaining why:

```ts
// oxlint-disable-next-line cf/no-overprovisioned-access-policy -- IdP list is enforced by an external wrapper.
await Access.Application('WrappedApp', props);
```

## What this rule cannot verify

- **Dynamically assembled policies or IdP lists:** Policies, `include` entries, or `allowedIdps` built across modules, computed at runtime, or spread from non-literal arrays cannot be verified statically.
- **Live Cloudflare Access state:** The rule never calls Cloudflare APIs, so it cannot confirm that an `allowedIdps` ID exists, belongs to the right corporate directory, or matches the Access policies currently deployed in your account.
- **Other IaC tools:** Only `@alchemy.run/cloudflare` and `@alchemy.run/cloudflare/access` calls are inspected. Terraform, Pulumi, Wrangler, or direct Cloudflare API calls are not checked.
- **Reusable policy references by ID:** If an `Access.Application` references pre-existing policies by string ID rather than inline objects, the rule cannot inspect whether those remote policies are `bypass` or `allow`.

See [FAQs](../faqs.md) for rule scoping and test exclusions, or browse the [Rules overview](./index.md).
