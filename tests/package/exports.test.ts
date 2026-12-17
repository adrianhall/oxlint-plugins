/**
 * @file Package-level smoke tests verifying the built `dist/` exports, `package.json` entrypoints, and real `vp lint`
 *   execution loading the compiled plugin.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import defaultPlugin, {
  cfPlugin,
  noOverprovisionedAccessPolicyRule as rootAccessRule,
  requireAiGatewayRule as rootAiRule
} from '../../dist/index.mjs';
import { noOverprovisionedAccessPolicyRule as subpathAccessRule } from '../../dist/rules/no-overprovisioned-access-policy.mjs';
import { requireAiGatewayRule as subpathAiRule } from '../../dist/rules/require-ai-gateway.mjs';

const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..', '..');
const DIST_INDEX = path.join(PACKAGE_ROOT, 'dist', 'index.mjs');

const tempDirs: Array<string> = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'oxlint-plugins-pkg-'));
  tempDirs.push(dir);
  return dir;
}

interface ExportTarget {
  readonly import: string;
  readonly types: string;
}

interface PackageManifest {
  readonly main: string;
  readonly types: string;
  readonly exports: ReadonlyArray<ExportTarget>;
}

function parseExportTarget(value: unknown): ExportTarget {
  if (typeof value !== 'object' || value === null || !('import' in value) || !('types' in value)) {
    throw new Error('Export entry must be an object with import and types fields');
  }
  if (typeof value.import !== 'string' || typeof value.types !== 'string') {
    throw new Error('Export entry import and types fields must be strings');
  }
  return { import: value.import, types: value.types };
}

function parsePackageManifest(raw: unknown): PackageManifest {
  if (
    typeof raw !== 'object'
    || raw === null
    || !('main' in raw)
    || !('types' in raw)
    || !('exports' in raw)
    || typeof raw.main !== 'string'
    || typeof raw.types !== 'string'
    || typeof raw.exports !== 'object'
    || raw.exports === null
  ) {
    throw new Error('package.json is missing required main, types, or exports fields');
  }
  return {
    main: raw.main,
    types: raw.types,
    exports: Object.values(raw.exports).map(parseExportTarget)
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('built package exports', () => {
  it('resolves every package.json export path to an existing dist artifact', () => {
    const manifest = parsePackageManifest(JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')));

    expect(existsSync(path.join(PACKAGE_ROOT, manifest.main))).toBe(true);
    expect(existsSync(path.join(PACKAGE_ROOT, manifest.types))).toBe(true);

    for (const entry of manifest.exports) {
      expect(existsSync(path.join(PACKAGE_ROOT, entry.import))).toBe(true);
      expect(existsSync(path.join(PACKAGE_ROOT, entry.types))).toBe(true);
    }
  });

  it('exports the cf plugin and rules from built ESM modules', () => {
    expect(defaultPlugin).toBe(cfPlugin);
    expect(defaultPlugin.meta?.name).toBe('cf');
    expect(defaultPlugin.rules?.['require-ai-gateway']).toBe(rootAiRule);
    expect(defaultPlugin.rules?.['no-overprovisioned-access-policy']).toBe(rootAccessRule);
    expect(subpathAiRule.meta?.type).toBe('problem');
    expect(subpathAccessRule.meta?.type).toBe('problem');
  });

  it('loads the compiled plugin inside vp lint and reports both cf/* rules', () => {
    const fixtureDir = createTempDir();
    mkdirSync(path.join(fixtureDir, 'src', 'routes'), { recursive: true });
    mkdirSync(path.join(fixtureDir, 'deploy'), { recursive: true });

    writeFileSync(path.join(fixtureDir, 'package.json'), '{"name":"fixture","type":"module"}\n', 'utf8');
    writeFileSync(
      path.join(fixtureDir, '.oxlintrc.json'),
      JSON.stringify(
        {
          jsPlugins: [DIST_INDEX],
          rules: {
            'cf/require-ai-gateway': 'error',
            'cf/no-overprovisioned-access-policy': 'error'
          }
        },
        null,
        2
      ),
      'utf8'
    );
    writeFileSync(
      path.join(fixtureDir, 'src', 'routes', 'chat.ts'),
      'export async function handle(env: { AI: { run: (m: string, p: object) => Promise<unknown> } }) {\n  return env.AI.run("@cf/meta/llama-3", {});\n}\n',
      'utf8'
    );
    writeFileSync(
      path.join(fixtureDir, 'deploy', 'stack.ts'),
      "import { Access } from '@alchemy.run/cloudflare';\nAccess.Policy('Bad', { decision: 'allow', include: ['everyone'] });\n",
      'utf8'
    );

    const vpBin = path.join(PACKAGE_ROOT, 'node_modules', '.bin', 'vp');
    const result = spawnSync(vpBin, ['lint', '--config', path.join(fixtureDir, '.oxlintrc.json'), fixtureDir], {
      cwd: PACKAGE_ROOT,
      encoding: 'utf8'
    });

    const output = `${result.stdout}\n${result.stderr}`;
    expect(result.status).not.toBe(0);
    expect(output).toContain('cf(require-ai-gateway)');
    expect(output).toContain('cf(no-overprovisioned-access-policy)');

    writeFileSync(
      path.join(fixtureDir, 'src', 'routes', 'chat.ts'),
      [
        'declare const env: { AI: { run: () => void } };',
        '// oxlint-disable-next-line cf/require-ai-gateway -- Intentional direct call for the fixture.',
        'env.AI.run();'
      ].join('\n'),
      'utf8'
    );

    const suppressed = spawnSync(
      vpBin,
      ['lint', '--report-unused-disable-directives', '--config', path.join(fixtureDir, '.oxlintrc.json'), fixtureDir],
      { cwd: PACKAGE_ROOT, encoding: 'utf8' }
    );
    const suppressedOutput = `${suppressed.stdout}\n${suppressed.stderr}`;
    expect(suppressedOutput).not.toContain('cf(require-ai-gateway)');
    expect(suppressedOutput).not.toContain('Unused');
    expect(suppressedOutput).toContain('cf(no-overprovisioned-access-policy)');

    mkdirSync(path.join(fixtureDir, 'tests'), { recursive: true });
    writeFileSync(
      path.join(fixtureDir, 'tests', 'chat.test.ts'),
      'declare const env: { AI: { run: () => void } };\nenv.AI.run();\n'
    );
    writeFileSync(
      path.join(fixtureDir, 'tests', 'stack.test.ts'),
      "import { Access } from '@alchemy.run/cloudflare';\nAccess.Policy('Bad', { decision: 'allow', include: ['everyone'] });\n"
    );
    const configPath = path.join(fixtureDir, '.oxlintrc.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        jsPlugins: [DIST_INDEX],
        rules: { 'cf/require-ai-gateway': 'error', 'cf/no-overprovisioned-access-policy': 'error' },
        overrides: [
          {
            files: ['**/tests/**'],
            rules: { 'cf/require-ai-gateway': 'off', 'cf/no-overprovisioned-access-policy': 'off' }
          }
        ]
      })
    );
    const overridden = spawnSync(vpBin, ['lint', '--config', configPath, path.join(fixtureDir, 'tests')], {
      cwd: fixtureDir,
      encoding: 'utf8'
    });
    expect(overridden.status, `${overridden.stdout}\n${overridden.stderr}`).toBe(0);
  });
});
