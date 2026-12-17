/**
 * @file Shared helpers for `.github/workflows/release.yml` scripts. Uses only Node.js built-ins and erasable TypeScript
 *   syntax so GitHub Actions can execute scripts directly with `node` before dependencies are installed.
 */

import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Expected npm package name for this repository.
 */
export const EXPECTED_PACKAGE_NAME = '@adrianhall/oxlint-plugins';

const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const STABLE_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const NPM_NOT_FOUND = /E404|404 Not Found/;

/**
 * Raised when a release workflow validation or publishing precondition fails.
 */
export class ReleaseWorkflowError extends Error {
  /**
   * Creates a release workflow error with a human-readable diagnostic message.
   *
   * @param message - Explanation of the failed check or command.
   */
  constructor(message: string) {
    super(message);
    this.name = 'ReleaseWorkflowError';
  }
}

/**
 * Outcome of a single external command invocation.
 */
export interface CommandResult {
  /**
   * Process exit code, or `null` if terminated by a signal.
   */
  readonly status: number | null;
  /**
   * Captured standard output.
   */
  readonly stdout: string;
  /**
   * Captured standard error.
   */
  readonly stderr: string;
}

/**
 * Injectable external-command runner so git, npm, and gh invocations can be faked in tests.
 */
export interface CommandRunner {
  /**
   * Runs a command to completion without a shell and returns its exit status and captured output.
   *
   * @param command - Executable name.
   * @param args - Positional arguments passed directly to the executable.
   * @param options - Optional execution options such as working directory.
   * @returns Exit status and captured stdout/stderr.
   */
  run(command: string, args: ReadonlyArray<string>, options?: { cwd?: string }): CommandResult;
}

/**
 * Validated `name` and `version` fields read from `package.json`.
 */
export interface PackageMetadata {
  /**
   * Validated package name.
   */
  readonly name: string;
  /**
   * Strict stable semver version (`X.Y.Z`).
   */
  readonly version: string;
}

/**
 * Registry monotonicity assessment for a candidate release version.
 */
export type RegistryState = 'unpublished' | 'already-published';

/**
 * Creates the default {@link CommandRunner} backed by `node:child_process.spawnSync` with `shell: false`.
 *
 * @returns A command runner that invokes executables directly.
 */
export function createCommandRunner(): CommandRunner {
  return {
    run(command, args, options) {
      const result = spawnSync(command, args, {
        cwd: options?.cwd,
        encoding: 'utf8',
        shell: false
      });
      if (result.error) {
        throw new ReleaseWorkflowError(`Failed to execute ${command}: ${result.error.message}`);
      }
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr
      };
    }
  };
}

/**
 * Formats the most informative failure detail from a {@link CommandResult}.
 *
 * @param result - Failed command outcome.
 * @returns Trimmed stderr, stdout, or exit-code summary.
 */
export function formatCommandFailure(result: CommandResult): string {
  return result.stderr.trim() || result.stdout.trim() || `exit ${String(result.status)}`;
}

/**
 * Tests whether a string is a strict stable semver version (`X.Y.Z`, no leading zeroes, prerelease, or build suffix).
 *
 * @param version - Candidate version string.
 * @returns `true` when `version` matches strict stable semver.
 */
export function isStableSemver(version: string): boolean {
  return STABLE_SEMVER.test(version);
}

/**
 * Tests whether a git tag name is a strict stable semver release tag (`vX.Y.Z`).
 *
 * @param tag - Candidate git tag name.
 * @returns `true` when `tag` matches `vX.Y.Z`.
 */
export function isStableTag(tag: string): boolean {
  return STABLE_TAG.test(tag);
}

/**
 * Compares two strict stable semver strings numerically using arbitrary-precision integers.
 *
 * @param left - First `X.Y.Z` version.
 * @param right - Second `X.Y.Z` version.
 * @returns `-1` if `left < right`, `1` if `left > right`, or `0` if equal.
 * @throws {ReleaseWorkflowError} If either argument is not strict stable semver.
 */
export function compareStableSemver(left: string, right: string): -1 | 0 | 1 {
  const leftMatch = STABLE_SEMVER.exec(left);
  const rightMatch = STABLE_SEMVER.exec(right);
  if (leftMatch === null || rightMatch === null) {
    throw new ReleaseWorkflowError(`Cannot compare non-stable semver versions '${left}' and '${right}'`);
  }

  for (let index = 1; index <= 3; index += 1) {
    const a = BigInt(leftMatch[index] ?? '0');
    const b = BigInt(rightMatch[index] ?? '0');
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
  }
  return 0;
}

/**
 * Reads `package.json` from `cwd`, validating its `name` against `expectedName` and its `version` as strict stable
 * semver.
 *
 * @param cwd - Repository root directory. Defaults to `process.cwd()`.
 * @param expectedName - Required package name. Defaults to {@link EXPECTED_PACKAGE_NAME}.
 * @returns Validated package name and version.
 * @throws {ReleaseWorkflowError} If `package.json` cannot be parsed or fails name/version validation.
 */
export async function readPackageMetadata(
  cwd: string = process.cwd(),
  expectedName: string = EXPECTED_PACKAGE_NAME
): Promise<PackageMetadata> {
  const raw = await readFile(join(cwd, 'package.json'), 'utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ReleaseWorkflowError(`package.json is not valid JSON: ${detail}`);
  }

  if (typeof parsed !== 'object' || parsed === null) {
    throw new ReleaseWorkflowError('package.json must contain a JSON object');
  }

  const name = 'name' in parsed ? parsed.name : undefined;
  if (name !== expectedName) {
    throw new ReleaseWorkflowError(`package.json name must be ${expectedName}`);
  }

  const version = 'version' in parsed ? parsed.version : undefined;
  if (typeof version !== 'string' || !isStableSemver(version)) {
    throw new ReleaseWorkflowError(
      `package.json version must be strict stable semver X.Y.Z; received ${String(version)}`
    );
  }

  return { name, version };
}

/**
 * Extracts the non-empty release notes section for `version` from `CHANGELOG.md` contents.
 *
 * @param changelog - Raw contents of `CHANGELOG.md`.
 * @param version - Release version without a leading `v` (e.g. `1.0.0`).
 * @returns Trimmed markdown notes under `## <version>`.
 * @throws {ReleaseWorkflowError} If the heading is missing or its section has no content.
 */
export function extractReleaseNotes(changelog: string, version: string): string {
  const lines = changelog.split(/\r?\n/);
  const heading = `## ${version}`;
  const start = lines.findIndex((line) => line.trim() === heading);
  if (start < 0) {
    throw new ReleaseWorkflowError(`CHANGELOG.md has no ${heading} entry`);
  }
  const next = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  const notes = lines
    .slice(start + 1, next < 0 ? undefined : next)
    .join('\n')
    .trim();
  if (notes.length === 0) {
    throw new ReleaseWorkflowError(`${heading} has no release notes`);
  }
  return notes;
}

/**
 * Checks whether a failed `npm view` invocation reported a 404 (package or version not found).
 *
 * @param result - Failed `npm view` command result.
 * @returns `true` when npm reported `E404` or `404 Not Found`.
 */
export function isNpmNotFound(result: CommandResult): boolean {
  return NPM_NOT_FOUND.test(result.stderr) || NPM_NOT_FOUND.test(result.stdout);
}

/**
 * Queries npm for all published versions of `packageName`. Returns an empty list if the package is not yet published
 * (`404`), and throws on any other registry or parse error.
 *
 * @param packageName - Scoped or unscoped npm package name.
 * @param runner - External command runner.
 * @param cwd - Optional working directory for `npm view`.
 * @returns Published version strings returned by npm.
 * @throws {ReleaseWorkflowError} If npm fails with a non-404 error or returns unexpected JSON.
 */
export function fetchPublishedVersions(packageName: string, runner: CommandRunner, cwd?: string): Array<string> {
  const result = runner.run(
    'npm',
    ['view', packageName, 'versions', '--json'],
    cwd === undefined ? undefined : { cwd }
  );
  if (result.status !== 0) {
    if (isNpmNotFound(result)) {
      return [];
    }
    throw new ReleaseWorkflowError(`npm view ${packageName} versions failed: ${formatCommandFailure(result)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ReleaseWorkflowError(`npm view ${packageName} versions returned invalid JSON: ${detail}`);
  }

  const rawList: ReadonlyArray<unknown> = Array.isArray(parsed) ? parsed : [parsed];
  const versions: Array<string> = [];
  for (const entry of rawList) {
    if (typeof entry === 'string' && entry.length > 0) {
      versions.push(entry);
    } else if (entry !== null && entry !== undefined && entry !== '') {
      throw new ReleaseWorkflowError(`npm view ${packageName} versions returned non-string entry: ${String(entry)}`);
    }
  }
  return versions;
}

/**
 * Verifies that `candidateVersion` is not older than any already-published stable version on npm and determines whether
 * the exact version is already published.
 *
 * @param candidateVersion - Strict stable semver version being released.
 * @param publishedVersions - Versions currently reported by npm.
 * @returns `'already-published'` for an exact-version rerun, or `'unpublished'` for a newer version.
 * @throws {ReleaseWorkflowError} If `candidateVersion` is invalid or older than a published stable version.
 */
export function assessRegistryState(candidateVersion: string, publishedVersions: ReadonlyArray<string>): RegistryState {
  if (!isStableSemver(candidateVersion)) {
    throw new ReleaseWorkflowError(
      `Candidate version must be strict stable semver X.Y.Z; received ${candidateVersion}`
    );
  }

  const publishedStable = publishedVersions.filter((version) => isStableSemver(version));
  if (publishedStable.some((version) => compareStableSemver(version, candidateVersion) > 0)) {
    throw new ReleaseWorkflowError(`${candidateVersion} is older than an already-published stable version`);
  }

  return publishedVersions.includes(candidateVersion) ? 'already-published' : 'unpublished';
}

/**
 * Runs a CLI entry point, writing any thrown error message to `stderr` and setting `process.exitCode = 1`.
 *
 * @param action - Async entry point body.
 */
export async function runCli(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
