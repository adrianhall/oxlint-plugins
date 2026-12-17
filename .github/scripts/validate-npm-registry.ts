/**
 * @file Validates that the candidate `package.json` version is not older than any stable version already published on
 *   npm.
 */

import {
  assessRegistryState,
  createCommandRunner,
  fetchPublishedVersions,
  readPackageMetadata,
  runCli
} from './lib.ts';
import type { CommandRunner, RegistryState } from './lib.ts';

/**
 * Inputs for {@link validateNpmRegistry}.
 */
export interface ValidateNpmRegistryOptions {
  /**
   * Injectable runner for npm invocations. Defaults to {@link createCommandRunner}.
   */
  readonly runner?: CommandRunner;
  /**
   * Repository directory. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
}

/**
 * Result of checking npm registry state for the candidate release.
 */
export interface ValidatedNpmRegistry {
  /**
   * Package name checked on npm.
   */
  readonly packageName: string;
  /**
   * Candidate version from `package.json`.
   */
  readonly version: string;
  /**
   * Whether the exact candidate version is unpublished or already published.
   */
  readonly state: RegistryState;
}

/**
 * Queries npm for published versions and verifies the candidate version does not regress behind any published stable
 * version.
 *
 * @param options - Command runner and working directory.
 * @returns Package name, version, and registry state (`unpublished` or `already-published`).
 * @throws {ReleaseWorkflowError} If the candidate is older than a published stable version or npm fails unexpectedly.
 */
export async function validateNpmRegistry(options: ValidateNpmRegistryOptions = {}): Promise<ValidatedNpmRegistry> {
  const cwd = options.cwd ?? process.cwd();
  const runner = options.runner ?? createCommandRunner();
  const pkg = await readPackageMetadata(cwd);
  const versions = fetchPublishedVersions(pkg.name, runner, cwd);
  const state = assessRegistryState(pkg.version, versions);
  return { packageName: pkg.name, version: pkg.version, state };
}

if (import.meta.main) {
  await runCli(async () => {
    const result = await validateNpmRegistry();
    if (result.state === 'already-published') {
      process.stdout.write(`${result.version} is already published; a rerun will skip npm publish.\n`);
    } else {
      process.stdout.write(`${result.version} is an unpublished, newer stable version.\n`);
    }
  });
}
