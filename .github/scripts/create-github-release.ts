/**
 * @file Creates the GitHub Release for the pushed `vX.Y.Z` tag using the matching `CHANGELOG.md` section if the release
 *   does not already exist.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createCommandRunner,
  extractReleaseNotes,
  formatCommandFailure,
  isStableTag,
  readPackageMetadata,
  ReleaseWorkflowError,
  runCli
} from './lib.ts';
import type { CommandRunner, CommandResult } from './lib.ts';

const GH_RELEASE_NOT_FOUND = /release not found|\bHTTP 404\b|\b404 Not Found\b/i;

/**
 * Inputs for {@link createGitHubRelease}.
 */
export interface CreateGitHubReleaseOptions {
  /**
   * Release tag name (`vX.Y.Z`), typically `process.env.TAG`.
   */
  readonly tag: string | undefined;
  /**
   * GitHub repository slug (`owner/repo`), typically `process.env.GITHUB_REPOSITORY`.
   */
  readonly repository: string | undefined;
  /**
   * Temporary directory base path (e.g. `process.env.RUNNER_TEMP`). Defaults to `os.tmpdir()`.
   */
  readonly tempDir?: string;
  /**
   * Injectable runner for `gh` invocations. Defaults to {@link createCommandRunner}.
   */
  readonly runner?: CommandRunner;
  /**
   * Repository directory. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
}

/**
 * Outcome of {@link createGitHubRelease}.
 */
export interface CreateGitHubReleaseResult {
  /**
   * Release tag (`vX.Y.Z`).
   */
  readonly tag: string;
  /**
   * `'created'` when a new release was created, or `'already-exists'` when it was already present.
   */
  readonly outcome: 'created' | 'already-exists';
}

/**
 * Checks whether a failed `gh release view` result specifically indicates that the release does not exist.
 *
 * @param result - Failed `gh release view` command result.
 * @returns `true` only when `gh` reported a missing release (not auth, rate-limit, or network failures).
 */
export function isGhReleaseNotFound(result: CommandResult): boolean {
  return GH_RELEASE_NOT_FOUND.test(result.stderr) || GH_RELEASE_NOT_FOUND.test(result.stdout);
}

/**
 * Extracts release notes from `CHANGELOG.md` and creates the GitHub Release for `tag` if absent.
 *
 * @param options - Tag, repository slug, temporary directory, runner, and working directory.
 * @returns Whether the release was created or already existed.
 * @throws {ReleaseWorkflowError} If inputs, changelog notes, `gh release view`, or `gh release create` fail.
 */
export async function createGitHubRelease(options: CreateGitHubReleaseOptions): Promise<CreateGitHubReleaseResult> {
  const { tag, repository } = options;
  const cwd = options.cwd ?? process.cwd();
  const runner = options.runner ?? createCommandRunner();
  const tempBase = options.tempDir ?? tmpdir();

  if (tag === undefined || !isStableTag(tag)) {
    throw new ReleaseWorkflowError(`Release tag must be strict stable semver vX.Y.Z; received ${String(tag)}`);
  }
  if (repository === undefined || repository.trim().length === 0) {
    throw new ReleaseWorkflowError('GITHUB_REPOSITORY must be set');
  }

  const [pkg, changelog] = await Promise.all([readPackageMetadata(cwd), readFile(join(cwd, 'CHANGELOG.md'), 'utf8')]);
  const expectedTag = `v${pkg.version}`;
  if (tag !== expectedTag) {
    throw new ReleaseWorkflowError(`Tag ${tag} does not match package.json version ${expectedTag}`);
  }

  const notes = extractReleaseNotes(changelog, pkg.version);

  const viewResult = runner.run('gh', ['release', 'view', tag, '--repo', repository], { cwd });
  if (viewResult.status === 0) {
    return { tag, outcome: 'already-exists' };
  }
  if (!isGhReleaseNotFound(viewResult)) {
    throw new ReleaseWorkflowError(`gh release view ${tag} failed: ${formatCommandFailure(viewResult)}`);
  }

  const notesDir = await mkdtemp(join(tempBase, 'gh-release-notes-'));
  try {
    const notesPath = join(notesDir, 'release-notes.md');
    await writeFile(notesPath, `${notes}\n`, 'utf8');
    const createResult = runner.run(
      'gh',
      ['release', 'create', tag, '--repo', repository, '--verify-tag', '--title', tag, '--notes-file', notesPath],
      { cwd }
    );
    if (createResult.status !== 0) {
      throw new ReleaseWorkflowError(`gh release create ${tag} failed: ${formatCommandFailure(createResult)}`);
    }
  } finally {
    await rm(notesDir, { recursive: true, force: true });
  }

  return { tag, outcome: 'created' };
}

if (import.meta.main) {
  await runCli(async () => {
    const runnerTemp = process.env['RUNNER_TEMP'];
    const options: CreateGitHubReleaseOptions =
      runnerTemp === undefined
        ? { tag: process.env['TAG'], repository: process.env['GITHUB_REPOSITORY'] }
        : { tag: process.env['TAG'], repository: process.env['GITHUB_REPOSITORY'], tempDir: runnerTemp };
    const result = await createGitHubRelease(options);
    if (result.outcome === 'already-exists') {
      process.stdout.write(`GitHub Release ${result.tag} already exists; nothing to create.\n`);
    } else {
      process.stdout.write(`Created GitHub Release ${result.tag}.\n`);
    }
  });
}
