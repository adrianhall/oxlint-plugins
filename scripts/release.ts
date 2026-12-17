/**
 * @file Maintainer script that prepares a release pull request for `@adrianhall/oxlint-plugins`. Computes the next
 *   stable semver version from `package.json`, creates a dedicated `release-vX.Y.Z` worktree and branch from
 *   `origin/main`, updates `package.json#version`, promotes `## Next release` in `CHANGELOG.md`, commits, pushes, and
 *   opens a pull request via `gh`.
 * @see ../RELEASING.md
 */

import { spawnSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';

/**
 * Raised for any expected release-preparation failure (bad input or failed precondition).
 */
export class ReleaseError extends Error {
  /**
   * Creates a release-preparation error with the given message.
   *
   * @param message - Human-readable explanation of the failure.
   */
  constructor(message: string) {
    super(message);
    this.name = 'ReleaseError';
  }
}

/**
 * Supported semver increments accepted as the script's single positional argument.
 */
export type ReleaseIncrement = 'major' | 'minor' | 'patch';

/**
 * Outcome of a single external command invocation.
 */
export interface CommandResult {
  /**
   * Process exit code, or `null` if the process did not exit normally.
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
 * Injectable external-command runner so every git/gh invocation can be observed or faked.
 */
export interface CommandRunner {
  /**
   * Runs a command to completion and returns its exit code and captured output.
   *
   * @param command - Executable name.
   * @param args - Positional arguments passed directly without a shell.
   * @param options - Optional execution options such as `cwd`.
   * @returns Exit status and captured stdout/stderr.
   */
  run(command: string, args: ReadonlyArray<string>, options?: { cwd?: string }): CommandResult;
}

/**
 * Dependencies for {@link prepareRelease}.
 */
export interface ReleaseDeps {
  /**
   * Runner used for every git/gh invocation.
   */
  readonly runner: CommandRunner;
  /**
   * Working directory to resolve the repository from. Defaults to `process.cwd()`.
   */
  readonly cwd?: string;
  /**
   * Home directory used to place the release worktree. Defaults to `os.homedir()`.
   */
  readonly home?: string;
}

/**
 * Result of a successful {@link prepareRelease} run.
 */
export interface ReleaseResult {
  /**
   * The computed release version, e.g. `1.1.0`.
   */
  readonly version: string;
  /**
   * The created branch name, e.g. `release-v1.1.0`.
   */
  readonly branch: string;
  /**
   * Absolute path to the created worktree.
   */
  readonly worktreePath: string;
  /**
   * URL of the opened pull request.
   */
  readonly prUrl: string;
}

/**
 * Result of promoting `CHANGELOG.md`'s `## Next release` section.
 */
export interface PromotedChangelog {
  /**
   * Full updated file contents.
   */
  readonly content: string;
  /**
   * The promoted section's notes, trimmed (used as the release PR body).
   */
  readonly notes: string;
}

const STABLE_SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const INCREMENTS: ReadonlySet<string> = new Set<ReleaseIncrement>(['major', 'minor', 'patch']);
const NEXT_RELEASE_HEADING = '## Next release';
const TOP_LEVEL_VERSION_LINE = /^ {2}"version": "([^"]*)",$/m;

function isReleaseIncrement(value: string): value is ReleaseIncrement {
  return INCREMENTS.has(value);
}

/**
 * Creates the real command runner used by the CLI entry point (`spawnSync`, no shell).
 *
 * @returns A {@link CommandRunner} backed by `node:child_process`.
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
        throw new ReleaseError(`Failed to execute ${command}: ${result.error.message}`);
      }
      return { status: result.status, stdout: result.stdout, stderr: result.stderr };
    }
  };
}

/**
 * Parses and validates the script's single `major|minor|patch` positional argument.
 *
 * @param args - Positional CLI arguments (excluding `node` and the script path).
 * @returns Validated semver increment.
 * @throws {ReleaseError} If the argument count or increment name is invalid.
 */
export function parseIncrement(args: ReadonlyArray<string>): ReleaseIncrement {
  if (args.length !== 1) {
    throw new ReleaseError(
      `Usage: node scripts/release.ts <major|minor|patch> (received ${String(args.length)} argument(s))`
    );
  }
  const [increment] = args;
  if (increment === undefined || !isReleaseIncrement(increment)) {
    throw new ReleaseError(`Increment must be exactly one of major, minor, patch; received '${String(increment)}'`);
  }
  return increment;
}

/**
 * Computes the next strict stable semver version (`X.Y.Z`).
 *
 * @param currentVersion - Current package version from `package.json`.
 * @param increment - Semver component to increment.
 * @returns Strictly newer stable semver version.
 * @throws {ReleaseError} If `currentVersion` is not strict stable semver or `increment` is invalid.
 */
export function computeNextVersion(currentVersion: string, increment: ReleaseIncrement): string {
  const match = STABLE_SEMVER.exec(currentVersion);
  if (match === null) {
    throw new ReleaseError(`Current version '${currentVersion}' is not strict stable semver (X.Y.Z)`);
  }
  const major = BigInt(match[1] ?? '0');
  const minor = BigInt(match[2] ?? '0');
  const patch = BigInt(match[3] ?? '0');

  if (increment === 'major') {
    return `${String(major + 1n)}.0.0`;
  }
  if (increment === 'minor') {
    return `${String(major)}.${String(minor + 1n)}.0`;
  }
  if (increment === 'patch') {
    return `${String(major)}.${String(minor)}.${String(patch + 1n)}`;
  }
  throw new ReleaseError(
    `Could not compute a valid, strictly newer ${String(increment)} version from '${currentVersion}'`
  );
}

/**
 * Updates `package.json#version`, preserving every other byte of the file.
 *
 * @param source - Current file contents.
 * @param currentVersion - Expected current version; mismatch throws {@link ReleaseError}.
 * @param nextVersion - Version to write.
 * @returns Updated `package.json` contents.
 * @throws {ReleaseError} If the version line is missing, mismatched, or fails post-parse verification.
 */
export function bumpPackageJson(source: string, currentVersion: string, nextVersion: string): string {
  const match = TOP_LEVEL_VERSION_LINE.exec(source);
  if (match === null) {
    throw new ReleaseError('package.json has no top-level "version" field');
  }
  if (match[1] !== currentVersion) {
    throw new ReleaseError(`package.json version is '${String(match[1])}', expected '${currentVersion}'`);
  }
  const updated = `${source.slice(0, match.index)}  "version": "${nextVersion}",${source.slice(match.index + match[0].length)}`;
  const parsed: unknown = JSON.parse(updated);
  if (typeof parsed !== 'object' || parsed === null || !('version' in parsed) || parsed.version !== nextVersion) {
    throw new ReleaseError('package.json was not updated to the expected version');
  }
  return updated;
}

/**
 * Promotes `## Next release` to `## X.Y.Z` and inserts a new empty `## Next release` heading above it.
 *
 * @param source - Current `CHANGELOG.md` contents.
 * @param nextVersion - Version heading to promote the section to.
 * @returns Updated changelog content and trimmed release notes.
 * @throws {ReleaseError} If the `## Next release` heading is missing or empty.
 */
export function promoteChangelog(source: string, nextVersion: string): PromotedChangelog {
  const lines = source.split('\n');
  const headingIndex = lines.findIndex((line) => line.trim() === NEXT_RELEASE_HEADING);
  if (headingIndex < 0) {
    throw new ReleaseError(`CHANGELOG.md has no "${NEXT_RELEASE_HEADING}" heading`);
  }
  const nextHeadingIndex = lines.findIndex((line, index) => index > headingIndex && line.startsWith('## '));
  const sectionEnd = nextHeadingIndex < 0 ? lines.length : nextHeadingIndex;
  const notes = lines
    .slice(headingIndex + 1, sectionEnd)
    .join('\n')
    .trim();
  if (notes.length === 0) {
    throw new ReleaseError(`"${NEXT_RELEASE_HEADING}" has no release notes to promote`);
  }
  const replacement = [NEXT_RELEASE_HEADING, '', `## ${nextVersion}`, '', notes, ''];
  const content = [...lines.slice(0, headingIndex), ...replacement, ...lines.slice(sectionEnd)].join('\n');
  return { content, notes };
}

/**
 * Parses an `owner/repo` slug from a git remote URL (`https://` or `git@` form).
 *
 * @param remoteUrl - Git remote URL from `git config --get remote.origin.url`.
 * @returns GitHub repository slug (`owner/repo`).
 * @throws {ReleaseError} If the URL does not match a recognized HTTPS or SSH remote format.
 */
export function parseGitHubSlug(remoteUrl: string): string {
  const trimmed = remoteUrl.trim().replace(/\.git$/, '');
  const httpsMatch = /^https?:\/\/[^/]+\/(.+)$/.exec(trimmed);
  if (httpsMatch?.[1] !== undefined) {
    return httpsMatch[1];
  }
  const sshMatch = /^[^@]+@[^:]+:(.+)$/.exec(trimmed);
  if (sshMatch?.[1] !== undefined) {
    return sshMatch[1];
  }
  throw new ReleaseError(`Could not parse a GitHub owner/repo slug from remote URL '${remoteUrl}'`);
}

function runOrThrow(
  runner: CommandRunner,
  command: string,
  args: ReadonlyArray<string>,
  options?: { cwd?: string }
): string {
  const result = runner.run(command, args, options);
  if (result.status !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit ${String(result.status)}`;
    throw new ReleaseError(`${command} ${args.join(' ')} failed: ${detail}`);
  }
  return result.stdout;
}

function assertRefAbsent(
  runner: CommandRunner,
  description: string,
  command: string,
  args: ReadonlyArray<string>,
  cwd: string
): void {
  const result = runner.run(command, args, { cwd });
  if (result.status === 0) {
    throw new ReleaseError(`${description} already exists; choose a different increment or clean up first`);
  }
  const absentStatus = args[0] === 'ls-remote' ? 2 : 1;
  if (result.status !== absentStatus) {
    throw new ReleaseError(`Could not verify that ${description} is absent: ${result.stderr.trim()}`);
  }
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function preflight(
  increment: ReleaseIncrement,
  deps: ReleaseDeps
): Promise<{
  readonly repoRoot: string;
  readonly repoSlug: string;
  readonly nextVersion: string;
  readonly branch: string;
  readonly worktreePath: string;
  readonly packageJson: string;
  readonly promoted: PromotedChangelog;
}> {
  const { runner } = deps;
  const cwd = deps.cwd ?? process.cwd();
  const home = deps.home ?? homedir();

  const repoRoot = runOrThrow(runner, 'git', ['rev-parse', '--show-toplevel'], { cwd }).trim();

  const branchName = runOrThrow(runner, 'git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot }).trim();
  if (branchName !== 'main') {
    throw new ReleaseError(`Must be run on 'main' (currently on '${branchName}')`);
  }

  const originUrl = runOrThrow(runner, 'git', ['config', '--get', 'remote.origin.url'], { cwd: repoRoot }).trim();
  const repoSlug = parseGitHubSlug(originUrl);

  const ghAuthStatus = runner.run('gh', ['auth', 'status'], { cwd: repoRoot });
  if (ghAuthStatus.status !== 0) {
    throw new ReleaseError('gh is not installed or not authenticated; run `gh auth login`');
  }

  runOrThrow(runner, 'git', ['fetch', 'origin', 'main'], { cwd: repoRoot });
  const localSha = runOrThrow(runner, 'git', ['rev-parse', 'HEAD'], { cwd: repoRoot }).trim();
  const remoteSha = runOrThrow(runner, 'git', ['rev-parse', 'origin/main'], { cwd: repoRoot }).trim();
  if (localSha !== remoteSha) {
    throw new ReleaseError('Local main is not up to date with origin/main; run `git pull`');
  }

  const statusOutput = runOrThrow(runner, 'git', ['status', '--porcelain'], { cwd: repoRoot });
  if (statusOutput.trim() !== '') {
    throw new ReleaseError('Worktree and index must be clean before releasing');
  }

  const [packageJson, changelog] = await Promise.all([
    readFile(join(repoRoot, 'package.json'), 'utf8'),
    readFile(join(repoRoot, 'CHANGELOG.md'), 'utf8')
  ]);

  const parsedPkg: unknown = JSON.parse(packageJson);
  const currentVersion =
    typeof parsedPkg === 'object' && parsedPkg !== null && 'version' in parsedPkg ? parsedPkg.version : undefined;
  if (typeof currentVersion !== 'string') {
    throw new ReleaseError('package.json has no string version field');
  }

  const nextVersion = computeNextVersion(currentVersion, increment);
  const bumpedPackageJson = bumpPackageJson(packageJson, currentVersion, nextVersion);
  const promoted = promoteChangelog(changelog, nextVersion);

  const branch = `release-v${nextVersion}`;
  const tag = `v${nextVersion}`;
  assertRefAbsent(
    runner,
    `Local branch '${branch}'`,
    'git',
    ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
    repoRoot
  );
  assertRefAbsent(
    runner,
    `Remote branch '${branch}'`,
    'git',
    ['ls-remote', '--exit-code', '--heads', 'origin', branch],
    repoRoot
  );
  assertRefAbsent(
    runner,
    `Local tag '${tag}'`,
    'git',
    ['show-ref', '--verify', '--quiet', `refs/tags/${tag}`],
    repoRoot
  );
  assertRefAbsent(
    runner,
    `Remote tag '${tag}'`,
    'git',
    ['ls-remote', '--exit-code', '--tags', 'origin', tag],
    repoRoot
  );

  const worktreePath = join(home, '.worktrees', `${basename(repoRoot)}-release-v${nextVersion}`);
  if (await pathExists(worktreePath)) {
    throw new ReleaseError(`Worktree path already exists: ${worktreePath}`);
  }

  return {
    repoRoot,
    repoSlug,
    nextVersion,
    branch,
    worktreePath,
    packageJson: bumpedPackageJson,
    promoted
  };
}

function buildPrBody(nextVersion: string, notes: string): string {
  return [
    `Prepares the \`v${nextVersion}\` release per [RELEASING.md](./RELEASING.md).`,
    '',
    '## Release notes',
    '',
    notes,
    '',
    '## Next steps',
    '',
    'After this PR merges, tag the merge commit and push it to start the release pipeline:',
    '',
    '```sh',
    'git fetch origin main',
    `git tag -a v${nextVersion} <release-pr-merge-sha> -m "Release v${nextVersion}"`,
    `git push origin v${nextVersion}`,
    '```'
  ].join('\n');
}

/**
 * Prepares a release pull request: validates repository state, computes the next version, and creates a
 * `release-vX.Y.Z` worktree/branch with `package.json` and `CHANGELOG.md` updated, committed, pushed, and opened as a
 * PR against `main`.
 *
 * @param args - Positional CLI arguments (e.g. `['minor']`); see {@link parseIncrement}.
 * @param deps - Injectable runner and paths; see {@link ReleaseDeps}.
 * @returns Metadata about the prepared release branch, worktree, and opened PR.
 * @throws {ReleaseError} If any preflight check or git/gh command fails.
 */
export async function prepareRelease(args: ReadonlyArray<string>, deps: ReleaseDeps): Promise<ReleaseResult> {
  const increment = parseIncrement(args);
  const staged = await preflight(increment, deps);
  const { runner } = deps;

  await mkdir(join(deps.home ?? homedir(), '.worktrees'), { recursive: true });
  runOrThrow(runner, 'git', ['worktree', 'add', staged.worktreePath, '-b', staged.branch, 'origin/main'], {
    cwd: staged.repoRoot
  });

  await Promise.all([
    writeFile(join(staged.worktreePath, 'package.json'), staged.packageJson),
    writeFile(join(staged.worktreePath, 'CHANGELOG.md'), staged.promoted.content)
  ]);

  const commitMessage = `Release v${staged.nextVersion}`;
  runOrThrow(runner, 'git', ['add', 'package.json', 'CHANGELOG.md'], { cwd: staged.worktreePath });
  runOrThrow(runner, 'git', ['commit', '-m', commitMessage], { cwd: staged.worktreePath });
  runOrThrow(runner, 'git', ['push', '-u', 'origin', staged.branch], { cwd: staged.worktreePath });

  const prOutput = runOrThrow(
    runner,
    'gh',
    [
      'pr',
      'create',
      '--repo',
      staged.repoSlug,
      '--base',
      'main',
      '--head',
      staged.branch,
      '--title',
      commitMessage,
      '--body',
      buildPrBody(staged.nextVersion, staged.promoted.notes)
    ],
    { cwd: staged.worktreePath }
  );
  const prUrlMatch = /https:\/\/\S+/.exec(prOutput);
  if (prUrlMatch === null) {
    throw new ReleaseError(`Could not find a PR URL in gh output: ${prOutput.trim()}`);
  }

  return {
    version: staged.nextVersion,
    branch: staged.branch,
    worktreePath: staged.worktreePath,
    prUrl: prUrlMatch[0].trim()
  };
}

async function main(): Promise<void> {
  try {
    const result = await prepareRelease(process.argv.slice(2), { runner: createCommandRunner() });
    process.stdout.write(
      `Prepared release v${result.version} on branch ${result.branch}\n`
        + `Worktree: ${result.worktreePath}\n`
        + `Pull request: ${result.prUrl}\n`
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  await main();
}
