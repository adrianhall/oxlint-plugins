/**
 * @file Validates the generated documentation site (`dist-docs/`): checks internal HTML routes, heading anchors,
 *   assets, Markdown counterparts, `llms.txt`, `sitemap.xml`, base-path prefixing under `/oxlint-plugins/`, and
 *   external HTTP(S) links with bounded retries and documented exceptions.
 */

import { access, readdir, readFile, stat } from 'node:fs/promises';
import { join, posix, relative, resolve } from 'node:path';
import {
  DEFAULT_DOCS_BASE_PATH,
  DEFAULT_DOCS_ORIGIN,
  DEFAULT_OUT_DIR,
  normalizeBasePath,
  normalizeOrigin
} from './build.ts';
import { extractHeadings, extractMarkdownLinks } from './markdown.ts';

/**
 * Documented exception rule for external destinations known to block automated link checks or flake reliably.
 */
export interface ExternalLinkException {
  /**
   * Pattern matched against the external URL (without fragment).
   */
  readonly pattern: RegExp;
  /**
   * Documented reason why automated HTTP validation is skipped for matching URLs.
   */
  readonly reason: string;
}

/**
 * Documented external link exceptions. Keep this list empty unless an external host reliably blocks CI user agents.
 */
export const EXTERNAL_LINK_EXCEPTIONS: ReadonlyArray<ExternalLinkException> = [];

/**
 * Minimal fetch signature accepted by {@link checkDocs} so unit tests can inject deterministic offline stubs.
 */
export type FetchLike = (
  url: string,
  init?: {
    readonly method?: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly redirect?: 'follow';
    readonly signal?: AbortSignal;
  }
) => Promise<{ readonly ok: boolean; readonly status: number }>;

/**
 * Options for {@link checkDocs}.
 */
export interface CheckDocsOptions {
  /**
   * Path to the generated documentation directory. Defaults to `dist-docs`.
   */
  readonly outDir?: string;
  /**
   * Expected canonical site origin. Defaults to `DOCS_ORIGIN` or `https://adrianhall.github.io`.
   */
  readonly origin?: string;
  /**
   * Expected deployed base path. Defaults to `DOCS_BASE_PATH` or `/oxlint-plugins`.
   */
  readonly basePath?: string;
  /**
   * Whether to validate external `http(s)` links over the network. Defaults to `true`.
   */
  readonly checkExternal?: boolean;
  /**
   * Maximum retry count per external URL after transient failures. Defaults to `2`.
   */
  readonly maxRetries?: number;
  /**
   * Base backoff delay in milliseconds between external link retries. Defaults to `500`.
   */
  readonly retryDelayMs?: number;
  /**
   * Per-request timeout in milliseconds for external links. Defaults to `10000`.
   */
  readonly timeoutMs?: number;
  /**
   * Injectable fetch implementation for offline testing. Defaults to `globalThis.fetch`.
   */
  readonly fetchImpl?: FetchLike;
  /**
   * Documented external link exceptions. Defaults to {@link EXTERNAL_LINK_EXCEPTIONS}.
   */
  readonly externalExceptions?: ReadonlyArray<ExternalLinkException>;
}

/**
 * Record of an external URL skipped due to a documented exception.
 */
export interface SkippedExternalLink {
  /**
   * External URL that was skipped.
   */
  readonly url: string;
  /**
   * Documented reason from {@link ExternalLinkException.reason}.
   */
  readonly reason: string;
}

/**
 * Validation report returned by {@link checkDocs}.
 */
export interface CheckDocsResult {
  /**
   * `true` when zero errors were found.
   */
  readonly ok: boolean;
  /**
   * Number of generated HTML files validated.
   */
  readonly checkedHtmlFiles: number;
  /**
   * Number of generated Markdown files validated.
   */
  readonly checkedMarkdownFiles: number;
  /**
   * Total internal references (routes, anchors, assets, alternates, sitemap, llms.txt) checked.
   */
  readonly checkedInternalLinks: number;
  /**
   * Number of unique external URLs checked over HTTP(S).
   */
  readonly checkedExternalLinks: number;
  /**
   * External URLs skipped because of documented exceptions.
   */
  readonly skippedExternalLinks: ReadonlyArray<SkippedExternalLink>;
  /**
   * All validation errors discovered.
   */
  readonly errors: ReadonlyArray<string>;
}

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);
const HEAD_FALLBACK_STATUSES = new Set([403, 405, 501]);

const HTML_ENTITIES = new Map([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"]
]);

function decodeEntities(value: string): string {
  return value.replaceAll(/&(?:amp|lt|gt|quot|#39);/g, (entity) => HTML_ENTITIES.get(entity) ?? entity);
}

function parseAttributes(tagContent: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrPattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of tagContent.matchAll(attrPattern)) {
    const name = match[1]?.toLowerCase();
    if (name === undefined) {
      continue;
    }
    const rawValue = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(name, decodeEntities(rawValue));
  }
  return attrs;
}

interface HtmlTag {
  readonly tagName: string;
  readonly attrs: ReadonlyMap<string, string>;
}

function scanHtmlTags(html: string): Array<HtmlTag> {
  const tags: Array<HtmlTag> = [];
  const tagPattern = /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;
  for (const match of html.matchAll(tagPattern)) {
    const tagName = match[1]?.toLowerCase();
    const attrText = match[2] ?? '';
    if (tagName !== undefined) {
      tags.push({ tagName, attrs: parseAttributes(attrText) });
    }
  }
  return tags;
}

function collectHtmlIds(tags: ReadonlyArray<HtmlTag>): Set<string> {
  const ids = new Set<string>();
  for (const tag of tags) {
    const id = tag.attrs.get('id');
    if (id !== undefined && id.length > 0) {
      ids.add(id);
    }
  }
  return ids;
}

async function listAllFiles(rootDir: string, currentDir: string = rootDir): Promise<Array<string>> {
  const entries = await readdir(currentDir, { withFileTypes: true });
  const files: Array<string> = [];
  for (const entry of entries) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listAllFiles(rootDir, fullPath)));
    } else if (entry.isFile()) {
      files.push(relative(rootDir, fullPath).replaceAll('\\', '/'));
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function resolveExistingFile(outDir: string, relPosixPath: string): Promise<string | undefined> {
  const cleaned = relPosixPath.replace(/^\/+/, '');
  const normalized = posix.normalize(cleaned);
  if (normalized.startsWith('..') || normalized.includes('/../')) {
    return undefined;
  }

  const candidatePaths: Array<string> = [];
  if (normalized === '' || normalized === '.') {
    candidatePaths.push('index.html');
  } else if (relPosixPath.endsWith('/')) {
    candidatePaths.push(posix.join(normalized, 'index.html'));
  } else {
    candidatePaths.push(normalized, posix.join(normalized, 'index.html'));
  }

  for (const candidate of candidatePaths) {
    const fullPath = resolve(outDir, candidate);
    if (!fullPath.startsWith(`${outDir}/`) && fullPath !== outDir) {
      continue;
    }
    try {
      const info = await stat(fullPath);
      if (info.isFile()) {
        return relative(outDir, fullPath).replaceAll('\\', '/');
      }
    } catch {
      // Try next candidate.
    }
  }
  return undefined;
}

interface SplitUrlFragment {
  readonly pathOrUrl: string;
  readonly fragment: string | undefined;
}

function splitUrlFragment(rawUrl: string): SplitUrlFragment {
  const hashIndex = rawUrl.indexOf('#');
  if (hashIndex < 0) {
    return { pathOrUrl: rawUrl, fragment: undefined };
  }
  const fragment = rawUrl.slice(hashIndex + 1);
  return {
    pathOrUrl: rawUrl.slice(0, hashIndex),
    fragment: fragment.length > 0 ? decodeURIComponent(fragment) : undefined
  };
}

function stripQuery(value: string): string {
  const queryIndex = value.indexOf('?');
  return queryIndex < 0 ? value : value.slice(0, queryIndex);
}

function stripBasePath(
  pathname: string,
  basePath: string
): { readonly ok: true; readonly relPath: string } | { readonly ok: false; readonly reason: string } {
  if (basePath === '') {
    return { ok: true, relPath: pathname.replace(/^\/+/, '') };
  }
  if (pathname === basePath) {
    return { ok: true, relPath: '' };
  }
  if (pathname.startsWith(`${basePath}/`)) {
    return { ok: true, relPath: pathname.slice(basePath.length + 1) };
  }
  return {
    ok: false,
    reason: `path '${pathname}' does not start with required base path '${basePath}/'`
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

async function probeExternalUrl(
  url: string,
  fetchImpl: FetchLike,
  maxRetries: number,
  retryDelayMs: number,
  timeoutMs: number
): Promise<string | undefined> {
  const headers = {
    'user-agent': 'oxlint-plugins-docs-checker/1.0 (+https://github.com/adrianhall/oxlint-plugins)',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };

  let lastFailure = 'unknown error';
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      let response = await fetchImpl(url, {
        method: 'HEAD',
        headers,
        redirect: 'follow',
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (HEAD_FALLBACK_STATUSES.has(response.status)) {
        response = await fetchImpl(url, {
          method: 'GET',
          headers,
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs)
        });
      }

      if (response.ok || (response.status >= 200 && response.status < 400)) {
        return undefined;
      }

      lastFailure = `HTTP ${String(response.status)}`;
      if (!RETRYABLE_STATUSES.has(response.status)) {
        return lastFailure;
      }
    } catch (error: unknown) {
      lastFailure = error instanceof Error ? error.message : String(error);
    }

    if (attempt < maxRetries) {
      await sleep(retryDelayMs * 2 ** attempt);
    }
  }

  return `${lastFailure} after ${String(maxRetries + 1)} attempt(s)`;
}

/**
 * Validates the generated documentation output directory against internal link, anchor, asset, Markdown counterpart,
 * `llms.txt`, `sitemap.xml`, base-path, and external link rules.
 *
 * @param options - Validation configuration and optional offline test doubles.
 * @returns Structured validation summary including all errors.
 */
export async function checkDocs(options: CheckDocsOptions = {}): Promise<CheckDocsResult> {
  const outDir = resolve(options.outDir ?? DEFAULT_OUT_DIR);
  const envOrigin = process.env['DOCS_ORIGIN']?.trim();
  const origin = normalizeOrigin(
    options.origin ?? (envOrigin && envOrigin.length > 0 ? envOrigin : DEFAULT_DOCS_ORIGIN)
  );
  const basePath = normalizeBasePath(options.basePath ?? process.env['DOCS_BASE_PATH'] ?? DEFAULT_DOCS_BASE_PATH);
  const checkExternal = options.checkExternal ?? true;
  const maxRetries = options.maxRetries ?? 2;
  const retryDelayMs = options.retryDelayMs ?? 500;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const fetchImpl: FetchLike = options.fetchImpl ?? globalThis.fetch;
  const externalExceptions = options.externalExceptions ?? EXTERNAL_LINK_EXCEPTIONS;

  const errors: Array<string> = [];
  let checkedInternalLinks = 0;

  if (!(await fileExists(outDir))) {
    return {
      ok: false,
      checkedHtmlFiles: 0,
      checkedMarkdownFiles: 0,
      checkedInternalLinks: 0,
      checkedExternalLinks: 0,
      skippedExternalLinks: [],
      errors: [`Documentation output directory does not exist: ${outDir}`]
    };
  }

  const requiredRootFiles = ['index.html', 'index.md', 'llms.txt', 'sitemap.xml', 'robots.txt', '.nojekyll'];
  for (const requiredFile of requiredRootFiles) {
    if (!(await fileExists(join(outDir, requiredFile)))) {
      errors.push(`Missing required generated file: ${requiredFile}`);
    }
  }

  const allFiles = await listAllFiles(outDir);
  const htmlFiles = allFiles.filter((file) => file.endsWith('.html'));
  const mdFiles = allFiles.filter((file) => file.endsWith('.md'));

  const htmlTagsByFile = new Map<string, Array<HtmlTag>>();
  const htmlIdsByFile = new Map<string, Set<string>>();
  for (const htmlFile of htmlFiles) {
    const content = await readFile(join(outDir, htmlFile), 'utf8');
    const tags = scanHtmlTags(content);
    htmlTagsByFile.set(htmlFile, tags);
    htmlIdsByFile.set(htmlFile, collectHtmlIds(tags));
  }

  const mdContentByFile = new Map<string, string>();
  const mdAnchorsByFile = new Map<string, Set<string>>();
  for (const mdFile of mdFiles) {
    const content = await readFile(join(outDir, mdFile), 'utf8');
    mdContentByFile.set(mdFile, content);
    mdAnchorsByFile.set(mdFile, new Set(extractHeadings(content).map((heading) => heading.id)));
  }

  const externalUrls = new Map<string, Array<string>>();

  const recordExternal = (urlWithoutFragment: string, sourceFile: string): void => {
    const sources = externalUrls.get(urlWithoutFragment) ?? [];
    if (!sources.includes(sourceFile)) {
      sources.push(sourceFile);
    }
    externalUrls.set(urlWithoutFragment, sources);
  };

  const validateReference = async (
    sourceFile: string,
    rawRef: string,
    contextLabel: string
  ): Promise<string | undefined> => {
    const trimmed = rawRef.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    const protocol = URL.parse(trimmed, origin)?.protocol;
    if (protocol === 'mailto:' || protocol === 'tel:') {
      return undefined;
    }
    if (protocol === undefined) {
      errors.push(`${sourceFile} (${contextLabel}): invalid URL '${trimmed}'`);
      return undefined;
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
      errors.push(`${sourceFile} (${contextLabel}): unsupported URL scheme '${protocol}' in '${trimmed}'`);
      return undefined;
    }

    const { pathOrUrl, fragment } = splitUrlFragment(trimmed);

    // Same-document anchor.
    if (pathOrUrl.length === 0) {
      checkedInternalLinks += 1;
      if (fragment !== undefined) {
        const anchors = sourceFile.endsWith('.html') ? htmlIdsByFile.get(sourceFile) : mdAnchorsByFile.get(sourceFile);
        if (!anchors?.has(fragment)) {
          errors.push(`${sourceFile} (${contextLabel}): broken anchor '#${fragment}'`);
        }
      }
      return sourceFile;
    }

    // Absolute HTTP(S) URL.
    if (/^https?:\/\//i.test(pathOrUrl)) {
      const parsed = URL.parse(pathOrUrl);
      if (parsed === null) {
        errors.push(`${sourceFile} (${contextLabel}): invalid URL '${trimmed}'`);
        return undefined;
      }
      if (parsed.origin === origin) {
        checkedInternalLinks += 1;
        const stripped = stripBasePath(parsed.pathname, basePath);
        if (!stripped.ok) {
          errors.push(
            `${sourceFile} (${contextLabel}): internal URL '${trimmed}' failed base-path check (${stripped.reason})`
          );
          return undefined;
        }
        const resolvedTarget = await resolveExistingFile(outDir, stripped.relPath);
        if (resolvedTarget === undefined) {
          errors.push(`${sourceFile} (${contextLabel}): broken internal URL '${trimmed}'`);
          return undefined;
        }
        if (fragment !== undefined) {
          const anchors = resolvedTarget.endsWith('.html')
            ? htmlIdsByFile.get(resolvedTarget)
            : mdAnchorsByFile.get(resolvedTarget);
          if (!anchors?.has(fragment)) {
            errors.push(`${sourceFile} (${contextLabel}): broken anchor '#${fragment}' in '${resolvedTarget}'`);
          }
        }
        return resolvedTarget;
      }

      recordExternal(`${parsed.origin}${parsed.pathname}${parsed.search}`, sourceFile);
      return undefined;
    }

    checkedInternalLinks += 1;
    const cleanPath = stripQuery(pathOrUrl);
    let targetRelPath: string;
    if (cleanPath.startsWith('/')) {
      const stripped = stripBasePath(cleanPath, basePath);
      if (!stripped.ok) {
        errors.push(
          `${sourceFile} (${contextLabel}): root-relative link '${trimmed}' failed base-path check (${stripped.reason})`
        );
        return undefined;
      }
      targetRelPath = stripped.relPath;
    } else {
      const baseDir = posix.dirname(sourceFile);
      const joined = posix.join(baseDir === '.' ? '' : baseDir, cleanPath);
      targetRelPath = posix.normalize(joined);
      if (targetRelPath.startsWith('..')) {
        errors.push(`${sourceFile} (${contextLabel}): link '${trimmed}' escapes site root`);
        return undefined;
      }
    }

    const resolvedTarget = await resolveExistingFile(outDir, targetRelPath);
    if (resolvedTarget === undefined) {
      errors.push(`${sourceFile} (${contextLabel}): broken internal link '${trimmed}'`);
      return undefined;
    }

    if (fragment !== undefined) {
      const anchors = resolvedTarget.endsWith('.html')
        ? htmlIdsByFile.get(resolvedTarget)
        : mdAnchorsByFile.get(resolvedTarget);
      if (!anchors?.has(fragment)) {
        errors.push(`${sourceFile} (${contextLabel}): broken anchor '#${fragment}' in '${resolvedTarget}'`);
      }
    }

    return resolvedTarget;
  };

  // 1. Validate every HTML page.
  for (const htmlFile of htmlFiles) {
    const tags = htmlTagsByFile.get(htmlFile) ?? [];
    let hasCanonical = false;
    let hasMarkdownAlternate = false;

    for (const tag of tags) {
      if (tag.tagName === 'a') {
        const href = tag.attrs.get('href');
        if (href !== undefined) {
          await validateReference(htmlFile, href, '<a href>');
        }
      } else if (tag.tagName === 'link') {
        const rel = (tag.attrs.get('rel') ?? '').toLowerCase();
        const type = (tag.attrs.get('type') ?? '').toLowerCase();
        const href = tag.attrs.get('href');
        if (href === undefined) {
          continue;
        }
        const resolved = await validateReference(htmlFile, href, `<link rel="${rel}">`);
        if (rel === 'canonical') {
          hasCanonical = true;
          if (!href.startsWith(`${origin}${basePath}/`)) {
            errors.push(`${htmlFile}: canonical URL '${href}' must start with '${origin}${basePath}/'`);
          } else if (resolved !== htmlFile) {
            errors.push(
              `${htmlFile}: canonical URL '${href}' resolved to '${String(resolved)}' instead of '${htmlFile}'`
            );
          }
        }
        if (rel === 'alternate' && type === 'text/markdown') {
          hasMarkdownAlternate = true;
          if (resolved === undefined || !resolved.endsWith('.md')) {
            errors.push(`${htmlFile}: alternate Markdown link '${href}' must resolve to an existing .md file`);
          }
        }
      } else if (tag.tagName === 'img' || tag.tagName === 'script') {
        const src = tag.attrs.get('src');
        if (src !== undefined) {
          await validateReference(htmlFile, src, `<${tag.tagName} src>`);
        }
      }
    }

    if (!hasCanonical) {
      errors.push(`${htmlFile}: missing <link rel="canonical">`);
    }
    if (!hasMarkdownAlternate) {
      errors.push(`${htmlFile}: missing <link rel="alternate" type="text/markdown">`);
    }
  }

  // 2. Validate every generated plain Markdown page.
  for (const mdFile of mdFiles) {
    const content = mdContentByFile.get(mdFile) ?? '';
    const links = extractMarkdownLinks(content);
    for (const link of links) {
      await validateReference(mdFile, link, 'Markdown link');
    }
  }

  // 3. Validate llms.txt.
  if (await fileExists(join(outDir, 'llms.txt'))) {
    const llmsContent = await readFile(join(outDir, 'llms.txt'), 'utf8');
    const llmsLinks = extractMarkdownLinks(llmsContent);
    if (llmsLinks.length === 0) {
      errors.push('llms.txt: contains no Markdown links');
    }
    const indexedMdFiles = new Set<string>();
    for (const link of llmsLinks) {
      const resolved = await validateReference('llms.txt', link, 'llms.txt link');
      if (resolved !== undefined) {
        if (!resolved.endsWith('.md')) {
          errors.push(`llms.txt: link '${link}' resolves to '${resolved}', expected a .md page`);
        } else {
          indexedMdFiles.add(resolved);
        }
      }
    }
    for (const mdFile of mdFiles) {
      if (!indexedMdFiles.has(mdFile)) {
        errors.push(`llms.txt: missing index link for Markdown page '${mdFile}'`);
      }
    }
  }

  // 4. Validate sitemap.xml.
  if (await fileExists(join(outDir, 'sitemap.xml'))) {
    const sitemapContent = await readFile(join(outDir, 'sitemap.xml'), 'utf8');
    const locs: Array<string> = [];
    for (const match of sitemapContent.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const value = match[1] === undefined ? '' : decodeEntities(match[1].trim());
      if (value.length > 0) {
        locs.push(value);
      }
    }
    if (locs.length === 0) {
      errors.push('sitemap.xml: contains no <loc> entries');
    }
    const indexedHtmlFiles = new Set<string>();
    for (const loc of locs) {
      if (!loc.startsWith(`${origin}${basePath}/`)) {
        errors.push(`sitemap.xml: <loc> '${loc}' must start with '${origin}${basePath}/'`);
        continue;
      }
      const resolved = await validateReference('sitemap.xml', loc, 'sitemap <loc>');
      if (resolved !== undefined) {
        indexedHtmlFiles.add(resolved);
      }
    }
    for (const htmlFile of htmlFiles) {
      if (!indexedHtmlFiles.has(htmlFile)) {
        errors.push(`sitemap.xml: missing <loc> entry for HTML page '${htmlFile}'`);
      }
    }
  }

  // 5. Validate robots.txt sitemap reference.
  if (await fileExists(join(outDir, 'robots.txt'))) {
    const robotsContent = await readFile(join(outDir, 'robots.txt'), 'utf8');
    const expectedSitemap = `Sitemap: ${origin}${basePath}/sitemap.xml`;
    if (!robotsContent.includes(expectedSitemap)) {
      errors.push(`robots.txt: expected '${expectedSitemap}'`);
    }
  }

  // 6. Validate external links with bounded retries and documented exceptions.
  let checkedExternalLinks = 0;
  const skippedExternalLinks: Array<SkippedExternalLink> = [];
  if (checkExternal) {
    for (const [url, sources] of externalUrls.entries()) {
      const exception = externalExceptions.find((rule) => rule.pattern.test(url));
      if (exception !== undefined) {
        skippedExternalLinks.push({ url, reason: exception.reason });
        continue;
      }
      checkedExternalLinks += 1;
      const failure = await probeExternalUrl(url, fetchImpl, maxRetries, retryDelayMs, timeoutMs);
      if (failure !== undefined) {
        errors.push(`External link '${url}' (referenced in ${sources.join(', ')}) failed: ${failure}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    checkedHtmlFiles: htmlFiles.length,
    checkedMarkdownFiles: mdFiles.length,
    checkedInternalLinks,
    checkedExternalLinks,
    skippedExternalLinks,
    errors
  };
}

interface MutableCheckDocsOptions {
  outDir?: string;
  origin?: string;
  basePath?: string;
  checkExternal?: boolean;
}

function parseCliArgs(argv: ReadonlyArray<string>): CheckDocsOptions {
  const options: MutableCheckDocsOptions = {};

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === '--out-dir' && value !== undefined) {
      options.outDir = value;
      index += 1;
    } else if (flag === '--origin' && value !== undefined) {
      options.origin = value;
      index += 1;
    } else if (flag === '--base-path' && value !== undefined) {
      options.basePath = value;
      index += 1;
    } else if (flag === '--skip-external') {
      options.checkExternal = false;
    } else {
      throw new Error(`Unknown or incomplete option: ${String(flag)}`);
    }
  }

  return options;
}

if (import.meta.main) {
  try {
    const result = await checkDocs(parseCliArgs(process.argv.slice(2)));
    if (!result.ok) {
      process.stderr.write(`Documentation check failed with ${String(result.errors.length)} error(s):\n`);
      for (const error of result.errors) {
        process.stderr.write(`- ${error}\n`);
      }
      process.exitCode = 1;
    } else {
      process.stdout.write(
        `Documentation check passed: ${String(result.checkedHtmlFiles)} HTML pages, `
          + `${String(result.checkedMarkdownFiles)} Markdown pages, `
          + `${String(result.checkedInternalLinks)} internal references, `
          + `${String(result.checkedExternalLinks)} external links`
          + `${result.skippedExternalLinks.length > 0 ? ` (${String(result.skippedExternalLinks.length)} skipped)` : ''}.\n`
      );
    }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
