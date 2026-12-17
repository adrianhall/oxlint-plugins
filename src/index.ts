/**
 * @file Public entry point for the `cf` Oxlint plugin and its individual rules.
 */

import { definePlugin } from 'vite-plus/lint/plugins';
import type { Plugin } from 'vite-plus/lint/plugins';
import { noOverprovisionedAccessPolicyRule } from './rules/no-overprovisioned-access-policy.ts';
import { requireAiGatewayRule } from './rules/require-ai-gateway.ts';

export { noOverprovisionedAccessPolicyRule } from './rules/no-overprovisioned-access-policy.ts';
export { requireAiGatewayRule } from './rules/require-ai-gateway.ts';

/**
 * Combined Oxlint plugin for Cloudflare application architecture.
 */
export const cfPlugin: Plugin = definePlugin({
  meta: { name: 'cf' },
  rules: {
    'no-overprovisioned-access-policy': noOverprovisionedAccessPolicyRule,
    'require-ai-gateway': requireAiGatewayRule
  }
});

export default cfPlugin;
