/**
 * @file Re-checks npm registry state immediately before publishing, skips publishing if the exact version is already
 *   present on a rerun, and otherwise runs `npm publish --access public --provenance`.
 */

import {
  assessRegistryState,
  createCommandRunner,
  fetchPublishedVersions,
  formatCommandFailure,
  isNpmNotFound,
  readPackageMetadata,
  ReleaseWorkflowError,
  runCli
} from './lib.ts';
import type { CommandRunner } from './lib.ts';

/**
 * Inputs for {@link publishNpmPackage}.
 */
export interface PublishNpmPackageOptions {
  /**
   * Injectable runner for npm invocations. Defaults to {@link createCommandRunner}.
   */
  readonly runner?: CommandRunner;
  /**
   * Repository directory. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
  /**
   * Output callback for `npm publish` stdout. Defaults to `process.stdout.write`.
   */
  readonly writeStdout?: (chunk: string) => void;
  /**
   * Output callback for `npm publish` stderr. Defaults to `process.stderr.write`.
   */
  readonly writeStderr?: (chunk: string) => void;
}

/**
 * Outcome of {@link publishNpmPackage}.
 */
export interface PublishNpmPackageResult {
  /**
   * Package name that was verified or published.
   */
  readonly packageName: string;
  /**
   * Exact release version from `package.json`.
   */
  readonly version: string;
  /**
   * `'published'` when `npm publish` ran, or `'already-published'` when an exact-version rerun skipped publishing.
   */
  readonly outcome: 'published' | 'already-published';
}

/**
 * Re-verifies registry monotonicity and exact-version presence on npm, then publishes with provenance if absent.
 *
 * @param options - Command runner, working directory, and output writers.
 * @returns Publication outcome for the release version.
 * @throws {ReleaseWorkflowError} If a newer stable version exists, npm returns unexpected data, or publishing fails.
 */
export async function publishNpmPackage(options: PublishNpmPackageOptions = {}): Promise<PublishNpmPackageResult> {
  const cwd = options.cwd ?? process.cwd();
  const runner = options.runner ?? createCommandRunner();
  const writeStdout =
    options.writeStdout
    ?? ((chunk: string): void => {
      process.stdout.write(chunk);
    });
  const writeStderr =
    options.writeStderr
    ?? ((chunk: string): void => {
      process.stderr.write(chunk);
    });

  const pkg = await readPackageMetadata(cwd);
  const versions = fetchPublishedVersions(pkg.name, runner, cwd);
  assessRegistryState(pkg.version, versions);

  const spec = `${pkg.name}@${pkg.version}`;
  const exactLookup = runner.run('npm', ['view', spec, 'version', '--json'], { cwd });
  if (exactLookup.status === 0) {
    let publishedVersion: unknown;
    try {
      publishedVersion = JSON.parse(exactLookup.stdout);
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new ReleaseWorkflowError(`npm view ${spec} returned invalid JSON: ${detail}`);
    }
    if (publishedVersion !== pkg.version) {
      throw new ReleaseWorkflowError(`Registry returned an unexpected version for ${spec}`);
    }
    return { packageName: pkg.name, version: pkg.version, outcome: 'already-published' };
  }

  if (!isNpmNotFound(exactLookup)) {
    throw new ReleaseWorkflowError(`npm view ${spec} failed: ${formatCommandFailure(exactLookup)}`);
  }

  const publishResult = runner.run('npm', ['publish', '--access', 'public', '--provenance'], { cwd });
  if (publishResult.stdout.length > 0) {
    writeStdout(publishResult.stdout);
  }
  if (publishResult.stderr.length > 0) {
    writeStderr(publishResult.stderr);
  }
  if (publishResult.status !== 0) {
    throw new ReleaseWorkflowError(`npm publish failed: ${formatCommandFailure(publishResult)}`);
  }

  return { packageName: pkg.name, version: pkg.version, outcome: 'published' };
}

if (import.meta.main) {
  await runCli(async () => {
    const result = await publishNpmPackage();
    if (result.outcome === 'already-published') {
      process.stdout.write(
        `${result.packageName}@${result.version} is already published; continuing the release rerun.\n`
      );
    } else {
      process.stdout.write(`Published ${result.packageName}@${result.version} to npm with provenance.\n`);
    }
  });
}
