---
title: Documentation
navTitle: Overview
description: Canonical user and agent documentation for @adrianhall/oxlint-plugins, opt-in Oxlint rules for Cloudflare applications.
section: Getting started
order: 1
---

# @adrianhall/oxlint-plugins

`@adrianhall/oxlint-plugins` provides opt-in [Oxlint JavaScript rules](https://oxc.rs/docs/guide/usage/linter/js-plugins.html) under the `cf` namespace to catch common Cloudflare architecture and security anti-patterns at lint time.

Use these rules in local development and CI — not in Cloudflare Worker or browser bundles. Every rule performs deterministic static analysis on your source AST and never calls live Cloudflare APIs.

## Where to start

- **[Quick start](./quick-start.md):** Install the package and its Vite+ peer dependency, enable the `cf` rules in Vite+ or standalone Oxlint, and run your first check.
- **[Rules](./rules/index.md):** Browse all public `cf/*` rules, including configuration, valid and invalid code examples, and static analysis limits.
- **[FAQs](./faqs.md):** Learn how to scope rules to specific directories, exclude test files, add intentional inline exceptions, and understand what static checks cannot verify.
- **[Contributing](./contributing.md):** Follow the issue-first pull request process, pinned toolchain requirements, test and check commands, changelog expectations, and contribution policy.

## Available rules

| Rule | Purpose | Documentation |
| --- | --- | --- |
| `cf/require-ai-gateway` | Require explicit AI Gateway configuration on Workers AI and supported SDK calls. | [Rule reference](./rules/require-ai-gateway.md) |
| `cf/no-overprovisioned-access-policy` | Reject `include: ['everyone']` on Cloudflare Access `allow` policies and require non-empty `allowedIdps` on authenticated `@alchemy.run/cloudflare` applications. | [Rule reference](./rules/no-overprovisioned-access-policy.md) |

## Plain Markdown and coding agents

Every page on this site is generated from a shared Markdown source and published as both HTML and plain Markdown:

- Use the **[`llms.txt`](./llms.txt)** index at the site root for a curated list of all plain Markdown documentation URLs.
- Use the **Plain Markdown (.md)** link on any page (or its `<link rel="alternate" type="text/markdown">` header) to fetch the equivalent Markdown document directly.
