/**
 * @file Offline unit and contract tests for the documentation site generator, link validator, public rule coverage, and
 *   GitHub Actions docs workflows.
 */

import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { buildDocs, DEFAULT_DOCS_BASE_PATH, DEFAULT_DOCS_ORIGIN } from '../../scripts/docs/build.ts';
import { checkDocs } from '../../scripts/docs/check.ts';
import type { FetchLike } from '../../scripts/docs/check.ts';
import {
  createSlugger,
  extractHeadings,
  extractMarkdownLinks,
  parseFrontmatter,
  renderMarkdownToHtml,
  rewriteMarkdownLinks,
  slugifyHeading
} from '../../scripts/docs/markdown.ts';
import { cfPlugin } from '../../src/index.ts';

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const DOCS_SOURCE_DIR = join(REPO_ROOT, 'docs', 'site');

const tempDirs: Array<string> = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface RecordedFetchCall {
  readonly url: string;
  readonly method: string;
}

interface OkFetchStub {
  readonly fetchImpl: FetchLike;
  readonly calls: Array<RecordedFetchCall>;
}

function makeOkFetch(): OkFetchStub {
  const calls: Array<RecordedFetchCall> = [];
  const fetchImpl: FetchLike = (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET' });
    return Promise.resolve({ ok: true, status: 200 });
  };
  return { fetchImpl, calls };
}

const alwaysBrokenOxcFetch: FetchLike = (url) => {
  if (new URL(url).hostname === 'oxc.rs') {
    return Promise.resolve({ ok: false, status: 404 });
  }
  return Promise.resolve({ ok: true, status: 200 });
};

describe('markdown helpers', () => {
  it('parses frontmatter and rejects missing delimiters or required fields', () => {
    const parsed = parseFrontmatter(
      [
        '---',
        'title: "Quick start"',
        'navTitle: Quick start',
        'description: Install and configure the plugin.',
        'section: Getting started',
        'order: 2',
        '---',
        '',
        '# Quick start',
        '',
        'Hello.'
      ].join('\n'),
      'quick-start.md'
    );
    expect(parsed.frontmatter).toEqual({
      title: 'Quick start',
      navTitle: 'Quick start',
      description: 'Install and configure the plugin.',
      section: 'Getting started',
      order: 2
    });
    expect(parsed.body).toBe('# Quick start\n\nHello.\n');

    expect(() => parseFrontmatter('# Missing frontmatter\n', 'bad.md')).toThrow(/missing opening frontmatter/);
    expect(() => parseFrontmatter('---\ntitle: Only title\n---\n', 'bad.md')).toThrow(
      /frontmatter requires title, description, section, and order/
    );
  });

  it('generates GitHub-style heading slugs and disambiguates duplicates', () => {
    expect(slugifyHeading('`cf/require-ai-gateway`')).toBe('cfrequire-ai-gateway');
    expect(slugifyHeading('Rule scoping & excluding files')).toBe('rule-scoping-excluding-files');

    const slugger = createSlugger();
    expect(slugger('Examples')).toBe('examples');
    expect(slugger('Examples')).toBe('examples-1');
    expect(slugger('Examples')).toBe('examples-2');
  });

  it('renders headings, tables, lists, blockquotes, inline formatting, and escaped code blocks', () => {
    const markdown = [
      '# Title',
      '',
      'A **bold** and *italic* paragraph with `const x = "<tag>"` and [a link](./quick-start.md).',
      '',
      '> Quoted note.',
      '',
      '| Rule | Status |',
      '| --- | --- |',
      '| `cf/test` | Ready |',
      '',
      '- First item',
      '- Second item',
      '',
      '```ts',
      'const html = "<div>hello</div>";',
      '```'
    ].join('\n');

    const rendered = renderMarkdownToHtml(markdown, {
      resolveHref: (href) => (href === './quick-start.md' ? '/oxlint-plugins/quick-start/' : href)
    });

    expect(rendered.headings).toEqual([{ level: 1, text: 'Title', id: 'title' }]);
    expect(rendered.html).toContain('<h1 id="title">Title</h1>');
    expect(rendered.html).toContain('<strong>bold</strong>');
    expect(rendered.html).toContain('<em>italic</em>');
    expect(rendered.html).toContain('<code>const x = &quot;&lt;tag&gt;&quot;</code>');
    expect(rendered.html).toContain('<a href="/oxlint-plugins/quick-start/">a link</a>');
    expect(rendered.html).toContain('<blockquote><p>Quoted note.</p></blockquote>');
    expect(rendered.html).toContain('<table><thead><tr><th>Rule</th><th>Status</th></tr></thead>');
    expect(rendered.html).toContain('<ul><li>First item</li><li>Second item</li></ul>');
    expect(rendered.html).toContain(
      '<pre data-lang="ts"><code class="language-ts">const html = &quot;&lt;div&gt;hello&lt;/div&gt;&quot;;</code></pre>'
    );
  });

  it('rewrites and extracts Markdown links while ignoring code blocks and inline code', () => {
    const markdown = [
      'See [Quick start](./quick-start.md) and `[ignored](./nope.md)`.',
      '',
      '```md',
      '[fenced](./ignored.md)',
      '```',
      '',
      'Also [FAQs](./faqs.md#limits).'
    ].join('\n');

    expect(extractMarkdownLinks(markdown)).toEqual(['./quick-start.md', './faqs.md#limits']);
    expect(extractHeadings('# One\n\n```md\n# Not a heading\n```\n\n## Two\n')).toEqual([
      { level: 1, text: 'One', id: 'one' },
      { level: 2, text: 'Two', id: 'two' }
    ]);

    const rewritten = rewriteMarkdownLinks(markdown, (href) => `/oxlint-plugins/${href.replace(/^\.\//, '')}`);
    expect(rewritten).toContain('[Quick start](/oxlint-plugins/quick-start.md)');
    expect(rewritten).toContain('`[ignored](./nope.md)`');
    expect(rewritten).toContain('[fenced](./ignored.md)');
    expect(rewritten).toContain('[FAQs](/oxlint-plugins/faqs.md#limits)');
  });
});

describe('buildDocs and checkDocs', () => {
  it('builds the real docs site under /oxlint-plugins and passes full validation', async () => {
    const outDir = await makeTempDir('oxlint-docs-subpath-');
    const built = await buildDocs({
      sourceDir: DOCS_SOURCE_DIR,
      outDir,
      origin: DEFAULT_DOCS_ORIGIN,
      basePath: DEFAULT_DOCS_BASE_PATH
    });

    expect(built.origin).toBe('https://adrianhall.github.io');
    expect(built.basePath).toBe('/oxlint-plugins');
    expect(built.pages.map((page) => page.routePath)).toEqual([
      '/',
      '/quick-start/',
      '/rules/',
      '/rules/require-ai-gateway/',
      '/rules/no-overprovisioned-access-policy/',
      '/faqs/',
      '/contributing/'
    ]);

    for (const required of [
      'index.html',
      'index.md',
      'quick-start/index.html',
      'quick-start.md',
      'rules/index.html',
      'rules.md',
      'rules/require-ai-gateway/index.html',
      'rules/require-ai-gateway.md',
      'rules/no-overprovisioned-access-policy/index.html',
      'rules/no-overprovisioned-access-policy.md',
      'faqs/index.html',
      'faqs.md',
      'contributing/index.html',
      'contributing.md',
      'llms.txt',
      'sitemap.xml',
      'robots.txt',
      '.nojekyll',
      'assets/styles.css',
      'assets/favicon.svg'
    ]) {
      expect(existsSync(join(outDir, required)), `expected ${required} to exist`).toBe(true);
    }

    // Verify every public rule exported by cfPlugin has a dedicated page and llms.txt entry.
    const llmsTxt = await readFile(join(outDir, 'llms.txt'), 'utf8');
    const exportedRuleNames = Object.keys(cfPlugin.rules ?? {});
    expect(exportedRuleNames.length).toBeGreaterThan(0);
    for (const ruleName of exportedRuleNames) {
      expect(existsSync(join(outDir, 'rules', ruleName, 'index.html'))).toBe(true);
      expect(existsSync(join(outDir, 'rules', `${ruleName}.md`))).toBe(true);
      expect(llmsTxt).toContain(`https://adrianhall.github.io/oxlint-plugins/rules/${ruleName}.md`);
    }

    const homeHtml = await readFile(join(outDir, 'index.html'), 'utf8');
    expect(homeHtml).toContain('<link rel="canonical" href="https://adrianhall.github.io/oxlint-plugins/">');
    expect(homeHtml).toContain('<link rel="alternate" type="text/markdown"');
    expect(homeHtml).toContain('href="/oxlint-plugins/index.md"');
    expect(homeHtml).toContain('href="/oxlint-plugins/llms.txt"');
    expect(homeHtml).toContain('href="/oxlint-plugins/assets/styles.css"');

    const { fetchImpl, calls } = makeOkFetch();
    const report = await checkDocs({
      outDir,
      origin: DEFAULT_DOCS_ORIGIN,
      basePath: DEFAULT_DOCS_BASE_PATH,
      fetchImpl,
      retryDelayMs: 0
    });
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);
    expect(report.checkedHtmlFiles).toBe(7);
    expect(report.checkedMarkdownFiles).toBe(7);
    expect(report.checkedInternalLinks).toBeGreaterThan(20);
    expect(report.checkedExternalLinks).toBeGreaterThan(0);
    expect(calls.length).toBe(report.checkedExternalLinks);
  });

  it('builds and validates cleanly at a root custom-domain base path', async () => {
    const outDir = await makeTempDir('oxlint-docs-root-');
    await buildDocs({
      sourceDir: DOCS_SOURCE_DIR,
      outDir,
      origin: 'https://docs.example.com',
      basePath: ''
    });

    const { fetchImpl } = makeOkFetch();
    const report = await checkDocs({
      outDir,
      origin: 'https://docs.example.com',
      basePath: '',
      fetchImpl,
      retryDelayMs: 0
    });
    expect(report.errors).toEqual([]);
    expect(report.ok).toBe(true);

    const llmsTxt = await readFile(join(outDir, 'llms.txt'), 'utf8');
    expect(llmsTxt).toContain('https://docs.example.com/quick-start.md');
    expect(llmsTxt).not.toContain('https://docs.example.com//');
  });

  it('fails when an internal HTML or asset link drops the /oxlint-plugins/ base path', async () => {
    const outDir = await makeTempDir('oxlint-docs-bad-base-');
    await buildDocs({ sourceDir: DOCS_SOURCE_DIR, outDir });

    const quickStartPath = join(outDir, 'quick-start', 'index.html');
    const html = await readFile(quickStartPath, 'utf8');
    await writeFile(
      quickStartPath,
      html
        .replace('href="/oxlint-plugins/faqs/"', 'href="/faqs/"')
        .replace('href="/oxlint-plugins/assets/styles.css"', 'href="/assets/styles.css"'),
      'utf8'
    );

    const report = await checkDocs({ outDir, checkExternal: false });
    expect(report.ok).toBe(false);
    expect(report.errors.some((error) => error.includes("'/faqs/'") && error.includes('/oxlint-plugins/'))).toBe(true);
    expect(
      report.errors.some((error) => error.includes("'/assets/styles.css'") && error.includes('/oxlint-plugins/'))
    ).toBe(true);
  });

  it('fails on broken routes, broken anchors, missing assets, missing Markdown alternates, and invalid llms.txt or sitemap', async () => {
    const outDir = await makeTempDir('oxlint-docs-broken-');
    await buildDocs({ sourceDir: DOCS_SOURCE_DIR, outDir });

    // Break an HTML route, anchor, asset, and alternate link.
    const indexPath = join(outDir, 'index.html');
    const indexHtml = await readFile(indexPath, 'utf8');
    await writeFile(
      indexPath,
      indexHtml
        .replace('href="/oxlint-plugins/quick-start/"', 'href="/oxlint-plugins/missing-page/"')
        .replace('href="#content"', 'href="#missing-anchor"')
        .replace('href="/oxlint-plugins/assets/favicon.svg"', 'href="/oxlint-plugins/assets/missing.svg"')
        .replace('href="/oxlint-plugins/index.md"', 'href="/oxlint-plugins/missing.md"'),
      'utf8'
    );

    // Break a Markdown anchor.
    const quickStartMdPath = join(outDir, 'quick-start.md');
    const quickStartMd = await readFile(quickStartMdPath, 'utf8');
    await writeFile(
      quickStartMdPath,
      `${quickStartMd}\n[Broken anchor](/oxlint-plugins/faqs.md#no-such-heading)\n`,
      'utf8'
    );

    // Break llms.txt and sitemap.xml.
    const llmsPath = join(outDir, 'llms.txt');
    const llmsTxt = await readFile(llmsPath, 'utf8');
    await writeFile(
      llmsPath,
      `${llmsTxt}- [Broken](https://adrianhall.github.io/oxlint-plugins/nope.md)\n- [Wrong base](https://adrianhall.github.io/quick-start.md)\n`,
      'utf8'
    );

    const sitemapPath = join(outDir, 'sitemap.xml');
    const sitemap = await readFile(sitemapPath, 'utf8');
    await writeFile(
      sitemapPath,
      sitemap.replace(
        '<loc>https://adrianhall.github.io/oxlint-plugins/faqs/</loc>',
        '<loc>https://adrianhall.github.io/oxlint-plugins/does-not-exist/</loc>'
      ),
      'utf8'
    );

    const report = await checkDocs({ outDir, checkExternal: false });
    expect(report.ok).toBe(false);
    expect(report.errors.some((error) => error.includes("broken internal link '/oxlint-plugins/missing-page/'"))).toBe(
      true
    );
    expect(report.errors.some((error) => error.includes("broken anchor '#missing-anchor'"))).toBe(true);
    expect(
      report.errors.some((error) => error.includes("broken internal link '/oxlint-plugins/assets/missing.svg'"))
    ).toBe(true);
    expect(report.errors.some((error) => error.includes("alternate Markdown link '/oxlint-plugins/missing.md'"))).toBe(
      true
    );
    expect(report.errors.some((error) => error.includes("broken anchor '#no-such-heading' in 'faqs.md'"))).toBe(true);
    expect(report.errors.some((error) => error.includes('llms.txt') && error.includes('nope.md'))).toBe(true);
    expect(report.errors.some((error) => error.includes('llms.txt') && error.includes('failed base-path check'))).toBe(
      true
    );
    expect(report.errors.some((error) => error.includes('sitemap.xml') && error.includes('does-not-exist'))).toBe(true);
    expect(
      report.errors.some((error) => error.includes("sitemap.xml: missing <loc> entry for HTML page 'faqs/index.html'"))
    ).toBe(true);
  });

  it('decodes HTML attributes once and rejects unsupported URL schemes', async () => {
    const outDir = await makeTempDir('oxlint-docs-link-validation-');
    await buildDocs({ sourceDir: DOCS_SOURCE_DIR, outDir });
    const indexPath = join(outDir, 'index.html');
    const html = await readFile(indexPath, 'utf8');
    await writeFile(
      indexPath,
      html.replace(
        '</article>',
        '<a href="#literal&amp;lt;">Literal entity</a><span id="literal&amp;lt;"></span>'
          + '<a href="#literal&lt;">Different anchor</a><a href="custom:example">Unsupported link</a></article>'
      )
    );

    const report = await checkDocs({ outDir, checkExternal: false });
    expect(report.errors).toHaveLength(2);
    expect(report.errors).toEqual([
      expect.stringContaining("broken anchor '#literal<'"),
      expect.stringContaining("unsupported URL scheme 'custom:'")
    ]);
  });

  it('retries transient external failures, falls back from HEAD 405 to GET, and honors documented exceptions', async () => {
    const outDir = await makeTempDir('oxlint-docs-ext-');
    await buildDocs({ sourceDir: DOCS_SOURCE_DIR, outDir });

    const attempts = new Map<string, number>();
    const flakyThenOkFetch: FetchLike = (url, init) => {
      const count = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, count);
      if (new URL(url).hostname === 'oxc.rs' && init?.method === 'HEAD') {
        return Promise.resolve({ ok: false, status: 405 });
      }
      if (new URL(url).hostname === 'github.com' && count === 1) {
        return Promise.resolve({ ok: false, status: 503 });
      }
      return Promise.resolve({ ok: true, status: 200 });
    };

    const passing = await checkDocs({
      outDir,
      fetchImpl: flakyThenOkFetch,
      maxRetries: 2,
      retryDelayMs: 0,
      externalExceptions: [{ pattern: /ignore-comments\.html$/, reason: 'Simulated exception for test' }]
    });
    expect(passing.errors).toEqual([]);
    expect(passing.ok).toBe(true);
    expect(passing.skippedExternalLinks).toEqual([
      {
        url: 'https://oxc.rs/docs/guide/usage/linter/ignore-comments.html',
        reason: 'Simulated exception for test'
      }
    ]);

    const failing = await checkDocs({
      outDir,
      fetchImpl: alwaysBrokenOxcFetch,
      maxRetries: 1,
      retryDelayMs: 0
    });
    expect(failing.ok).toBe(false);
    expect(failing.errors.some((error) => error.includes('oxc.rs') && error.includes('HTTP 404'))).toBe(true);
  });
});

describe('GitHub Actions documentation workflow contracts', () => {
  it('wires Check docs into ci-pass on pull requests and pushes to main', async () => {
    const ciYaml = await readFile(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYaml).toContain('check-docs:');
    expect(ciYaml).toContain('pnpm run docs:build');
    expect(ciYaml).toContain('pnpm run docs:check');
    expect(ciYaml).toContain('needs: [check, test, check-docs]');
  });

  it('deploys docs from release tags only after publish and github-release succeed', async () => {
    const releaseYaml = await readFile(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
    expect(releaseYaml).toContain("tags:\n      - 'v*.*.*'");
    expect(releaseYaml).not.toContain('pull_request:');
    expect(releaseYaml).toContain('deploy-docs:');
    expect(releaseYaml).toContain('needs: [publish, github-release]');
    expect(releaseYaml).toContain('pages: write');
    expect(releaseYaml).toContain('id-token: write');
    expect(releaseYaml).toContain('name: github-pages');
    expect(releaseYaml).toContain('actions/configure-pages@v6');
    expect(releaseYaml).toContain('actions/upload-pages-artifact@v5');
    expect(releaseYaml).toContain('actions/deploy-pages@v5');
  });
});
