/**
 * @file Validates that the pushed release tag is strict stable semver (`vX.Y.Z`), matches `package.json`, is an
 *   annotated git tag, and points to a commit contained in `origin/main`.
 */

import {
  createCommandRunner,
  formatCommandFailure,
  isStableTag,
  readPackageMetadata,
  ReleaseWorkflowError,
  runCli
} from './lib.ts';
import type { CommandRunner } from './lib.ts';

/**
 * Inputs for {@link validateReleaseTag}.
 */
export interface ValidateReleaseTagOptions {
  /**
   * Git tag name being released (typically `process.env.TAG` / `github.ref_name`).
   */
  readonly tag: string | undefined;
  /**
   * Injectable runner for git invocations. Defaults to {@link createCommandRunner}.
   */
  readonly runner?: CommandRunner;
  /**
   * Repository directory. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
}

/**
 * Validated metadata produced by {@link validateReleaseTag}.
 */
export interface ValidatedReleaseTag {
  /**
   * Validated release tag (`vX.Y.Z`).
   */
  readonly tag: string;
  /**
   * Validated package version (`X.Y.Z`).
   */
  readonly version: string;
  /**
   * Full commit SHA targeted by the annotated tag.
   */
  readonly taggedSha: string;
}

/**
 * Validates the release tag format, `package.json` name/version match, annotated tag object type, and `origin/main`
 * ancestry.
 *
 * @param options - Tag name, command runner, and repository directory.
 * @returns Validated tag, version, and tagged commit SHA.
 * @throws {ReleaseWorkflowError} If any validation check fails.
 */
export async function validateReleaseTag(options: ValidateReleaseTagOptions): Promise<ValidatedReleaseTag> {
  const { tag } = options;
  const cwd = options.cwd ?? process.cwd();
  const runner = options.runner ?? createCommandRunner();

  if (tag === undefined || !isStableTag(tag)) {
    throw new ReleaseWorkflowError(`Release tag must be strict stable semver vX.Y.Z; received ${String(tag)}`);
  }

  const pkg = await readPackageMetadata(cwd);
  const expectedTag = `v${pkg.version}`;
  if (tag !== expectedTag) {
    throw new ReleaseWorkflowError(`Tag ${tag} does not match package.json version ${expectedTag}`);
  }

  const tagType = runner.run('git', ['cat-file', '-t', `refs/tags/${tag}`], { cwd });
  if (tagType.status !== 0 || tagType.stdout.trim() !== 'tag') {
    throw new ReleaseWorkflowError(`Release tag ${tag} must be an annotated tag`);
  }

  const revParse = runner.run('git', ['rev-parse', `refs/tags/${tag}^{commit}`], { cwd });
  if (revParse.status !== 0) {
    throw new ReleaseWorkflowError(`Could not resolve tagged commit for ${tag}: ${formatCommandFailure(revParse)}`);
  }
  const taggedSha = revParse.stdout.trim();
  if (taggedSha.length === 0) {
    throw new ReleaseWorkflowError(`Could not resolve tagged commit for ${tag}`);
  }

  const ancestry = runner.run('git', ['merge-base', '--is-ancestor', taggedSha, 'origin/main'], { cwd });
  if (ancestry.status === 1) {
    throw new ReleaseWorkflowError(`Tagged commit ${taggedSha} is not contained in origin/main`);
  }
  if (ancestry.status !== 0) {
    throw new ReleaseWorkflowError(
      `Failed to verify origin/main ancestry for ${taggedSha}: ${formatCommandFailure(ancestry)}`
    );
  }

  return { tag, version: pkg.version, taggedSha };
}

if (import.meta.main) {
  await runCli(async () => {
    const result = await validateReleaseTag({ tag: process.env['TAG'] });
    process.stdout.write(`Validated annotated tag ${result.tag} at ${result.taggedSha} on origin/main.\n`);
  });
}
