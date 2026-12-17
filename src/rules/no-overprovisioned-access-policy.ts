/**
 * @file Rejects overly broad Cloudflare Access policies on `@alchemy.run/cloudflare` Access resources.
 * @see ../../README.md
 */

import { defineRule } from 'vite-plus/lint/plugins';
import type { ESTree, Rule, SourceCode } from 'vite-plus/lint/plugins';
import {
  argumentAt,
  definition,
  importedSymbol,
  propertyName,
  readProperty,
  resolve,
  staticString,
  unwrap
} from '../lib/ast.ts';

const ALCHEMY_CLOUDFLARE_MODULE = '@alchemy.run/cloudflare';
const ALCHEMY_ACCESS_SUBPATH = '@alchemy.run/cloudflare/access';

function getAccessResourceKind(source: SourceCode, callee: ESTree.Expression): 'Application' | 'Policy' | undefined {
  const unwrapped = unwrap(callee);

  if (unwrapped.type === 'Identifier') {
    const sym = importedSymbol(source, unwrapped);
    if (sym?.module === ALCHEMY_ACCESS_SUBPATH && (sym.name === 'Application' || sym.name === 'Policy')) {
      return sym.name;
    }
    return undefined;
  }

  if (unwrapped.type !== 'MemberExpression') {
    return undefined;
  }

  const methodName = propertyName(unwrapped.property, unwrapped.computed);
  if (methodName !== 'Application' && methodName !== 'Policy') {
    return undefined;
  }

  const sym = importedSymbol(source, unwrapped.object);
  if (sym === undefined) {
    return undefined;
  }

  if (sym.module === ALCHEMY_CLOUDFLARE_MODULE && sym.name === 'Access') {
    return methodName;
  }
  if (sym.module === ALCHEMY_ACCESS_SUBPATH && sym.name === '*') {
    return methodName;
  }
  return undefined;
}

function isEveryoneIncludeRule(source: SourceCode, element: ESTree.ArrayExpressionElement | null): boolean {
  if (element === null || element.type === 'SpreadElement') {
    return false;
  }
  const node = resolve(source, element);
  if (staticString(node) === 'everyone') {
    return true;
  }
  if (node.type === 'ObjectExpression') {
    return readProperty(source, node, 'everyone') !== undefined;
  }
  return false;
}

function findEveryoneRuleNode(source: SourceCode, policyObj: ESTree.ObjectExpression): ESTree.Node | undefined {
  const includeProp = readProperty(source, policyObj, 'include');
  if (includeProp === undefined) {
    return undefined;
  }
  const resolvedInclude = resolve(source, includeProp);
  if (resolvedInclude.type !== 'ArrayExpression') {
    return undefined;
  }
  for (const element of resolvedInclude.elements) {
    if (element !== null && isEveryoneIncludeRule(source, element)) {
      return element;
    }
  }
  return undefined;
}

function isPureBypassPoliciesArray(source: SourceCode, policiesExpr: ESTree.Expression | undefined): boolean {
  if (policiesExpr === undefined) {
    return false;
  }
  const resolved = resolve(source, policiesExpr);
  if (resolved.type !== 'ArrayExpression' || resolved.elements.length === 0) {
    return false;
  }
  for (const element of resolved.elements) {
    if (element === null || element.type === 'SpreadElement') {
      return false;
    }
    const item = resolve(source, element);
    if (item.type !== 'ObjectExpression') {
      return false;
    }
    const decisionProp = readProperty(source, item, 'decision');
    const decision = decisionProp === undefined ? undefined : staticString(resolve(source, decisionProp));
    if (decision !== 'bypass') {
      return false;
    }
  }
  return true;
}

function isBlankOrNullish(source: SourceCode, resolved: ESTree.Expression): boolean {
  if (staticString(resolved)?.trim() === '') {
    return true;
  }
  if (resolved.type === 'Literal' && resolved.value === null) {
    return true;
  }
  if (resolved.type === 'UnaryExpression' && resolved.operator === 'void') {
    return true;
  }
  if (resolved.type === 'Identifier' && resolved.name === 'undefined' && definition(source, resolved) === undefined) {
    return true;
  }
  return false;
}

function isInvalidAllowedIdps(source: SourceCode, allowedIdpsExpr: ESTree.Expression | undefined): boolean {
  if (allowedIdpsExpr === undefined) {
    return true;
  }
  const resolved = resolve(source, allowedIdpsExpr);
  if (resolved.type !== 'ArrayExpression') {
    return isBlankOrNullish(source, resolved);
  }
  return (
    resolved.elements.length === 0
    || resolved.elements.some(
      (entry) => entry === null || (entry.type !== 'SpreadElement' && isBlankOrNullish(source, resolve(source, entry)))
    )
  );
}

/**
 * Oxlint rule rejecting overprovisioned Cloudflare Access policies on `@alchemy.run/cloudflare` resources.
 */
export const noOverprovisionedAccessPolicyRule: Rule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid `include: ["everyone"]` on Cloudflare Access `allow` policies and require non-empty `allowedIdps` on authenticated `@alchemy.run/cloudflare` Access applications.'
    },
    messages: {
      overprovisionedAllowPolicy:
        'Cloudflare Access `allow` policies must not include `everyone`. Scope `include` to an explicit email domain (for example `{ emailDomain: { domain: "example.com" } }`) or identity-provider group; reserve `everyone` strictly for intentional public `bypass` policies.',
      missingAllowedIdps:
        'Authenticated Cloudflare Access applications must specify a non-empty `allowedIdps` list of approved identity provider IDs, with no blank or nullish entries.'
    },
    schema: []
  },
  create(context) {
    const source = context.sourceCode;

    const checkPolicyObject = (policyObj: ESTree.ObjectExpression): void => {
      const decisionProp = readProperty(source, policyObj, 'decision');
      const decision = decisionProp === undefined ? undefined : staticString(resolve(source, decisionProp));
      if (decision !== 'allow') {
        return;
      }
      const everyoneNode = findEveryoneRuleNode(source, policyObj);
      if (everyoneNode !== undefined) {
        context.report({
          node: everyoneNode,
          messageId: 'overprovisionedAllowPolicy'
        });
      }
    };

    return {
      CallExpression(node) {
        const resourceKind = getAccessResourceKind(source, node.callee);
        if (resourceKind === undefined) {
          return;
        }

        const propsArg = argumentAt(node.arguments, 1);
        if (propsArg === undefined) {
          return;
        }
        const propsObj = resolve(source, propsArg);
        if (propsObj.type !== 'ObjectExpression') {
          return;
        }

        if (resourceKind === 'Policy') {
          checkPolicyObject(propsObj);
          return;
        }

        const policiesExpr = readProperty(source, propsObj, 'policies');
        const resolvedPolicies = policiesExpr === undefined ? undefined : resolve(source, policiesExpr);
        if (resolvedPolicies?.type === 'ArrayExpression') {
          for (const element of resolvedPolicies.elements) {
            if (element === null || element.type === 'SpreadElement') {
              continue;
            }
            const item = resolve(source, element);
            if (item.type === 'ObjectExpression') {
              checkPolicyObject(item);
            }
          }
        }

        if (isPureBypassPoliciesArray(source, policiesExpr)) {
          return;
        }

        const allowedIdpsExpr = readProperty(source, propsObj, 'allowedIdps');
        if (isInvalidAllowedIdps(source, allowedIdpsExpr)) {
          context.report({
            node: allowedIdpsExpr ?? propsObj,
            messageId: 'missingAllowedIdps'
          });
        }
      }
    };
  }
});
