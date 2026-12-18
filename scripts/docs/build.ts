/**
 * @file Static documentation site generator for `@adrianhall/oxlint-plugins`. Builds semantic HTML pages, equivalent
 *   plain Markdown URLs, `llms.txt`, `sitemap.xml`, `robots.txt`, and static assets from a single shared Markdown
 *   source under `docs/site/`.
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { escapeHtml, parseFrontmatter, renderMarkdownToHtml, rewriteMarkdownLinks } from './markdown.ts';
import type { MarkdownHeading, PageFrontmatter } from './markdown.ts';

/**
 * Default canonical GitHub Pages origin.
 */
export const DEFAULT_DOCS_ORIGIN = 'https://adrianhall.github.io';

/**
 * Default GitHub Pages project base path.
 */
export const DEFAULT_DOCS_BASE_PATH = '/oxlint-plugins';

/**
 * Default authored Markdown directory relative to repository root.
 */
export const DEFAULT_SOURCE_DIR = 'docs/site';

/**
 * Default generated static site output directory relative to repository root.
 */
export const DEFAULT_OUT_DIR = 'dist-docs';

const REPO_URL = 'https://github.com/adrianhall/oxlint-plugins';
const SITE_TITLE = '@adrianhall/oxlint-plugins';
const SITE_SUMMARY =
  'Opt-in Oxlint JavaScript rules (`cf` plugin namespace) enforcing Cloudflare architecture and security best practices. Requires Node.js 24.11+ (on 24.x) or 26+ and Vite+ 1.8+.';

/**
 * Options for {@link buildDocs}.
 */
export interface BuildDocsOptions {
  /**
   * Directory containing source `.md` files. Defaults to `docs/site`.
   */
  readonly sourceDir?: string;
  /**
   * Output directory for generated HTML, Markdown, assets, and indices. Defaults to `dist-docs`.
   */
  readonly outDir?: string;
  /**
   * Public site origin (e.g. `https://adrianhall.github.io`).
   */
  readonly origin?: string;
  /**
   * Public site base path (e.g. `/oxlint-plugins` or `""` for root).
   */
  readonly basePath?: string;
}

/**
 * Built page metadata returned by {@link buildDocs}.
 */
export interface BuiltDocPage {
  /**
   * POSIX path relative to `sourceDir`, e.g. `rules/require-ai-gateway.md`.
   */
  readonly sourceRelPath: string;
  /**
   * Normalized route path without `basePath`, e.g. `/rules/require-ai-gateway/`.
   */
  readonly routePath: string;
  /**
   * HTML output path relative to `outDir`, e.g. `rules/require-ai-gateway/index.html`.
   */
  readonly htmlRelPath: string;
  /**
   * Plain Markdown output path relative to `outDir`, e.g. `rules/require-ai-gateway.md`.
   */
  readonly mdRelPath: string;
  /**
   * Root-relative HTML href including `basePath`, e.g. `/oxlint-plugins/rules/require-ai-gateway/`.
   */
  readonly htmlHref: string;
  /**
   * Root-relative Markdown href including `basePath`, e.g. `/oxlint-plugins/rules/require-ai-gateway.md`.
   */
  readonly mdHref: string;
  /**
   * Canonical absolute HTML URL.
   */
  readonly canonicalUrl: string;
  /**
   * Canonical absolute Markdown URL.
   */
  readonly markdownUrl: string;
  /**
   * Parsed frontmatter metadata.
   */
  readonly frontmatter: PageFrontmatter;
  /**
   * Headings extracted from the page body.
   */
  readonly headings: ReadonlyArray<MarkdownHeading>;
}

/**
 * Summary returned by {@link buildDocs}.
 */
export interface BuildDocsResult {
  /**
   * Absolute path to the generated output directory.
   */
  readonly outDir: string;
  /**
   * Normalized site origin.
   */
  readonly origin: string;
  /**
   * Normalized base path (`""` or `/segment`).
   */
  readonly basePath: string;
  /**
   * Ordered list of generated documentation pages.
   */
  readonly pages: ReadonlyArray<BuiltDocPage>;
}

/**
 * Validates and normalizes a site origin (`https://host` without trailing slash).
 *
 * @param rawOrigin - Candidate origin URL.
 * @returns Normalized origin string.
 */
export function normalizeOrigin(rawOrigin: string): string {
  const trimmed = rawOrigin.trim().replace(/\/+$/, '');
  const parsed = URL.parse(trimmed);
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    throw new Error(`DOCS_ORIGIN must be a valid http(s) URL; received '${rawOrigin}'`);
  }
  return parsed.origin;
}

/**
 * Normalizes a base path to `""` (site root) or `"/path"` (leading slash, no trailing slash).
 *
 * @param rawBasePath - Candidate base path.
 * @returns Normalized base path.
 */
export function normalizeBasePath(rawBasePath: string): string {
  const trimmed = rawBasePath.trim();
  if (trimmed === '' || trimmed === '/') {
    return '';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
}

interface RouteMapping {
  readonly routePath: string;
  readonly htmlRelPath: string;
  readonly mdRelPath: string;
}

function mapSourceToRoute(sourceRelPath: string): RouteMapping {
  const normalized = posix.normalize(sourceRelPath.replaceAll('\\', '/')).replace(/^\.\//, '');
  if (normalized === 'index.md') {
    return {
      routePath: '/',
      htmlRelPath: 'index.html',
      mdRelPath: 'index.md'
    };
  }
  if (normalized.endsWith('/index.md')) {
    const stem = normalized.slice(0, -'/index.md'.length);
    return {
      routePath: `/${stem}/`,
      htmlRelPath: `${stem}/index.html`,
      mdRelPath: `${stem}.md`
    };
  }
  const stem = normalized.replace(/\.md$/, '');
  return {
    routePath: `/${stem}/`,
    htmlRelPath: `${stem}/index.html`,
    mdRelPath: `${stem}.md`
  };
}

interface SplitFragment {
  readonly pathPart: string;
  readonly fragment: string;
}

function splitFragment(href: string): SplitFragment {
  const hashIndex = href.indexOf('#');
  if (hashIndex < 0) {
    return { pathPart: href, fragment: '' };
  }
  return {
    pathPart: href.slice(0, hashIndex),
    fragment: href.slice(hashIndex)
  };
}

function resolveSourceLink(
  sourceRelPath: string,
  href: string,
  basePath: string,
  targetMode: 'html' | 'markdown'
): string {
  const trimmed = href.trim();
  if (
    trimmed.length === 0
    || trimmed.startsWith('#')
    || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)
    || trimmed.startsWith('//')
  ) {
    return trimmed;
  }

  // Root-relative links are left intact so link validation can flag any path missing basePath.
  if (trimmed.startsWith('/')) {
    return trimmed;
  }

  const { pathPart, fragment } = splitFragment(trimmed);
  const resolvedPosix = posix.normalize(posix.join(posix.dirname(sourceRelPath), pathPart));

  if (resolvedPosix === 'llms.txt' || resolvedPosix === 'sitemap.xml' || resolvedPosix === 'robots.txt') {
    return `${basePath}/${resolvedPosix}${fragment}`;
  }

  if (resolvedPosix.endsWith('.md') && !resolvedPosix.startsWith('..')) {
    const mapped = mapSourceToRoute(resolvedPosix);
    if (targetMode === 'html') {
      return `${basePath}${mapped.routePath}${fragment}`;
    }
    return `${basePath}/${mapped.mdRelPath}${fragment}`;
  }

  return `${basePath}/${resolvedPosix}${fragment}`;
}

async function collectMarkdownFiles(rootDir: string, currentDir: string = rootDir): Promise<Array<string>> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files: Array<string> = [];
  for (const entry of entries) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectMarkdownFiles(rootDir, fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(relative(rootDir, fullPath).replaceAll('\\', '/'));
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

function renderSidebar(pages: ReadonlyArray<BuiltDocPage>, currentPage: BuiltDocPage, basePath: string): string {
  const sections = new Map<string, Array<BuiltDocPage>>();
  for (const page of pages) {
    const list = sections.get(page.frontmatter.section) ?? [];
    list.push(page);
    sections.set(page.frontmatter.section, list);
  }

  const sectionHtml = [...sections.entries()]
    .map(([sectionName, sectionPages]) => {
      const items = sectionPages
        .map((page) => {
          const isCurrent = page.routePath === currentPage.routePath;
          const label = page.frontmatter.navTitle ?? page.frontmatter.title;
          const currentAttr = isCurrent ? ' aria-current="page" class="nav-link is-active"' : ' class="nav-link"';
          return `<li><a href="${escapeHtml(page.htmlHref)}"${currentAttr}>${escapeHtml(label)}</a></li>`;
        })
        .join('');
      return `<div class="nav-group"><p class="nav-heading">${escapeHtml(sectionName)}</p><ul>${items}</ul></div>`;
    })
    .join('');

  const agentLinks = [
    `<div class="nav-group"><p class="nav-heading">Agent resources</p><ul>`,
    `<li><a class="nav-link" href="${escapeHtml(currentPage.mdHref)}">View page as Markdown</a></li>`,
    `<li><a class="nav-link" href="${escapeHtml(`${basePath}/llms.txt`)}">llms.txt index</a></li>`,
    `<li><a class="nav-link" href="${escapeHtml(`${basePath}/sitemap.xml`)}">XML sitemap</a></li>`,
    '</ul></div>'
  ].join('');

  return `${sectionHtml}${agentLinks}`;
}

function renderOnThisPage(headings: ReadonlyArray<MarkdownHeading>): string {
  const tocHeadings = headings.filter((heading) => heading.level === 2);
  if (tocHeadings.length < 2) {
    return '';
  }
  const items = tocHeadings
    .map((heading) => `<li><a href="#${escapeHtml(heading.id)}">${escapeHtml(heading.text)}</a></li>`)
    .join('');
  return `<nav class="toc" aria-label="On this page"><p class="toc-title">On this page</p><ul>${items}</ul></nav>`;
}

function renderPager(pages: ReadonlyArray<BuiltDocPage>, currentIndex: number): string {
  const prev = pages[currentIndex - 1];
  const next = pages[currentIndex + 1];
  if (prev === undefined && next === undefined) {
    return '';
  }
  const prevHtml =
    prev === undefined
      ? '<span></span>'
      : `<a class="pager-link pager-prev" href="${escapeHtml(prev.htmlHref)}"><span class="pager-label">Previous</span><span class="pager-title">${escapeHtml(prev.frontmatter.navTitle ?? prev.frontmatter.title)}</span></a>`;
  const nextHtml =
    next === undefined
      ? '<span></span>'
      : `<a class="pager-link pager-next" href="${escapeHtml(next.htmlHref)}"><span class="pager-label">Next</span><span class="pager-title">${escapeHtml(next.frontmatter.navTitle ?? next.frontmatter.title)}</span></a>`;
  return `<nav class="pager" aria-label="Page navigation">${prevHtml}${nextHtml}</nav>`;
}

function renderHtmlDocument(
  page: BuiltDocPage,
  bodyHtml: string,
  pages: ReadonlyArray<BuiltDocPage>,
  pageIndex: number,
  basePath: string
): string {
  const isHome = page.routePath === '/';
  const documentTitle = isHome
    ? `${SITE_TITLE} — ${page.frontmatter.title}`
    : `${page.frontmatter.title} | ${SITE_TITLE}`;
  const topNavItems = pages.filter(
    (candidate) =>
      candidate.routePath === '/quick-start/'
      || candidate.routePath === '/rules/'
      || candidate.routePath === '/faqs/'
      || candidate.routePath === '/contributing/'
  );
  const topNavHtml = topNavItems
    .map((item) => {
      const isActive =
        item.routePath === page.routePath || (item.routePath === '/rules/' && page.routePath.startsWith('/rules/'));
      const activeAttr = isActive ? ' class="top-link is-active"' : ' class="top-link"';
      return `<a href="${escapeHtml(item.htmlHref)}"${activeAttr}>${escapeHtml(item.frontmatter.navTitle ?? item.frontmatter.title)}</a>`;
    })
    .join('');

  const breadcrumbHtml = isHome
    ? ''
    : `<nav class="breadcrumb" aria-label="Breadcrumb"><a href="${escapeHtml(`${basePath}/`)}">Docs</a><span aria-hidden="true">/</span><span>${escapeHtml(page.frontmatter.navTitle ?? page.frontmatter.title)}</span></nav>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(documentTitle)}</title>
    <meta name="description" content="${escapeHtml(page.frontmatter.description)}">
    <meta property="og:title" content="${escapeHtml(documentTitle)}">
    <meta property="og:description" content="${escapeHtml(page.frontmatter.description)}">
    <meta property="og:type" content="website">
    <meta property="og:url" content="${escapeHtml(page.canonicalUrl)}">
    <link rel="canonical" href="${escapeHtml(page.canonicalUrl)}">
    <link rel="alternate" type="text/markdown" title="Markdown version of ${escapeHtml(page.frontmatter.title)}" href="${escapeHtml(page.mdHref)}">
    <link rel="icon" type="image/svg+xml" href="${escapeHtml(`${basePath}/assets/favicon.svg`)}">
    <link rel="stylesheet" href="${escapeHtml(`${basePath}/assets/styles.css`)}">
  </head>
  <body>
    <a class="skip-link" href="#content">Skip to content</a>
    <header class="site-header">
      <div class="header-inner">
        <a class="brand" href="${escapeHtml(`${basePath}/`)}">${escapeHtml(SITE_TITLE)}</a>
        <nav class="top-nav" aria-label="Primary">${topNavHtml}</nav>
        <div class="header-actions">
          <a class="pill-link" href="${escapeHtml(page.mdHref)}">Markdown</a>
          <a class="pill-link" href="${escapeHtml(`${basePath}/llms.txt`)}">llms.txt</a>
          <a class="pill-link" href="${escapeHtml(REPO_URL)}">GitHub</a>
        </div>
      </div>
    </header>
    <div class="layout">
      <aside class="sidebar" aria-label="Documentation navigation">
        ${renderSidebar(pages, page, basePath)}
      </aside>
      <main id="content" class="content">
        <div class="content-meta">
          ${breadcrumbHtml}
          <a class="raw-md-link" href="${escapeHtml(page.mdHref)}">Plain Markdown (.md)</a>
        </div>
        ${renderOnThisPage(page.headings)}
        <article class="prose">
          ${bodyHtml}
        </article>
        ${renderPager(pages, pageIndex)}
      </main>
    </div>
    <footer class="site-footer">
      <div class="footer-inner">
        <p>${escapeHtml(SITE_TITLE)} &middot; MIT License</p>
        <p class="footer-links">
          <a href="${escapeHtml(page.mdHref)}">Markdown</a>
          <a href="${escapeHtml(`${basePath}/llms.txt`)}">llms.txt</a>
          <a href="${escapeHtml(`${basePath}/sitemap.xml`)}">Sitemap</a>
          <a href="${escapeHtml(REPO_URL)}">GitHub</a>
        </p>
      </div>
    </footer>
  </body>
</html>
`;
}

function buildLlmsTxt(pages: ReadonlyArray<BuiltDocPage>): string {
  const sections = new Map<string, Array<BuiltDocPage>>();
  for (const page of pages) {
    const list = sections.get(page.frontmatter.section) ?? [];
    list.push(page);
    sections.set(page.frontmatter.section, list);
  }

  const lines: Array<string> = [`# ${SITE_TITLE}`, '', `> ${SITE_SUMMARY}`, ''];
  for (const [sectionName, sectionPages] of sections.entries()) {
    lines.push(`## ${sectionName}`, '');
    for (const page of sectionPages) {
      const label = page.frontmatter.navTitle ?? page.frontmatter.title;
      lines.push(`- [${label}](${page.markdownUrl}): ${page.frontmatter.description}`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trim()}\n`;
}

function buildSitemapXml(pages: ReadonlyArray<BuiltDocPage>): string {
  const entries = pages.map((page) => `  <url>\n    <loc>${escapeHtml(page.canonicalUrl)}</loc>\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}

function buildRobotsTxt(origin: string, basePath: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${origin}${basePath}/sitemap.xml\n`;
}

const STYLESHEET = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --bg-subtle: #f6f8fa;
  --bg-code: #f3f5f7;
  --text: #14171a;
  --text-muted: #52606d;
  --border: #d9e2ec;
  --accent: #d95d00;
  --accent-bg: #fff4eb;
  --font-sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0f1419;
    --bg-subtle: #161d24;
    --bg-code: #1b242d;
    --text: #f0f4f8;
    --text-muted: #9fb3c8;
    --border: #2a3642;
    --accent: #ff8a3d;
    --accent-bg: #2a1c12;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: var(--font-sans);
  font-size: 16px;
  line-height: 1.65;
  color: var(--text);
  background: var(--bg);
}

a {
  color: var(--accent);
  text-decoration-thickness: 1px;
  text-underline-offset: 2px;
}

a:hover {
  text-decoration-thickness: 2px;
}

.skip-link {
  position: absolute;
  left: -9999px;
  top: 0;
  padding: 0.5rem 1rem;
  background: var(--accent);
  color: #ffffff;
  z-index: 100;
}

.skip-link:focus {
  left: 0.75rem;
  top: 0.75rem;
}

.site-header {
  position: sticky;
  top: 0;
  z-index: 10;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.header-inner {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0.75rem 1.25rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1.5rem;
}

.brand {
  font-weight: 700;
  font-size: 1rem;
  color: var(--text);
  text-decoration: none;
}

.top-nav,
.header-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.top-link {
  color: var(--text-muted);
  text-decoration: none;
  font-size: 0.95rem;
  font-weight: 500;
}

.top-link:hover,
.top-link.is-active {
  color: var(--accent);
}

.pill-link {
  font-size: 0.82rem;
  font-weight: 600;
  padding: 0.25rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  text-decoration: none;
  color: var(--text);
  background: var(--bg-subtle);
}

.pill-link:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.layout {
  max-width: 1200px;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 3rem;
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  gap: 2.5rem;
}

.sidebar {
  border-right: 1px solid var(--border);
  padding-right: 1.25rem;
}

.nav-group {
  margin-bottom: 1.5rem;
}

.nav-heading {
  margin: 0 0 0.45rem;
  font-size: 0.75rem;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.sidebar ul {
  list-style: none;
  margin: 0;
  padding: 0;
}

.sidebar li {
  margin: 0.15rem 0;
}

.nav-link {
  display: block;
  padding: 0.3rem 0.55rem;
  border-radius: 6px;
  color: var(--text);
  text-decoration: none;
  font-size: 0.92rem;
}

.nav-link:hover {
  background: var(--bg-subtle);
}

.nav-link.is-active {
  background: var(--accent-bg);
  color: var(--accent);
  font-weight: 600;
}

.content {
  min-width: 0;
  max-width: 820px;
}

.content-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 1rem;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.breadcrumb {
  display: flex;
  align-items: center;
  gap: 0.45rem;
}

.raw-md-link {
  font-family: var(--font-mono);
  font-size: 0.8rem;
}

.toc {
  margin: 0 0 1.5rem;
  padding: 0.85rem 1rem;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  border-radius: 8px;
}

.toc-title {
  margin: 0 0 0.4rem;
  font-size: 0.8rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}

.toc ul {
  margin: 0;
  padding-left: 1.15rem;
}

.prose h1 {
  margin: 0 0 1rem;
  font-size: 2rem;
  line-height: 1.25;
}

.prose h2 {
  margin: 2rem 0 0.75rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--border);
  font-size: 1.35rem;
  line-height: 1.3;
}

.prose h3 {
  margin: 1.5rem 0 0.5rem;
  font-size: 1.1rem;
}

.prose p,
.prose ul,
.prose ol,
.prose pre,
.prose blockquote,
.prose .table-wrap {
  margin: 0 0 1rem;
}

.prose code {
  font-family: var(--font-mono);
  font-size: 0.88em;
  background: var(--bg-code);
  padding: 0.12rem 0.35rem;
  border-radius: 4px;
}

.prose pre {
  background: var(--bg-code);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem;
  overflow-x: auto;
  line-height: 1.5;
}

.prose pre code {
  background: transparent;
  padding: 0;
  font-size: 0.86rem;
}

.prose blockquote {
  border-left: 3px solid var(--accent);
  padding: 0.25rem 0 0.25rem 1rem;
  color: var(--text-muted);
}

.table-wrap {
  overflow-x: auto;
}

.prose table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.94rem;
}

.prose th,
.prose td {
  text-align: left;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--border);
  vertical-align: top;
}

.prose th {
  background: var(--bg-subtle);
  font-weight: 600;
}

.pager {
  margin-top: 2.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}

.pager-link {
  display: flex;
  flex-direction: column;
  padding: 0.75rem 1rem;
  border: 1px solid var(--border);
  border-radius: 8px;
  text-decoration: none;
}

.pager-link:hover {
  border-color: var(--accent);
}

.pager-next {
  text-align: right;
}

.pager-label {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.pager-title {
  font-weight: 600;
}

.site-footer {
  border-top: 1px solid var(--border);
  background: var(--bg-subtle);
}

.footer-inner {
  max-width: 1200px;
  margin: 0 auto;
  padding: 1.25rem;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  font-size: 0.88rem;
  color: var(--text-muted);
}

.footer-inner p {
  margin: 0;
}

.footer-links {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
}

@media (max-width: 860px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem;
  }

  .sidebar {
    border-right: 0;
    border-bottom: 1px solid var(--border);
    padding-right: 0;
    padding-bottom: 1rem;
  }

  .pager {
    grid-template-columns: minmax(0, 1fr);
  }
}
`;

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#d95d00"/>
  <text x="32" y="42" text-anchor="middle" font-family="system-ui, sans-serif" font-size="28" font-weight="700" fill="#ffffff">cf</text>
</svg>
`;

/**
 * Builds the documentation site into `outDir` with HTML pages, equivalent plain Markdown files, `llms.txt`,
 * `sitemap.xml`, `robots.txt`, and static assets.
 *
 * @param options - Build paths, site origin, and GitHub Pages base path.
 * @returns Built page manifest and normalized site configuration.
 */
export async function buildDocs(options: BuildDocsOptions = {}): Promise<BuildDocsResult> {
  const sourceDir = resolve(options.sourceDir ?? DEFAULT_SOURCE_DIR);
  const outDir = resolve(options.outDir ?? DEFAULT_OUT_DIR);
  const envOrigin = process.env['DOCS_ORIGIN']?.trim();
  const origin = normalizeOrigin(
    options.origin ?? (envOrigin && envOrigin.length > 0 ? envOrigin : DEFAULT_DOCS_ORIGIN)
  );
  const basePath = normalizeBasePath(options.basePath ?? process.env['DOCS_BASE_PATH'] ?? DEFAULT_DOCS_BASE_PATH);

  const sourceFiles = await collectMarkdownFiles(sourceDir);
  if (sourceFiles.length === 0) {
    throw new Error(`No Markdown source files found under ${sourceDir}`);
  }

  interface LoadedPage {
    readonly page: BuiltDocPage;
    readonly body: string;
    readonly renderedHtml: string;
    readonly outputMarkdown: string;
  }

  const loaded: Array<LoadedPage> = [];
  for (const sourceRelPath of sourceFiles) {
    const raw = await readFile(join(sourceDir, sourceRelPath), 'utf8');
    const parsed = parseFrontmatter(raw, sourceRelPath);
    const mapped = mapSourceToRoute(sourceRelPath);
    const htmlHref = `${basePath}${mapped.routePath}`;
    const mdHref = `${basePath}/${mapped.mdRelPath}`;

    const rendered = renderMarkdownToHtml(parsed.body, {
      resolveHref: (href) => resolveSourceLink(sourceRelPath, href, basePath, 'html')
    });
    const outputMarkdown = `${rewriteMarkdownLinks(parsed.body, (href) =>
      resolveSourceLink(sourceRelPath, href, basePath, 'markdown')
    ).trim()}\n`;

    loaded.push({
      page: {
        sourceRelPath,
        routePath: mapped.routePath,
        htmlRelPath: mapped.htmlRelPath,
        mdRelPath: mapped.mdRelPath,
        htmlHref,
        mdHref,
        canonicalUrl: `${origin}${htmlHref}`,
        markdownUrl: `${origin}${mdHref}`,
        frontmatter: parsed.frontmatter,
        headings: rendered.headings
      },
      body: parsed.body,
      renderedHtml: rendered.html,
      outputMarkdown
    });
  }

  loaded.sort(
    (left, right) =>
      left.page.frontmatter.order - right.page.frontmatter.order
      || left.page.routePath.localeCompare(right.page.routePath)
  );

  const pages = loaded.map((entry) => entry.page);

  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'assets'), { recursive: true });

  await Promise.all([
    writeFile(join(outDir, 'assets', 'styles.css'), STYLESHEET, 'utf8'),
    writeFile(join(outDir, 'assets', 'favicon.svg'), FAVICON_SVG, 'utf8'),
    writeFile(join(outDir, '.nojekyll'), '', 'utf8'),
    writeFile(join(outDir, 'llms.txt'), buildLlmsTxt(pages), 'utf8'),
    writeFile(join(outDir, 'sitemap.xml'), buildSitemapXml(pages), 'utf8'),
    writeFile(join(outDir, 'robots.txt'), buildRobotsTxt(origin, basePath), 'utf8'),
    ...loaded.map(async (entry, pageIndex) => {
      const htmlPath = join(outDir, entry.page.htmlRelPath);
      const mdPath = join(outDir, entry.page.mdRelPath);
      await mkdir(dirname(htmlPath), { recursive: true });
      await mkdir(dirname(mdPath), { recursive: true });
      await Promise.all([
        writeFile(htmlPath, renderHtmlDocument(entry.page, entry.renderedHtml, pages, pageIndex, basePath), 'utf8'),
        writeFile(mdPath, entry.outputMarkdown, 'utf8')
      ]);
    })
  ]);

  return { outDir, origin, basePath, pages };
}

interface MutableBuildDocsOptions {
  sourceDir?: string;
  outDir?: string;
  origin?: string;
  basePath?: string;
}

function parseCliArgs(argv: ReadonlyArray<string>): BuildDocsOptions {
  const options: MutableBuildDocsOptions = {};

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === '--source-dir' && value !== undefined) {
      options.sourceDir = value;
      index += 1;
    } else if (flag === '--out-dir' && value !== undefined) {
      options.outDir = value;
      index += 1;
    } else if (flag === '--origin' && value !== undefined) {
      options.origin = value;
      index += 1;
    } else if (flag === '--base-path' && value !== undefined) {
      options.basePath = value;
      index += 1;
    } else {
      throw new Error(`Unknown or incomplete option: ${String(flag)}`);
    }
  }

  return options;
}

if (import.meta.main) {
  try {
    const result = await buildDocs(parseCliArgs(process.argv.slice(2)));
    process.stdout.write(
      `Built ${String(result.pages.length)} documentation pages to ${result.outDir} (${result.origin}${result.basePath || '/'})\n`
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
