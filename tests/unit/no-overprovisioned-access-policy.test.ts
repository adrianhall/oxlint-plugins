/**
 * @file `RuleTester` verification suite for `cf/no-overprovisioned-access-policy`. Covers `@alchemy.run/cloudflare`
 *   import-binding resolution (named, aliased, namespace, subpath), `include: ['everyone']` / `{ everyone: {} }`
 *   rejection on inline and reusable `allow` policies, mandatory non-empty `allowedIdps` on authenticated Access
 *   applications, and intentional public `bypass` exemptions.
 */

import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { describe, it } from 'vite-plus/test';
import { noOverprovisionedAccessPolicyRule } from '../../src/rules/no-overprovisioned-access-policy.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    sourceType: 'module'
  }
});

tester.run('no-overprovisioned-access-policy', noOverprovisionedAccessPolicyRule, {
  valid: [
    {
      name: 'ignores Access calls when @alchemy.run/cloudflare is not imported',
      code: `
        Access.Application('Test', {
          type: 'self_hosted',
          policies: [{ decision: 'allow', include: ['everyone'] }]
        });
        Access.Policy('TestPolicy', {
          decision: 'allow',
          include: ['everyone']
        });
      `
    },
    {
      name: 'ignores Access calls imported from an unrelated package',
      code: `
        import { Access } from 'other-library';
        Access.Application('Test', {
          type: 'self_hosted',
          policies: [{ decision: 'allow', include: ['everyone'] }]
        });
      `
    },
    {
      name: 'ignores shadowed local Access identifiers',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        function helper(Access) {
          Access.Application('Local', {
            type: 'self_hosted',
            policies: [{ decision: 'allow', include: ['everyone'] }]
          });
        }
      `
    },
    {
      name: 'allows hardened self-hosted Access application with emailDomain and allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('TodoAccess', {
          name: 'todo',
          type: 'self_hosted',
          domain: hostname,
          sessionDuration: '8h',
          allowedIdps: [accessConfig.identityProviderId],
          autoRedirectToIdentity: true,
          policies: [
            {
              name: 'Allow authenticated users',
              decision: 'allow',
              include: [{ emailDomain: accessConfig.allowedEmailDomain }]
            }
          ]
        });
      `
    },
    {
      name: 'allows reusable Access.Policy with emailDomain attached to Access.Application with allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        const usersPolicy = Access.Policy('UsersPolicy', {
          name: 'users',
          decision: 'allow',
          include: [{ emailDomain: accessConfig.allowedEmailDomain }]
        });
        Access.Application('AppAccess', {
          name: 'app',
          type: 'self_hosted',
          domain: hostname,
          allowedIdps: [accessConfig.identityProviderId],
          policies: [usersPolicy]
        });
      `
    },
    {
      name: 'allows intentional public bypass application with everyone and no allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('DirectoryAccess', {
          name: 'main-page-public',
          type: 'self_hosted',
          domain: hostname,
          appLauncherVisible: false,
          policies: [{ name: 'Public directory', decision: 'bypass', include: ['everyone'] }]
        });
      `
    },
    {
      name: 'allows bypass policy stored in a local const without allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        const bypassPolicies = [{ decision: 'bypass', include: ['everyone'] }];
        Access.Application('PublicApp', {
          type: 'self_hosted',
          domain: hostname,
          policies: bypassPolicies
        });
      `
    },
    {
      name: 'allows non_identity service token policy alongside hardened allow policy',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        const allowUsers = Access.Policy('AllowUsers', {
          decision: 'allow',
          include: [{ emailDomain: { domain: 'example.com' } }]
        });
        const allowService = Access.Policy('AllowService', {
          decision: 'non_identity',
          include: [{ serviceToken: { tokenId: token.id } }]
        });
        Access.Application('ServiceAccess', {
          type: 'self_hosted',
          domain: hostname,
          allowedIdps: [idpId],
          policies: [allowUsers, allowService]
        });
      `
    }
  ],
  invalid: [
    ...["''", "['']", "[idpId, '  ']", '[null]', '[idpId, undefined]'].map((value) => ({
      name: `rejects allowedIdps: ${value}`,
      code: `import { Access } from '@alchemy.run/cloudflare';
        Access.Application('App', { allowedIdps: ${value} });`,
      errors: [{ messageId: 'missingAllowedIdps' }]
    })),
    {
      name: 'flags inline allow policy with shorthand everyone string regardless of filename',
      filename: '/repo/deploy/stack.ts',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('TodoAccess', {
          type: 'self_hosted',
          domain: hostname,
          allowedIdps: [idpId],
          policies: [
            {
              name: 'Allow authenticated users',
              decision: 'allow',
              include: ['everyone']
            }
          ]
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags inline allow policy with object everyone rule',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('TodoAccess', {
          type: 'self_hosted',
          domain: hostname,
          allowedIdps: [idpId],
          policies: [
            {
              decision: 'allow',
              include: [{ everyone: {} }]
            }
          ]
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags reusable Access.Policy with decision allow and everyone',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Policy('UsersPolicy', {
          name: 'users',
          decision: 'allow',
          include: ['everyone']
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags aliased Access import from @alchemy.run/cloudflare',
      code: `
        import { Access as CfAccess } from '@alchemy.run/cloudflare';
        CfAccess.Policy('UsersPolicy', {
          decision: 'allow',
          include: ['everyone']
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags namespace import from @alchemy.run/cloudflare',
      code: `
        import * as Cloudflare from '@alchemy.run/cloudflare';
        Cloudflare.Access.Application('BadApp', {
          type: 'self_hosted',
          domain: hostname,
          policies: [
            {
              decision: 'allow',
              include: ['everyone']
            }
          ]
        });
      `,
      errors: [{ messageId: 'missingAllowedIdps' }, { messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags direct and namespace imports from @alchemy.run/cloudflare/access',
      code: `
        import { Application } from '@alchemy.run/cloudflare/access';
        Application('BadApp', {
          type: 'self_hosted',
          domain: hostname,
          policies: [{ decision: 'allow', include: [{ emailDomain: 'example.com' }] }]
        });
      `,
      errors: [{ messageId: 'missingAllowedIdps' }]
    },
    {
      name: 'flags authenticated Access.Application missing allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('TodoAccess', {
          type: 'self_hosted',
          domain: hostname,
          policies: [
            {
              decision: 'allow',
              include: [{ emailDomain: 'example.com' }]
            }
          ]
        });
      `,
      errors: [{ messageId: 'missingAllowedIdps' }]
    },
    {
      name: 'flags authenticated Access.Application with empty, null, or undefined allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        const emptyIdps = [];
        Access.Application('EmptyApp', {
          type: 'self_hosted',
          allowedIdps: emptyIdps,
          policies: [usersPolicy]
        });
        Access.Application('NullApp', {
          type: 'self_hosted',
          allowedIdps: null,
          policies: [usersPolicy]
        });
        Access.Application('UndefApp', {
          type: 'self_hosted',
          allowedIdps: undefined,
          policies: [usersPolicy]
        });
      `,
      errors: [
        { messageId: 'missingAllowedIdps' },
        { messageId: 'missingAllowedIdps' },
        { messageId: 'missingAllowedIdps' }
      ]
    },
    {
      name: 'flags reusable policy Access.Application missing allowedIdps',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Application('AppAccess', {
          type: 'self_hosted',
          domain: hostname,
          policies: [usersPolicy]
        });
      `,
      errors: [{ messageId: 'missingAllowedIdps' }]
    },
    {
      name: 'flags inline allow policy resolved from a local const object',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        const policy = { decision: 'allow', include: ['everyone'] };
        Access.Application('ConstPolicyApp', {
          type: 'self_hosted',
          allowedIdps: [idpId],
          policies: [policy]
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    },
    {
      name: 'flags inline allow policy with everyone alongside a sibling getter property',
      code: `
        import { Access } from '@alchemy.run/cloudflare';
        Access.Policy('MethodSiblingPolicy', {
          get label() {
            return 'users';
          },
          decision: 'allow',
          include: ['everyone']
        });
      `,
      errors: [{ messageId: 'overprovisionedAllowPolicy' }]
    }
  ]
});
