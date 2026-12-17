/**
 * @file Unit tests for `scripts/release.ts` covering semver computation, `package.json` and `CHANGELOG.md` mutations,
 *   preflight guards, and the faked PR-creation flow.
 */

import { mkdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  bumpPackageJson,
  computeNextVersion,
  createCommandRunner,
  parseGitHubSlug,
  parseIncrement,
  prepareRelease,
  promoteChangelog,
  ReleaseError
} from '../../scripts/release.ts';
import type { CommandResult, CommandRunner, ReleaseIncrement } from '../../scripts/release.ts';

const PACKAGE_JSON_FIXTURE = `{
  "name": "@adrianhall/oxlint-plugins",
  "version": "1.0.0",
  "description": "test fixture",
  "license": "MIT"
}
`;

const CHANGELOG_FIXTURE = `# Changelog

## Next release

- abc1234 (minor): Add new rule.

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

async function makeRepoFixture(): Promise<string> {
  const repoRoot = await makeTempDir('release-repo-');
  await Promise.all([
    writeFile(join(repoRoot, 'package.json'), PACKAGE_JSON_FIXTURE),
    writeFile(join(repoRoot, 'CHANGELOG.md'), CHANGELOG_FIXTURE)
  ]);
  return repoRoot;
}

interface RecordedCall {
  readonly command: string;
  readonly args: Array<string>;
  readonly cwd?: string;
}

function commandKey(command: string, args: ReadonlyArray<string>): string {
  return [command, ...args].join(' ');
}

function ok(stdout = ''): CommandResult {
  return { status: 0, stdout, stderr: '' };
}

function fail(status = 1, stderr = ''): CommandResult {
  return { status, stdout: '', stderr };
}

interface FakeRunnerConfig {
  readonly repoRoot: string;
  readonly branch: string;
  readonly tag: string;
  readonly originUrl?: string;
  readonly sha?: string;
  readonly prUrl?: string;
  readonly overrides?: Readonly<Record<string, CommandResult>>;
}

const DEFAULT_ORIGIN_URL = 'https://github.com/adrianhall/oxlint-plugins.git';
const DEFAULT_SHA = '1111111111111111111111111111111111111111';
const DEFAULT_PR_URL = 'https://github.com/adrianhall/oxlint-plugins/pull/42';

interface FakeRunnerHandle {
  readonly runner: CommandRunner;
  readonly calls: Array<RecordedCall>;
}

function makeFakeRunner(config: FakeRunnerConfig): FakeRunnerHandle {
  const originUrl = config.originUrl ?? DEFAULT_ORIGIN_URL;
  const sha = config.sha ?? DEFAULT_SHA;
  const prUrl = config.prUrl ?? DEFAULT_PR_URL;
  const overrides = config.overrides ?? {};
  const calls: Array<RecordedCall> = [];

  const defaults = new Map<string, CommandResult>([
    [commandKey('git', ['rev-parse', '--show-toplevel']), ok(`${config.repoRoot}\n`)],
    [commandKey('git', ['rev-parse', '--abbrev-ref', 'HEAD']), ok('main\n')],
    [commandKey('git', ['config', '--get', 'remote.origin.url']), ok(`${originUrl}\n`)],
    [commandKey('gh', ['auth', 'status']), ok('')],
    [commandKey('git', ['fetch', 'origin', 'main']), ok('')],
    [commandKey('git', ['rev-parse', 'HEAD']), ok(`${sha}\n`)],
    [commandKey('git', ['rev-parse', 'origin/main']), ok(`${sha}\n`)],
    [commandKey('git', ['status', '--porcelain']), ok('')],
    [commandKey('git', ['show-ref', '--verify', '--quiet', `refs/heads/${config.branch}`]), fail(1)],
    [commandKey('git', ['ls-remote', '--exit-code', '--heads', 'origin', config.branch]), fail(2)],
    [commandKey('git', ['show-ref', '--verify', '--quiet', `refs/tags/${config.tag}`]), fail(1)],
    [commandKey('git', ['ls-remote', '--exit-code', '--tags', 'origin', config.tag]), fail(2)]
  ]);

  const runner: CommandRunner = {
    run(command, args, options) {
      const call: RecordedCall =
        options?.cwd === undefined ? { command, args: [...args] } : { command, args: [...args], cwd: options.cwd };
      calls.push(call);

      if (command === 'git' && args[0] === 'worktree' && args[1] === 'add' && args[2] !== undefined) {
        mkdirSync(args[2], { recursive: true });
        return ok('');
      }
      if (command === 'gh' && args[0] === 'pr' && args[1] === 'create') {
        return overrides['gh pr create'] ?? ok(`${prUrl}\n`);
      }

      const key = commandKey(command, args);
      return overrides[key] ?? defaults.get(key) ?? ok('');
    }
  };

  return { runner, calls };
}

describe('parseIncrement', () => {
  it.each(['major', 'minor', 'patch'] satisfies Array<ReleaseIncrement>)("accepts '%s'", (value) => {
    expect(parseIncrement([value])).toBe(value);
  });

  it('throws with no arguments or extra arguments', () => {
    expect(() => parseIncrement([])).toThrow(ReleaseError);
    expect(() => parseIncrement(['minor', 'extra'])).toThrow(ReleaseError);
  });

  it('throws on an unrecognized increment', () => {
    expect(() => parseIncrement(['prerelease'])).toThrow(/must be exactly one of/);
  });
});

describe('computeNextVersion', () => {
  it('increments major, minor, and patch versions', () => {
    expect(computeNextVersion('1.2.3', 'major')).toBe('2.0.0');
    expect(computeNextVersion('1.2.3', 'minor')).toBe('1.3.0');
    expect(computeNextVersion('1.2.3', 'patch')).toBe('1.2.4');
  });

  it.each(['v1.0.0', '1.0', '01.0.0', '1.0.0-beta.1', '1.0.0+build.1', 'not-a-version'])(
    "rejects non-strict-stable current version '%s'",
    (current) => {
      expect(() => computeNextVersion(current, 'patch')).toThrow(ReleaseError);
    }
  );
});

describe('bumpPackageJson', () => {
  it('updates only the version field, preserving everything else byte-for-byte', () => {
    const updated = bumpPackageJson(PACKAGE_JSON_FIXTURE, '1.0.0', '1.1.0');
    expect(updated).toBe(PACKAGE_JSON_FIXTURE.replace('"version": "1.0.0"', '"version": "1.1.0"'));
  });

  it('throws when the current version does not match or is missing', () => {
    expect(() => bumpPackageJson(PACKAGE_JSON_FIXTURE, '9.9.9', '1.1.0')).toThrow(/expected '9\.9\.9'/);
    expect(() => bumpPackageJson('{\n  "name": "x"\n}', '1.0.0', '1.1.0')).toThrow(/has no top-level "version" field/);
  });
});

describe('promoteChangelog', () => {
  it('promotes Next release to the version heading and inserts a new empty Next release', () => {
    const { content, notes } = promoteChangelog(CHANGELOG_FIXTURE, '1.1.0');
    expect(notes).toBe('- abc1234 (minor): Add new rule.');
    expect(content).toBe(
      `# Changelog

## Next release

## 1.1.0

- abc1234 (minor): Add new rule.

## 1.0.0

- Initial release.
`
    );
  });

  it('throws when Next release is missing or empty', () => {
    expect(() => promoteChangelog('# Changelog\n\n## 1.0.0\n\n- init\n', '1.1.0')).toThrow(
      /has no "## Next release" heading/
    );
    expect(() => promoteChangelog('# Changelog\n\n## Next release\n\n## 1.0.0\n\n- init\n', '1.1.0')).toThrow(
      /has no release notes to promote/
    );
  });
});

describe('parseGitHubSlug', () => {
  it('parses https and ssh remote URLs', () => {
    expect(parseGitHubSlug('https://github.com/adrianhall/oxlint-plugins.git')).toBe('adrianhall/oxlint-plugins');
    expect(parseGitHubSlug('https://github.com/adrianhall/oxlint-plugins')).toBe('adrianhall/oxlint-plugins');
    expect(parseGitHubSlug('git@github.com:adrianhall/oxlint-plugins.git')).toBe('adrianhall/oxlint-plugins');
  });

  it('throws on an unrecognized remote URL', () => {
    expect(() => parseGitHubSlug('/local/path/to/origin.git')).toThrow(/Could not parse a GitHub owner\/repo slug/);
  });
});

describe('createCommandRunner', () => {
  it('runs a real command and throws ReleaseError on spawn failure', () => {
    const runner = createCommandRunner();
    const result = runner.run('git', ['--version']);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/git version/);
    expect(() => runner.run('this-command-does-not-exist-anywhere', [])).toThrow(ReleaseError);
  });
});

const BRANCH = 'release-v1.1.0';
const TAG = 'v1.1.0';

function assertNoMutation(calls: ReadonlyArray<RecordedCall>): void {
  const mutating = calls.filter(
    (call) =>
      (call.command === 'git' && ['worktree', 'add', 'commit', 'push'].includes(call.args[0] ?? ''))
      || (call.command === 'gh' && call.args[0] === 'pr')
  );
  expect(mutating).toEqual([]);
}

describe('prepareRelease', () => {
  it('rejects preflight failures without mutating git state', async () => {
    const repoRoot = await makeRepoFixture();

    const notOnMain = makeFakeRunner({
      repoRoot,
      branch: BRANCH,
      tag: TAG,
      overrides: { [commandKey('git', ['rev-parse', '--abbrev-ref', 'HEAD'])]: ok('feature\n') }
    });
    await expect(prepareRelease(['minor'], { runner: notOnMain.runner, cwd: repoRoot })).rejects.toThrow(
      /Must be run on 'main'/
    );
    assertNoMutation(notOnMain.calls);

    const dirty = makeFakeRunner({
      repoRoot,
      branch: BRANCH,
      tag: TAG,
      overrides: { [commandKey('git', ['status', '--porcelain'])]: ok(' M package.json\n') }
    });
    await expect(prepareRelease(['minor'], { runner: dirty.runner, cwd: repoRoot })).rejects.toThrow(/must be clean/);
    assertNoMutation(dirty.calls);

    const existingTag = makeFakeRunner({
      repoRoot,
      branch: BRANCH,
      tag: TAG,
      overrides: { [commandKey('git', ['ls-remote', '--exit-code', '--tags', 'origin', TAG])]: ok('') }
    });
    await expect(prepareRelease(['minor'], { runner: existingTag.runner, cwd: repoRoot })).rejects.toThrow(
      /Remote tag 'v1\.1\.0' already exists/
    );
    assertNoMutation(existingTag.calls);
  });

  it('writes updated metadata into a fresh worktree and opens the PR', async () => {
    const repoRoot = await makeRepoFixture();
    const home = await makeTempDir('release-home-');
    const { runner, calls } = makeFakeRunner({ repoRoot, branch: BRANCH, tag: TAG });

    const result = await prepareRelease(['minor'], { runner, cwd: repoRoot, home });

    expect(result).toEqual({
      version: '1.1.0',
      branch: BRANCH,
      worktreePath: join(home, '.worktrees', `${basename(repoRoot)}-release-v1.1.0`),
      prUrl: DEFAULT_PR_URL
    });

    const [packageJson, changelog] = await Promise.all([
      readFile(join(result.worktreePath, 'package.json'), 'utf8'),
      readFile(join(result.worktreePath, 'CHANGELOG.md'), 'utf8')
    ]);
    expect(JSON.parse(packageJson)).toMatchObject({ version: '1.1.0' });
    expect(changelog).toContain('## Next release\n\n## 1.1.0\n\n- abc1234 (minor): Add new rule.');

    const addCall = calls.find((call) => call.command === 'git' && call.args[0] === 'add');
    expect(addCall?.args).toEqual(['add', 'package.json', 'CHANGELOG.md']);

    const prCall = calls.find((call) => call.command === 'gh' && call.args[0] === 'pr');
    expect(prCall?.args.slice(0, 8)).toEqual([
      'pr',
      'create',
      '--repo',
      'adrianhall/oxlint-plugins',
      '--base',
      'main',
      '--head',
      BRANCH
    ]);
  });
});
