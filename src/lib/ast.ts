/**
 * @file Shared AST, scope, and import-binding helpers for Oxlint rules.
 */

import type { Definition, ESTree, Scope, SourceCode } from 'vite-plus/lint/plugins';

/**
 * Identifier node extracted from ESTree expressions.
 */
export type IdentifierNode = Extract<ESTree.Expression, { type: 'Identifier' }>;

/**
 * Resolved import symbol for a module specifier and exported binding name.
 */
export interface ImportedSymbol {
  readonly module: string;
  readonly name: string;
}

/**
 * Unwraps TypeScript type assertions and parenthesized expressions.
 *
 * @param node - Expression node to unwrap.
 * @returns Innermost non-wrapper expression.
 */
export function unwrap(node: ESTree.Expression): ESTree.Expression {
  switch (node.type) {
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
    case 'TSTypeAssertion':
    case 'ParenthesizedExpression':
      return unwrap(node.expression);
    default:
      return node;
  }
}

/**
 * Extracts a static property key name from an identifier or string literal.
 *
 * @param key - AST key node.
 * @param computed - Whether the access is computed (`obj['key']` vs `obj.key`).
 * @returns Property name when statically known, otherwise `undefined`.
 */
export function propertyName(key: ESTree.Node, computed: boolean): string | undefined {
  if (!computed && key.type === 'Identifier') {
    return key.name;
  }
  return key.type === 'Literal' && typeof key.value === 'string' ? key.value : undefined;
}

/**
 * Returns the positional call argument at `index` unless an earlier spread makes position ambiguous.
 *
 * @param args - Call or `new` expression arguments.
 * @param index - Zero-based argument index.
 * @returns Expression argument, or `undefined` if absent or preceded by a spread.
 */
export function argumentAt(args: ReadonlyArray<ESTree.Argument>, index: number): ESTree.Expression | undefined {
  if (args.slice(0, index + 1).some((arg) => arg.type === 'SpreadElement')) {
    return undefined;
  }
  const arg = args[index];
  return arg?.type === 'SpreadElement' ? undefined : arg;
}

/**
 * Looks up the single lexical definition of an identifier in Oxlint's scope tree.
 *
 * @param source - Oxlint `SourceCode` instance.
 * @param identifier - Identifier reference to resolve.
 * @returns Single variable definition, or `undefined` if unresolved or multiply defined.
 */
export function definition(source: SourceCode, identifier: IdentifierNode): Definition | undefined {
  let scope: Scope | null = source.getScope(identifier);
  while (scope !== null) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) {
      return variable.defs.length === 1 ? variable.defs[0] : undefined;
    }
    scope = scope.upper;
  }
  return undefined;
}

function simpleReturn(body: ESTree.Expression | ESTree.BlockStatement | null): ESTree.Expression | undefined {
  if (body?.type !== 'BlockStatement') {
    return body ?? undefined;
  }
  const statement = body.body.at(-1);
  // Only resolve simple helpers: a straight-line list of declarations followed by a return.
  if (
    statement?.type === 'ReturnStatement'
    && body.body.slice(0, -1).every((item) => item.type === 'VariableDeclaration')
  ) {
    return statement.argument ?? undefined;
  }
  return undefined;
}

/**
 * Resolves an expression through local `const` bindings and simple same-file helper returns.
 *
 * @param source - Oxlint `SourceCode` instance.
 * @param value - Expression to resolve.
 * @param seen - Visited expressions used to prevent cycles.
 * @returns Resolved expression node.
 */
export function resolve(
  source: SourceCode,
  value: ESTree.Expression,
  seen: Set<ESTree.Expression> = new Set()
): ESTree.Expression {
  const node = unwrap(value);
  if (seen.has(node)) {
    return node;
  }
  seen.add(node);
  if (node.type === 'Identifier') {
    const binding = definition(source, node);
    if (
      binding?.node.type === 'VariableDeclarator'
      && binding.parent?.type === 'VariableDeclaration'
      && binding.parent.kind === 'const'
      && binding.node.id.type === 'Identifier'
      && binding.node.init !== null
    ) {
      return resolve(source, binding.node.init, seen);
    }
  }
  if (node.type === 'CallExpression') {
    const callee = unwrap(node.callee);
    if (callee.type === 'Identifier') {
      const binding = definition(source, callee);
      const fn = binding?.node.type === 'FunctionDeclaration' ? binding.node : resolve(source, callee, seen);
      if (
        (fn.type === 'FunctionDeclaration' || fn.type === 'ArrowFunctionExpression' || fn.type === 'FunctionExpression')
        && !fn.async
        && !fn.generator
      ) {
        const result = simpleReturn(fn.body);
        if (result !== undefined) {
          return resolve(source, result, seen);
        }
      }
    }
  }
  return node;
}

/**
 * Reads the effective value of property `name` from an object expression (respecting spread overwrite order).
 *
 * @param source - Oxlint `SourceCode` instance.
 * @param value - Candidate object expression or binding.
 * @param name - Property key to read.
 * @param seen - Visited object literals used to prevent cycles.
 * @returns Property value expression, or `undefined` if absent.
 */
export function readProperty(
  source: SourceCode,
  value: ESTree.Expression | undefined,
  name: string,
  seen: Set<ESTree.ObjectExpression> = new Set()
): ESTree.Expression | undefined {
  if (value === undefined) {
    return undefined;
  }
  const node = resolve(source, value);
  if (node.type !== 'ObjectExpression' || seen.has(node)) {
    return undefined;
  }
  seen.add(node);
  for (const prop of node.properties.toReversed()) {
    if (prop.type === 'Property') {
      if (propertyName(prop.key, prop.computed) === name) {
        return prop.kind === 'init' ? prop.value : undefined;
      }
    } else {
      const found = readProperty(source, prop.argument, name, seen);
      if (found !== undefined) {
        return found;
      }
    }
  }
  return undefined;
}

/**
 * Returns the static string value of a string literal or substitution-free template literal.
 *
 * @param node - Expression node to inspect.
 * @returns Static string value, or `undefined` if not statically known.
 */
export function staticString(node: ESTree.Expression): string | undefined {
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/**
 * Resolves an identifier or namespace member access to its static value import source and exported name.
 *
 * @param source - Oxlint `SourceCode` instance.
 * @param value - Identifier or member expression to trace to an import binding.
 * @returns Module specifier and exported name (or `'default'` / `'*'`), or `undefined` if not an import.
 */
export function importedSymbol(source: SourceCode, value: ESTree.Expression): ImportedSymbol | undefined {
  const node = unwrap(value);
  const receiver = node.type === 'MemberExpression' ? unwrap(node.object) : node;
  if (receiver.type !== 'Identifier') {
    return undefined;
  }
  const binding = definition(source, receiver);
  if (binding?.parent?.type !== 'ImportDeclaration' || binding.parent.importKind === 'type') {
    return undefined;
  }
  const module = binding.parent.source.value;
  if (node.type === 'MemberExpression' && binding.node.type === 'ImportNamespaceSpecifier') {
    const name = propertyName(node.property, node.computed);
    return name === undefined ? undefined : { module, name };
  }
  if (node.type === 'Identifier' && binding.node.type === 'ImportSpecifier' && binding.node.importKind !== 'type') {
    const name = propertyName(binding.node.imported, false);
    return name === undefined ? undefined : { module, name };
  }
  if (node.type === 'Identifier' && binding.node.type === 'ImportNamespaceSpecifier') {
    return { module, name: '*' };
  }
  return node.type === 'Identifier' && binding.node.type === 'ImportDefaultSpecifier'
    ? { module, name: 'default' }
    : undefined;
}
