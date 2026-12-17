/**
 * @file Tests plugin exports and the zero-runtime-dependency package manifest contract.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import cfPlugin, { noOverprovisionedAccessPolicyRule, requireAiGatewayRule } from '../../src/index.ts';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..', '..');

describe('@adrianhall/oxlint-plugins package contract', () => {
  it('declares zero runtime dependencies and exports the cf plugin with both rules', () => {
    const raw: unknown = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
    expect(typeof raw === 'object' && raw !== null).toBe(true);
    if (typeof raw !== 'object' || raw === null) {
      return;
    }
    expect('dependencies' in raw).toBe(false);
    expect('peerDependencies' in raw ? raw.peerDependencies : undefined).toEqual({
      'vite-plus': '>=1.8.0'
    });
    expect(cfPlugin.meta?.name).toBe('cf');
    expect(cfPlugin.rules?.['require-ai-gateway']).toBe(requireAiGatewayRule);
    expect(cfPlugin.rules?.['no-overprovisioned-access-policy']).toBe(noOverprovisionedAccessPolicyRule);
  });
});
