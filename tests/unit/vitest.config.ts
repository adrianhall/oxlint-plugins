/**
 * @file Unit test suite configuration for `@adrianhall/oxlint-plugins`.
 */

import { defineProject } from 'vite-plus/test/config';

export default defineProject({
  test: {
    environment: 'node',
    hookTimeout: 10_000,
    include: ['**/*.test.ts'],
    name: 'unit',
    testTimeout: 10_000
  }
});
