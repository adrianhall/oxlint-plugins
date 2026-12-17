/**
 * @file Checks explicit AI Gateway configuration on Workers AI and supported SDK calls.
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

function isExplicitString(source: SourceCode, value: ESTree.Expression | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  const node = resolve(source, value);
  const text = staticString(node);
  if (text !== undefined) {
    return text.trim().length > 0;
  }
  switch (node.type) {
    case 'Literal':
    case 'ObjectExpression':
    case 'ArrayExpression':
    case 'ArrowFunctionExpression':
    case 'FunctionExpression':
      return false;
    case 'Identifier':
      return node.name !== 'undefined' || definition(source, node) !== undefined;
    case 'UnaryExpression':
      return false;
    default:
      return true;
  }
}

function isGatewayUrl(source: SourceCode, value: ESTree.Expression | undefined): boolean {
  if (value === undefined || !isExplicitString(source, value)) {
    return false;
  }
  const text = staticString(resolve(source, value));
  if (text === undefined) {
    return true;
  }
  const url = URL.parse(text);
  const [, version, account, gateway] = url?.pathname.split('/') ?? [];
  return url?.origin === 'https://gateway.ai.cloudflare.com' && version === 'v1' && Boolean(account && gateway);
}

function bindingMethod(source: SourceCode, callee: ESTree.Expression): 'run' | 'gateway' | undefined {
  const method = unwrap(callee);
  if (method.type !== 'MemberExpression') {
    return undefined;
  }
  const name = propertyName(method.property, method.computed);
  if (name !== 'run' && name !== 'gateway') {
    return undefined;
  }
  const receiver = resolve(source, method.object);
  if (receiver.type === 'MemberExpression' && propertyName(receiver.property, receiver.computed) === 'AI') {
    return name;
  }
  if (receiver.type === 'Identifier' && receiver.name === 'AI') {
    return name;
  }
  return undefined;
}

/**
 * Requires explicit AI Gateway configuration on recognized call sites.
 */
export const requireAiGatewayRule: Rule = defineRule({
  meta: {
    type: 'problem',
    docs: { description: 'Require explicit AI Gateway configuration on Workers AI and supported SDK calls.' },
    messages: {
      missingGatewayOptions: '`AI.run()` must pass a third argument containing `gateway: { id }`.',
      missingGatewayId: '{{api}} must specify a non-blank AI Gateway ID in {{option}}.',
      missingGatewayUrl: '{{api}} must specify an AI Gateway URL in `baseURL`.'
    },
    schema: []
  },
  create(context) {
    const source = context.sourceCode;
    const prop = (value: ESTree.Expression | undefined, name: string): ESTree.Expression | undefined =>
      readProperty(source, value, name);
    const hasId = (value: ESTree.Expression | undefined): boolean => isExplicitString(source, value);
    const reportId = (node: ESTree.CallExpression, api: string, option: string): void => {
      context.report({ node, messageId: 'missingGatewayId', data: { api, option } });
    };

    return {
      CallExpression(node) {
        const method = bindingMethod(source, node.callee);
        const options = argumentAt(node.arguments, 0);
        if (method === 'run') {
          const gateway = prop(argumentAt(node.arguments, 2), 'gateway');
          if (gateway === undefined || resolve(source, gateway).type !== 'ObjectExpression') {
            context.report({ node, messageId: 'missingGatewayOptions' });
          } else if (!hasId(prop(gateway, 'id'))) {
            reportId(node, '`AI.run()`', '`gateway.id`');
          }
          return;
        }
        if (method === 'gateway') {
          if (!hasId(options)) {
            reportId(node, '`AI.gateway()`', 'its first argument');
          }
          return;
        }
        const symbol = importedSymbol(source, node.callee);
        if (symbol === undefined) {
          return;
        }
        const gateway = prop(options, 'gateway');
        if (
          symbol.name === 'createAI'
          && (symbol.module === 'agents/models/ai-sdk' || symbol.module === 'agents/models/pi-ai')
        ) {
          const id = prop(options, 'id');
          const selected =
            id
            ?? (gateway !== undefined && resolve(source, gateway).type === 'ObjectExpression'
              ? prop(gateway, 'id')
              : gateway);
          if (!hasId(selected)) {
            reportId(node, '`createAI()`', '`id`, `gateway`, or `gateway.id`');
          }
        } else if (symbol.name === 'createWorkersAI' && symbol.module === 'workers-ai-provider') {
          if (!hasId(prop(gateway, 'id'))) {
            reportId(node, '`createWorkersAI()`', '`gateway.id`');
          }
        } else if (symbol.name === 'createAiGateway' && symbol.module === 'ai-gateway-provider') {
          const binding = prop(options, 'binding');
          const receiver = binding === undefined ? undefined : resolve(source, binding);
          // The binding form takes a gateway instance; the nested AI.gateway() call is checked separately.
          const usesBinding =
            receiver !== undefined
            && receiver.type !== 'Literal'
            && receiver.type !== 'UnaryExpression'
            && !(receiver.type === 'Identifier' && receiver.name === 'undefined');
          if (!usesBinding && !hasId(gateway)) {
            reportId(node, '`createAiGateway()`', '`gateway` or a configured gateway binding');
          }
        }
      },
      NewExpression(node) {
        const symbol = importedSymbol(source, node.callee);
        const api =
          symbol?.module === 'openai' ? 'OpenAI' : symbol?.module === '@anthropic-ai/sdk' ? 'Anthropic' : undefined;
        if (
          api !== undefined
          && (symbol?.name === 'default' || symbol?.name === api)
          && !isGatewayUrl(source, prop(argumentAt(node.arguments, 0), 'baseURL'))
        ) {
          context.report({ node, messageId: 'missingGatewayUrl', data: { api } });
        }
      }
    };
  }
});
