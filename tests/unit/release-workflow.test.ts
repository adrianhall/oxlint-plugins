/**
 * @file Unit and temporary-git-repository tests for `.github/scripts/*` used by `.github/workflows/release.yml`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { createGitHubRelease, isGhReleaseNotFound } from '../../.github/scripts/create-github-release.ts';
import {
  assessRegistryState,
  compareStableSemver,
  extractReleaseNotes,
  fetchPublishedVersions,
  isNpmNotFound,
  isStableSemver,
  isStableTag,
  readPackageMetadata,
  ReleaseWorkflowError
} from '../../.github/scripts/lib.ts';
import type { CommandResult, CommandRunner } from '../../.github/scripts/lib.ts';
import { publishNpmPackage } from '../../.github/scripts/publish-npm-package.ts';
import { validateNpmRegistry } from '../../.github/scripts/validate-npm-registry.ts';
import { validateReleaseNotes } from '../../.github/scripts/validate-release-notes.ts';
import { validateReleaseTag } from '../../.github/scripts/validate-release-tag.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const PACKAGE_JSON = JSON.stringify({ name: '@adrianhall/oxlint-plugins', version: '1.2.0' }, null, 2);
const CHANGELOG = `# Changelog

## Next release

## 1.2.0

- Add workflow helper scripts.

## 1.0.0

- Initial release.
`;

const tempDirs: Array<string> = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeFixtureDir(overrides?: {
  readonly packageJson?: string;
  readonly changelog?: string;
}): Promise<string> {
  const dir = await makeTempDir('release-wf-');
  await Promise.all([
    writeFile(join(dir, 'package.json'), overrides?.packageJson ?? PACKAGE_JSON, 'utf8'),
    writeFile(join(dir, 'CHANGELOG.md'), overrides?.changelog ?? CHANGELOG, 'utf8')
  ]);
  return dir;
}

function ok(stdout = '', stderr = ''): CommandResult {
  return { status: 0, stdout, stderr };
}

function fail(status = 1, stderr = '', stdout = ''): CommandResult {
  return { status, stdout, stderr };
}

interface RecordedCall {
  readonly command: string;
  readonly args: Array<string>;
  readonly cwd?: string;
}

interface FakeRunnerHandle {
  readonly runner: CommandRunner;
  readonly calls: Array<RecordedCall>;
}

function makeFakeRunner(
  handler: (command: string, args: ReadonlyArray<string>, cwd?: string) => CommandResult
): FakeRunnerHandle {
  const calls: Array<RecordedCall> = [];
  const runner: CommandRunner = {
    run(command, args, options) {
      const call: RecordedCall =
        options?.cwd === undefined ? { command, args: [...args] } : { command, args: [...args], cwd: options.cwd };
      calls.push(call);
      return handler(command, args, options?.cwd);
    }
  };
  return { runner, calls };
}

function git(cwd: string, args: ReadonlyArray<string>): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_EMAIL: 'release-test@example.com',
      GIT_AUTHOR_NAME: 'Release Test',
      GIT_COMMITTER_EMAIL: 'release-test@example.com',
      GIT_COMMITTER_NAME: 'Release Test'
    }
  });
}

async function makeTempGitRepo(version = '1.2.0'): Promise<string> {
  const base = await makeTempDir('release-git-');
  const originDir = join(base, 'origin.git');
  const workDir = join(base, 'repo');

  git(base, ['init', '--bare', '--initial-branch=main', originDir]);
  git(base, ['init', '--initial-branch=main', workDir]);
  git(workDir, ['remote', 'add', 'origin', originDir]);

  await Promise.all([
    writeFile(join(workDir, 'package.json'), JSON.stringify({ name: '@adrianhall/oxlint-plugins', version }, null, 2)),
    writeFile(join(workDir, 'CHANGELOG.md'), CHANGELOG)
  ]);

  git(workDir, ['add', 'package.json', 'CHANGELOG.md']);
  git(workDir, ['commit', '-m', 'Initial commit']);
  git(workDir, ['push', '-u', 'origin', 'main']);
  return workDir;
}

describe('lib semver and changelog helpers', () => {
  it('validates strict stable semver versions and release tags', () => {
    expect(isStableSemver('0.0.1')).toBe(true);
    expect(isStableSemver('12.34.56')).toBe(true);
    expect(isStableSemver('01.0.0')).toBe(false);
    expect(isStableSemver('1.0.0-rc.1')).toBe(false);
    expect(isStableSemver('1.0.0+build.1')).toBe(false);
    expect(isStableSemver('v1.0.0')).toBe(false);

    expect(isStableTag('v1.2.3')).toBe(true);
    expect(isStableTag('1.2.3')).toBe(false);
    expect(isStableTag('v1.2.3-beta.1')).toBe(false);
  });

  it('compares stable semver numerically with BigInt precision', () => {
    expect(compareStableSemver('1.2.3', '1.2.3')).toBe(0);
    expect(compareStableSemver('1.2.3', '1.10.0')).toBe(-1);
    expect(compareStableSemver('2.0.0', '1.99.99')).toBe(1);
    expect(compareStableSemver('1.0.9007199254740993', '1.0.9007199254740992')).toBe(1);
    expect(() => compareStableSemver('1.0.0-alpha.1', '1.0.0')).toThrow(ReleaseWorkflowError);
  });

  it('extracts matching release notes and rejects missing or empty sections', () => {
    expect(extractReleaseNotes(CHANGELOG, '1.2.0')).toBe('- Add workflow helper scripts.');
    expect(extractReleaseNotes(CHANGELOG, '1.0.0')).toBe('- Initial release.');
    expect(extractReleaseNotes(CHANGELOG.replaceAll('\n', '\r\n'), '1.2.0')).toBe('- Add workflow helper scripts.');

    expect(() => extractReleaseNotes(CHANGELOG, '2.0.0')).toThrow(/CHANGELOG\.md has no ## 2\.0\.0 entry/);
    expect(() => extractReleaseNotes('# Changelog\n\n## 1.2.0\n\n## 1.0.0\n\n- init\n', '1.2.0')).toThrow(
      /## 1\.2\.0 has no release notes/
    );
    expect(() => extractReleaseNotes('# Changelog\n\n## 1.2.0-rc.1\n\n- rc\n', '1.2.0')).toThrow(
      /CHANGELOG\.md has no ## 1\.2\.0 entry/
    );
  });

  it('reads and validates package.json metadata', async () => {
    const validDir = await makeFixtureDir();
    await expect(readPackageMetadata(validDir)).resolves.toEqual({
      name: '@adrianhall/oxlint-plugins',
      version: '1.2.0'
    });

    const wrongNameDir = await makeFixtureDir({
      packageJson: JSON.stringify({ name: '@other/pkg', version: '1.2.0' })
    });
    await expect(readPackageMetadata(wrongNameDir)).rejects.toThrow(/package\.json name must be/);

    const badVersionDir = await makeFixtureDir({
      packageJson: JSON.stringify({ name: '@adrianhall/oxlint-plugins', version: '1.2.0-beta.1' })
    });
    await expect(readPackageMetadata(badVersionDir)).rejects.toThrow(/strict stable semver/);

    const badJsonDir = await makeFixtureDir({ packageJson: '{not json' });
    await expect(readPackageMetadata(badJsonDir)).rejects.toThrow(/not valid JSON/);
  });

  it('fetches published npm versions and handles 404, single strings, and errors', () => {
    expect(isNpmNotFound(fail(1, 'npm error code E404'))).toBe(true);
    expect(isNpmNotFound(fail(1, '', '{"error":{"code":"E404"}}'))).toBe(true);
    expect(isNpmNotFound(fail(1, 'npm error code E503'))).toBe(false);

    const arrayRunner = makeFakeRunner(() => ok('["0.0.1","1.0.0"]'));
    expect(fetchPublishedVersions('@adrianhall/oxlint-plugins', arrayRunner.runner)).toEqual(['0.0.1', '1.0.0']);

    const singleRunner = makeFakeRunner(() => ok('"1.0.0"'));
    expect(fetchPublishedVersions('@adrianhall/oxlint-plugins', singleRunner.runner)).toEqual(['1.0.0']);

    const notFoundRunner = makeFakeRunner(() => fail(1, 'npm error 404 Not Found'));
    expect(fetchPublishedVersions('@adrianhall/oxlint-plugins', notFoundRunner.runner)).toEqual([]);

    const errorRunner = makeFakeRunner(() => fail(1, 'ECONNRESET'));
    expect(() => fetchPublishedVersions('@adrianhall/oxlint-plugins', errorRunner.runner)).toThrow(/ECONNRESET/);
  });

  it('assesses registry monotonicity while ignoring non-stable tags', () => {
    expect(assessRegistryState('1.2.0', [])).toBe('unpublished');
    expect(assessRegistryState('1.2.0', ['0.0.1', '1.0.0', '2.0.0-alpha.1'])).toBe('unpublished');
    expect(assessRegistryState('1.2.0', ['1.0.0', '1.2.0'])).toBe('already-published');
    expect(() => assessRegistryState('1.2.0', ['1.0.0', '1.3.0'])).toThrow(
      /1\.2\.0 is older than an already-published stable version/
    );
  });
});

describe('validateReleaseTag', () => {
  it('validates an annotated tag on origin/main in a real temporary git repo', async () => {
    const repoDir = await makeTempGitRepo('1.2.0');
    git(repoDir, ['tag', '-a', 'v1.2.0', '-m', 'Release v1.2.0']);
    const headSha = git(repoDir, ['rev-parse', 'HEAD']).trim();

    const result = await validateReleaseTag({ tag: 'v1.2.0', cwd: repoDir });
    expect(result).toEqual({ tag: 'v1.2.0', version: '1.2.0', taggedSha: headSha });

    // Exercise direct execution through Node's native TypeScript runner.
    const cliOutput = execFileSync(process.execPath, [join(REPO_ROOT, '.github/scripts/validate-release-tag.ts')], {
      cwd: repoDir,
      encoding: 'utf8',
      env: { ...process.env, TAG: 'v1.2.0' }
    });
    expect(cliOutput).toContain(`Validated annotated tag v1.2.0 at ${headSha}`);
  });

  it('rejects a lightweight tag in a real temporary git repo', async () => {
    const repoDir = await makeTempGitRepo('1.2.0');
    git(repoDir, ['tag', 'v1.2.0']);

    await expect(validateReleaseTag({ tag: 'v1.2.0', cwd: repoDir })).rejects.toThrow(/must be an annotated tag/);
  });

  it('rejects an annotated tag on a commit not contained in origin/main', async () => {
    const repoDir = await makeTempGitRepo('1.2.0');
    git(repoDir, ['checkout', '-b', 'unmerged-branch']);
    await writeFile(join(repoDir, 'unmerged.txt'), 'not on main\n', 'utf8');
    git(repoDir, ['add', 'unmerged.txt']);
    git(repoDir, ['commit', '-m', 'Unmerged commit']);
    git(repoDir, ['tag', '-a', 'v1.2.0', '-m', 'Release v1.2.0']);

    await expect(validateReleaseTag({ tag: 'v1.2.0', cwd: repoDir })).rejects.toThrow(
      /is not contained in origin\/main/
    );
  });

  it('rejects missing, malformed, or version-mismatched tags before running git', async () => {
    const fixtureDir = await makeFixtureDir();
    const { runner, calls } = makeFakeRunner(() => ok(''));

    await expect(validateReleaseTag({ tag: undefined, cwd: fixtureDir, runner })).rejects.toThrow(
      /strict stable semver vX\.Y\.Z/
    );
    await expect(validateReleaseTag({ tag: 'v1.2.0-rc.1', cwd: fixtureDir, runner })).rejects.toThrow(
      /strict stable semver vX\.Y\.Z/
    );
    await expect(validateReleaseTag({ tag: 'v1.3.0', cwd: fixtureDir, runner })).rejects.toThrow(
      /Tag v1\.3\.0 does not match package\.json version v1\.2\.0/
    );
    expect(calls).toEqual([]);
  });
});

describe('validateReleaseNotes', () => {
  it('validates CHANGELOG.md via API and direct Node execution', async () => {
    const fixtureDir = await makeFixtureDir();
    await expect(validateReleaseNotes({ cwd: fixtureDir })).resolves.toEqual({
      version: '1.2.0',
      notes: '- Add workflow helper scripts.'
    });

    const cliOutput = execFileSync(process.execPath, [join(REPO_ROOT, '.github/scripts/validate-release-notes.ts')], {
      cwd: fixtureDir,
      encoding: 'utf8'
    });
    expect(cliOutput).toContain('Validated release notes for 1.2.0');
  });

  it('rejects missing release notes for the package version', async () => {
    const fixtureDir = await makeFixtureDir({ changelog: '# Changelog\n\n## 1.0.0\n\n- Initial release.\n' });
    await expect(validateReleaseNotes({ cwd: fixtureDir })).rejects.toThrow(/CHANGELOG\.md has no ## 1\.2\.0 entry/);
  });
});

describe('validateNpmRegistry', () => {
  it('reports unpublished, already-published, and rejects regressed versions', async () => {
    const fixtureDir = await makeFixtureDir();

    const newer = makeFakeRunner(() => ok('["0.0.1","1.0.0"]'));
    await expect(validateNpmRegistry({ cwd: fixtureDir, runner: newer.runner })).resolves.toEqual({
      packageName: '@adrianhall/oxlint-plugins',
      version: '1.2.0',
      state: 'unpublished'
    });

    const rerun = makeFakeRunner(() => ok('["1.0.0","1.2.0"]'));
    await expect(validateNpmRegistry({ cwd: fixtureDir, runner: rerun.runner })).resolves.toEqual({
      packageName: '@adrianhall/oxlint-plugins',
      version: '1.2.0',
      state: 'already-published'
    });

    const regressed = makeFakeRunner(() => ok('["1.0.0","1.3.0"]'));
    await expect(validateNpmRegistry({ cwd: fixtureDir, runner: regressed.runner })).rejects.toThrow(
      /1\.2\.0 is older than an already-published stable version/
    );
  });
});

describe('publishNpmPackage', () => {
  it('publishes with provenance when the exact version returns 404', async () => {
    const fixtureDir = await makeFixtureDir();
    const stdoutChunks: Array<string> = [];
    const stderrChunks: Array<string> = [];

    const { runner, calls } = makeFakeRunner((command, args) => {
      if (command === 'npm' && args[0] === 'view' && args[2] === 'versions') {
        return ok('["1.0.0"]');
      }
      if (command === 'npm' && args[0] === 'view' && args[1] === '@adrianhall/oxlint-plugins@1.2.0') {
        return fail(1, 'npm error code E404');
      }
      if (command === 'npm' && args[0] === 'publish') {
        return ok('+ @adrianhall/oxlint-plugins@1.2.0\n', 'npm notice publishing...\n');
      }
      return fail(1, `unexpected call: ${command} ${args.join(' ')}`);
    });

    const result = await publishNpmPackage({
      cwd: fixtureDir,
      runner,
      writeStdout: (chunk) => stdoutChunks.push(chunk),
      writeStderr: (chunk) => stderrChunks.push(chunk)
    });

    expect(result).toEqual({
      packageName: '@adrianhall/oxlint-plugins',
      version: '1.2.0',
      outcome: 'published'
    });
    expect(stdoutChunks.join('')).toContain('+ @adrianhall/oxlint-plugins@1.2.0');
    expect(stderrChunks.join('')).toContain('npm notice publishing');
    expect(calls.at(-1)?.args).toEqual(['publish', '--access', 'public', '--provenance']);
  });

  it('skips publishing when the exact version is already on npm', async () => {
    const fixtureDir = await makeFixtureDir();
    const { runner, calls } = makeFakeRunner((command, args) => {
      if (command === 'npm' && args[0] === 'view' && args[2] === 'versions') {
        return ok('["1.0.0","1.2.0"]');
      }
      if (command === 'npm' && args[0] === 'view' && args[1] === '@adrianhall/oxlint-plugins@1.2.0') {
        return ok('"1.2.0"');
      }
      return fail(1, 'should not run npm publish');
    });

    const result = await publishNpmPackage({ cwd: fixtureDir, runner });
    expect(result.outcome).toBe('already-published');
    expect(calls.some((call) => call.args[0] === 'publish')).toBe(false);
  });

  it('rejects newer published versions, unexpected registry versions, and non-404 lookup failures', async () => {
    const fixtureDir = await makeFixtureDir();

    const newerExists = makeFakeRunner(() => ok('["1.0.0","2.0.0"]'));
    await expect(publishNpmPackage({ cwd: fixtureDir, runner: newerExists.runner })).rejects.toThrow(
      /older than an already-published stable version/
    );
    expect(newerExists.calls).toHaveLength(1);

    const mismatchedExact = makeFakeRunner((_command, args) =>
      args[2] === 'versions' ? ok('["1.0.0","1.2.0"]') : ok('"1.1.0"')
    );
    await expect(publishNpmPackage({ cwd: fixtureDir, runner: mismatchedExact.runner })).rejects.toThrow(
      /unexpected version/
    );

    const lookupFailure = makeFakeRunner((_command, args) =>
      args[2] === 'versions' ? ok('["1.0.0"]') : fail(1, 'HTTP 503 Service Unavailable')
    );
    await expect(publishNpmPackage({ cwd: fixtureDir, runner: lookupFailure.runner })).rejects.toThrow(/HTTP 503/);
    expect(lookupFailure.calls.some((call) => call.args[0] === 'publish')).toBe(false);
  });
});

describe('createGitHubRelease', () => {
  it('creates a release with extracted changelog notes and cleans up the temp file', async () => {
    const fixtureDir = await makeFixtureDir();
    const tempBase = await makeTempDir('release-notes-temp-');
    let observedNotesPath: string | undefined;
    let observedNotesContent: string | undefined;

    const { runner, calls } = makeFakeRunner((command, args) => {
      if (command === 'gh' && args[1] === 'view') {
        return fail(1, 'release not found\n');
      }
      if (command === 'gh' && args[1] === 'create') {
        const notesFlagIndex = args.indexOf('--notes-file');
        observedNotesPath = args[notesFlagIndex + 1];
        if (observedNotesPath !== undefined) {
          observedNotesContent = readFileSync(observedNotesPath, 'utf8');
        }
        return ok('https://github.com/adrianhall/oxlint-plugins/releases/tag/v1.2.0\n');
      }
      return fail(1, `unexpected call: ${command} ${args.join(' ')}`);
    });

    const result = await createGitHubRelease({
      tag: 'v1.2.0',
      repository: 'adrianhall/oxlint-plugins',
      tempDir: tempBase,
      cwd: fixtureDir,
      runner
    });

    expect(result).toEqual({ tag: 'v1.2.0', outcome: 'created' });
    expect(observedNotesContent).toBe('- Add workflow helper scripts.\n');
    expect(observedNotesPath).toBeDefined();
    expect(existsSync(dirname(observedNotesPath ?? ''))).toBe(false);
    expect(calls[1]?.args.slice(0, 7)).toEqual([
      'release',
      'create',
      'v1.2.0',
      '--repo',
      'adrianhall/oxlint-plugins',
      '--verify-tag',
      '--title'
    ]);
  });

  it('skips creation when the GitHub Release already exists', async () => {
    const fixtureDir = await makeFixtureDir();
    const { runner, calls } = makeFakeRunner(() => ok('tag:\tv1.2.0\n'));

    const result = await createGitHubRelease({
      tag: 'v1.2.0',
      repository: 'adrianhall/oxlint-plugins',
      cwd: fixtureDir,
      runner
    });

    expect(result).toEqual({ tag: 'v1.2.0', outcome: 'already-exists' });
    expect(calls).toHaveLength(1);
  });

  it('fails instead of creating when gh release view fails for a non-404 reason', async () => {
    expect(isGhReleaseNotFound(fail(1, 'release not found'))).toBe(true);
    expect(isGhReleaseNotFound(fail(1, 'HTTP 401: Bad credentials'))).toBe(false);

    const fixtureDir = await makeFixtureDir();
    const { runner, calls } = makeFakeRunner(() => fail(1, 'HTTP 502: Bad Gateway'));

    await expect(
      createGitHubRelease({
        tag: 'v1.2.0',
        repository: 'adrianhall/oxlint-plugins',
        cwd: fixtureDir,
        runner
      })
    ).rejects.toThrow(/HTTP 502/);
    expect(calls).toHaveLength(1);
  });

  it('rejects missing repository or mismatched tag without calling gh', async () => {
    const fixtureDir = await makeFixtureDir();
    const { runner, calls } = makeFakeRunner(() => ok(''));

    await expect(
      createGitHubRelease({ tag: 'v1.2.0', repository: undefined, cwd: fixtureDir, runner })
    ).rejects.toThrow(/GITHUB_REPOSITORY must be set/);
    await expect(
      createGitHubRelease({ tag: 'v1.3.0', repository: 'adrianhall/oxlint-plugins', cwd: fixtureDir, runner })
    ).rejects.toThrow(/Tag v1\.3\.0 does not match package\.json version v1\.2\.0/);
    expect(calls).toEqual([]);
  });
});
