/**
 * @file Vite+ configuration for packaging, formatting, linting, and coverage.
 */

import { defineConfig } from 'vite-plus';
import cloudflare from '@cloudflare/oxlint-config/vite-plus';

export default defineConfig({
  fmt: {
    experimentalOperatorPosition: 'start',
    ignorePatterns: ['dist/**', 'dist-docs/**', 'coverage/**', 'pnpm-lock.yaml'],
    jsdoc: {
      capitalizeDescriptions: true,
      commentLineStrategy: 'multiline',
      descriptionWithDot: true,
      lineWrappingStyle: 'greedy',
      preferCodeFences: true
    },
    proseWrap: 'never',
    singleQuote: true,
    sortImports: {
      groups: ['builtin', 'external', ['internal', 'subpath'], ['parent', 'sibling', 'index'], 'style', 'unknown'],
      internalPattern: ['~/', '@', '#'],
      newlinesBetween: false
    },
    sortPackageJson: { sortScripts: false },
    trailingComma: 'none'
  },
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [...cloudflare.ignorePatterns, 'dist/**', 'dist-docs/**', 'coverage/**'],
    options: { typeAware: true, typeCheck: true }
  },
  pack: {
    entry: ['src/index.ts', 'src/rules/*.ts'],
    platform: 'node',
    target: 'node24',
    dts: true
  },
  test: {
    coverage: {
      include: ['src/**/*.ts'],
      provider: 'istanbul',
      reporter: ['text', 'html']
    },
    projects: ['tests/*/vitest.config.ts']
  }
});
