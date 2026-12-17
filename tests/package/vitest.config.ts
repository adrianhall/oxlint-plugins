/**
 * @file Package-level test suite configuration verifying the built `dist/` artifacts and real `vp lint` plugin loading.
 */

import { defineProject } from 'vite-plus/test/config';

export default defineProject({
  test: {
    environment: 'node',
    hookTimeout: 15_000,
    include: ['**/*.test.ts'],
    name: 'package',
    testTimeout: 15_000
  }
});
