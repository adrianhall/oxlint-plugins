/**
 * @file Validates that `CHANGELOG.md` contains a non-empty section for the current `package.json` version.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extractReleaseNotes, readPackageMetadata, runCli } from './lib.ts';

/**
 * Inputs for {@link validateReleaseNotes}.
 */
export interface ValidateReleaseNotesOptions {
  /**
   * Repository directory containing `package.json` and `CHANGELOG.md`. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
}

/**
 * Validated version and extracted release notes from `CHANGELOG.md`.
 */
export interface ValidatedReleaseNotes {
  /**
   * Release version from `package.json`.
   */
  readonly version: string;
  /**
   * Non-empty trimmed release notes from `CHANGELOG.md`.
   */
  readonly notes: string;
}

/**
 * Reads `package.json` and `CHANGELOG.md` and ensures a non-empty `## X.Y.Z` section exists.
 *
 * @param options - Optional working directory.
 * @returns Validated version and trimmed release notes.
 * @throws {ReleaseWorkflowError} If `package.json` is invalid or `CHANGELOG.md` lacks notes for the version.
 */
export async function validateReleaseNotes(options: ValidateReleaseNotesOptions = {}): Promise<ValidatedReleaseNotes> {
  const cwd = options.cwd ?? process.cwd();
  const [pkg, changelog] = await Promise.all([readPackageMetadata(cwd), readFile(join(cwd, 'CHANGELOG.md'), 'utf8')]);
  const notes = extractReleaseNotes(changelog, pkg.version);
  return { version: pkg.version, notes };
}

if (import.meta.main) {
  await runCli(async () => {
    const result = await validateReleaseNotes();
    process.stdout.write(`Validated release notes for ${result.version} in CHANGELOG.md.\n`);
  });
}
